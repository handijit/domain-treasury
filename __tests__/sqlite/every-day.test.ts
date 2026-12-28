import type { DatabaseSync } from "node:sqlite";

import { runReport } from "@handijitcom/report/sqlite";
import { describe, expect, test } from "vitest";

import {
  cashDayReport,
  countedMovementSql,
  TREASURY_RECORD_TYPES,
} from "../../lib/index";
import type {
  AccountKind,
  CashFlowQuery,
  StatementQuery,
  TreasuryAccountId,
} from "../../lib/index";
import { cpuMs } from "../support/cpu";
import { setup, tl } from "../support/treasury";

// What is asked of every day of years: the statement of an account and the cash flow add the lines
// up in one reading. The queries they took the place of are kept here, and both must say the same.

/** The same numbers every run. */
const random = (seed: number) => {
  let state = seed;
  return (below: number): number => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) & 0x7fffffff;
    return Math.floor((state / 0x80000000) * below);
  };
};

type Line = {
  id: string;
  accountId: TreasuryAccountId;
  date: string;
  kind: string;
  amount: number;
  createdAt: string;
  groupId?: string;
  reversalOf?: string;
  refersTo?: string;
};

const dayOf = (at: number): string =>
  `2026-${String(1 + Math.floor(at / 28)).padStart(2, "0")}-${String(1 + (at % 28)).padStart(2, "0")}`;

/** Lines of every sort in a till, a bank and a safe: transfers, lines taken back, equal clocks. */
const world = (seed: number) => {
  const { db, service } = setup();
  const next = random(seed);
  const accounts = [
    service.accountFor({ method: "cash" }).id,
    service.accountFor({ method: "wire_transfer" }).id,
    service.accountFor({ method: "card" }).id,
  ];
  const insert = db.prepare(
    `INSERT INTO treasury_movement (id, account_id, date, kind, amount, currency, rate, amount_base,
       group_id, reversal_of, document_ref_type, document_ref_id, search, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'TRY', 1000000, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  let count = 0;
  const add = (line: Omit<Line, "id" | "createdAt">): Line => {
    count += 1;
    // Ids that do not follow the clock, and clocks that stand still.
    const id = `${String(next(1_000)).padStart(3, "0")}-${String(count).padStart(32, "0")}`;
    const createdAt = `2026-12-01T10:00:0${String(next(4))}.000Z`;
    insert.run(
      id,
      line.accountId,
      line.date,
      line.kind,
      line.amount,
      line.amount,
      line.groupId ?? null,
      line.reversalOf ?? null,
      line.refersTo === undefined ? null : TREASURY_RECORD_TYPES.movement,
      line.refersTo ?? null,
      next(3) === 0 ? "ali veli" : "ayse",
      createdAt,
      createdAt
    );
    if (line.reversalOf !== undefined)
      db.prepare(
        "UPDATE treasury_movement SET reversed_by = ? WHERE id = ?"
      ).run(id, line.reversalOf);
    return { ...line, id, createdAt };
  };
  const other = (id: TreasuryAccountId): TreasuryAccountId =>
    accounts[(accounts.indexOf(id) + 1 + next(2)) % 3] as TreasuryAccountId;
  for (let at = 0; at < 60; at += 1) {
    const accountId = accounts[next(3)] as TreasuryAccountId;
    const date = dayOf(next(80));
    const amount = next(5_000);
    const line = add({
      accountId,
      date,
      ...([
        { kind: "collection", amount },
        { kind: "expense", amount: -amount },
        { kind: "opening", amount },
        { kind: "transfer", amount: -amount, groupId: `g${String(at)}` },
      ][next(4)] as Pick<Line, "kind" | "amount" | "groupId">),
    });
    const later = next(2) === 0 ? date : dayOf(80 + next(4));
    const fate = next(9);
    if (line.kind === "transfer") {
      if (fate > 1)
        add({
          ...line,
          accountId: other(accountId),
          kind: "transfer",
          amount,
        });
    } else if (fate < 3)
      add({
        accountId,
        date: later,
        kind: line.kind,
        amount: -line.amount,
        reversalOf: line.id,
      });
    else if (fate < 5)
      add({
        accountId,
        date: later,
        kind: "refund",
        amount: -line.amount,
        refersTo: line.id,
      });
  }
  return { db, service, accounts };
};

/** The statement as it was read before: a running balance over every line, twice. */
const statementBefore = (db: DatabaseSync, query: StatementQuery) => {
  const from = query.from ?? "0000-01-01";
  const to = query.to ?? "9999-12-31";
  const sumOf = (where: string, ...params: string[]): number =>
    (
      db
        .prepare(
          `SELECT SUM(amount) AS total FROM treasury_movement WHERE account_id = ? AND ${where}`
        )
        .get(query.accountId, ...params) as { total: number | null }
    ).total ?? 0;
  const opening = sumOf("date < ?", from);
  const where = ["TRUE"];
  const params: string[] = [];
  if (query.kind != null) {
    where.push("kind = ?");
    params.push(query.kind);
  }
  if (query.search != null) {
    where.push("search LIKE ?");
    params.push(`%${query.search}%`);
  }
  const ranged = `WITH ranged AS (
      SELECT *, ? + SUM(amount) OVER (ORDER BY date, created_at, id ROWS UNBOUNDED PRECEDING)
        AS running, ${countedMovementSql()} AS counted
      FROM treasury_movement m WHERE account_id = ? AND date >= ? AND date <= ?
    )`;
  const range = [opening, query.accountId, from, to, ...params];
  const way = query.newestFirst === true ? "DESC" : "ASC";
  const summary = db
    .prepare(
      `${ranged} SELECT COUNT(*) AS total,
         COALESCE(SUM(CASE WHEN counted AND amount > 0 THEN amount ELSE 0 END), 0) AS totalIn,
         COALESCE(SUM(CASE WHEN counted AND amount < 0 THEN -amount ELSE 0 END), 0) AS totalOut
       FROM ranged WHERE ${where.join(" AND ")}`
    )
    .get(...range);
  return {
    ...summary,
    opening,
    closing: opening + sumOf("date >= ? AND date <= ?", from, to),
    rows: db
      .prepare(
        `${ranged} SELECT id, running AS balance FROM ranged WHERE ${where.join(" AND ")}
         ORDER BY date ${way}, created_at ${way}, id ${way} LIMIT ? OFFSET ?`
      )
      .all(...range, query.limit ?? 200, query.offset ?? 0)
      .map((row) => ({ ...row })),
  };
};

/** The lines of a cash flow as they were read before, one by one, with the day of each. */
const flowsBefore = (
  db: DatabaseSync,
  kinds: readonly AccountKind[],
  internal: readonly string[],
  from: string,
  to: string
) => {
  const marks = (values: readonly string[]): string =>
    values.map(() => "?").join(", ");
  return db
    .prepare(
      `SELECT m.date, m.amount_base AS amount FROM treasury_movement m
       JOIN treasury_account a ON a.id = m.account_id
       WHERE COALESCE(a.kind_detail, a.kind) IN (${marks(kinds)}) AND m.date >= ? AND m.date <= ?
         AND m.kind <> 'opening' AND ${countedMovementSql()}
         AND NOT (m.kind IN (${marks(internal)}) AND EXISTS (
           SELECT 1 FROM treasury_movement o JOIN treasury_account oa ON oa.id = o.account_id
           WHERE o.group_id = m.group_id AND o.id <> m.id
             AND COALESCE(oa.kind_detail, oa.kind) IN (${marks(kinds)})))`
    )
    .all(...kinds, from, to, ...internal, ...kinds) as {
    date: string;
    amount: number;
  }[];
};

const RANGES = [
  {},
  { from: "2026-01-20", to: "2026-02-20" },
  { from: "2026-02-10" },
  { to: "2026-02-10" },
  { from: "2027-01-01" },
] as const;

/** The random places compared: 1 to `count`. */
const seeds = (count: number): number[] =>
  Array.from({ length: count }, (_, at) => at + 1);

describe("every day at once", () => {
  // One test for each random place: a slow machine then stands still in none of them.
  test.each(seeds(12))(
    "a statement says what the running query said, over random lines, ranges, filters and pages (%i)",
    (seed) => {
      let compared = 0;
      const { db, service, accounts } = world(seed);
      for (const accountId of accounts)
        for (const range of RANGES)
          for (const newestFirst of [false, true])
            for (const asked of [
              {},
              { kind: "collection" },
              { search: "ali" },
              { kind: "refund", search: "ali" },
              { search: "yok" },
            ])
              for (const page of [
                {},
                { limit: 3 },
                { limit: 3, offset: 4 },
                { limit: 4, offset: 11 },
                { limit: 7, offset: 20 },
                { limit: 5, offset: 500 },
              ]) {
                const query = {
                  accountId,
                  ...range,
                  ...asked,
                  ...page,
                  newestFirst,
                } as StatementQuery;
                const { account, rows, ...sums } = service.statement(query);
                expect(account.id).toBe(accountId);
                expect({
                  ...sums,
                  rows: rows.map(({ balance, id }) => ({ id, balance })),
                }).toEqual(statementBefore(db, query));
                compared += 1;
              }
      expect(compared).toBe(3 * 5 * 2 * 5 * 6);
    }
  );

  test.each(seeds(25))(
    "a cash flow adds up what the lines read one by one add up to (%i)",
    (seed) => {
      const from = "2026-01-01";
      const to = "2026-04-28";
      const internal = ["transfer", "pos_settlement"];
      const { db, service } = world(seed);
      for (const accountKinds of [
        ["cash", "bank", "pos"],
        ["cash"],
        ["cash", "pos"],
      ] as const)
        for (const granularity of [
          "day",
          "week",
          "month",
        ] as const satisfies readonly CashFlowQuery["granularity"][]) {
          const { rows, totalIn, totalOut } = service.cashFlow({
            from,
            to,
            accountKinds,
            granularity,
          });
          const lines = flowsBefore(db, accountKinds, internal, from, to);
          const starts = rows.map((row) => row.period);
          const expected = rows.map((row, at) => {
            const own = lines.filter(
              ({ date }) =>
                (at === 0 || date >= row.period) &&
                date < (starts[at + 1] ?? "9999")
            );
            const add = (way: 1 | -1): number =>
              own.reduce(
                (sum, { amount }) => sum + Math.max(amount * way, 0),
                0
              );
            return { period: row.period, in: add(1), out: add(-1) };
          });
          expect(
            rows.map((row) => ({
              period: row.period,
              in: row.in,
              out: row.out,
            }))
          ).toEqual(expected);
          expect([totalIn, totalOut]).toEqual([
            expected.reduce((sum, row) => sum + row.in, 0),
            expected.reduce((sum, row) => sum + row.out, 0),
          ]);
        }
    }
  );

  /**
   * Two years of a busy place. Written in seconds, so it runs only when asked:
   * `VOLUME=1 npx vitest run __tests__/sqlite/every-day.test.ts`. The day report needs
   * `@handijitcom/report` 1.8.2.
   */
  test.runIf(process.env["VOLUME"] === "1")(
    "730.000 card payments of every day are answered in a second",
    { timeout: 170_000 },
    () => {
      const { db, service } = setup();
      const pos = service.accountFor({ method: "card" });
      const till = service.accountFor({ method: "cash" });
      service.recordReceipt({
        accountId: till.id,
        amount: tl(100),
        date: "2026-11-12",
        method: "cash",
      });
      db.exec("BEGIN");
      db.prepare(
        `WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 729999)
         INSERT INTO treasury_movement (id, account_id, date, kind, amount, currency, rate,
           amount_base, method, document_ref_type, document_ref_id, search, created_at, updated_at)
         SELECT printf('%036d', i), ?, date('2025-01-01', (i / 1000) || ' days'), 'collection',
           100 + i % 5000, 'TRY', 1000000, 100 + i % 5000, 'card', 'sale', printf('s%08d', i),
           CASE i % 50 WHEN 0 THEN 'ali veli' ELSE 'ayse' END,
           strftime('%Y-%m-%dT%H:%M:%S.000Z', '2025-01-01', (i * 86) || ' seconds'),
           '2026-12-31T00:00:00.000Z' FROM n`
      ).run(pos.id);
      db.exec("COMMIT");
      const year = { from: "2025-01-01", to: "2026-12-31" };
      const report = cashDayReport({ id: "day" });
      const accountId = pos.id;
      const asked: Record<string, () => unknown> = {
        statement: () => service.statement({ accountId }),
        "statement, newest first": () =>
          service.statement({ accountId, newestFirst: true }),
        "statement, last page": () =>
          service.statement({ accountId, offset: 729_900 }),
        "statement, the middle": () =>
          service.statement({ accountId, offset: 365_000 }),
        "statement, a word": () =>
          service.statement({ accountId, search: "ali" }),
        "cash flow by month": () => service.cashFlow(year),
        "cash flow by day": () =>
          service.cashFlow({ ...year, granularity: "day" }),
        "income and expense": () => service.incomeExpense(year),
        movements: () => service.movements(),
        balances: () => service.balances({ asOf: "2026-12-20" }),
        "day report": () => runReport(db, report, { grouping: "method" }),
      };
      const taken = Object.entries(asked).map(([name, ask]) => {
        const times = Array.from({ length: 3 }, () => {
          const start = cpuMs();
          ask();
          return cpuMs() - start;
        });
        return [name, Math.round(times.toSorted((a, b) => a - b)[1]!)] as const;
      });
      process.stderr.write(
        `every day: ${taken.map(([name, ms]) => `${name} ${String(ms)} ms`).join(", ")}\n`
      );
      expect(taken.filter(([, ms]) => ms > 1_000)).toEqual([]);
    }
  );
});
