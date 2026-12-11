/**
 * Loads a seed bundle made by `npm run seed:export` into a FRESH production
 * database (migrations applied, no property and no staff yet) and copies its
 * photos into PRIVATE_STORAGE_ROOT.
 *
 *   node scripts/seed-import.mjs <bundle-folder> --yes
 *
 * Runs as a single transaction: on any error nothing is written to the
 * database. Needs a database user that may set session_replication_role
 * (the postgres superuser from infra/compose.production.yaml).
 */
import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

import { createDatabasePool, migrate } from "./lib/database-migrations.mjs";
import {
  SEED_TABLES,
  encryptValue,
  isCiphertextColumn,
} from "./lib/seed-bundle.mjs";

async function main() {
  const bundleDir = process.argv[2] && !process.argv[2].startsWith("--")
    ? resolve(process.argv[2])
    : null;
  if (!bundleDir) throw new Error("Usage: node scripts/seed-import.mjs <bundle-folder> --yes");
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
  if (!process.env.DATA_ENCRYPTION_KEY)
    throw new Error("DATA_ENCRYPTION_KEY of the target environment is required");
  const storageRoot = resolve(process.env.PRIVATE_STORAGE_ROOT ?? ".data/private-files");
  const bundle = JSON.parse(await readFile(join(bundleDir, "seed.json"), "utf8"));
  if (bundle.format !== "kooka-seed-bundle/1")
    throw new Error("This folder is not a KOOKA seed bundle");

  const pool = createDatabasePool(process.env.DATABASE_URL, 1);
  try {
    await migrate(pool, console.log);
    const client = await pool.connect();
    try {
      const applied = (
        await client.query("SELECT id FROM kooka_schema_migrations ORDER BY id")
      ).rows.map((row) => row.id);
      const missing = bundle.migrations.filter((id) => !applied.includes(id));
      if (missing.length)
        throw new Error(
          `The bundle was exported from a newer schema. Deploy the matching app version first. Missing: ${missing.join(", ")}`,
        );

      const state = (
        await client.query(`SELECT
          (SELECT count(*)::int FROM properties) AS properties,
          (SELECT count(*)::int FROM users) AS users,
          (SELECT count(*)::int FROM reservations) AS reservations`)
      ).rows[0];
      if (state.properties || state.users || state.reservations)
        throw new Error(
          `Refused: the target database is not fresh (${state.properties} properties, ${state.users} users, ${state.reservations} bookings). The seed is only for the initial setup.`,
        );
      if (!process.argv.includes("--yes")) {
        const summary = Object.entries(bundle.tables).map(([table, rows]) => ({
          table,
          rows: rows.length,
        }));
        console.table(summary);
        console.log("Dry run only. Run again with --yes to load this setup data.");
        process.exitCode = 1;
        return;
      }

      // Photos first: a file on disk without a database row is harmless, a
      // row without its file is not.
      for (const file of bundle.tables.stored_files ?? []) {
        const source = join(bundleDir, "files", file.storage_key);
        const target = join(storageRoot, file.storage_key);
        await mkdir(dirname(target), { recursive: true });
        await copyFile(source, target);
        const digest = createHash("sha256").update(await readFile(target)).digest("hex");
        if (digest !== file.sha256)
          throw new Error(`Checksum mismatch for ${file.storage_key}`);
      }

      await client.query("BEGIN");
      // Rows arrive with their original ids and cross-references; foreign
      // keys and immutable-history triggers are checked by the source data.
      await client.query("SET LOCAL session_replication_role = replica");

      const tables = ["stored_files", ...SEED_TABLES];
      const counts = [];
      for (const table of tables) {
        const rows = bundle.tables[table];
        if (!rows?.length) continue;
        for (const row of rows) {
          for (const [column, value] of Object.entries(row)) {
            if (isCiphertextColumn(column) && value && typeof value === "object")
              row[column] = encryptValue(value.__plaintext, process.env.DATA_ENCRYPTION_KEY);
          }
        }
        const result = await client.query(
          `INSERT INTO ${table}
           SELECT * FROM json_populate_recordset(NULL::${table}, $1::json)`,
          [JSON.stringify(rows)],
        );
        counts.push({ table, rows: result.rowCount });
      }

      // Roles: keep the ids migrations created, match by code.
      for (const role of bundle.rbac.roles) {
        await client.query(
          `INSERT INTO roles (code, name, description, system_role, status)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name,
             description = EXCLUDED.description, status = EXCLUDED.status`,
          [role.code, role.name, role.description, role.system_role, role.status],
        );
      }
      // Role & akses as configured locally replaces the migration defaults.
      const roleCodes = [...new Set(bundle.rbac.roles.map((role) => role.code))];
      await client.query(
        `DELETE FROM role_permissions WHERE role_id IN (SELECT id FROM roles WHERE code = ANY($1::text[]))`,
        [roleCodes],
      );
      const granted = await client.query(
        `INSERT INTO role_permissions (role_id, permission_id)
         SELECT r.id, p.id
         FROM json_to_recordset($1::json) AS x(role_code text, permission_code text)
         JOIN roles r ON r.code = x.role_code
         JOIN permissions p ON p.code = x.permission_code
         ON CONFLICT DO NOTHING`,
        [JSON.stringify(bundle.rbac.rolePermissions)],
      );
      counts.push({ table: "role_permissions", rows: granted.rowCount });
      const assigned = await client.query(
        `INSERT INTO user_roles (user_id, role_id, property_id, effective_from, effective_to, granted_by_user_id)
         SELECT x.user_id, r.id, x.property_id, x.effective_from, x.effective_to, x.granted_by_user_id
         FROM json_to_recordset($1::json) AS x(user_id uuid, role_code text, property_id uuid,
           effective_from timestamptz, effective_to timestamptz, granted_by_user_id uuid)
         JOIN roles r ON r.code = x.role_code`,
        [JSON.stringify(bundle.rbac.userRoles)],
      );
      counts.push({ table: "user_roles", rows: assigned.rowCount });

      await client.query("COMMIT");
      console.table(counts);
      console.log(
        "Setup data loaded. Staff sign in with their existing passwords; ask them to change it after the first login.",
      );
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
