import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  accessCatalog,
  catalogedPermissionCodes,
} from "../../src/modules/identity/access-catalog";

function migrationPermissionCodes() {
  const dir = join(process.cwd(), "database/migrations/after-drizzle");
  const codes = new Set<string>();
  for (const file of readdirSync(dir).filter((name) => name.endsWith(".sql"))) {
    const sql = readFileSync(join(dir, file), "utf8");
    for (const block of sql.match(/INSERT INTO permissions[\s\S]*?;/giu) ?? [])
      for (const match of block.matchAll(/\('([a-z_]+\.[a-z_.]+)',\s*'/gu))
        codes.add(match[1]);
  }
  return codes;
}

describe("access catalog", () => {
  it("places every permission code in at most one cell", () => {
    const seen: string[] = [];
    for (const group of accessCatalog)
      for (const row of group.rows)
        for (const codes of row.columns) seen.push(...(codes ?? []));
    expect(new Set(seen).size).toBe(seen.length);
  });

  it("covers every permission installed by migrations", () => {
    const missing = [...migrationPermissionCodes()].filter(
      (code) => !catalogedPermissionCodes.has(code),
    );
    expect(missing).toEqual([]);
  });
});
