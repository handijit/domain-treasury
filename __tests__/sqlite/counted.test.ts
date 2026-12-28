import { readReport } from "@handijitcom/report/sqlite";
import { describe, expect, test } from "vitest";

import { cashDayReport, countedMovementSql } from "../../lib/index";
import type { DepositEventId, MovementId } from "../../lib/index";
import { setup, tl } from "../support/treasury";

// One rule for every total: money taken back on a later day is seen on both days, and only a pair of
// one day falls.

const DAY = "2026-11-12";
const NEXT = "2026-11-13";
const TIP = { id: "tip", sign: "in", manual: true, internal: false } as const;

const world = () => {
  const opened = setup({ extraMovementKinds: [TIP] });
  const { service, db, setNow } = opened;
  const till = service.accountFor({ method: "cash" });
  const bank = service.accountFor({ method: "wire_transfer" });
  const flowOf = (day: string) => {
    const { totalIn, totalOut } = service.cashFlow({
      from: day,
      to: day,
      granularity: "day",
      includeProjected: false,
    });
    return [totalIn, totalOut];
  };
  const reportOf = (day: string) => {
    const reading = readReport(
      db,
      cashDayReport({ id: "day", kinds: [{ id: "tip", label: "Bahşiş" }] }),
      { grouping: null, filters: { period: { from: day, to: day } } }
    );
    return [...reading.pages()]
      .flat()
      .map(({ values }) => [values["kind_label"], values["net"]]);
  };
  const closeTill = (date: string): void => {
    const session = service.currentSession(till.id)!;
    service.closeSession({
      sessionId: session.id,
      date,
      counted: service.sessionSummary(session.id).expected,
    });
  };
  /** The clock at ten in the morning of the day. */
  const goTo = (day: string): void =>
    setNow(Date.parse(`${day}T07:00:00.000Z`));
  return { ...opened, till, bank, flowOf, reportOf, closeTill, goTo };
};

describe("what was taken back", () => {
  test("on a later day it stays on its own day and goes out on that one", () => {
    const { service, till, bank, ali, flowOf, reportOf, goTo } = world();
    const receipt = service.recordReceipt({
      accountId: till.id,
      amount: tl(100),
      date: DAY,
      method: "cash",
      partyAccountId: ali,
    });
    const expense = service.recordMovement({
      accountId: till.id,
      kind: "expense",
      amount: tl(30),
      date: DAY,
      method: "cash",
    });
    const tip = service.recordMovement({
      accountId: till.id,
      kind: "tip",
      amount: tl(5),
      date: DAY,
      method: "cash",
    });
    const [out] = service.transfer({
      fromAccountId: till.id,
      toAccountId: bank.id,
      amount: tl(20),
      date: DAY,
    });
    goTo(NEXT);
    for (const { id } of [expense, out!, tip, receipt])
      service.reverseMovement(id);
    expect(flowOf(DAY)).toEqual([tl(105), tl(30)]);
    expect(flowOf(NEXT)).toEqual([tl(30), tl(105)]);
    expect(reportOf(DAY).sort()).toEqual([
      ["Bahşiş", tl(5)],
      ["Gider", tl(-30)],
      ["Tahsilat", tl(100)],
    ]);
    expect(reportOf(NEXT).sort()).toEqual([
      ["Bahşiş", tl(-5)],
      ["Gider", tl(30)],
      ["Tahsilat", tl(-100)],
    ]);
    const statement = service.statement({
      accountId: bank.id,
      from: DAY,
      to: DAY,
    });
    expect(statement).toMatchObject({ totalIn: tl(20), closing: tl(20) });
  });

  test("on its own day the pair falls from every total, and the statement still lists both", () => {
    const { service, till, flowOf, reportOf, ali } = world();
    const { id } = service.recordReceipt({
      accountId: till.id,
      amount: tl(100),
      date: DAY,
      method: "cash",
      partyAccountId: ali,
    });
    service.reverseMovement(id);
    expect(flowOf(DAY)).toEqual([0, 0]);
    expect(reportOf(DAY)).toEqual([]);
    expect(service.daySummary({ date: DAY }).rows).toEqual([]);
    expect(
      service.sessionSummary(service.currentSession(till.id)!.id)
    ).toMatchObject({ totalIn: 0, totalOut: 0, movementCount: 0, byKind: [] });
    expect(service.statement({ accountId: till.id })).toMatchObject({
      totalIn: 0,
      totalOut: 0,
      total: 2,
    });
  });

  test("a refund in the day's second shift stays in it, and falls from the day", () => {
    const { service, till, ali, closeTill, flowOf } = world();
    const { id } = service.recordReceipt({
      accountId: till.id,
      amount: tl(100),
      date: DAY,
      method: "cash",
      partyAccountId: ali,
    });
    closeTill(DAY);
    service.takeBack(id);
    const second = service.sessionSummary(service.currentSession(till.id)!.id);
    expect(second).toMatchObject({ totalOut: tl(100), expected: 0 });
    expect(flowOf(DAY)).toEqual([0, 0]);
  });

  test("a receipt given back from the bank keeps both lines: each account has its own", () => {
    const { service, till, bank, ali, flowOf } = world();
    const { id } = service.recordReceipt({
      accountId: till.id,
      amount: tl(100),
      date: DAY,
      method: "cash",
      partyAccountId: ali,
    });
    service.takeBack(id, { accountId: bank.id });
    expect(flowOf(DAY)).toEqual([tl(100), tl(100)]);
  });

  test("a correction is of the kind it corrects: a tip's leaves the tips, an expense's the expenses, a deposit's earns nothing", () => {
    const { service, till, ali, closeTill, goTo, reportOf } = world();
    const spent = service.recordMovement({
      accountId: till.id,
      kind: "tip",
      amount: tl(8),
      date: DAY,
      method: "cash",
    });
    const { events } = service.receiveDeposit({
      kind: "deposit",
      accountId: till.id,
      amount: tl(50),
      date: DAY,
      method: "cash",
      partyAccountId: ali,
    });
    const expense = service.recordMovement({
      accountId: till.id,
      kind: "expense",
      amount: tl(3),
      date: DAY,
      method: "cash",
    });
    closeTill(DAY);
    goTo(NEXT);
    service.takeBack(spent.id);
    service.takeBack(expense.id);
    service.reverseDepositEvent(events[0]!.id);
    // The expense's correction is money paid out that came back: net above zero.
    expect(reportOf(NEXT).sort()).toEqual(
      [
        ["Düzeltme", tl(-8)],
        ["Düzeltme", tl(3)],
      ].sort()
    );
    expect(service.incomeExpense({ from: NEXT, to: NEXT })).toMatchObject({
      totalIncome: tl(-8),
      totalExpense: tl(-3),
    });
  });
});

/** The rule in its plain words, asked of every line: what the package's faster text must equal. */
const plainRule = (within: "account" | "session"): string => {
  const link = (row: string): string =>
    `(${row}.document_ref_type = 'treasury.movement' AND ${row}.kind IN ('refund', 'adjustment'))`;
  return `NOT EXISTS (SELECT 1 FROM treasury_movement twin
    WHERE (twin.id = m.reversed_by OR twin.id = m.reversal_of
        OR (${link("m")} AND m.reversal_of IS NULL AND twin.id = m.document_ref_id)
        OR (${link("twin")} AND twin.document_ref_id = m.id))
      AND twin.account_id = m.account_id AND twin.date = m.date
      AND twin.amount = -m.amount AND twin.amount_base = -m.amount_base
      ${within === "session" ? "AND twin.session_id IS m.session_id" : ""})`;
};

test("the counted lines are found by their indexes, never by reading the table for each", () => {
  const { db } = world();
  for (const within of ["account", "session"] as const) {
    const plan = db
      .prepare(
        `EXPLAIN QUERY PLAN SELECT m.id FROM treasury_movement m
         WHERE m.account_id = ? AND ${countedMovementSql("m", within)}`
      )
      .all("a")
      .map((row) => String((row as { detail: string }).detail));
    expect(plan.filter((step) => /^SCAN/u.test(step))).toEqual([]);
    expect(plan.filter((step) => /^SEARCH twin/u.test(step))).toEqual([
      expect.stringContaining("(id=?)"),
      expect.stringContaining("treasury_movement_document_idx"),
    ]);
  }
  // An ordinary line is counted before its twin is looked for.
  expect(countedMovementSql("m")).toMatch(
    /^\(\(m\.reversed_by IS NULL AND m\.reversal_of IS NULL AND m\.document_ref_id IS NULL\s+OR NOT EXISTS/u
  );
});

/** Numbers that come out the same in every run (mulberry32). */
const randomOf = (seed: number) => {
  let state = seed;
  return (below: number): number => {
    state = (state + 0x6d_2b_79_f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) % below;
  };
};

test.each([1, 2, 3, 4])(
  "whatever is written and taken back, each account's counted lines add up to its balance every day (%i)",
  (seed) => {
    const { service, db, till, bank, ali, closeTill, goTo } = world();
    const random = randomOf(seed);
    const accounts = [till, bank];
    const written: MovementId[] = [];
    const deposits: DepositEventId[] = [];
    const days = Array.from({ length: 8 }, (_, at) => `2026-11-${12 + at}`);
    let takenBack = 0;
    for (const date of days) {
      goTo(date);
      service.accountFor({ method: "cash" });
      for (let step = 0; step < 12; step += 1) {
        const account = accounts[random(2)]!;
        const method = account === till ? "cash" : "wire_transfer";
        const amount = tl(1 + random(90));
        const act = random(8);
        const kind = ["collection", "down_payment", "expense", "tip"][act];
        if (kind !== undefined) {
          // The till never goes below zero: only the bank spends.
          const from = kind === "expense" ? bank : account;
          written.push(
            service.recordMovement({
              accountId: from.id,
              kind,
              amount,
              date,
              method: from === till ? "cash" : method,
              ...(act < 2 ? { partyAccountId: ali } : {}),
            }).id
          );
        } else if (act === 4) {
          written.push(
            service.transfer({
              fromAccountId: bank.id,
              toAccountId: till.id,
              amount,
              date,
            })[0]!.id
          );
        } else if (act === 5) {
          deposits.push(
            service.receiveDeposit({
              kind: "deposit",
              accountId: account.id,
              amount,
              date,
              method,
              partyAccountId: ali,
            }).events[0]!.id
          );
        } else {
          // Taken back when it can be: twice, or without the cash, it is refused.
          try {
            if (act === 6 && deposits.length > 0)
              service.reverseDepositEvent(deposits[random(deposits.length)]!);
            else
              service.takeBack(written[random(written.length)]!, {
                ...(random(4) === 0 ? { accountId: bank.id } : {}),
              });
            takenBack += 1;
          } catch (error) {
            expect(error).toHaveProperty("code");
          }
        }
        if (random(10) === 0) {
          closeTill(date);
          service.openSession({ accountId: till.id, date });
        }
      }
      closeTill(date);
    }
    expect(takenBack).toBeGreaterThan(8);

    for (const within of ["account", "session"] as const) {
      const ids = (rule: string) =>
        db
          .prepare(
            `SELECT m.id AS id FROM treasury_movement m WHERE ${rule} ORDER BY m.id`
          )
          .all();
      const plain = ids(plainRule(within));
      expect(plain.length).toBeGreaterThan(0);
      expect(plain.length).toBeLessThan(ids("1 = 1").length);
      expect(ids(countedMovementSql("m", within))).toEqual(plain);
    }

    const counted = db.prepare(
      `SELECT COALESCE(SUM(m.amount), 0) AS net,
         COALESCE(SUM(MAX(m.amount, 0)), 0) AS came, COALESCE(SUM(MAX(-m.amount, 0)), 0) AS went
       FROM treasury_movement m WHERE m.account_id = ? AND m.date = ? AND ${countedMovementSql()}`
    );
    const running = new Map(accounts.map(({ id }) => [id, 0]));
    for (const day of days) {
      const { rows } = service.balances({ asOf: day });
      const summary = service.daySummary({ date: day });
      let flow = 0;
      for (const { id } of accounts) {
        const { net, came, went } = counted.get(id, day) as {
          net: number;
          came: number;
          went: number;
        };
        const balance = running.get(id)! + net;
        running.set(id, balance);
        flow += net;
        expect(rows.find(({ account }) => account.id === id)?.balance).toBe(
          balance
        );
        expect(
          service.statement({ accountId: id, from: day, to: day })
        ).toMatchObject({ closing: balance, totalIn: came, totalOut: went });
        const lines = summary.rows.filter(({ accountId }) => accountId === id);
        expect(lines.reduce((sum, line) => sum + line.in, 0)).toBe(came);
        expect(lines.reduce((sum, line) => sum + line.out, 0)).toBe(went);
      }
      const { rows: flows } = service.cashFlow({
        from: day,
        to: day,
        granularity: "day",
        includeProjected: false,
      });
      expect(flows[0]?.net).toBe(flow);
    }
  }
);
