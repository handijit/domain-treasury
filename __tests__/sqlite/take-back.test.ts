import { describe, expect, test } from "vitest";

import type { MovementListRow, TreasuryAccountId } from "../../lib/index";
import { reasonOf } from "../support/refusals";
import { ppm, rate, setup, tl } from "../support/treasury";

const DAY = "2026-11-12";
const NEXT = Date.parse("2026-11-13T07:00:00.000Z");

type World = ReturnType<typeof setup>;

const withTill = (options: Parameters<typeof setup>[0] = {}) => {
  const world = setup(options);
  const till = world.service.createAccount({
    kind: "cash",
    name: "Kasa",
    openingBalance: tl(1_000),
  });
  world.service.openSession({ accountId: till.id, date: DAY });
  return { ...world, till };
};

const closeDay = ({ service }: World, accountId: TreasuryAccountId): void => {
  const session = service.currentSession(accountId)!;
  service.closeSession({
    sessionId: session.id,
    date: DAY,
    counted: service.sessionSummary(session.id).expected,
  });
};

const listed = ({ service }: World, id: string): MovementListRow =>
  service.movements().rows.find((row) => row.id === id)!;

describe("taking a movement back", () => {
  test("on its open day: the counter-line, and the party owes again", () => {
    const world = withTill();
    const { service, ali, till, balanceOf } = world;
    const receipt = service.recordReceipt({
      accountId: till.id,
      amount: tl(100),
      date: DAY,
      partyAccountId: ali,
      method: "cash",
    });
    expect(listed(world, receipt.id)).toMatchObject({
      accountName: "Kasa",
      accountKind: "cash",
      takenBackBy: null,
      undo: "reversal",
    });
    const [line] = service.takeBack(receipt.id, { reason: "yanlış kişi" });
    expect(line).toMatchObject({
      kind: "collection",
      amount: tl(-100),
      reversalOf: receipt.id,
      description: "yanlış kişi",
    });
    expect(balanceOf(ali)).toBe(0);
    expect(listed(world, receipt.id).undo).toBeNull();
    expect(listed(world, line!.id).undo).toBeNull();
    expect(service.receiptData(receipt.id).takenBack).toEqual({
      how: "reversal",
      date: DAY,
      number: null,
    });
    expect(reasonOf(() => service.takeBack(receipt.id))).toBe(
      "ALREADY_REVERSED"
    );
    expect(reasonOf(() => service.takeBack(line!.id))).toBe("NOT_REVERSIBLE");
  });

  test("of a closed day: a numbered refund in today's opened till; the paid debt is open again", () => {
    const world = withTill();
    const { service, party, ali, till, balanceOf, events } = world;
    const debt = party.ledger.post({
      accountId: ali,
      date: DAY,
      kind: "charge",
      side: "debit",
      amount: tl(100),
      sourceType: "test.sale",
      sourceId: "0193a3c4-7e21-7a3b-9c4d-000000000009",
      reference: "S-1",
    });
    const receipt = service.recordReceipt({
      accountId: till.id,
      amount: tl(100),
      date: DAY,
      partyAccountId: ali,
      method: "cash",
      sourceType: "test.sale",
      sourceId: "0193a3c4-7e21-7a3b-9c4d-000000000009",
    });
    party.ledger.allocate(debt.id, receipt.partyMovementId!);
    expect(party.ledger.get(debt.id)?.openAmount).toBe(0);
    closeDay(world, till.id);
    world.setNow(NEXT);
    expect(listed(world, receipt.id).undo).toBe("refund");
    expect(reasonOf(() => service.reverseMovement(receipt.id))).toBe(
      "SESSION_CLOSED"
    );
    const [refund] = service.takeBack(receipt.id, { reason: "ürün iade" });
    expect(refund).toMatchObject({
      kind: "refund",
      number: "TD-2026-000001",
      date: "2026-11-13",
      amount: tl(-100),
      method: "cash",
      documentRef: receipt.number,
      documentRefType: "treasury.movement",
      documentRefId: receipt.id,
      sourceType: "test.sale",
      reversalOf: null,
    });
    // The closed day is untouched, today's is open and counts the refund.
    const session = service.currentSession(till.id)!;
    expect(refund!.sessionId).toBe(session.id);
    expect(service.sessionSummary(session.id)).toMatchObject({
      totalOut: tl(100),
      expected: tl(1_000),
    });
    expect(balanceOf(ali)).toBe(tl(100));
    expect(party.ledger.get(debt.id)?.openAmount).toBe(tl(100));
    expect(events.at(-1)).toMatchObject({
      type: "treasury.movement_taken_back",
      original: { id: receipt.id },
      movement: { id: refund!.id },
    });
    expect(service.receiptData(receipt.id).takenBack).toEqual({
      how: "refund",
      date: "2026-11-13",
      number: "TD-2026-000001",
    });
    // Once only, by either way, and the refund itself is final.
    expect(listed(world, receipt.id)).toMatchObject({
      undo: null,
      takenBackBy: refund!.id,
    });
    expect(reasonOf(() => service.takeBack(receipt.id))).toBe(
      "ALREADY_REVERSED"
    );
    expect(reasonOf(() => service.reverseMovement(receipt.id))).toBe(
      "ALREADY_REVERSED"
    );
    expect(reasonOf(() => service.takeBack(refund!.id))).toBe(
      "TAKE_BACK_FINAL"
    );
    expect(reasonOf(() => service.reverseMovement(refund!.id))).toBe(
      "TAKE_BACK_FINAL"
    );
  });

  test("an expense of a closed day comes back as an adjustment of its category", () => {
    const world = withTill();
    const { service, till } = world;
    const category = service.createCategory({ kind: "expense", name: "Yakıt" });
    const expense = service.recordMovement({
      accountId: till.id,
      kind: "expense",
      amount: tl(30),
      date: DAY,
      categoryId: category.id,
      description: "mazot",
    });
    const payment = service.recordPayment({
      accountId: till.id,
      amount: tl(5),
      date: DAY,
      partyName: "Nakliyeci",
    });
    closeDay(world, till.id);
    world.setNow(NEXT);
    expect(listed(world, expense.id).undo).toBe("adjustment");
    const [line] = service.takeBack(expense.id);
    expect(line).toMatchObject({
      kind: "adjustment",
      number: null,
      amount: tl(30),
      categoryId: category.id,
      description: "mazot",
    });
    // Net nothing spent in the income and expense table.
    expect(
      service.incomeExpense({ from: "2026-11-01", to: "2026-11-30" })
        .totalExpense
    ).toBe(0);
    // A payment of the closed day comes back the same way.
    expect(listed(world, payment.id).undo).toBe("adjustment");
    expect(service.takeBack(payment.id)[0]).toMatchObject({
      kind: "adjustment",
      amount: tl(5),
      date: "2026-11-13",
    });
  });

  test("a card receipt paid out is refunded from the bank it went to; one the commission took whole from the POS", () => {
    const world = withTill();
    const { service, ali } = world;
    const bank = service.createAccount({
      kind: "bank",
      name: "Ziraat",
      openingBalance: tl(500),
    });
    const pos = service.createAccount({
      kind: "pos",
      name: "POS",
      commissionPpm: ppm(2),
      settlementAccountId: bank.id,
      allowNegative: true,
    });
    const pay = (amount: number) =>
      service.recordReceipt({
        accountId: pos.id,
        amount: tl(amount),
        date: DAY,
        partyAccountId: ali,
      });
    const settle = (id: ReturnType<typeof pay>["id"], commission?: number) =>
      service.settlePos({
        posAccountId: pos.id,
        movementIds: [id],
        date: DAY,
        ...(commission === undefined ? {} : { commission: tl(commission) }),
      });
    const settled = pay(100);
    settle(settled.id);
    expect(listed(world, settled.id).undo).toBe("refund");
    expect(service.takeBack(settled.id)[0]).toMatchObject({
      accountId: bank.id,
      amount: tl(-100),
      method: "card",
    });
    const swallowed = pay(1);
    settle(swallowed.id, 1);
    expect(service.takeBack(swallowed.id)[0]).toMatchObject({
      accountId: pos.id,
    });
    // A payout's own lines are taken back nowhere.
    const payout = service.movements({ kinds: ["pos_settlement"] }).rows.at(0)!;
    expect(reasonOf(() => service.takeBack(payout.id))).toBe("NOT_REVERSIBLE");
  });

  test("the money may go back from another account of the currency, by its own method", () => {
    const world = withTill();
    const { service, ali, till } = world;
    const account = (kind: "bank" | "credit_card" | "cash", currency = "TRY") =>
      service.createAccount({
        kind,
        name: `${kind} ${currency}`,
        currency,
        allowNegative: true,
      });
    const pay = () =>
      service.recordReceipt({
        accountId: till.id,
        amount: tl(10),
        date: DAY,
        partyAccountId: ali,
        method: "cash",
      });
    expect(
      service.takeBack(pay().id, { accountId: account("bank").id })[0]
    ).toMatchObject({ kind: "refund", method: "wire_transfer" });
    expect(
      service.takeBack(pay().id, { accountId: account("credit_card").id })[0]
    ).toMatchObject({ kind: "refund", method: "cash" });
    const receipt = pay();
    expect(
      reasonOf(() =>
        service.takeBack(receipt.id, { accountId: account("cash", "USD").id })
      )
    ).toBe("CURRENCY_MISMATCH");
    expect(
      reasonOf(() => service.takeBack(receipt.id, { date: "2026-11-11" }))
    ).toBe("INVALID_INPUT");
    expect(
      reasonOf(() => service.takeBack(receipt.id, { date: "2026-13-01" }))
    ).toBe("INVALID_INPUT");
  });

  test("a till closed since is opened for the counter-line; one that never had a day is not", () => {
    const world = withTill();
    const { service, till } = world;
    const plain = service.createAccount({
      kind: "cash",
      name: "Günsüz",
      openingBalance: tl(10),
    });
    closeDay(world, till.id);
    // Written while the till was closed: no day of its own.
    const [out, into] = service.transfer({
      fromAccountId: till.id,
      toAccountId: plain.id,
      amount: tl(5),
      date: DAY,
    });
    expect(service.takeBack(out!.id)).toHaveLength(2);
    expect(service.currentSession(till.id)).not.toBeNull();
    expect(service.currentSession(plain.id)).toBeNull();
    expect(listed(world, into!.id).undo).toBeNull();
    // A transfer whose one leg is in a closed day stands whole.
    const [, later] = service.transfer({
      fromAccountId: till.id,
      toAccountId: plain.id,
      amount: tl(5),
      date: DAY,
    });
    closeDay(world, till.id);
    expect(listed(world, later!.id).undo).toBeNull();
    expect(reasonOf(() => service.takeBack(later!.id))).toBe("SESSION_CLOSED");
  });

  test("a program that asks for reasons gets one", () => {
    const world = withTill({ requireReversalReason: true });
    const income = world.service.recordMovement({
      accountId: world.till.id,
      kind: "income",
      amount: tl(1),
      date: DAY,
    });
    expect(reasonOf(() => world.service.takeBack(income.id))).toBe(
      "INVALID_INPUT"
    );
  });
});

describe("the movements of every account", () => {
  test("newest first, by day, account, kind, party, record and words, page by page", () => {
    const { service, ali, till } = withTill();
    const bank = service.createAccount({ kind: "bank", name: "Ziraat" });
    const SALE = "0193a3c4-7e21-7a3b-9c4d-000000000009";
    service.recordReceipt({
      accountId: till.id,
      amount: tl(10),
      date: "2026-11-10",
      partyAccountId: ali,
    });
    service.recordMovement({
      accountId: bank.id,
      kind: "income",
      amount: tl(20),
      date: "2026-11-11",
      description: "Faiz İADESİ",
      sourceType: "test.sale",
      sourceId: SALE,
    });
    const ids = (query: Parameters<typeof service.movements>[0]) =>
      service.movements(query).rows.map((row) => row.kind);
    expect(ids({})).toEqual(["opening", "income", "collection"]);
    expect(ids({ from: "2026-11-11", to: "2026-11-11" })).toEqual(["income"]);
    expect(ids({ accountId: till.id })).toEqual(["opening", "collection"]);
    expect(ids({ accountKinds: ["bank", "pos"] })).toEqual(["income"]);
    expect(ids({ kinds: ["collection"] })).toEqual(["collection"]);
    expect(ids({ partyAccountId: ali })).toEqual(["collection"]);
    expect(ids({ sourceType: "test.sale", sourceId: SALE })).toEqual([
      "income",
    ]);
    expect(ids({ sourceType: "test.sale" })).toEqual([]);
    expect(ids({ search: "iadesi" })).toEqual(["income"]);
    expect(service.movements({ offset: 1, limit: 1 })).toMatchObject({
      total: 3,
      rows: [{ kind: "income" }],
    });
    // The count stops where it is told to, and says so only when there are more.
    const capped = service.movements({ countLimit: 2 });
    expect(capped).toMatchObject({ total: 2, isTotalCapped: true });
    expect(capped.rows).toHaveLength(3);
    const whole = service.movements({ countLimit: 3 });
    expect(whole.total).toBe(3);
    expect(whole).not.toHaveProperty("isTotalCapped");
    // One of them, those of a category, and only what stands.
    const rent = service.createCategory({ kind: "expense", name: "Kira" });
    const paid = service.recordMovement({
      accountId: till.id,
      kind: "expense",
      amount: tl(5),
      date: "2026-11-12",
      categoryId: rent.id,
    });
    expect(service.movements({ ids: [paid.id] }).rows).toMatchObject([
      { id: paid.id, undo: "reversal" },
    ]);
    expect(ids({ categoryIds: [rent.id] })).toEqual(["expense"]);
    service.reverseMovement(paid.id, { reason: "Yanlış" });
    expect(ids({ kinds: ["expense"] })).toHaveLength(2);
    expect(ids({ kinds: ["expense"], onlyStanding: true })).toEqual([]);
  });
});

describe("the down payments", () => {
  test("with what is still open; reversed and refunded ones, and their counter-lines, are gone", () => {
    const world = withTill();
    const { service, party, ali, till } = world;
    const ORDER = "0193a3c4-7e21-7a3b-9c4d-00000000000a";
    const pay = (amount: number, isAli = true) =>
      service.recordMovement({
        accountId: till.id,
        kind: "down_payment",
        amount: tl(amount),
        date: DAY,
        ...(isAli
          ? { partyAccountId: ali, sourceType: "test.order", sourceId: ORDER }
          : { partyName: "Yoldan geçen" }),
      });
    const kept = pay(100);
    const reversed = pay(20);
    const refunded = pay(30);
    const loose = pay(5, false);
    service.takeBack(reversed.id);
    closeDay(world, till.id);
    service.takeBack(refunded.id);
    const debt = party.ledger.post({
      accountId: ali,
      date: DAY,
      kind: "charge",
      side: "debit",
      amount: tl(60),
      sourceType: "test.order",
      sourceId: ORDER,
      reference: "İE-1",
    });
    party.ledger.allocate(debt.id, kept.partyMovementId!);
    expect(
      service
        .downPayments()
        .map(({ id, open, openCurrency }) => [id, open, openCurrency])
    ).toEqual([
      [kept.id, tl(40), "TRY"],
      [loose.id, tl(5), "TRY"],
    ]);
    const only = (query: Parameters<typeof service.downPayments>[0]) =>
      service.downPayments(query).map((row) => row.id);
    expect(only({ sourceType: "test.order", sourceId: ORDER })).toEqual([
      kept.id,
    ]);
    expect(only({ sourceType: "test.order" })).toEqual([]);
    expect(only({ partyAccountId: ali })).toEqual([kept.id]);
  });
});

describe("moving a party account's money to another", () => {
  test("every line, cheque, batch and deposit goes, journaled; the postings keep their ids", () => {
    const { db, service, party, ali, supplier, till, account } = withTill();
    const other = account("Ali Veli (eski)", "customer");
    const receipt = service.recordReceipt({
      accountId: till.id,
      amount: tl(10),
      date: DAY,
      partyAccountId: other,
    });
    service.enterCheques({
      direction: "received",
      date: DAY,
      partyAccountId: other,
      items: [{ kind: "cheque", serialNo: "1", dueDate: DAY, amount: tl(10) }],
    });
    service.receiveDeposit({
      kind: "deposit",
      accountId: till.id,
      amount: tl(10),
      date: DAY,
      partyAccountId: other,
    });
    const moved = service.movePartyAccount(other, ali, "aynı kişi");
    expect(moved).toEqual({
      "treasury_batch.party_account_id": 1,
      "treasury_cheque.party_account_id": 1,
      "treasury_cheque.location_party_account_id": 0,
      "treasury_movement.party_account_id": 2,
      "treasury_cheque_event.party_account_id": 1,
      "treasury_deposit.party_account_id": 1,
    });
    expect(service.getMovement(receipt.id)).toMatchObject({
      partyAccountId: ali,
      partyMovementId: receipt.partyMovementId,
      amount: tl(10),
    });
    expect(service.chequeRisk(ali).total).toBe(tl(10));
    expect(service.listDeposits({ partyAccountId: other })).toEqual([]);
    const { reason } = db
      .prepare(
        "SELECT reason FROM data_journal WHERE table_name = 'treasury_movement' AND row_id = ? AND op = 'update'"
      )
      .get(receipt.id) as { reason: string };
    expect(reason).toBe("aynı kişi");
    expect(Object.values(service.movePartyAccount(supplier, ali))).toEqual([
      0, 0, 0, 0, 0, 0,
    ]);
    expect(() => service.movePartyAccount(ali, ali)).toThrow(TypeError);
    // The balance follows the ledger's own merge, not this one.
    expect(party.ledger.balance(other).balance).not.toBe(0);
  });
});

describe("after domain-party merged two accounts", () => {
  /** A kapora and a receipt of the account that goes, a kapora of the one that stays. */
  const merged = (movesMoney: boolean) => {
    const world = setup({}, { movesMoney });
    const { service, party, ali, account } = world;
    const other = account("Ali Veli (eski)", "customer");
    const till = service.accountFor({ method: "cash" });
    const receive = (kind: string, amount: number, partyAccountId = other) =>
      service.recordMovement({
        accountId: till.id,
        kind,
        amount: tl(amount),
        date: DAY,
        method: "cash",
        partyAccountId,
      });
    const kapora = receive("down_payment", 50);
    const receipt = receive("collection", 20);
    receive("down_payment", 5, ali);
    const contactOf = (id: typeof ali) =>
      party.contacts.get(party.accounts.get(id)!.contactId)!;
    const duplicate = contactOf(other);
    party.contacts.merge({
      keepId: contactOf(ali).id,
      mergeId: duplicate.id,
      mergeVersion: duplicate.version,
    });
    return { ...world, till, kapora, receipt };
  };

  test("a receipt is cancelled and a kapora refunded, the same day and after its close", () => {
    const { service, ali, balanceOf, till, kapora, receipt, setNow, db } =
      merged(true);
    expect(balanceOf(ali)).toBe(-tl(75));
    expect(
      service.downPayments({ partyAccountId: ali }).map(({ open }) => open)
    ).toEqual([tl(50), tl(5)]);
    service.takeBack(receipt.id);
    expect(balanceOf(ali)).toBe(-tl(55));
    // Part of a kapora given back by hand, posted to the account the receipt now names.
    service.recordMovement({
      accountId: till.id,
      kind: "refund",
      amount: tl(5),
      date: DAY,
      method: "cash",
      partyAccountId: service.getMovement(kapora.id).partyAccountId,
    });
    expect(balanceOf(ali)).toBe(-tl(50));
    closeDay({ service } as World, till.id);
    setNow(NEXT);
    const [refund] = service.takeBack(kapora.id);
    expect(refund).toMatchObject({
      kind: "refund",
      amount: -tl(50),
      partyAccountId: ali,
    });
    expect(balanceOf(ali)).toBe(0);
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  });

  test("without the move the refund names an account that is gone", () => {
    const { service, till, kapora } = merged(false);
    expect(() =>
      service.recordMovement({
        accountId: till.id,
        kind: "refund",
        amount: tl(5),
        date: DAY,
        partyAccountId: service.getMovement(kapora.id).partyAccountId,
      })
    ).toThrow(expect.objectContaining({ code: "NOT_FOUND" }));
  });
});

test("a foreign receipt is refunded at its own rate", () => {
  const { service } = setup();
  const usd = service.createAccount({
    kind: "cash",
    name: "Dolar",
    currency: "USD",
  });
  service.openSession({ accountId: usd.id, date: DAY });
  const receipt = service.recordReceipt({
    accountId: usd.id,
    amount: tl(10),
    date: DAY,
    rate: rate(40),
    rateDate: DAY,
  });
  const bank = service.createAccount({
    kind: "bank",
    name: "Döviz",
    currency: "USD",
    allowNegative: true,
  });
  expect(service.takeBack(receipt.id, { accountId: bank.id })[0]).toMatchObject(
    { amountBase: tl(-400), rate: rate(40), rateDate: DAY }
  );
});
