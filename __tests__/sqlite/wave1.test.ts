import { DatabaseSync } from "node:sqlite";

import { migrateDataTables } from "@handijitcom/data/sqlite";
import { migratePartySchema } from "@handijitcom/domain-party/sqlite";
import { describe, expect, test } from "vitest";

import { fieldErrorsOf, TREASURY_TEXTS } from "../../lib/index";
import type { TreasuryAccountId, TreasuryError } from "../../lib/index";
import { migrateTreasurySchema } from "../../lib/sqlite";
import { renderReceipt } from "../support/print";
import { MISSING, rate, setup, tl } from "../support/treasury";

const errorOf = (work: () => unknown): TreasuryError => {
  try {
    work();
  } catch (error) {
    return error as TreasuryError;
  }
  throw new Error("expected a refusal");
};

const v = TREASURY_TEXTS.validation;

describe("the tables' checks", () => {
  test("a term deposit only on a bank, a lease only on a loan, an owner with its id", () => {
    const db = new DatabaseSync(":memory:");
    db.exec("PRAGMA foreign_keys = ON");
    migrateDataTables(db);
    migratePartySchema(db);
    migrateTreasurySchema(db);
    db.exec(`INSERT INTO treasury_account (id, version, created_at, updated_at, kind, name, currency)
      VALUES ('${MISSING}', 1, '2026-11-12T07:00:00.000Z', '2026-11-12T07:00:00.000Z', 'cash',
        'Kasa', 'TRY')`);
    expect(
      db
        .prepare("SELECT name, kind_detail, owner_type FROM treasury_account")
        .get()
    ).toEqual({ name: "Kasa", kind_detail: null, owner_type: null });
    expect(() =>
      db.exec(`UPDATE treasury_account SET kind_detail = 'term_deposit'`)
    ).toThrow(/CHECK/);
    expect(() =>
      db.exec(`UPDATE treasury_account SET owner_type = 'fleet.vehicle'`)
    ).toThrow(/CHECK/);
  });
});

describe("down payments, refunds and the new payment methods", () => {
  test("a kapora is a receipt on the tahsilat series, an iade a payment on the tediye series, both on the ledger", () => {
    const { service, ali, balanceOf, events } = setup();
    const till = service.createAccount({
      kind: "cash",
      name: "Treasury",
      openingBalance: tl(1_000),
    });
    const down = service.recordMovement({
      accountId: till.id,
      kind: "down_payment",
      amount: tl(250),
      date: "2026-11-12",
      method: "payment_link",
      partyAccountId: ali,
      sourceType: "servis.quote",
      sourceId: MISSING,
    });
    expect(down).toMatchObject({
      kind: "down_payment",
      number: "TH-2026-000001",
      amount: tl(250),
      method: "payment_link",
      partyName: "Ali Veli",
    });
    expect(balanceOf(ali)).toBe(tl(-250));
    expect(events.at(-1)).toMatchObject({
      type: "treasury.collection_recorded",
    });
    const refund = service.recordMovement({
      accountId: till.id,
      kind: "refund",
      amount: tl(100),
      date: "2026-11-12",
      method: "deduction",
      partyAccountId: ali,
    });
    expect(refund).toMatchObject({
      number: "TD-2026-000001",
      amount: tl(-100),
      method: "deduction",
    });
    expect(balanceOf(ali)).toBe(tl(-150));
    const offset = service.recordReceipt({
      accountId: till.id,
      amount: tl(10),
      date: "2026-11-12",
      method: "offset",
      partyAccountId: ali,
    });
    expect(offset.number).toBe("TH-2026-000002");
    expect(
      service.statement({ accountId: till.id }).rows.map((row) => row.method)
    ).toEqual([null, "payment_link", "deduction", "offset"]);
    expect(
      fieldErrorsOf(
        errorOf(() =>
          service.recordMovement({
            accountId: till.id,
            kind: "expense",
            amount: tl(1),
            date: "2026-11-12",
            method: "takas" as never,
          })
        ).fields
      )
    ).toEqual({ method: v.required });
    // Printed with their own titles.
    const company = { name: "Örnek Ltd." };
    const downData = service.receiptData(down.id);
    expect(downData).toMatchObject({
      kind: "collection",
      movementKind: "down_payment",
    });
    expect(renderReceipt(downData, company)).toContain("KAPORA MAKBUZU");
    const refundData = service.receiptData(refund.id);
    expect(renderReceipt(refundData, company)).toContain("İADE TEDİYE MAKBUZU");
    expect(renderReceipt(refundData, company, "receiptRoll")).toContain(
      "İADE TEDİYE MAKBUZU"
    );
    expect(renderReceipt(downData, company)).toContain("Ödeme bağlantısı");
  });

  test("a receipt shows its pre-printed number; a kind without a title of its own falls back", () => {
    const { service, ali } = setup();
    const till = service.createAccount({ kind: "cash", name: "Treasury" });
    const receipt = service.recordReceipt({
      accountId: till.id,
      amount: tl(10),
      date: "2026-11-12",
      partyAccountId: ali,
      printedSeries: "A",
      printedNo: 7,
      acceptSequenceWarning: true,
    });
    const data = service.receiptData(receipt.id);
    expect(data).toMatchObject({ printedSeries: "A", printedNo: 7 });
    expect(data.movementKind).toBeUndefined();
    const company = { name: "Örnek Ltd." };
    expect(renderReceipt(data, company)).toContain("A 7");
    expect(renderReceipt(data, company, "receiptRoll")).toMatch(
      /Matbu seri\/sıra<\/td><td style="overflow-wrap: anywhere">A 7/
    );
    expect(
      renderReceipt({ ...data, movementKind: "aidat" }, company)
    ).toContain("TAHSİLAT MAKBUZU");
    expect(
      renderReceipt(
        { ...data, kind: "payment", movementKind: null, printedNo: null },
        company
      )
    ).toContain("TEDİYE MAKBUZU");
  });

  test("with reasons required, a reversal needs one and names who took it back", () => {
    const { service } = setup({ requireReversalReason: true });
    const till = service.createAccount({
      kind: "cash",
      name: "Treasury",
      openingBalance: tl(100),
    });
    const expense = service.recordMovement({
      accountId: till.id,
      kind: "expense",
      amount: tl(10),
      date: "2026-11-12",
    });
    expect(
      fieldErrorsOf(errorOf(() => service.reverseMovement(expense.id)).fields)
    ).toEqual({ reason: v.reasonRequired });
    const [reversal] = service.reverseMovement(expense.id, {
      reason: " hata ",
    });
    expect(reversal).toMatchObject({ description: "hata", createdBy: "ayse" });
  });
});

describe("a till handed over at its close", () => {
  test("the count goes to the office after the close, with the difference line before it", () => {
    const { service, events } = setup();
    const van = service.createAccount({
      kind: "cash",
      name: "Araç 1",
      ownerType: "arac.vehicle",
      ownerId: MISSING,
    });
    const office = service.createAccount({ kind: "cash", name: "Ofis" });
    const session = service.openSession({
      accountId: van.id,
      date: "2026-11-12",
    });
    service.recordMovement({
      accountId: van.id,
      kind: "income",
      amount: tl(500),
      date: "2026-11-12",
      method: "payment_link",
    });
    service.recordMovement({
      accountId: van.id,
      kind: "income",
      amount: tl(100),
      date: "2026-11-12",
      method: "cash",
    });
    expect(
      service.sessionSummary(session.id).byMethod.map((row) => row.method)
    ).toEqual(["cash", "payment_link"]);
    const closed = service.closeSession({
      sessionId: session.id,
      date: "2026-11-12",
      counted: tl(590),
      note: "short",
      handover: { accountId: office.id },
    });
    expect(closed).toMatchObject({
      status: "closed",
      difference: tl(-10),
      handoverAccountId: office.id,
      handoverAmount: tl(590),
    });
    expect(service.getAccount(van.id).balance).toBe(0);
    expect(service.getAccount(office.id).balance).toBe(tl(590));
    const legs = service
      .statement({ accountId: office.id })
      .rows.filter((row) => row.groupId === closed.handoverGroupId);
    expect(legs).toMatchObject([
      { kind: "transfer", amount: tl(590), description: "Kasa teslimi" },
    ]);
    expect(events.at(-1)).toMatchObject({ type: "treasury.session_closed" });
    // The handover is the day's, outside the shift.
    expect(
      service.sessionSummary(session.id).byKind.map((row) => row.kind)
    ).toEqual(["income", "count_difference"]);
  });

  test("a part of the count may be handed over; the handover is checked", () => {
    const { service } = setup();
    const van = service.createAccount({ kind: "cash", name: "Araç" });
    const office = service.createAccount({ kind: "cash", name: "Ofis" });
    const dollars = service.createAccount({
      kind: "cash",
      name: "USD",
      currency: "USD",
    });
    const open = () =>
      service.openSession({ accountId: van.id, date: "2026-11-12" });
    const session = open();
    service.recordMovement({
      accountId: van.id,
      kind: "income",
      amount: tl(300),
      date: "2026-11-12",
    });
    const close = (handover: Record<string, unknown>, counted = tl(300)) =>
      service.closeSession({
        sessionId: session.id,
        date: "2026-11-12",
        counted,
        handover: handover as never,
      });
    expect(
      fieldErrorsOf(
        errorOf(() => close({ accountId: office.id, amount: tl(301) })).fields
      )
    ).toEqual({ "handover.amount": v.handoverTooLarge });
    expect(
      fieldErrorsOf(
        errorOf(() => close({ accountId: office.id, amount: 0 })).fields
      )
    ).toEqual({ "handover.amount": v.amountPositive });
    expect(errorOf(() => close({ accountId: van.id })).details["reason"]).toBe(
      "SAME_ACCOUNT"
    );
    expect(
      errorOf(() => close({ accountId: dollars.id })).details["reason"]
    ).toBe("CURRENCY_MISMATCH");
    expect(
      errorOf(() => close({ accountId: MISSING as TreasuryAccountId })).details[
        "reason"
      ]
    ).toBe("ACCOUNT_NOT_FOUND");
    const closed = close({
      accountId: office.id,
      amount: tl(200),
      description: " Merkeze ",
    });
    expect(closed.handoverAmount).toBe(tl(200));
    expect(service.getAccount(van.id).balance).toBe(tl(100));
    expect(service.statement({ accountId: office.id }).rows[0]).toMatchObject({
      description: "Merkeze",
    });
    // An empty till hands nothing over.
    const next = open();
    const empty = service.closeSession({
      sessionId: next.id,
      date: "2026-11-12",
      counted: tl(100),
      handover: null,
    });
    expect(empty.handoverAmount).toBeNull();
    const third = service.openSession({
      accountId: van.id,
      date: "2026-11-12",
      openingCount: 0 as never,
      note: "ofise verildi",
    });
    expect(
      service.closeSession({
        sessionId: third.id,
        date: "2026-11-12",
        counted: 0 as never,
        handover: { accountId: office.id },
      }).handoverAmount
    ).toBeNull();
  });
});

describe("the income and expense table and the day summary", () => {
  test("income and expense by category and month, in lira, refunds counting down and transfers left out", () => {
    const { service } = setup();
    const till = service.createAccount({
      kind: "cash",
      name: "Treasury",
      openingBalance: tl(10_000),
    });
    const bank = service.createAccount({ kind: "bank", name: "Banka" });
    const usd = service.createAccount({
      kind: "cash",
      name: "USD",
      currency: "USD",
    });
    const sales = service.createCategory({ kind: "income", name: "Satış" });
    const rent = service.createCategory({ kind: "expense", name: "Kira" });
    const office = service.createCategory({
      kind: "expense",
      name: "Ofis",
      parentId: rent.id,
    });
    const move = (
      kind: string,
      amount: number,
      date: string,
      categoryId?: string,
      accountId: TreasuryAccountId = till.id
    ) =>
      service.recordMovement({
        accountId,
        kind,
        amount: tl(amount),
        date,
        ...(categoryId === undefined
          ? {}
          : { categoryId: categoryId as never }),
        ...(accountId === usd.id ? { rate: rate(40) } : {}),
      });
    move("income", 1_000, "2026-10-05", sales.id);
    move("income", 10, "2026-11-01", sales.id, usd.id);
    move("expense", 300, "2026-10-10", rent.id);
    move("expense", 50, "2026-11-20", office.id);
    move("income", 70, "2026-11-21");
    move("expense", 20, "2026-12-01");
    // A refund of rent comes in under the expense category.
    service.recordMovement({
      accountId: till.id,
      kind: "adjustment",
      amount: tl(30),
      date: "2026-10-11",
      categoryId: rent.id,
    } as never);
    service.transfer({
      fromAccountId: till.id,
      toAccountId: bank.id,
      amount: tl(500),
      date: "2026-11-02",
    });
    const report = service.incomeExpense({
      from: "2026-10-01",
      to: "2026-12-31",
    });
    expect(report.months).toEqual(["2026-10", "2026-11", "2026-12"]);
    expect(
      report.rows.map((row) => [
        row.name,
        row.kind,
        row.depth,
        row.amounts,
        row.total,
      ])
    ).toEqual([
      ["Satış", "income", 0, [tl(1_000), tl(400), 0], tl(1_400)],
      ["Kategorisiz gelir", "income", 0, [0, tl(70), 0], tl(70)],
      ["Kira", "expense", 0, [tl(270), 0, 0], tl(270)],
      ["Ofis", "expense", 1, [0, tl(50), 0], tl(50)],
      ["Kategorisiz gider", "expense", 0, [0, 0, tl(20)], tl(20)],
    ]);
    expect(report).toMatchObject({
      income: [tl(1_000), tl(470), 0],
      expense: [tl(270), tl(50), tl(20)],
      net: [tl(730), tl(420), tl(-20)],
      totalIncome: tl(1_470),
      totalExpense: tl(340),
    });
    // A range inside one month, from its middle.
    expect(
      service.incomeExpense({ from: "2026-11-15", to: "2026-11-20" })
    ).toMatchObject({
      months: ["2026-11"],
      totalExpense: tl(50),
      totalIncome: 0,
    });
    expect(
      fieldErrorsOf(
        errorOf(() =>
          service.incomeExpense({ from: "2026-11-02", to: "2026-11-01" })
        ).fields
      )
    ).toEqual({ to: v.invalidDate });
    expect(
      fieldErrorsOf(
        errorOf(() => service.incomeExpense({ from: "x", to: "y" })).fields
      )
    ).toEqual({ from: v.invalidDate, to: v.invalidDate });
  });

  test("a day's money by account and method, with lira totals per method", () => {
    const { service } = setup();
    const till = service.createAccount({
      kind: "cash",
      name: "Treasury",
      openingBalance: tl(100),
      openingDate: "2026-11-01",
    });
    const usd = service.createAccount({
      kind: "cash",
      name: "Döviz",
      currency: "USD",
    });
    const move = (
      accountId: TreasuryAccountId,
      kind: string,
      amount: number,
      method: string | null,
      date = "2026-11-12"
    ) =>
      service.recordMovement({
        accountId,
        kind,
        amount: tl(amount),
        date,
        method: method as never,
        ...(accountId === usd.id ? { rate: rate(40) } : {}),
      });
    move(till.id, "income", 50, "cash");
    move(till.id, "expense", 20, "cash");
    move(till.id, "income", 30, "deduction");
    move(usd.id, "income", 10, "cash");
    move(till.id, "income", 5, null);
    move(till.id, "income", 99, "cash", "2026-11-13");
    const day = service.daySummary({ date: "2026-11-12" });
    expect(day.rows).toEqual([
      {
        accountId: usd.id,
        accountName: "Döviz",
        currency: "USD",
        method: "cash",
        in: tl(10),
        out: 0,
      },
      {
        accountId: till.id,
        accountName: "Treasury",
        currency: "TRY",
        method: null,
        in: tl(5),
        out: 0,
      },
      {
        accountId: till.id,
        accountName: "Treasury",
        currency: "TRY",
        method: "cash",
        in: tl(50),
        out: tl(20),
      },
      {
        accountId: till.id,
        accountName: "Treasury",
        currency: "TRY",
        method: "deduction",
        in: tl(30),
        out: 0,
      },
    ]);
    expect(day.byMethod).toEqual([
      { method: "cash", inBase: tl(450), outBase: tl(20) },
      { method: null, inBase: tl(5), outBase: 0 },
      { method: "deduction", inBase: tl(30), outBase: 0 },
    ]);
    expect(
      service.daySummary({ date: "2026-11-12", accountIds: [usd.id] }).rows
    ).toHaveLength(1);
    expect(
      fieldErrorsOf(errorOf(() => service.daySummary({ date: "x" })).fields)
    ).toEqual({ date: v.invalidDate });
  });
});
