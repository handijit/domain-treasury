import { DatabaseSync } from "node:sqlite";

import { columnsOf, SchemaTooNewError } from "@handijitcom/data";
import {
  migrateDataTables,
  savepointTransaction,
} from "@handijitcom/data/sqlite";
import { migratePartySchema } from "@handijitcom/domain-party/sqlite";
import { describe, expect, test } from "vitest";

import {
  TREASURY_SCHEMA_SQL,
  TREASURY_SCHEMA_VERSION,
  TREASURY_TABLES,
  treasurySchemaVersion,
  migrateTreasurySchema,
} from "../../lib/sqlite";

const empty = (): DatabaseSync => {
  const db = new DatabaseSync(":memory:");
  migrateDataTables(db);
  migratePartySchema(db);
  return db;
};

const treasuryTables = (db: DatabaseSync): string[] =>
  (
    db
      .prepare(
        "SELECT name FROM sqlite_schema WHERE type = 'table' AND name LIKE 'treasury\\_%' ESCAPE '\\' ORDER BY name"
      )
      .all() as { name: string }[]
  ).map((row) => row.name);

const columnNames = (db: DatabaseSync, table: string): string[] =>
  (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map(
    (row) => row.name
  );

describe("the schema", () => {
  test("migrateTreasurySchema creates the declared tables once and records their version", () => {
    const db = empty();
    expect(treasurySchemaVersion(db)).toBe(0);
    expect(migrateTreasurySchema(db)).toEqual({
      from: 0,
      to: TREASURY_SCHEMA_VERSION,
    });
    expect(migrateTreasurySchema(db)).toEqual({ from: 1, to: 1 });
    expect(treasurySchemaVersion(db)).toBe(1);
    expect(treasuryTables(db)).toEqual(
      Object.values(TREASURY_TABLES)
        .map((table) => table.name)
        .sort()
    );
    expect(TREASURY_SCHEMA_SQL).toContain("CREATE TABLE treasury_movement");
  });

  test("every declared table has exactly its declared columns", () => {
    const db = empty();
    migrateTreasurySchema(db);
    for (const table of Object.values(TREASURY_TABLES)) {
      if (table.name === "treasury_schema") continue;
      const declared = Object.keys(columnsOf(table));
      if (table.search.length > 0 && !declared.includes("search"))
        declared.push("search");
      expect(columnNames(db, table.name).sort(), table.name).toEqual(
        declared.sort()
      );
    }
    expect(TREASURY_TABLES.balance.syncable).toBe(false);
    expect(TREASURY_TABLES.movement.linkColumns).toEqual([
      "reversed_by",
      "settlement_id",
    ]);
  });

  test("it runs inside the host's transaction helper", () => {
    const db = empty();
    let calls = 0;
    const transaction = savepointTransaction(db);
    migrateTreasurySchema(db, {
      transaction: (work) => {
        calls += 1;
        return transaction(work);
      },
    });
    expect(calls).toBe(1);
    expect(treasurySchemaVersion(db)).toBe(1);
  });

  test("tables newer than the package are refused and left alone", () => {
    const db = empty();
    migrateTreasurySchema(db);
    db.exec("UPDATE treasury_schema SET version = 9");
    expect(() => migrateTreasurySchema(db)).toThrow(SchemaTooNewError);
    expect(treasurySchemaVersion(db)).toBe(9);
  });
});
