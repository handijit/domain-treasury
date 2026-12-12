import { describe, expect, test } from "vitest";

import type { TreasuryError } from "../../lib/index";
import { k, rate, setup, tl } from "../support/treasury";

// The C0 closing test (C0_HIZALAMA §11, data contract §7.2): domain-cari owns CashBridge and
// LedgerService, this package implements the bridge and posts through LedgerService in the same
// transaction. A collection by account id (a lira desk and a dollar account), its reversal from
// either side and the rebuild of both modules' derived balances round trip.

const errorOf = (work: () => unknown): TreasuryError => {
  try {
    work();
  } catch (error) {
    return error as TreasuryError;
  }
  throw new Error("expected a refusal");
};

describe("the cash bridge with domain-cari", () => {
  test("a lira desk takes a dollar account's collection; reversal through the cash side and rebuild round trip", () => {
    const { service, party, account, events } = setup();
    const john = account("John Doe", "customer", "USD");
    const treasury = service.createAccount({
      kind: "cash",
      name: "Merkez kasa",
    });
    const invoice = party.ledger.post({
      accountId: john,
      date: "2026-11-01",
      kind: "invoice",
      side: "debit",
      amount: tl(300),
      rate: rate(34.123456),
      rateDate: "2026-10-31",
    });
    // 10.500,00 TL into the lira desk pays 300,00 USD at 35,000000 (data contract §7.3).
    const result = party.ledger.collect({
      accountId: john,
      date: "2026-11-10",
      amount: tl(300),
      rate: rate(35),
      rateDate: "2026-11-10",
      cashAccountId: treasury.id,
      cash: { amount: tl(10_500), currency: "TRY" },
      method: "Nakit",
      reference: "MAK-1",
      description: "Kasa tahsilatı",
    });
    expect(result.cash.sourceType).toBe("treasury.movement");
    const line = service.getMovement(result.cash.sourceId as never);
    expect(line).toMatchObject({
      accountId: treasury.id,
      kind: "collection",
      number: "TH-2026-000001",
      amount: tl(10_500),
      currency: "TRY",
      amountBase: tl(10_500),
      method: "cash",
      partyAccountId: john,
      partyName: "John Doe",
      partyMovementId: result.movement.id,
      documentRef: "MAK-1",
      description: "Kasa tahsilatı",
    });
    expect(events.at(-1)).toEqual({
      type: "treasury.collection_recorded",
      movement: line,
    });
    // One movement in the ledger, posted by the cash side and found by the ledger as its own.
    expect(
      party.ledger
        .movements({ accountId: john })
        .rows.filter((movement) => movement.kind === "collection")
    ).toHaveLength(1);
    expect(result.movement).toMatchObject({
      side: "credit",
      amount: tl(300),
      amountBase: tl(10_500),
      sourceType: "treasury.movement",
      sourceId: line.id,
    });
    expect(result.allocations[0]).toMatchObject({
      debitId: invoice.id,
      fxDifferenceBase: 26_296,
    });
    expect(service.getAccount(treasury.id).balance).toBe(tl(10_500));
    expect(party.ledger.balance(john)).toMatchObject({
      balance: 0,
      balanceBase: 0,
    });

    // Reversed through the ledger: the cash line goes back, and the ledger movement with it.
    const reversal = party.ledger.reverse(result.movement.id, {
      throughCash: true,
      date: "2026-11-11",
      reason: "Yanlış hesap",
    });
    expect(reversal.reversalOf).toBe(result.movement.id);
    const back = service.getMovement(line.id);
    expect(back.reversedBy).not.toBeNull();
    expect(service.getMovement(back.reversedBy as never)).toMatchObject({
      amount: -tl(10_500),
      date: "2026-11-11",
      description: "Yanlış hesap",
      partyMovementId: reversal.id,
    });
    expect(service.getAccount(treasury.id).balance).toBe(0);
    expect(party.ledger.balance(john)).toMatchObject({
      balance: tl(300),
      balanceBase: 1_023_704,
    });
    expect(party.ledger.get(invoice.id)?.openAmount).toBe(tl(300));

    // Both derived balances rebuild from their ledgers to what they hold.
    expect(service.rebuildBalances()).toMatchObject({ fixed: [] });
    expect(party.ledger.rebuildBalances()).toMatchObject({ fixed: 0 });
  });

  test("a collection by account id reversed from the cash side reverses the ledger movement too", () => {
    const { service, party, ali, balanceOf, db } = setup();
    const bank = service.createAccount({ kind: "bank", name: "Banka" });
    const invoice = party.ledger.post({
      accountId: ali,
      date: "2026-11-01",
      kind: "invoice",
      side: "debit",
      amount: tl(1000),
    });
    const { movement, cash } = party.ledger.collect({
      accountId: ali,
      date: "2026-11-02",
      amount: tl(400),
      cashAccountId: bank.id,
      method: "wire_transfer",
    });
    expect(service.getMovement(cash.sourceId as never)).toMatchObject({
      method: "wire_transfer",
      amount: tl(400),
      documentRef: null,
      description: null,
      number: "TH-2026-000001",
    });
    expect(party.ledger.get(movement.id)?.reference).toBe("TH-2026-000001");
    expect(party.ledger.get(invoice.id)?.openAmount).toBe(tl(600));
    const [reversal] = service.reverseMovement(cash.sourceId as never, {
      reason: "İade",
    });
    expect(party.ledger.get(movement.id)?.reversedBy).toBe(
      reversal?.partyMovementId
    );
    expect(balanceOf(ali)).toBe(tl(1000));
    expect(party.ledger.get(invoice.id)?.openAmount).toBe(tl(1000));
    // A reversal through the ledger of a line reversed already changes nothing.
    service.cashBridge.reverse?.({
      sourceType: "treasury.movement",
      sourceId: cash.sourceId,
      movementId: movement.id,
      date: "2026-11-12",
      reason: "",
    });
    service.cashBridge.reverse?.({
      sourceType: "belge.document",
      sourceId: cash.sourceId,
      movementId: movement.id,
      date: "2026-11-12",
      reason: "",
    });
    expect(service.getAccount(bank.id).balance).toBe(0);
    // The derived balance is rebuilt when it drifts.
    db.prepare(
      "UPDATE treasury_balance SET balance = 7 WHERE account_id = ?"
    ).run(bank.id);
    expect(service.rebuildBalances([bank.id])).toEqual({
      checked: 1,
      fixed: [bank.id],
    });
    expect(service.getAccount(bank.id).balance).toBe(0);
  });

  test("a payment by account id leaves the cash account; a dollar desk takes a dollar account without a cash side", () => {
    const { service, party, supplier, account, balanceOf } = setup();
    const treasury = service.createAccount({
      kind: "cash",
      name: "Treasury",
      openingBalance: tl(500),
    });
    const paid = party.ledger.pay({
      accountId: supplier,
      date: "2026-11-12",
      amount: tl(200),
      cashAccountId: treasury.id,
      method: "Ödeme emri",
      allocate: "none",
    });
    expect(service.getMovement(paid.cash.sourceId as never)).toMatchObject({
      kind: "payment",
      number: "TD-2026-000001",
      amount: -tl(200),
      amountBase: -tl(200),
      method: null,
    });
    expect(balanceOf(supplier)).toBe(tl(200));
    const john = account("John", "customer", "USD");
    const usdCash = service.createAccount({
      kind: "cash",
      name: "USD kasa",
      currency: "USD",
    });
    const got = party.ledger.collect({
      accountId: john,
      date: "2026-11-12",
      amount: tl(10),
      rate: rate(35),
      rateDate: "2026-11-12",
      cashAccountId: usdCash.id,
      allocate: "none",
    });
    expect(service.getMovement(got.cash.sourceId as never)).toMatchObject({
      amount: tl(10),
      currency: "USD",
      rate: rate(35),
      rateDate: "2026-11-12",
      amountBase: tl(350),
    });
    expect(got.movement.amountBase).toBe(tl(350));
  });

  test("the cash side refuses an unknown account and a cash amount in another currency", () => {
    const { service, party, ali } = setup();
    const usdCash = service.createAccount({
      kind: "cash",
      name: "USD kasa",
      currency: "USD",
    });
    expect(
      errorOf(() =>
        party.ledger.collect({
          accountId: ali,
          date: "2026-11-12",
          amount: tl(10),
          cashAccountId: "kasa-1",
        })
      ).details["reason"]
    ).toBe("ACCOUNT_NOT_FOUND");
    expect(
      errorOf(() =>
        party.ledger.collect({
          accountId: ali,
          date: "2026-11-12",
          amount: tl(10),
          cashAccountId: usdCash.id,
        })
      ).details["reason"]
    ).toBe("CURRENCY_MISMATCH");
    // Nothing was written on either side.
    expect(party.ledger.balance(ali).balance).toBe(0);
    expect(service.statement({ accountId: usdCash.id }).total).toBe(0);
    expect(() =>
      service.cashBridge.reverse?.({
        sourceType: "treasury.movement",
        sourceId: "0193a3c4-7e21-7a3b-9c4d-000000000001",
        movementId: "0193a3c4-7e21-7a3b-9c4d-000000000002" as never,
        date: "2026-11-12",
        reason: "",
      })
    ).toThrow("Hareket bulunamadı");
    void k;
  });
});
