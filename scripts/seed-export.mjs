/**
 * Exports the current LOCAL database's setup data (property, staff accounts,
 * roles, room types, rooms, rates, taxes, payment methods, website content,
 * photos, menu, templates) into a seed bundle folder for a fresh production
 * database. Guests, bookings, stays, payments and audit history are left out.
 *
 *   npm run seed:export                      -> seed/production-bundle
 *   npm run seed:export -- --out <folder>
 *
 * The bundle holds staff password hashes and decrypted bank account numbers
 * (re-encrypted with the production key on import): keep it private and never
 * commit it.
 */
import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

import { createDatabasePool } from "./lib/database-migrations.mjs";
import { loadLocalApplicationEnvironment } from "./lib/local-environment.mjs";
import {
  RBAC_EXPORT_SQL,
  SEED_FILTERS,
  SEED_TABLES,
  decryptValue,
  isCiphertextColumn,
  isFileColumn,
} from "./lib/seed-bundle.mjs";

function argument(name, fallback) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

async function main() {
  if (!process.env.DATABASE_URL) loadLocalApplicationEnvironment();
  const outDir = resolve(argument("--out", "seed/production-bundle"));
  const storageRoot = resolve(process.env.PRIVATE_STORAGE_ROOT ?? ".data/private-files");
  const pool = createDatabasePool(process.env.DATABASE_URL, 1);
  const client = await pool.connect();
  try {
    await rm(outDir, { recursive: true, force: true });
    await mkdir(join(outDir, "files"), { recursive: true });

    const migrations = (
      await client.query("SELECT id FROM kooka_schema_migrations ORDER BY id")
    ).rows.map((row) => row.id);

    const tables = {};
    const fileIds = new Set();
    const counts = {};
    for (const table of SEED_TABLES) {
      const exists = await client.query("SELECT to_regclass($1) AS rel", [
        `public.${table}`,
      ]);
      if (!exists.rows[0].rel) continue;
      const where = SEED_FILTERS[table] ? ` WHERE ${SEED_FILTERS[table]}` : "";
      const { rows } = await client.query(
        `SELECT coalesce(json_agg(t), '[]'::json) AS rows FROM (SELECT * FROM ${table}${where}) t`,
      );
      const data = rows[0].rows;
      for (const row of data) {
        for (const [column, value] of Object.entries(row)) {
          if (value && isFileColumn(column)) fileIds.add(value);
          if (value && isCiphertextColumn(column)) {
            // Stored as plaintext in the bundle so the import can encrypt it
            // with the production key.
            row[column] = {
              __plaintext: decryptValue(value, process.env.DATA_ENCRYPTION_KEY),
            };
          }
        }
        if (table === "room_unit_states") {
          row.occupancy_status = "VACANT";
          row.housekeeping_status = "INSPECTED";
        }
        if (table === "document_sequences") row.next_value = 1;
      }
      tables[table] = data;
      counts[table] = data.length;
    }

    // Every reference out of the setup data must point at something the
    // bundle carries (or at roles/permissions, matched by code on import).
    const carried = new Set([
      ...Object.keys(tables),
      "stored_files",
      "roles",
      "permissions",
    ]);
    const foreignKeys = (
      await client.query(`
        SELECT src.relname AS source, att.attname AS column, dst.relname AS target
        FROM pg_constraint c
        JOIN pg_class src ON src.oid = c.conrelid
        JOIN pg_class dst ON dst.oid = c.confrelid
        JOIN pg_attribute att ON att.attrelid = c.conrelid AND att.attnum = ANY(c.conkey)
        WHERE c.contype = 'f' AND src.relname = ANY($1::text[])`,
        [Object.keys(tables)],
      )
    ).rows;
    const dangling = [];
    for (const key of foreignKeys) {
      if (carried.has(key.target)) continue;
      const used = tables[key.source].filter((row) => row[key.column] != null);
      if (used.length)
        dangling.push(`${key.source}.${key.column} -> ${key.target} (${used.length} rows)`);
    }
    if (dangling.length)
      throw new Error(
        `Setup data points at data the bundle does not carry:\n${dangling.join("\n")}`,
      );

    const files = (
      await client.query(
        `SELECT * FROM stored_files
         WHERE id = ANY($1::uuid[]) AND purged_at IS NULL AND scan_status = 'CLEAN'`,
        [[...fileIds]],
      )
    ).rows;
    const missingFiles = [];
    for (const file of files) {
      const source = join(storageRoot, file.storage_key);
      try {
        await stat(source);
      } catch {
        missingFiles.push(file.storage_key);
        continue;
      }
      const target = join(outDir, "files", file.storage_key);
      await mkdir(dirname(target), { recursive: true });
      await copyFile(source, target);
      const digest = createHash("sha256").update(await readFile(target)).digest("hex");
      if (digest !== file.sha256)
        throw new Error(`Checksum mismatch for ${file.storage_key}`);
    }
    if (missingFiles.length)
      throw new Error(
        `Files referenced by the setup data are missing on disk:\n${missingFiles.join("\n")}`,
      );
    tables.stored_files = files;
    counts.stored_files = files.length;

    const rbac = {};
    for (const [key, query] of Object.entries(RBAC_EXPORT_SQL)) {
      rbac[key] = (await client.query(query)).rows;
    }

    await writeFile(
      join(outDir, "seed.json"),
      JSON.stringify(
        {
          format: "kooka-seed-bundle/1",
          exportedAt: new Date().toISOString(),
          migrations,
          tables,
          rbac,
        },
        null,
        1,
      ),
    );
    console.table(
      Object.entries({ ...counts, user_roles: rbac.userRoles.length }).map(
        ([table, rows]) => ({ table, rows }),
      ),
    );
    console.log(
      `\nSeed bundle written to ${outDir}\nIt contains staff password hashes and bank account numbers: keep it private.`,
    );
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
