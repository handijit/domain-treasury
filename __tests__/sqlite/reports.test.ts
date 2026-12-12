import { describe, expect, test } from "vitest";

import { fieldErrorsOf, TREASURY_TEXTS } from "../../lib/index";
import type { TreasuryError } from "../../lib/index";
import { rate, setup, tl } from "../support/treasury";

const errorOf = (work: () => unknown): TreasuryError => {
  try {
    work();
  } catch (error) {
    return error as TreasuryError;
  }
  throw new Error("expected a refusal");
};

const v = TREASURY_TEXTS.validation;

describe("statements and balances", () => {
  test("a statement takes its period, its kind and words, with the balance before and after", () => {
    const { service, ali } = setup();
    const till = service.createAccount({
      kind: "cash",
      name: "Kasa",
      openingBalance: tl(100),
      openingDate: "2026-10-01",
    });
    service.recordReceipt({
      accountId: till.id,
      amount: tl(50),
      date: "2026-11-02",
      partyAccountId: ali,
      description: "Peşinat",
    });
    service.recordMovement({
      accountId: till.id,
      kind: "expense",
      amount: tl(20),
      date: "2026-11-03",
      description: "Kira",
    });
    service.recordMovement({
      accountId: till.id,
      kind: "income",
      amount: tl(5),
      date: "2026-12-01",
    });
    const november = service.statement({
      accountId: till.id,
      from: "2026-11-01",
      to: "2026-11-30",
    });
    expect(november).toMatchObject({
      opening: tl(100),
      closing: tl(130),
      totalIn: tl(50),
      totalOut: tl(20),
      total: 2,
    });
    expect(november.rows.map((row) => row.balance)).toEqual([tl(150), tl(130)]);
    expect(
      service
        .statement({ accountId: till.id, kind: "expense" })
        .rows.map((row) => row.description)
    ).toEqual(["Kira"]);
    expect(
      service.statement({ accountId: till.id, search: "peşin" }).rows
    ).toHaveLength(1);
    expect(
      fieldErrorsOf(
        errorOf(() =>
          service.statement({ accountId: till.id, from: "x", to: "2026-02-30" })
        ).fields
      )
    ).toEqual({ from: v.invalidDate, to: v.invalidDate });
  });

  test("balances on a past day, with retired accounts, valued at the rates given", () => {
    const { service } = setup();
    const till = service.createAccount({
      kind: "cash",
      name: "Kasa",
      openingBalance: tl(100),
      openingDate: "2026-10-01",
    });
    const usd = service.createAccount({
      kind: "bank",
      name: "Dolar",
      currency: "USD",
      openingBalance: tl(10),
      openingRate: rate(40),
      openingDate: "2026-10-01",
    });
    service.createAccount({
      kind: "bank",
      name: "Euro",
      currency: "EUR",
      openingBalance: tl(1),
      openingRate: rate(45),
    });
    const old = service.createAccount({ kind: "cash", name: "Eski" });
    service.setAccountActive(old.id, old.version, false);
    service.recordMovement({
      accountId: till.id,
      kind: "income",
      amount: tl(50),
      date: "2026-11-05",
    });
    const now = service.balances({ rates: { USD: rate(41) } });
    expect(
      now.rows.map((row) => [row.account.name, row.balance, row.balanceBase])
    ).toEqual([
      ["Kasa", tl(150), tl(150)],
      ["Dolar", tl(10), tl(410)],
      ["Euro", tl(1), null],
    ]);
    expect(now).toMatchObject({
      totalBase: tl(560),
      unvalued: ["EUR"],
      byCurrency: [
        { currency: "TRY", balance: tl(150) },
        { currency: "USD", balance: tl(10) },
        { currency: "EUR", balance: tl(1) },
      ],
    });
    const past = service.balances({
      asOf: "2026-10-31",
      includeInactive: true,
    });
    expect(past.rows.map((row) => [row.account.name, row.balance])).toEqual([
      ["Eski", 0],
      ["Kasa", tl(100)],
      ["Dolar", tl(10)],
      ["Euro", 0],
    ]);
    expect(past.unvalued).toEqual(["EUR", "USD"]);
    expect(
      fieldErrorsOf(errorOf(() => service.balances({ asOf: "x" })).fields)
    ).toEqual({ asOf: v.invalidDate });
    expect(usd.balance).toBe(tl(10));
  });

  test("a rebuild repairs a balance that drifted and writes the missing ones", () => {
    const { service, db } = setup();
    const till = service.createAccount({
      kind: "cash",
      name: "Kasa",
      openingBalance: tl(100),
    });
    const bank = service.createAccount({
      kind: "bank",
      name: "Banka",
      openingBalance: tl(10),
    });
    const empty = service.createAccount({ kind: "bank", name: "Boş" });
    expect(service.rebuildBalances()).toEqual({ checked: 3, fixed: [] });
    db.prepare(
      "UPDATE treasury_balance SET balance = 1 WHERE account_id = ?"
    ).run(till.id);
    db.prepare("DELETE FROM treasury_balance WHERE account_id = ?").run(
      bank.id
    );
    expect(service.rebuildBalances([till.id, bank.id, empty.id])).toEqual({
      checked: 3,
      fixed: [till.id, bank.id],
    });
    expect(service.getAccount(till.id).balance).toBe(tl(100));
    expect(service.getAccount(bank.id).balance).toBe(tl(10));
  });

  test("only a numbered receipt or payment prints", () => {
    const { service } = setup();
    const till = service.createAccount({ kind: "cash", name: "Kasa" });
    const income = service.recordMovement({
      accountId: till.id,
      kind: "income",
      amount: tl(1),
      date: "2026-11-12",
    });
    expect(
      errorOf(() => service.receiptData(income.id)).details["reason"]
    ).toBe("NO_RECEIPT");
  });
});

describe("cash flow, income and expense, usage", () => {
  test("the cash flow buckets money by week, leaves own transfers out and adds the cheques to come", () => {
    const { service, db } = setup();
    const till = service.createAccount({
      kind: "cash",
      name: "Kasa",
      openingBalance: tl(100),
      openingDate: "2026-11-02",
    });
    const bank = service.createAccount({ kind: "bank", name: "Banka" });
    const card = service.createAccount({ kind: "credit_card", name: "Kart" });
    service.recordMovement({
      accountId: till.id,
      kind: "income",
      amount: tl(40),
      date: "2026-11-03",
    });
    service.transfer({
      fromAccountId: till.id,
      toAccountId: bank.id,
      amount: tl(30),
      date: "2026-11-04",
    });
    // Paying the card from the till is money out of the flow's accounts.
    service.transfer({
      fromAccountId: till.id,
      toAccountId: card.id,
      amount: tl(10),
      date: "2026-11-10",
    });
    service.enterCheques({
      direction: "received",
      date: "2026-11-02",
      items: [
        // A Sunday: paid on Monday the 16th.
        {
          kind: "cheque",
          serialNo: "1",
          dueDate: "2026-11-15",
          amount: tl(200),
        },
        {
          kind: "cheque",
          serialNo: "2",
          dueDate: "2027-01-15",
          amount: tl(999),
        },
      ],
    });
    service.enterCheques({
      direction: "issued",
      date: "2026-11-02",
      items: [
        {
          kind: "cheque",
          serialNo: "3",
          dueDate: "2026-11-11",
          amount: tl(25),
        },
      ],
    });
    const weeks = service.cashFlow({
      from: "2026-11-02",
      to: "2026-11-22",
      granularity: "week",
    });
    expect(weeks).toMatchObject({
      opening: tl(100),
      totalIn: tl(40),
      totalOut: tl(10),
      projectedIn: tl(200),
      projectedOut: tl(25),
    });
    expect(
      weeks.rows.map((row) => [
        row.period,
        row.in,
        row.out,
        row.projectedIn,
        row.projectedOut,
        row.closing,
      ])
    ).toEqual([
      ["2026-11-02", tl(40), 0, 0, 0, tl(140)],
      ["2026-11-09", 0, tl(10), 0, tl(25), tl(105)],
      ["2026-11-16", 0, 0, tl(200), 0, tl(305)],
    ]);
    const plain = service.cashFlow({
      from: "2026-11-01",
      to: "2026-11-30",
      includeProjected: false,
      accountKinds: ["cash"],
    });
    expect(plain.rows).toHaveLength(1);
    expect(plain).toMatchObject({
      opening: tl(100),
      totalIn: tl(40),
      totalOut: tl(40),
      projectedIn: 0,
    });
    expect(
      service.cashFlow({
        from: "2026-11-12",
        to: "2026-11-13",
        granularity: "day",
      }).rows
    ).toHaveLength(2);
    expect(
      fieldErrorsOf(
        errorOf(() => service.cashFlow({ from: "x", to: "y" })).fields
      )
    ).toEqual({
      from: v.invalidDate,
      to: v.invalidDate,
    });
    expect(
      fieldErrorsOf(
        errorOf(() =>
          service.cashFlow({ from: "2026-11-02", to: "2026-11-01" })
        ).fields
      )
    ).toEqual({ to: v.invalidDate });
    // The last supported days end the buckets instead of running past them.
    expect(
      service.cashFlow({
        from: "9999-12-20",
        to: "9999-12-31",
        granularity: "week",
      }).rows
    ).toHaveLength(2);
    expect(
      service.cashFlow({ from: "9999-12-01", to: "9999-12-31" }).rows
    ).toHaveLength(1);
    expect(db).toBeDefined();
  });

  test("income and expense by category and month, a reversal taking its line back", () => {
    const { service } = setup();
    const till = service.createAccount({
      kind: "cash",
      name: "Kasa",
      openingBalance: tl(1_000),
    });
    const sales = service.createCategory({ kind: "income", name: "Satış" });
    const rent = service.createCategory({ kind: "expense", name: "Kira" });
    service.recordMovement({
      accountId: till.id,
      kind: "income",
      amount: tl(300),
      date: "2026-11-05",
      categoryId: sales.id,
    });
    // Money back to a customer on the income category counts the income down.
    service.recordMovement({
      accountId: till.id,
      kind: "adjustment",
      amount: tl(-50),
      date: "2026-11-06",
      categoryId: sales.id,
    });
    service.recordMovement({
      accountId: till.id,
      kind: "expense",
      amount: tl(100),
      date: "2026-12-01",
      categoryId: rent.id,
    });
    const spent = service.recordMovement({
      accountId: till.id,
      kind: "expense",
      amount: tl(40),
      date: "2026-12-02",
    });
    service.reverseMovement(spent.id, { date: "2026-12-03" });
    service.recordMovement({
      accountId: till.id,
      kind: "bank_charge",
      amount: tl(7),
      date: "2026-12-04",
    });
    const report = service.incomeExpense({
      from: "2026-11-01",
      to: "2026-12-31",
    });
    expect(report.months).toEqual(["2026-11", "2026-12"]);
    expect(
      report.rows.map((row) => [row.name, row.kind, row.amounts, row.total])
    ).toEqual([
      ["Satış", "income", [tl(250), 0], tl(250)],
      ["Kira", "expense", [0, tl(100)], tl(100)],
      [TREASURY_TEXTS.uncategorized.expense, "expense", [0, tl(7)], tl(7)],
    ]);
    expect(report).toMatchObject({
      income: [tl(250), 0],
      expense: [0, tl(107)],
      net: [tl(250), tl(-107)],
      totalIncome: tl(250),
      totalExpense: tl(107),
    });
    expect(
      fieldErrorsOf(
        errorOf(() =>
          service.incomeExpense({ from: "2026-12-01", to: "2026-11-01" })
        ).fields
      )
    ).toEqual({ to: v.invalidDate });
    expect(
      fieldErrorsOf(
        errorOf(() => service.incomeExpense({ from: "x", to: "x" })).fields
      )
    ).toEqual({
      from: v.invalidDate,
      to: v.invalidDate,
    });
  });

  test("the usage counts accounts, banks, cheques and this month's movements and card receipts", () => {
    const { service } = setup();
    const bank = service.createAccount({ kind: "bank", name: "Banka" });
    service.createAccount({ kind: "term_deposit", name: "Vadeli" });
    const pos = service.createAccount({
      kind: "pos",
      name: "POS",
      settlementAccountId: bank.id,
    });
    service.recordMovement({
      accountId: pos.id,
      kind: "income",
      amount: tl(10),
      date: "2026-11-12",
      method: "card",
    });
    service.recordMovement({
      accountId: bank.id,
      kind: "income",
      amount: tl(10),
      date: "2026-10-31",
    });
    service.enterCheques({
      direction: "received",
      date: "2026-11-12",
      items: [
        { kind: "cheque", serialNo: "1", dueDate: "2026-12-01", amount: tl(1) },
      ],
    });
    expect(service.usage()).toEqual({
      accounts: 3,
      bankAccounts: 1,
      cheques: 1,
      movementsThisMonth: 1,
      posReceiptsThisMonth: 1,
    });
    expect(service.usage("2026-10-31T12:00:00.000Z")).toMatchObject({
      movementsThisMonth: 1,
      posReceiptsThisMonth: 0,
    });
  });

  test("a day summary is checked and may take some accounts only", () => {
    const { service } = setup();
    const till = service.createAccount({ kind: "cash", name: "Kasa" });
    const bank = service.createAccount({ kind: "bank", name: "Banka" });
    service.recordMovement({
      accountId: till.id,
      kind: "income",
      amount: tl(10),
      date: "2026-11-12",
      method: "cash",
    });
    service.recordMovement({
      accountId: bank.id,
      kind: "income",
      amount: tl(20),
      date: "2026-11-12",
      method: "wire_transfer",
    });
    expect(
      service
        .daySummary({ date: "2026-11-12", accountIds: [bank.id] })
        .rows.map((row) => row.accountName)
    ).toEqual(["Banka"]);
    expect(
      service
        .daySummary({ date: "2026-11-12" })
        .byMethod.map((row) => row.method)
    ).toEqual(["wire_transfer", "cash"]);
    expect(
      fieldErrorsOf(errorOf(() => service.daySummary({ date: "x" })).fields)
    ).toEqual({ date: v.invalidDate });
  });
});
