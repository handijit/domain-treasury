import { describe, expect, test } from "vitest";

import { fieldErrorsOf, TREASURY_TEXTS } from "../../lib/index";
import type {
  DepositEventId,
  DepositId,
  TreasuryAccountId,
  TreasuryError,
} from "../../lib/index";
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

describe("deposits and guarantees", () => {
  test("a deposit is received on a numbered receipt and posted to the cari as a credit", () => {
    const { service, ali, balanceOf, events } = setup();
    const till = service.createAccount({ kind: "cash", name: "Treasury" });
    service.createReceiptBook({ series: "D", firstNo: 1, lastNo: 9 });
    const { deposit, events: steps } = service.receiveDeposit({
      kind: "deposit",
      accountId: till.id,
      amount: tl(1_000),
      date: "2026-11-12",
      method: "cash",
      partyAccountId: ali,
      sourceType: "uye.rental",
      sourceId: MISSING,
      note: " enstrüman ",
      printedSeries: "D",
      printedNo: 1,
    });
    expect(deposit).toMatchObject({
      version: 1,
      kind: "deposit",
      accountId: till.id,
      partyAccountId: ali,
      partyName: "Ali Veli",
      date: "2026-11-12",
      amount: tl(1_000),
      currency: "TRY",
      amountBase: tl(1_000),
      refunded: 0,
      offset: 0,
      remaining: tl(1_000),
      status: "open",
      sourceType: "uye.rental",
      sourceId: MISSING,
      note: "enstrüman",
    });
    expect(steps).toMatchObject([
      { kind: "received", amount: tl(1_000), movementId: deposit.movementId },
    ]);
    const movement = service.getMovement(deposit.movementId);
    expect(movement).toMatchObject({
      kind: "deposit",
      number: "TH-2026-000001",
      amount: tl(1_000),
      method: "cash",
      sourceType: "treasury.deposit",
      sourceId: deposit.id,
      printedSeries: "D",
      printedNo: 1,
    });
    expect(balanceOf(ali)).toBe(tl(-1_000));
    expect(service.getAccount(till.id).balance).toBe(tl(1_000));
    expect(events.at(-1)).toMatchObject({
      type: "treasury.deposit_event",
      event: { kind: "received" },
      movement: { id: movement.id },
    });
    // Only the deposit's own operations take it back.
    expect(
      errorOf(() => service.reverseMovement(movement.id)).details["reason"]
    ).toBe("NOT_REVERSIBLE");
    expect(service.receiptData(movement.id)).toMatchObject({
      kind: "collection",
      movementKind: "deposit",
      printedSeries: "D",
      printedNo: 1,
    });
  });

  test("refunds and offsets take what is held, close the deposit at nought, and each can be taken back", () => {
    const { service, ali, balanceOf } = setup();
    const till = service.createAccount({ kind: "cash", name: "Treasury" });
    const bank = service.createAccount({
      kind: "bank",
      name: "Banka",
      openingBalance: tl(5_000),
    });
    const { deposit } = service.receiveDeposit({
      kind: "guarantee",
      accountId: till.id,
      amount: tl(1_000),
      date: "2026-11-12",
      partyAccountId: ali,
    });
    const refunded = service.refundDeposit(deposit.id, {
      date: "2026-11-12",
      amount: tl(300),
      accountId: bank.id,
      method: "wire_transfer",
      note: " kısmi ",
    });
    expect(refunded.deposit).toMatchObject({
      refunded: tl(300),
      remaining: tl(700),
      status: "open",
    });
    const refund = service.getMovement(
      refunded.events.at(-1)?.movementId as never
    );
    expect(refund).toMatchObject({
      kind: "guarantee_refund",
      number: "TD-2026-000001",
      accountId: bank.id,
      amount: tl(-300),
      method: "wire_transfer",
      description: "kısmi",
      partyAccountId: ali,
    });
    expect(service.receiptData(refund.id)).toMatchObject({
      kind: "payment",
      movementKind: "guarantee_refund",
    });
    expect(balanceOf(ali)).toBe(tl(-700));
    const offset = service.offsetDeposit(deposit.id, {
      date: "2026-11-13",
      amount: tl(200),
      reference: " Kasım aidatı ",
      note: "aidata mahsup",
    });
    expect(offset.events.at(-1)).toMatchObject({
      kind: "offset",
      amount: tl(200),
      movementId: null,
      reference: "Kasım aidatı",
      note: "aidata mahsup",
    });
    expect(
      errorOf(() =>
        service.refundDeposit(deposit.id, {
          date: "2026-11-13",
          amount: tl(501),
        })
      ).message
    ).toBe("Tutar eldeki 500,00 TL tutarını aşıyor.");
    // The rest by default: the deposit closes.
    const closed = service.refundDeposit(deposit.id, { date: "2026-11-13" });
    expect(closed.deposit).toMatchObject({
      refunded: tl(800),
      offset: tl(200),
      remaining: 0,
      status: "closed",
    });
    expect(
      errorOf(() =>
        service.offsetDeposit(deposit.id, { date: "2026-11-13", note: "x" })
      ).details["reason"]
    ).toBe("DEPOSIT_CLOSED");
    // The receipt cannot be taken back while refunds and offsets stand.
    const [received, firstRefund, theOffset, lastRefund] = closed.events;
    expect(
      errorOf(() =>
        service.reverseDepositEvent(received?.id as DepositEventId, {
          date: "2026-11-13",
        })
      ).details["reason"]
    ).toBe("DEPOSIT_EVENT_NOT_REVERSIBLE");
    const undone = service.reverseDepositEvent(
      lastRefund?.id as DepositEventId,
      { date: "2026-11-13", reason: "yanlış" }
    );
    expect(undone.deposit).toMatchObject({
      refunded: tl(300),
      remaining: tl(500),
      status: "open",
    });
    expect(undone.events.at(-1)).toMatchObject({
      kind: "refund_cancelled",
      amount: tl(500),
      reverses: lastRefund?.id,
      note: "yanlış",
    });
    expect(
      errorOf(() =>
        service.reverseDepositEvent(lastRefund?.id as DepositEventId, {
          date: "2026-11-13",
        })
      ).details["reason"]
    ).toBe("DEPOSIT_EVENT_NOT_REVERSIBLE");
    expect(
      errorOf(() =>
        service.reverseDepositEvent(
          undone.events.at(-1)?.id as DepositEventId,
          { date: "2026-11-13" }
        )
      ).details["reason"]
    ).toBe("DEPOSIT_EVENT_NOT_REVERSIBLE");
    expect(
      service.reverseDepositEvent(theOffset?.id as DepositEventId, {
        date: "2026-11-13",
      }).deposit
    ).toMatchObject({ offset: 0, remaining: tl(700) });
    service.reverseDepositEvent(firstRefund?.id as DepositEventId, {
      date: "2026-11-13",
    });
    const cancelled = service.reverseDepositEvent(
      received?.id as DepositEventId,
      { date: "2026-11-13" }
    );
    expect(cancelled.deposit).toMatchObject({
      status: "cancelled",
      refunded: 0,
      offset: 0,
    });
    expect(cancelled.events.at(-1)?.kind).toBe("cancelled");
    expect(balanceOf(ali)).toBe(0);
    expect(service.getAccount(till.id).balance).toBe(0);
    expect(service.getAccount(bank.id).balance).toBe(tl(5_000));
    expect(
      errorOf(() => service.refundDeposit(deposit.id, { date: "2026-11-13" }))
        .details["reason"]
    ).toBe("DEPOSIT_CLOSED");
  });

  test("a deposit off the ledger and in another currency; the inputs are checked", () => {
    const { service } = setup();
    const usd = service.createAccount({
      kind: "cash",
      name: "USD",
      currency: "USD",
    });
    const till = service.createAccount({ kind: "cash", name: "TL" });
    expect(
      errorOf(() =>
        service.receiveDeposit({
          kind: "deposit",
          accountId: usd.id,
          amount: tl(100),
          date: "2026-11-12",
        })
      ).details["reason"]
    ).toBe("RATE_REQUIRED");
    const { deposit } = service.receiveDeposit({
      kind: "deposit",
      accountId: usd.id,
      amount: tl(100),
      date: "2026-11-12",
      rate: rate(40),
      rateDate: "2026-11-12",
      partyName: " Misafir ",
    });
    expect(deposit).toMatchObject({
      partyAccountId: null,
      partyName: "Misafir",
      currency: "USD",
      rate: rate(40),
      amountBase: tl(4_000),
    });
    expect(
      errorOf(() =>
        service.refundDeposit(deposit.id, {
          date: "2026-11-12",
          accountId: till.id,
          rate: rate(41),
        })
      ).details["reason"]
    ).toBe("CURRENCY_MISMATCH");
    const back = service.refundDeposit(deposit.id, {
      date: "2026-11-12",
      rate: rate(41),
      rateDate: "2026-11-12",
    });
    expect(
      service.getMovement(back.events.at(-1)?.movementId as never)
    ).toMatchObject({
      amount: tl(-100),
      amountBase: tl(-4_100),
      partyMovementId: null,
    });
    expect(
      fieldErrorsOf(
        errorOf(() =>
          service.receiveDeposit({
            kind: "x" as never,
            accountId: "x" as TreasuryAccountId,
            amount: 0 as never,
            date: "2026-02-30",
            rate: 0 as never,
            rateDate: "x",
            partyAccountId: "x" as never,
            partyRate: -1 as never,
            partyName: "n".repeat(121),
            note: "n".repeat(501),
            sourceType: "X",
            sourceId: "x",
            method: "x" as never,
            printedNo: 1,
          })
        ).fields
      )
    ).toEqual({
      kind: v.required,
      accountId: v.required,
      amount: v.amountPositive,
      date: v.invalidDate,
      rate: v.invalidRate,
      rateDate: v.invalidDate,
      partyAccountId: v.required,
      partyRate: v.invalidRate,
      partyName: "En çok 120 karakter yazın.",
      note: "En çok 500 karakter yazın.",
      sourceType: v.invalidSourceType,
      sourceId: v.invalidSourceId,
      method: v.required,
      printedSeries: v.required,
    });
  });

  test("a refund's and an offset's inputs are checked; a missing deposit or step is told", () => {
    const { service } = setup({ requireReversalReason: true });
    const till = service.createAccount({ kind: "cash", name: "Treasury" });
    const { deposit, events } = service.receiveDeposit({
      kind: "deposit",
      accountId: till.id,
      amount: tl(100),
      date: "2026-11-12",
    });
    expect(
      fieldErrorsOf(
        errorOf(() =>
          service.refundDeposit(deposit.id, {
            date: "2026-11-11",
            amount: 0 as never,
            method: "x" as never,
          })
        ).fields
      )
    ).toEqual({
      method: v.required,
      date: v.invalidDate,
      amount: v.amountPositive,
    });
    expect(
      fieldErrorsOf(
        errorOf(() =>
          service.offsetDeposit(deposit.id, { date: "x", note: " " })
        ).fields
      )
    ).toEqual({ note: v.required, date: v.invalidDate });
    expect(
      errorOf(() =>
        service.refundDeposit(MISSING as DepositId, { date: "2026-11-12" })
      ).details["reason"]
    ).toBe("DEPOSIT_NOT_FOUND");
    expect(
      errorOf(() => service.reverseDepositEvent(MISSING as DepositEventId))
        .details["reason"]
    ).toBe("DEPOSIT_EVENT_NOT_FOUND");
    const received = events[0]?.id as DepositEventId;
    expect(
      fieldErrorsOf(
        errorOf(() =>
          service.reverseDepositEvent(received, {
            date: "2026-11-11",
            reason: "x",
          })
        ).fields
      )
    ).toEqual({ date: v.invalidDate });
    expect(
      fieldErrorsOf(errorOf(() => service.reverseDepositEvent(received)).fields)
    ).toEqual({ reason: v.reasonRequired });
    expect(
      service.reverseDepositEvent(received, { reason: "yanlış" }).deposit.status
    ).toBe("cancelled");
  });

  test("deposits are listed newest first and filtered", () => {
    const { service, ali } = setup();
    const till = service.createAccount({ kind: "cash", name: "Treasury" });
    const first = service.receiveDeposit({
      kind: "deposit",
      accountId: till.id,
      amount: tl(10),
      date: "2026-11-10",
      partyAccountId: ali,
    }).deposit;
    const second = service.receiveDeposit({
      kind: "guarantee",
      accountId: till.id,
      amount: tl(20),
      date: "2026-11-12",
      sourceType: "uye.contract",
      sourceId: MISSING,
    }).deposit;
    service.refundDeposit(first.id, { date: "2026-11-12" });
    expect(service.listDeposits().map((each) => each.id)).toEqual([
      second.id,
      first.id,
    ]);
    expect(service.listDeposits({ kind: "deposit" })).toHaveLength(1);
    expect(service.listDeposits({ status: "open" })[0]?.id).toBe(second.id);
    expect(service.listDeposits({ partyAccountId: ali })[0]?.id).toBe(first.id);
    expect(
      service.listDeposits({ sourceType: "uye.contract", sourceId: MISSING })
    ).toHaveLength(1);
    expect(
      service.getDeposit(first.id).events.map((each) => each.kind)
    ).toEqual(["received", "refund"]);
    expect(
      errorOf(() => service.getDeposit(MISSING as DepositId)).details["reason"]
    ).toBe("DEPOSIT_NOT_FOUND");
  });
});

test("a cash deposit of a closed day is taken back on the day it is noticed", () => {
  const { service, ali, balanceOf } = setup();
  const till = service.createAccount({ kind: "cash", name: "Kasa" });
  const session = service.openSession({
    accountId: till.id,
    date: "2026-11-12",
  });
  const { deposit, events } = service.receiveDeposit({
    kind: "guarantee",
    accountId: till.id,
    amount: tl(5_000),
    date: "2026-11-12",
    partyAccountId: ali,
  });
  const owedBefore = balanceOf(ali);
  const closed = service.closeSession({
    sessionId: session.id,
    date: "2026-11-12",
    counted: tl(5_000),
  });
  const before = service.sessionSummary(session.id);

  const undone = service.reverseDepositEvent(events[0]!.id, {
    date: "2026-11-13",
    reason: "yanlış kişi",
  });
  expect(undone.deposit).toMatchObject({ id: deposit.id, status: "cancelled" });
  const back = service.getMovement(undone.events.at(-1)?.movementId as never);
  expect(back).toMatchObject({
    kind: "adjustment",
    amount: tl(-5_000),
    date: "2026-11-13",
    description: "yanlış kişi",
    reversalOf: null,
  });
  expect(back.sessionId).not.toBe(closed.id);
  expect(service.getAccount(till.id).balance).toBe(0);
  // The closed day keeps its figures; only the till's balance now has changed.
  expect(service.sessionSummary(session.id)).toEqual({
    ...before,
    account: service.getAccount(till.id),
  });
  expect(owedBefore).toBe(tl(-5_000));
  expect(balanceOf(ali)).toBe(0);
});
