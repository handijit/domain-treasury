import { mergeTexts } from "@handijitcom/app-kit";
import { defineDashboardTile, defineReport } from "@handijitcom/report";
import { readReport } from "@handijitcom/report/sqlite";
import { describe, expect, test } from "vitest";

import {
  cashDayReport,
  collectedTodayTile,
  TREASURY_TEXTS,
} from "../../lib/index";
import { setup, tl } from "../support/treasury";

const DAY = "2026-11-12";
const NEXT = "2026-11-13";

/** A day with a receipt, a kapora, one taken back at once and one refunded the next day. */
const world = () => {
  const opened = setup();
  const { service, ali } = opened;
  const till = service.accountFor({ method: "cash" });
  const pos = service.accountFor({ method: "card" });
  const pay = (
    amount: number,
    kind = "collection",
    accountId = till.id,
    method: "cash" | "card" | "payment_link" = "cash"
  ) =>
    service.recordMovement({
      accountId,
      kind,
      amount: tl(amount),
      date: DAY,
      method,
      partyAccountId: ali,
    });
  pay(100);
  pay(40, "down_payment");
  pay(60, "collection", pos.id, "card");
  pay(7, "collection", pos.id, "payment_link");
  service.takeBack(pay(1_000).id);
  const refunded = pay(30);
  const session = service.currentSession(till.id)!;
  service.closeSession({
    sessionId: session.id,
    date: DAY,
    counted: service.sessionSummary(session.id).expected,
  });
  return { ...opened, refunded };
};

const rowsOf = (
  db: ReturnType<typeof setup>["db"],
  definition: ReturnType<typeof cashDayReport>,
  request: Parameters<typeof readReport>[2]
) => {
  const reading = readReport(db, definition, request, { granted: ["money"] });
  return {
    total: reading.totals["amount"]?.value,
    rows: [...reading.pages()].flat().map((row) => row.values),
  };
};

describe("the day's money for @handijitcom/report", () => {
  test("the report: collections and down payments by day and method, a refund below zero", () => {
    const { db, service, refunded } = world();
    const definition = defineReport(
      cashDayReport({
        id: "billing.day",
        group: "billing",
        restricted: "money",
      })
    );
    expect(definition).toMatchObject({
      title: "Gün sonu kasa özeti",
      group: "billing",
      restricted: "money",
      defaultGrouping: "method",
    });
    const period = { period: { from: DAY, to: DAY } };
    const grouped = rowsOf(db, definition, { filters: period });
    expect(grouped.total).toBe(tl(237));
    expect(
      grouped.rows
        .map((row) => [row["method_label"], row["amount"], row["count"]])
        .sort((a, b) => Number(b[1]) - Number(a[1]))
    ).toEqual([
      [TREASURY_TEXTS.methods.cash, tl(170), 3],
      [TREASURY_TEXTS.methods.card, tl(60), 1],
      [TREASURY_TEXTS.methods.payment_link, tl(7), 1],
    ]);
    service.takeBack(refunded.id, { date: NEXT });
    const single = (day: string) =>
      rowsOf(db, definition, {
        filters: {
          period: { from: day, to: day },
          method: "cash",
          account: "ali",
        },
        grouping: null,
      });
    // The day it came in keeps it; the day it was given back shows it going out.
    expect(single(DAY).total).toBe(tl(170));
    expect(single(NEXT)).toMatchObject({
      total: tl(-30),
      rows: [{ kind_label: "İade", amount: tl(-30) }],
    });
  });

  test("the program's words, quotes and all; an unnamed kind keeps its id", () => {
    const { db } = world();
    const texts = mergeTexts(TREASURY_TEXTS, {
      methods: { cash: "Nakit 'elden'" },
    });
    const definition = cashDayReport({
      id: "x",
      partyLabel: "Danışan",
      texts: { ...texts, movementKinds: {} },
    });
    expect(definition.columns[4]?.label).toBe("Danışan");
    const { rows } = rowsOf(db, definition, { grouping: null, filters: {} });
    expect(rows).toContainEqual(
      expect.objectContaining({
        method_label: "Nakit 'elden'",
        kind_label: "down_payment",
      })
    );
  });

  test("a closed day's receipt given back on that very day falls with its refund", () => {
    const { db, service, refunded } = world();
    service.takeBack(refunded.id);
    const { rows, total } = rowsOf(db, cashDayReport({ id: "x" }), {
      grouping: null,
      filters: { period: { from: DAY, to: DAY }, method: "cash" },
    });
    expect(total).toBe(tl(140));
    expect(rows).toHaveLength(2);
  });

  test("the tile counts the kapora, less what was taken back that day", () => {
    const { db, service, refunded } = world();
    const tile = defineDashboardTile(
      collectedTodayTile({ id: "billing.collected", link: "cash-close" })
    );
    expect(tile).toMatchObject({
      title: "Bugünkü tahsilat",
      link: "cash-close",
    });
    const amountOf = (today: string): unknown => {
      const source = tile.source as Exclude<typeof tile.source, string>;
      const { sql, params = [] } = source({ today });
      return db.prepare(sql).get(...params)?.["amount"];
    };
    expect(amountOf(DAY)).toBe(tl(237));
    service.takeBack(refunded.id, { date: NEXT });
    expect(amountOf(DAY)).toBe(tl(237));
    expect(amountOf(NEXT)).toBe(tl(-30));
    expect(
      collectedTodayTile({ id: "y", title: "Kasa", restricted: "money" })
    ).toMatchObject({ title: "Kasa", restricted: "money" });
  });

  test("money paid out stands beside the receipts, and the net is what is left", () => {
    const { db, service, ali } = setup({
      extraMovementKinds: [
        { id: "salary", sign: "out", manual: true, internal: false },
      ],
    });
    const till = service.accountFor({ method: "cash" });
    const bank = service.accountFor({ method: "wire_transfer" });
    const write = (kind: string, amount: number) =>
      service.recordMovement({
        accountId: till.id,
        kind,
        amount: tl(amount),
        date: DAY,
        method: "cash",
        ...(["expense", "salary"].includes(kind)
          ? {}
          : { partyAccountId: ali }),
      });
    write("collection", 11_401.5);
    write("refund", 3_500);
    const expense = write("expense", 200);
    write("salary", 1_000);
    service.takeBack(write("payment", 50).id);
    // Money between own accounts is neither in nor out.
    service.transfer({
      fromAccountId: till.id,
      toAccountId: bank.id,
      amount: tl(5_000),
      date: DAY,
    });
    const session = service.currentSession(till.id)!;
    service.closeSession({
      sessionId: session.id,
      date: DAY,
      counted: service.sessionSummary(session.id).expected,
    });
    service.takeBack(expense.id, { date: NEXT });
    const report = cashDayReport({ id: "x" });
    const read = (day: string, grouping: string | null) => {
      const reading = readReport(db, report, {
        grouping,
        filters: { period: { from: day, to: day } },
      });
      const { totals } = reading;
      return {
        totals: ["amount", "paid_out", "net", "count"].map(
          (key) => totals[key]?.value
        ),
        rows: [...reading.pages()]
          .flat()
          .map(({ values }) => [
            values["kind_label"],
            values["amount"],
            values["paid_out"],
            values["net"],
          ]),
      };
    };
    expect(read(DAY, "method").totals).toEqual([
      tl(11_401.5),
      tl(4_700),
      tl(6_701.5),
      1,
    ]);
    const { rows } = read(DAY, null);
    expect(rows).toHaveLength(4);
    expect(rows).toEqual(
      expect.arrayContaining([
        ["Tahsilat", tl(11_401.5), null, tl(11_401.5)],
        ["İade", null, tl(3_500), tl(-3_500)],
        ["Gider", null, tl(200), tl(-200)],
        // The program's own kind, which the report has no word for.
        ["Tediye", null, tl(1_000), tl(-1_000)],
      ])
    );
    // Taken back a day later: that day less is paid out.
    expect(read(NEXT, null).rows).toEqual([
      [expect.any(String), null, tl(-200), tl(200)],
    ]);
  });

  test("a deposit and its return are neither", () => {
    const { rows } = (() => {
      const { db, service } = setup();
      const till = service.accountFor({ method: "cash" });
      db.prepare(
        `INSERT INTO treasury_movement (id, account_id, date, kind, amount, currency, rate,
           amount_base, search, created_at, updated_at)
         VALUES (?, ?, ?, 'deposit_refund', -5000, 'TRY', 1000000, -5000, '', ?, ?)`
      ).run(
        "d".repeat(36),
        till.id,
        DAY,
        `${DAY}T10:00:00.000Z`,
        `${DAY}T10:00:00.000Z`
      );
      return rowsOf(db, cashDayReport({ id: "x" }), {
        grouping: null,
        filters: { period: { from: DAY, to: DAY } },
      });
    })();
    expect(rows).toEqual([]);
  });

  test("the kinds a program adds are lines of their own", () => {
    const { db, service, ali } = setup({
      extraMovementKinds: [
        { id: "tip", sign: "in", manual: true, internal: false },
      ],
    });
    const till = service.accountFor({ method: "cash" });
    for (const [kind, amount] of [
      ["collection", 100],
      ["tip", 20],
      ["refund", 30],
    ] as const)
      service.recordMovement({
        accountId: till.id,
        kind,
        amount: tl(amount),
        date: DAY,
        method: "cash",
        ...(kind === "tip" ? { partyName: "Ali" } : { partyAccountId: ali }),
      });
    const { total, rows } = rowsOf(
      db,
      cashDayReport({
        id: "cash-day",
        kinds: [{ id: "tip", label: "Bahşiş" }, { id: "refund" }],
      }),
      { grouping: null, filters: { period: { from: DAY, to: DAY } } }
    );
    expect(total).toBe(tl(90));
    expect(rows.map((row) => row["kind_label"])).toEqual(
      expect.arrayContaining(["Tahsilat", "Bahşiş", "İade"])
    );
  });
});
