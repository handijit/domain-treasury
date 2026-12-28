import { describe, expect, test } from "vitest";

import { fieldErrorsOf } from "../../lib/index";
import type { Movement, TreasuryAccountId } from "../../lib/index";
import { reasonOf, refusalOf } from "../support/refusals";
import { MISSING, ppm, rate, setup, tl } from "../support/treasury";

const DAY = "2026-11-12";
const NEXT = Date.parse("2026-11-13T07:00:00.000Z");

const world = () => {
  const base = setup();
  const { service, ali } = base;
  const till = service.createAccount({
    kind: "cash",
    name: "Kasa",
    openingBalance: tl(1_000),
  });
  const bank = service.createAccount({ kind: "bank", name: "Ziraat" });
  const pos = service.createAccount({
    kind: "pos",
    name: "POS",
    settlementAccountId: bank.id,
    commissionPpm: ppm(2),
    settlementDays: 1,
  });
  const receive = (
    accountId: TreasuryAccountId,
    amount: number,
    date = DAY
  ): Movement =>
    service.recordReceipt({
      accountId,
      amount: tl(amount),
      date,
      partyAccountId: ali,
    });
  const refund = (amount: number, extra: object = {}) =>
    service.refundParty({ partyAccountId: ali, amount: tl(amount), ...extra });
  const balance = (id: TreasuryAccountId) => service.getAccount(id).balance;
  return { ...base, till, bank, pos, receive, refund, balance };
};

describe("giving a party its money back", () => {
  test("goes out of the account it came into, today, and closes what was owed", () => {
    const { till, receive, refund, balance, balanceOf, ali, setNow, party } =
      world();
    receive(till.id, 400);
    setNow(NEXT);
    const [line] = refund(400, {
      description: "İş iptal",
      sourceType: "service.work_order",
      sourceId: MISSING,
    });
    expect(line).toMatchObject({
      kind: "refund",
      amount: tl(-400),
      date: "2026-11-13",
      accountId: till.id,
      description: "İş iptal",
      sourceId: MISSING,
    });
    expect(balance(till.id)).toBe(tl(1_000));
    expect(balanceOf(ali)).toBe(0);
    expect(party.ledger.balance(ali).balance).toBe(0);
  });

  test("the newest receipt first, each at most once, in parts", () => {
    const { till, bank, receive, refund, balance, service } = world();
    const old = receive(till.id, 100, "2026-11-10");
    const recent = receive(bank.id, 200);
    expect(refund(150).map(({ accountId }) => accountId)).toEqual([bank.id]);
    // The rest of the bank's, then the till's.
    expect(
      refund(80).map(({ accountId, amount }) => [accountId, amount])
    ).toEqual([
      [bank.id, tl(-50)],
      [till.id, tl(-30)],
    ]);
    expect(balance(bank.id)).toBe(0);
    // Partly given back, a receipt is never taken back whole.
    for (const id of [old.id, recent.id]) {
      expect(
        service.movements().rows.find((row) => row.id === id)?.undo
      ).toBeNull();
      expect(reasonOf(() => service.reverseMovement(id))).toBe(
        "NOT_REVERSIBLE"
      );
    }
    refund(70);
    expect(reasonOf(() => refund(1))).toBe("REFUND_TOO_MUCH");
  });

  test("a refund taken back can be given again", () => {
    const { till, receive, refund, service, balance } = world();
    receive(till.id, 100);
    const [line] = refund(60);
    service.takeBack(line!.id);
    expect(balance(till.id)).toBe(tl(1_100));
    refund(100);
    expect(balance(till.id)).toBe(tl(1_000));
  });

  test("a card receipt goes back on the device before the bank paid it, from the bank after", () => {
    const { pos, bank, receive, refund, service, balanceOf, ali } = world();
    const first = receive(pos.id, 100);
    expect(refund(100)[0]).toMatchObject({
      reversalOf: first.id,
      accountId: pos.id,
    });
    expect(balanceOf(ali)).toBe(0);
    // Dated before the receipt, the device's own day stands.
    const ahead = receive(pos.id, 100);
    expect(refund(100, { date: "2026-11-01" })[0]).toMatchObject({
      reversalOf: ahead.id,
      date: DAY,
    });
    const second = receive(pos.id, 100);
    service.settlePos({
      posAccountId: pos.id,
      movementIds: [second.id],
      date: DAY,
    } as never);
    expect(reasonOf(() => refund(100))).toBe("INSUFFICIENT_BALANCE");
    expect(refund(100, { accept: ["insufficient_balance"] })[0]).toMatchObject({
      accountId: bank.id,
      method: "wire_transfer",
    });
  });

  test("a chosen account; a credit no receipt says; nothing to go by", () => {
    const { service, till, bank, refund, party, ali, balance, receive } =
      world();
    party.ledger.post({
      accountId: ali,
      kind: "opening",
      side: "credit",
      amount: tl(50),
      date: DAY,
    });
    expect(fieldErrorsOf(refusalOf(() => refund(50)).fields)).toHaveProperty(
      "accountId"
    );
    expect(refund(20, { accountId: till.id })[0]).toMatchObject({
      accountId: till.id,
      method: "cash",
    });
    const card = service.createAccount({
      kind: "credit_card",
      name: "Şirket kartı",
      allowNegative: true,
    });
    expect(refund(1, { accountId: card.id })[0]?.method).toBeNull();
    receive(bank.id, 5);
    // What the receipts do not cover leaves the account of the newest.
    expect(refund(6, { accept: ["insufficient_balance"] })).toHaveLength(2);
    expect(balance(bank.id)).toBe(tl(-1));
  });

  test("never more than the party is owed, never nothing", () => {
    const { refund, till, receive } = world();
    expect(fieldErrorsOf(refusalOf(() => refund(0)).fields)).toHaveProperty(
      "amount"
    );
    receive(till.id, 40);
    const refusal = refusalOf(() => refund(41));
    expect(refusal.details).toMatchObject({
      reason: "REFUND_TOO_MUCH",
      refundable: tl(40),
    });
    expect(refusal.message).toContain("40,00");
  });

  test("a dollar account goes back in dollars at the receipt's rate", () => {
    const { service, account, balanceOf } = world();
    const usd = service.createAccount({
      kind: "cash",
      name: "Dolar",
      currency: "USD",
    });
    const john = account("John", "customer", "USD");
    service.recordReceipt({
      accountId: usd.id,
      amount: tl(100),
      date: DAY,
      partyAccountId: john,
      rate: rate(40),
    });
    const [line] = service.refundParty({
      partyAccountId: john,
      amount: tl(100),
    });
    expect(line).toMatchObject({
      amount: tl(-100),
      amountBase: tl(-4_000),
      currency: "USD",
    });
    expect(balanceOf(john)).toBe(0);
  });
});
