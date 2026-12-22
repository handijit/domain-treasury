import { DatabaseSync } from "node:sqlite";

import { columnsOf, compareLedgerRows, mergeRows } from "@handijitcom/data";
import type { Row, TableDefinition } from "@handijitcom/data";
import { createDataContext, migrateDataTables } from "@handijitcom/data/sqlite";
import type { LedgerService } from "@handijitcom/domain-party";
import {
  PARTY_TABLES,
  createPartyStore,
  migratePartySchema,
} from "@handijitcom/domain-party/sqlite";
import { describe, expect, test } from "vitest";

import type { ChequeId } from "../../lib/index";
import {
  createTreasuryService,
  TREASURY_TABLES,
  migrateTreasurySchema,
} from "../../lib/sqlite";
import { k, NOW, ppm, rate, tl } from "../support/treasury";

// The data contract's evidence: rows written through every operation of the package, the
// migration, and the synced tables travelling between two files.

const open = (path = ":memory:", start = NOW) => {
  const db = new DatabaseSync(path);
  db.exec("PRAGMA foreign_keys = ON");
  migrateDataTables(db);
  migratePartySchema(db);
  migrateTreasurySchema(db);
  let time = start;
  const data = createDataContext(db, {
    now: () => (time += 1_000),
    actor: () => "u1",
  });
  const holder: { ledger?: LedgerService } = {};
  const treasury = createTreasuryService(data, {
    ledger: () => holder.ledger as LedgerService,
  });
  const party = createPartyStore(data, { cash: treasury.cashBridge });
  holder.ledger = party.ledger;
  return { db, treasury, party };
};

// The cari rows the cash rows refer to travel in the same package, first.
const synced = [
  ...Object.values(PARTY_TABLES).filter((table) => table.syncable),
  ...Object.values(TREASURY_TABLES).filter((table) => table.syncable),
];
const columnsFor = (table: TableDefinition): string[] =>
  Object.keys(columnsOf(table)).filter(
    (name) => table.columns[name]?.local !== true
  );

const rowsOf = (db: DatabaseSync, table: TableDefinition): Row[] =>
  db
    .prepare(
      `SELECT ${columnsFor(table).join(", ")} FROM ${table.name} ORDER BY id`
    )
    .all() as Row[];

/** Writes rows into a file as a sync package's apply step would: by id, every declared column. */
const apply = (
  db: DatabaseSync,
  table: TableDefinition,
  rows: readonly Row[]
): void => {
  const columns = columnsFor(table);
  const upsert = db.prepare(
    `INSERT INTO ${table.name} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})
     ON CONFLICT (id) DO UPDATE SET ${columns
       .filter((name) => name !== "id")
       .map((name) => `${name} = excluded.${name}`)
       .join(", ")}`
  );
  for (const row of rows)
    upsert.run(...columns.map((name) => row[name] as string | number | null));
};

/** A whole package from one file applied to another, in the registry's sync order. */
const applyAll = (from: DatabaseSync, to: DatabaseSync): void => {
  to.exec("PRAGMA defer_foreign_keys = ON");
  to.exec("BEGIN");
  for (const table of synced) apply(to, table, rowsOf(from, table));
  to.exec("COMMIT");
};

describe("the data contract", () => {
  test("every operation writes rows the derived balances agree with", () => {
    const { db, treasury, party } = open();
    const ada = party.contacts.save({ kind: "customer", name: "Ada Gıda" });
    const lira = party.accounts.ensure(ada.id);
    const dollar = party.accounts.ensure(ada.id, "USD");
    const supplier = party.accounts.ensure(
      party.contacts.save({ kind: "supplier", name: "Toptancı" }).id
    );
    const till = treasury.createAccount({
      kind: "cash",
      name: "Merkez kasa",
      code: "MK",
      openingBalance: tl(5_000),
      openingDate: "2026-11-01",
    });
    const bank = treasury.createAccount({
      kind: "bank",
      name: "Ziraat",
      iban: "TR330006100519786457841326",
    });
    const usd = treasury.createAccount({
      kind: "bank",
      name: "Ziraat USD",
      currency: "USD",
      openingBalance: tl(1_000),
      openingRate: rate(34.5),
      openingRateDate: "2026-10-31",
    });
    const pos = treasury.createAccount({
      kind: "pos",
      name: "POS",
      commissionPpm: ppm(1.89),
      settlementDays: 1,
      settlementAccountId: bank.id,
    });
    treasury.openSession({ accountId: till.id, date: "2026-11-12" });
    treasury.recordReceipt({
      accountId: till.id,
      amount: tl(1_500),
      date: "2026-11-12",
      partyAccountId: lira.id,
    });
    treasury.recordReceipt({
      accountId: till.id,
      amount: tl(3_500),
      date: "2026-11-12",
      partyAccountId: dollar.id,
      partyRate: rate(35),
      partyRateDate: "2026-11-12",
    });
    party.ledger.collect({
      accountId: lira.id,
      date: "2026-11-12",
      amount: tl(250),
      cashAccountId: till.id,
      method: "cash",
    });
    treasury.transfer({
      fromAccountId: till.id,
      toAccountId: usd.id,
      amount: tl(3_450),
      toAmount: tl(100),
      date: "2026-11-12",
      rateDate: "2026-11-12",
    });
    const card = treasury.recordReceipt({
      accountId: pos.id,
      amount: tl(1_000),
      date: "2026-11-12",
    });
    treasury.settlePos({
      posAccountId: pos.id,
      movementIds: [card.id],
      date: "2026-11-13",
    });
    const entered = treasury.enterCheques({
      direction: "received",
      date: "2026-11-12",
      partyAccountId: lira.id,
      items: [
        {
          kind: "cheque",
          serialNo: "5001",
          dueDate: "2026-12-12",
          amount: tl(2_000),
          bankName: "Akbank",
          endorsements: [{ name: "Önceki Ciranta", date: "2026-11-01" }],
        },
      ],
    });
    treasury.transitionCheques({
      chequeIds: [entered.cheques[0]?.id as ChequeId],
      to: "endorsed",
      date: "2026-11-13",
      partyAccountId: supplier.id,
    });
    const current = treasury.currentSession(till.id);
    treasury.closeSession({
      sessionId: current?.id as never,
      date: "2026-11-12",
      counted: treasury.sessionSummary(current?.id as never).expected,
      breakdown: undefined,
    });
    expect(treasury.rebuildBalances()).toMatchObject({ fixed: [] });
    expect(party.ledger.rebuildBalances()).toMatchObject({ fixed: 0 });
    db.close();
  });

  test("migrates an empty database to the module's tables, once", () => {
    const db = new DatabaseSync(":memory:");
    migrateDataTables(db);
    migratePartySchema(db);
    expect(migrateTreasurySchema(db)).toEqual({ from: 0, to: 2 });
    expect(migrateTreasurySchema(db)).toEqual({ from: 2, to: 2 });
  });

  test("round trip of accounts, movements, cheques and shifts between two files through a sync package's apply and merge", () => {
    const a = open(":memory:", NOW);
    const b = open(":memory:", NOW + 500);
    const ada = a.party.contacts.save({ kind: "customer", name: "Ada" });
    const account = a.party.accounts.ensure(ada.id);
    const till = a.treasury.createAccount({
      kind: "cash",
      name: "Treasury",
      openingBalance: tl(100),
    });
    const bank = a.treasury.createAccount({ kind: "bank", name: "Banka" });
    const receipt = a.treasury.recordReceipt({
      accountId: till.id,
      amount: tl(40),
      date: "2026-11-12",
      partyAccountId: account.id,
    });
    a.treasury.transfer({
      fromAccountId: till.id,
      toAccountId: bank.id,
      amount: tl(30),
      date: "2026-11-12",
    });
    a.treasury.enterCheques({
      direction: "received",
      date: "2026-11-12",
      items: [
        {
          kind: "promissory_note",
          serialNo: "S1",
          dueDate: "2026-12-01",
          amount: k(500),
        },
      ],
    });
    a.treasury.openSession({ accountId: till.id, date: "2026-11-12" });

    // The package from A applied to B: the same rows; B rebuilds its derived balances.
    applyAll(a.db, b.db);
    expect(b.treasury.rebuildBalances().fixed).toHaveLength(2);
    expect(b.party.ledger.rebuildBalances().fixed).toBeGreaterThan(0);
    for (const table of synced)
      expect(rowsOf(b.db, table)).toEqual(rowsOf(a.db, table));
    expect(b.treasury.balances({})).toEqual(a.treasury.balances({}));
    expect(b.treasury.getAccount(till.id).balance).toBe(tl(110));

    // Both change the account: the name on A, the IBAN on B; a three-way merge keeps both.
    const base = rowsOf(a.db, TREASURY_TABLES.account).find(
      (row) => row.id === bank.id
    ) as Row;
    a.treasury.updateAccount(bank.id, 1, { name: "Ziraat" });
    b.treasury.updateAccount(bank.id, 1, {
      iban: "TR330006100519786457841326",
    });
    const pick = (db: DatabaseSync) =>
      rowsOf(db, TREASURY_TABLES.account).find(
        (row) => row.id === bank.id
      ) as Row;
    const merged = mergeRows({
      table: TREASURY_TABLES.account,
      base,
      local: { row: pick(b.db), node: "b" },
      incoming: { row: pick(a.db), node: "a" },
      mergedAt: new Date(NOW + 60_000).toISOString(),
    });
    expect(merged.outcome).toBe("merged");
    apply(a.db, TREASURY_TABLES.account, [merged.row]);
    apply(b.db, TREASURY_TABLES.account, [merged.row]);
    for (const { treasury } of [a, b])
      expect(treasury.getAccount(bank.id)).toMatchObject({
        name: "Ziraat",
        iban: "TR330006100519786457841326",
      });

    // A reversal on B travels back: the ledger rows agree but for the bond column.
    b.treasury.reverseMovement(receipt.id, { reason: "Yanlış" });
    const row = (db: DatabaseSync) =>
      rowsOf(db, TREASURY_TABLES.movement).find(
        (each) => each.id === receipt.id
      ) as Row;
    expect(
      compareLedgerRows(
        TREASURY_TABLES.movement,
        { row: row(a.db), node: "a" },
        { row: row(b.db), node: "b" }
      ).outcome
    ).toBe("links");
    applyAll(b.db, a.db);
    a.treasury.rebuildBalances([till.id]);
    a.party.ledger.rebuildBalances([account.id]);
    for (const table of synced)
      expect(rowsOf(a.db, table)).toEqual(rowsOf(b.db, table));
    expect(a.treasury.getAccount(till.id).balance).toBe(tl(70));
    expect(a.party.ledger.balance(account.id).balance).toBe(0);
  });
});
