// A customer's or a vehicle's money leaves the tills with them (program-docs ORTAK.md section 7).
import { describe, expect, test } from "vitest";

import { sessionPrintData } from "../../lib/index";
import type { MovementId, TreasuryAccountId } from "../../lib/index";
import { renderClosing } from "../support/print";
import { MISSING, setup, tl } from "../support/treasury";

const DAY = "2026-11-12";

const shop = () => {
  const world = setup();
  const { db, service, party, ali } = world;
  const till = service.createAccount({
    kind: "cash",
    name: "Nakit kasa",
    openingBalance: tl(10_000),
  });
  const bank = service.createAccount({
    kind: "bank",
    name: "Banka",
    openingBalance: tl(500),
  });
  const pay = (
    amount: number,
    accountId: TreasuryAccountId = till.id,
    partyAccountId = ali
  ): MovementId =>
    service.recordReceipt({
      accountId,
      amount: tl(amount),
      date: DAY,
      partyAccountId,
      method: accountId === till.id ? "cash" : "eft",
    }).id;
  const balance = (id: TreasuryAccountId): number =>
    service.getAccount(id)?.balance as number;
  /** Every balance is what the lines left add up to, and no reference is left open. */
  const isWhole = (): void => {
    expect(service.rebuildBalances().fixed).toEqual([]);
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    expect(world.data.journal.verify()).toMatchObject({ ok: true });
  };
  return { ...world, party, till, bank, pay, balance, isWhole };
};

describe("removePartyMoney", () => {
  test("two tills each lose what was paid into them; a refund counts out", () => {
    const { balance, bank, isWhole, ali, pay, service, supplier, till } =
      shop();
    const cash = pay(2_000);
    const wire = pay(300, bank.id);
    const kept = pay(70, till.id, supplier);
    const refund = service.recordPayment({
      accountId: till.id,
      amount: tl(400),
      date: DAY,
      partyAccountId: ali,
      method: "cash",
    }).id;
    expect(balance(till.id)).toBe(tl(11_670));
    service.removePartyMoney({
      lines: [
        { id: cash, amount: tl(2_000) },
        { id: wire, amount: tl(300) },
        { id: refund, amount: tl(-400) },
      ],
      partyAccountIds: [ali],
      reason: "müşteri silindi",
    });
    expect(balance(till.id)).toBe(tl(10_070));
    expect(balance(bank.id)).toBe(tl(500));
    expect(
      service.statement({ accountId: till.id }).rows.map(({ id }) => id)
    ).toContain(kept);
    isWhole();
  });

  test("a closed day keeps its count and its report; its screen says what left since", () => {
    const { balance, isWhole, pay, service, setNow, till } = shop();
    const day = service.openSession({ accountId: till.id, date: DAY });
    const paid = pay(2_000);
    pay(100);
    service.closeSession({
      sessionId: day.id,
      date: DAY,
      counted: tl(12_095),
      note: "bozuk para",
    });
    const before = service.sessionSummary(day.id);
    const paper = sessionPrintData(before, { company: { name: "Demir" } });
    setNow(Date.parse("2026-11-13T07:00:00.000Z"));
    const next = service.openSession({
      accountId: till.id,
      date: "2026-11-13",
    });
    service.removePartyMoney({ lines: [{ id: paid, amount: tl(2_000) }] });

    const after = service.sessionSummary(day.id);
    expect(after).toMatchObject({
      expected: tl(12_100),
      removed: tl(2_000),
      totalIn: before.totalIn - tl(2_000),
      session: { counted: tl(12_095), difference: tl(-5) },
    });
    expect(sessionPrintData(after, { company: { name: "Demir" } })).toEqual(
      paper
    );
    // The open day no longer expects it: a till without it closes with no difference.
    expect(balance(till.id)).toBe(tl(10_095));
    expect(service.sessionSummary(next.id)).toMatchObject({
      expected: tl(10_095),
      removedBefore: tl(2_000),
    });
    // The next day's own report says why its sum is less.
    expect(
      renderClosing(service.sessionSummary(next.id), { name: "Demir" })
    ).toContain("Silinen kayıtlar");
    const closed = service.closeSession({
      sessionId: next.id,
      date: "2026-11-13",
      counted: tl(10_095),
    });
    expect(closed.difference).toBe(0);
    isWhole();
  });

  test("money of the open day only leaves its lines", () => {
    const { pay, service, till } = shop();
    const day = service.openSession({ accountId: till.id, date: DAY });
    const paid = pay(50);
    service.removePartyMoney({ lines: [{ id: paid, amount: tl(50) }] });
    const summary = service.sessionSummary(day.id);
    expect(summary).toMatchObject({ expected: tl(10_000), totalIn: 0 });
    expect(summary).not.toHaveProperty("removed");
    expect(summary).not.toHaveProperty("removedBefore");
    expect(summary).not.toHaveProperty("asClosed");
  });

  test("a line that paid for more keeps the rest, and its receipt what was given", () => {
    const { balance, data, isWhole, pay, service, till } = shop();
    const day = service.openSession({ accountId: till.id, date: DAY });
    const paid = pay(1_300);
    service.closeSession({
      sessionId: day.id,
      date: DAY,
      counted: tl(11_300),
    });
    const paper = service.receiptData(paid);
    const totals = service.sessionSummary(day.id);
    service.removePartyMoney({ lines: [{ id: paid, amount: tl(1_000) }] });
    service.removePartyMoney({ lines: [{ id: paid, amount: tl(200) }] });
    expect(service.receiptData(paid)).toEqual(paper);
    expect(
      service
        .statement({ accountId: till.id })
        .rows.find(({ id }) => id === paid)
    ).toMatchObject({ amount: tl(100), removedAmount: tl(1_200) });
    expect(balance(till.id)).toBe(tl(10_100));
    // The first totals are the ones the day's report was printed with.
    expect(service.sessionSummary(day.id)).toMatchObject({
      removed: tl(1_200),
      asClosed: { totalIn: totals.totalIn },
    });
    expect(
      data.journal.read({ table: "treasury_movement", rowId: paid }).at(-1)
    ).toMatchObject({ op: "purge" });
    isWhole();
  });

  test("the deposits go with the account, and so do cheques that never left the portfolio", () => {
    const { ali, balance, isWhole, service, till, db } = shop();
    const { deposit } = service.receiveDeposit({
      kind: "deposit",
      accountId: till.id,
      amount: tl(100),
      date: DAY,
      method: "cash",
      partyAccountId: ali,
    });
    service.enterCheques({
      direction: "received",
      partyAccountId: ali,
      date: DAY,
      items: [
        {
          kind: "cheque",
          serialNo: "0042",
          dueDate: "2026-12-30",
          amount: tl(900),
        },
      ],
    });
    service.removePartyMoney({
      lines: [{ id: deposit.movementId, amount: tl(100) }],
      partyAccountIds: [ali],
    });
    for (const table of [
      "treasury_deposit",
      "treasury_deposit_event",
      "treasury_cheque",
      "treasury_cheque_event",
      "treasury_batch",
    ])
      expect(
        db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get(),
        table
      ).toEqual({ n: 0 });
    expect(balance(till.id)).toBe(tl(10_000));
    isWhole();
  });

  test("what cannot be right is refused whole", () => {
    const { ali, balance, db, pay, service, till } = shop();
    const paid = pay(10);
    const remove = (id: MovementId, amount: number) => () =>
      service.removePartyMoney({
        lines: [
          { id: paid, amount: tl(10) },
          { id, amount },
        ],
      });
    expect(remove(MISSING as MovementId, 1)).toThrow("no line");
    for (const wrong of [tl(11), tl(-1), 0.5, 0])
      expect(remove(paid, wrong)).toThrow("no part");
    expect(balance(till.id)).toBe(tl(10_010));
    service.enterCheques({
      direction: "received",
      partyAccountId: ali,
      date: DAY,
      items: [
        {
          kind: "cheque",
          serialNo: "0042",
          dueDate: "2026-12-30",
          amount: tl(900),
        },
      ],
    });
    db.exec("UPDATE treasury_cheque SET status = 'endorsed'");
    expect(() =>
      service.removePartyMoney({ lines: [], partyAccountIds: [ali] })
    ).toThrow("left the portfolio");
  });
});
