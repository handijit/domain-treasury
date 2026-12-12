import { DatabaseSync } from "node:sqlite";

import { createDataContext, migrateDataTables } from "@handijitcom/data/sqlite";
import {
  createPartyStore,
  migratePartySchema,
} from "@handijitcom/domain-party/sqlite";
import { describe, expect, test } from "vitest";

import { TREASURY_API_METHODS } from "../../lib/index";
import type { TreasuryError } from "../../lib/index";
import { createTreasuryService, migrateTreasurySchema } from "../../lib/sqlite";
import { byKind, byMethod } from "../../lib/sqlite/order";
import { asTreasuryClient } from "../../lib/testing";
import { NOW, ppm, rate, setup, tl } from "../support/treasury";

const errorOf = (work: () => unknown): TreasuryError => {
  try {
    work();
  } catch (error) {
    return error as TreasuryError;
  }
  throw new Error("expected a refusal");
};

describe("the service's options", () => {
  test("the ledger may be given as itself, once the party store is made", () => {
    const db = new DatabaseSync(":memory:");
    migrateDataTables(db);
    migratePartySchema(db);
    migrateTreasurySchema(db);
    const data = createDataContext(db, { now: () => NOW });
    const party = createPartyStore(data);
    const service = createTreasuryService(data, { ledger: party.ledger });
    const ali = party.accounts.ensure(
      party.contacts.save({ kind: "customer", name: "Ali" }).id
    ).id;
    const till = service.createAccount({ kind: "cash", name: "Kasa" });
    service.recordReceipt({
      accountId: till.id,
      amount: tl(10),
      date: "2026-11-12",
      partyAccountId: ali,
    });
    expect(party.ledger.balance(ali).balance).toBe(-tl(10));
  });

  test("a sector's kind may say itself whether it is income or expense", () => {
    const { service } = setup({
      extraMovementKinds: [
        { id: "grant", sign: "in", manual: true, internal: false, pnl: false },
        { id: "fee_in", sign: "in", manual: true, internal: true, pnl: true },
        { id: "dues", sign: "in", manual: true, internal: false },
      ],
    });
    const till = service.createAccount({ kind: "cash", name: "Kasa" });
    service.recordMovement({
      accountId: till.id,
      kind: "grant",
      amount: tl(10),
      date: "2026-11-12",
    });
    service.recordMovement({
      accountId: till.id,
      kind: "fee_in",
      amount: tl(5),
      date: "2026-11-12",
    });
    service.recordMovement({
      accountId: till.id,
      kind: "dues",
      amount: tl(2),
      date: "2026-11-12",
    });
    expect(
      service.incomeExpense({ from: "2026-11-01", to: "2026-11-30" })
        .totalIncome
    ).toBe(tl(7));
  });
});

describe("edges of the rules", () => {
  test("accounts of one kind and name keep their order of making", () => {
    const { service } = setup();
    const a = service.createAccount({ kind: "cash", name: "Kasa" });
    const b = service.createAccount({ kind: "cash", name: "Kasa" });
    expect(service.listAccounts().map((each) => each.id)).toEqual(
      [a.id, b.id].sort()
    );
  });

  test("a dollar till paying a lira party values the posting at the till's rate", () => {
    const { service, ali, balanceOf } = setup();
    const usd = service.createAccount({
      kind: "cash",
      name: "Dolar",
      currency: "USD",
      allowNegative: true,
    });
    const paid = service.recordPayment({
      accountId: usd.id,
      amount: tl(10),
      date: "2026-11-12",
      partyAccountId: ali,
      rate: rate(41),
    });
    expect(balanceOf(ali)).toBe(tl(410));
    expect(paid.rateDate).toBeNull();
  });

  test("a lira till taking a dollar party's money keeps no rate day unless given", () => {
    const { service, account, party } = setup();
    const john = account("John", "customer", "USD");
    const till = service.createAccount({ kind: "cash", name: "Kasa" });
    const receipt = service.recordReceipt({
      accountId: till.id,
      amount: tl(410),
      date: "2026-11-12",
      partyAccountId: john,
      partyRate: rate(41),
    });
    expect(party.ledger.get(receipt.partyMovementId!)).toMatchObject({
      amount: tl(10),
      rateDate: null,
    });
  });

  test("an offset on the party without a reference names the deposit's receipt", () => {
    const { service, party, ali } = setup(
      { depositPartyKind: "deposit" },
      { partyKinds: ["deposit"] }
    );
    const till = service.createAccount({ kind: "cash", name: "Kasa" });
    const held = service.receiveDeposit({
      kind: "deposit",
      accountId: till.id,
      amount: tl(10),
      date: "2026-11-12",
      partyAccountId: ali,
    });
    service.offsetDeposit(held.deposit.id, {
      date: "2026-11-12",
      note: "mahsup",
    });
    const posted = party.ledger
      .movements({ accountId: ali })
      .rows.filter((row) => row.kind === "collection");
    expect(posted.map((row) => row.reference)).toEqual([
      service.getMovement(held.deposit.movementId).number,
    ]);
  });

  test("credit terms may be cleared field by field", () => {
    const { service } = setup();
    const loan = service.createAccount({ kind: "loan", name: "Kredi" });
    const first = service.saveCreditDetail(loan.id, {
      limit: tl(100),
      used: tl(10),
      interestRate: 250 as never,
      planId: "0193a3c4-7e21-7a3b-9c4d-000000000009",
    });
    const cleared = service.saveCreditDetail(
      loan.id,
      {
        limit: undefined,
        used: undefined,
        interestRate: undefined,
        renewalOn: undefined,
        planId: undefined,
      },
      first.version
    );
    expect(cleared).toMatchObject({
      limit: null,
      used: null,
      interestRate: null,
      renewalOn: null,
      planId: null,
    });
  });

  test("a deposit in dollars keeps no rate day unless given; its refund likewise", () => {
    const { service } = setup();
    const usd = service.createAccount({
      kind: "cash",
      name: "Dolar",
      currency: "USD",
    });
    const held = service.receiveDeposit({
      kind: "deposit",
      accountId: usd.id,
      amount: tl(10),
      date: "2026-11-12",
      rate: rate(41),
    });
    expect(held.deposit.rateDate).toBeNull();
    const back = service.refundDeposit(held.deposit.id, {
      date: "2026-11-12",
      rate: rate(42),
    });
    expect(back.deposit.status).toBe("closed");
    expect(
      service.getMovement(back.events.at(-1)!.movementId!).rateDate
    ).toBeNull();
  });

  test("an offset of a deposit off the party, with the option on, takes nothing back on it", () => {
    const { service } = setup(
      { depositPartyKind: "deposit" },
      { partyKinds: ["deposit"] }
    );
    const till = service.createAccount({ kind: "cash", name: "Kasa" });
    const held = service.receiveDeposit({
      kind: "deposit",
      accountId: till.id,
      amount: tl(10),
      date: "2026-11-12",
    });
    const offset = service.offsetDeposit(held.deposit.id, {
      date: "2026-11-12",
      note: "mahsup",
    });
    const back = service.reverseDepositEvent(offset.events.at(-1)!.id, {
      date: "2026-11-12",
    });
    expect(back.deposit.offset).toBe(0);
  });

  test("a deposit taken as a collection before the option keeps its collection", () => {
    const first = setup();
    const till = first.service.createAccount({ kind: "cash", name: "Kasa" });
    const held = first.service.receiveDeposit({
      kind: "deposit",
      accountId: till.id,
      amount: tl(10),
      date: "2026-11-12",
      partyAccountId: first.ali,
    });
    // The same file opened by a program with the option on.
    const later = createTreasuryService(first.data, {
      ledger: () => first.party.ledger,
      depositPartyKind: "deposit",
    });
    const offset = later.offsetDeposit(held.deposit.id, {
      date: "2026-11-12",
      note: "mahsup",
    });
    expect(offset.deposit.status).toBe("closed");
    expect(first.balanceOf(first.ali)).toBe(-tl(10));
  });

  test("a dollar POS pays out at its receipts' own rate; one without a commission rate expects none", () => {
    const { service } = setup();
    const bank = service.createAccount({
      kind: "bank",
      name: "Dolar",
      currency: "USD",
    });
    const pos = service.createAccount({
      kind: "pos",
      name: "POS",
      currency: "USD",
      settlementAccountId: bank.id,
    });
    const sale = service.recordMovement({
      accountId: pos.id,
      kind: "income",
      amount: tl(10),
      date: "2026-11-12",
      rate: rate(40),
      method: "card",
    });
    expect(service.posPending(pos.id)).toMatchObject([
      { movementId: sale.id, expectedCommission: 0 },
    ]);
    const paid = service.settlePos({
      posAccountId: pos.id,
      movementIds: [sale.id],
      date: "2026-11-13",
    });
    expect(paid).toMatchObject({ net: tl(10) });
    expect(service.getAccount(bank.id).balance).toBe(tl(10));
    expect(service.statement({ accountId: bank.id }).rows[0]).toMatchObject({
      rate: rate(40),
      amountBase: tl(400),
    });
  });

  test("a receipt book's edit may leave its account as it is", () => {
    const { service } = setup();
    const book = service.createReceiptBook({
      series: "A",
      firstNo: 1,
      lastNo: 50,
    });
    expect(
      service.updateReceiptBook(book.id, book.version, { note: "koçan" })
    ).toMatchObject({ note: "koçan", accountId: null });
  });

  test("a settlement is reversed today when no day is given", () => {
    const { service, setNow } = setup();
    const bank = service.createAccount({ kind: "bank", name: "Banka" });
    service.createIntermediaryContract({
      name: "Garanti",
      intermediaryKind: "bank",
      merchantNo: "1",
      commissionPpm: ppm(0),
      settlementRule: { days: 1 },
      validFrom: "2026-01-01",
      accountId: bank.id,
    });
    const { created } = service.generateExpected({
      sourceType: "commercialdocument.document",
      rows: [
        {
          sourceId: "0193a3c4-7e21-7a3b-9c4d-000000000001",
          date: "2026-11-12",
          gross: tl(10),
          merchantNo: "1",
        },
      ],
    });
    const settled = service.settleExpected({
      expectedIds: [created[0]!.id],
      amount: tl(10),
      date: "2026-11-13",
    });
    setNow(Date.parse("2026-11-14T07:00:00.000Z"));
    expect(
      service.reverseExpectedSettlement(settled.settlementId)[0]?.status
    ).toBe("late");
  });

  test("lists by method and kind follow the declared order", () => {
    expect(
      ["card", null, "cash"].sort((a, b) => byMethod(a as never, b as never))
    ).toEqual([null, "cash", "card"]);
    const order = byKind(["income", "expense"]);
    expect(["zeta", "expense", "alpha", "income"].sort(order)).toEqual([
      "income",
      "expense",
      "alpha",
      "zeta",
    ]);
    expect(order("alpha", "alpha")).toBe(0);
    expect(order("alpha", "zeta")).toBe(-1);
    expect(order("zeta", "alpha")).toBe(1);
  });
});

describe("the local client", () => {
  test("calls go through a clone; a refusal keeps its class; an expired program only reads", async () => {
    const { service } = setup();
    let readOnly = false;
    const client = asTreasuryClient(service, { readOnly: () => readOnly });
    const till = await client.createAccount({ kind: "cash", name: "Kasa" });
    expect((await client.getAccount(till.id)).name).toBe("Kasa");
    const refusal = await client
      .openSession({ accountId: till.id, date: "x" })
      .catch((error: unknown) => error);
    expect(refusal).toMatchObject({
      name: "TreasuryError",
      code: "INVALID",
      details: { reason: "INVALID_INPUT" },
    });
    readOnly = true;
    await expect(
      client.createAccount({ kind: "cash", name: "B" })
    ).rejects.toMatchObject({ code: "READ_ONLY" });
    expect(await asTreasuryClient(service).listAccounts()).toHaveLength(1);
    expect(TREASURY_API_METHODS).toContain("addEndorsement");
    expect(errorOf(() => service.getAccount("x" as never))).toBeDefined();
  });
});
