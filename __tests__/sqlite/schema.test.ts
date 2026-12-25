import { DatabaseSync } from "node:sqlite";

import { columnsOf, newId, SchemaTooNewError } from "@handijitcom/data";
import {
  migrateDataTables,
  migrateModule,
  savepointTransaction,
} from "@handijitcom/data/sqlite";
import { migratePartySchema } from "@handijitcom/domain-party/sqlite";
import { describe, expect, test } from "vitest";

import { countedMovementSql } from "../../lib/index";
import {
  TREASURY_SCHEMA_SQL,
  TREASURY_SCHEMA_STEPS,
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
    expect(migrateTreasurySchema(db)).toEqual({ from: 5, to: 5 });
    expect(treasurySchemaVersion(db)).toBe(5);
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
      "statement_line_id",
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
    expect(treasurySchemaVersion(db)).toBe(5);
  });

  test("a file of the first release keeps its movements and reads settled lines by the index", () => {
    const db = empty();
    migrateModule(db, { name: "treasury", steps: [TREASURY_SCHEMA_SQL] });
    db.exec("PRAGMA foreign_keys = OFF");
    const line = newId();
    db.prepare(
      `INSERT INTO treasury_movement
      (id, version, created_at, updated_at, account_id, date, kind, amount, currency, rate,
       amount_base, statement_line_id)
      VALUES (?, 1, '2026-12-01', '2026-12-01', ?, '2026-12-01', 'receipt', 500, 'TRY', 1000000,
        500, ?)`
    ).run(newId(), newId(), line);
    expect(migrateTreasurySchema(db)).toEqual({ from: 1, to: 5 });
    // As the README of `@handijitcom/matching` writes the host's query.
    const settled = `SELECT statement_line_id AS line_id, amount FROM treasury_movement
      WHERE statement_line_id IS NOT NULL AND deleted_at IS NULL
        AND reversed_by IS NULL AND reversal_of IS NULL`;
    expect({ ...db.prepare(settled).get() }).toEqual({
      line_id: line,
      amount: 500,
    });
    const plan = (
      db
        .prepare(
          `EXPLAIN QUERY PLAN SELECT line_id, SUM(amount) FROM (${settled}) GROUP BY line_id`
        )
        .all() as { detail: string }[]
    ).map((row) => row.detail);
    expect(plan.join("\n")).toContain(
      "USING INDEX treasury_movement_statement_line_idx"
    );
  });

  test("a file of the version before has its card payments added up from their index alone", () => {
    const db = empty();
    migrateModule(db, {
      name: "treasury",
      steps: TREASURY_SCHEMA_STEPS.slice(0, 4),
    });
    db.exec("PRAGMA foreign_keys = OFF");
    const account = newId();
    const write = db.prepare(
      `INSERT INTO treasury_movement
      (id, version, created_at, updated_at, account_id, date, kind, method, amount, currency, rate, amount_base)
      VALUES (?, 1, '2026-12-01', '2026-12-01', ?, '2026-12-01', 'receipt', ?, ?, 'TRY', 1000000, ?)`
    );
    for (const [method, amount] of [
      ["card", 500],
      ["card", 700],
      ["cash", 900],
    ] as const)
      write.run(newId(), account, method, amount, amount);
    const cards = `SELECT COUNT(*) AS count, SUM(m.amount) AS amount,
        SUM(m.amount) FILTER (WHERE m.settlement_id IS NULL) AS waiting
      FROM treasury_movement m
      WHERE m.account_id = ? AND m.method = 'card' AND ${countedMovementSql("m")}`;
    const before = { ...db.prepare(cards).get(account) };
    expect(migrateTreasurySchema(db)).toEqual({ from: 4, to: 5 });
    expect({ ...db.prepare(cards).get(account) }).toEqual(before);
    expect(before).toEqual({ count: 2, amount: 1200, waiting: 1200 });
    const plan = db
      .prepare(`EXPLAIN QUERY PLAN ${cards}`)
      .all(account)
      .map((row) => String((row as { detail: string }).detail));
    expect(plan[0]).toContain("COVERING INDEX treasury_movement_card_idx");
  });

  test("tables newer than the package are refused and left alone", () => {
    const db = empty();
    migrateTreasurySchema(db);
    db.exec("UPDATE treasury_schema SET version = 9");
    expect(() => migrateTreasurySchema(db)).toThrow(SchemaTooNewError);
    expect(treasurySchemaVersion(db)).toBe(9);
  });
});
