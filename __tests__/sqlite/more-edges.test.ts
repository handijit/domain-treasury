import { describe, expect, test } from "vitest";

import {
  commonNextStatuses,
  fieldErrorsOf,
  TREASURY_TEXTS,
} from "../../lib/index";
import type { MovementId, TreasuryError } from "../../lib/index";
import { MISSING, ppm, rate, setup, tl } from "../support/treasury";

const errorOf = (work: () => unknown): TreasuryError => {
  try {
    work();
  } catch (error) {
    return error as TreasuryError;
  }
  throw new Error("expected a refusal");
};

const v = TREASURY_TEXTS.validation;

describe("a deposit held on the party as a kind of its own", () => {
  test("an offset settles an invoice from the deposit; a refund pays the rest back; each can be taken back", () => {
    const { service, party, ali, balanceOf } = setup(
      { depositPartyKind: "deposit" },
      { partyKinds: ["deposit"] }
    );
    const till = service.createAccount({ kind: "cash", name: "Kasa" });
    const held = service.receiveDeposit({
      kind: "deposit",
      accountId: till.id,
      amount: tl(1_000),
      date: "2026-11-12",
      partyAccountId: ali,
    });
    const posting = party.ledger.get(
      service.getMovement(held.deposit.movementId).partyMovementId!
    );
    expect(posting).toMatchObject({
      kind: "deposit",
      side: "credit",
      amount: tl(1_000),
    });
    expect(balanceOf(ali)).toBe(-tl(1_000));
    const invoice = party.ledger.post({
      accountId: ali,
      date: "2026-11-13",
      kind: "invoice",
      side: "debit",
      amount: tl(300),
    });
    const offset = service.offsetDeposit(held.deposit.id, {
      date: "2026-11-14",
      amount: tl(300),
      reference: "FTR-1",
      note: "Fatura mahsubu",
    });
    expect(offset.deposit).toMatchObject({ offset: tl(300), status: "open" });
    // The deposit's credit is down to 700; the offset's collection is there for the invoice,
    // which the ledger's allocation (the host's "faturaya mahsup") closes with it.
    expect(balanceOf(ali)).toBe(-tl(700));
    expect(party.ledger.get(posting!.id)?.openAmount).toBe(tl(700));
    expect(
      party.ledger.autoAllocate(ali).map((each) => [each.debitId, each.amount])
    ).toEqual([[invoice.id, tl(300)]]);
    expect(party.ledger.get(invoice.id)?.openAmount).toBe(0);
    const refunded = service.refundDeposit(held.deposit.id, {
      date: "2026-11-20",
      method: "cash",
    });
    expect(refunded.deposit).toMatchObject({
      refunded: tl(700),
      status: "closed",
    });
    expect(balanceOf(ali)).toBe(0);
    expect(party.ledger.get(posting!.id)?.openAmount).toBe(0);
    // The offset taken back puts the 300 back on the deposit's credit (the ledger keeps the
    // invoice matched, as the archive's did).
    const offsetEvent = offset.events.find((event) => event.kind === "offset")!;
    const refundEvent = refunded.events.find(
      (event) => event.kind === "refund"
    )!;
    service.reverseDepositEvent(refundEvent.id, {
      date: "2026-11-21",
      reason: "yanlış",
    });
    const back = service.reverseDepositEvent(offsetEvent.id, {
      date: "2026-11-21",
      reason: "yanlış",
    });
    expect(back.deposit).toMatchObject({
      offset: 0,
      refunded: 0,
      status: "open",
    });
    expect(balanceOf(ali)).toBe(-tl(700));
    expect(party.ledger.get(invoice.id)?.openAmount).toBe(0);
  });

  test("a deposit off the party, or one taken as a collection before the option, offsets nothing on it", () => {
    const plain = setup();
    const till = plain.service.createAccount({ kind: "cash", name: "Kasa" });
    const before = plain.service.receiveDeposit({
      kind: "deposit",
      accountId: till.id,
      amount: tl(100),
      date: "2026-11-12",
      partyAccountId: plain.ali,
    });
    expect(
      plain.service.offsetDeposit(before.deposit.id, {
        date: "2026-11-13",
        note: "mahsup",
      }).deposit.status
    ).toBe("closed");
    const held = setup(
      { depositPartyKind: "deposit" },
      { partyKinds: ["deposit"] }
    );
    const desk = held.service.createAccount({ kind: "cash", name: "Kasa" });
    const loose = held.service.receiveDeposit({
      kind: "guarantee",
      accountId: desk.id,
      amount: tl(100),
      date: "2026-11-12",
    });
    expect(
      held.service.offsetDeposit(loose.deposit.id, {
        date: "2026-11-13",
        amount: tl(40),
        note: "mahsup",
      }).deposit.offset
    ).toBe(tl(40));
    expect(
      held.service.refundDeposit(loose.deposit.id, { date: "2026-11-13" })
        .deposit.status
    ).toBe("closed");
  });

  test("a deposit kind of the ledger's own words is refused when the service is made", () => {
    for (const kind of ["collection", "payment", "Bad", ""])
      expect(() => setup({ depositPartyKind: kind })).toThrow(TypeError);
  });
});

describe("POS payouts are checked", () => {
  test("their day, their bank, the receipts waiting and the commission", () => {
    const { service } = setup();
    const bank = service.createAccount({ kind: "bank", name: "Banka" });
    const till = service.createAccount({ kind: "cash", name: "Kasa" });
    const usd = service.createAccount({
      kind: "bank",
      name: "Dolar",
      currency: "USD",
    });
    const loose = service.createAccount({ kind: "pos", name: "POS 2" });
    const pos = service.createAccount({
      kind: "pos",
      name: "POS",
      settlementAccountId: bank.id,
      commissionPpm: ppm(2),
    });
    const sale = service.recordMovement({
      accountId: pos.id,
      kind: "income",
      amount: tl(100),
      date: "2026-11-12",
      method: "card",
    });
    const settle = (input: object) =>
      errorOf(() =>
        service.settlePos({
          posAccountId: pos.id,
          movementIds: [sale.id],
          date: "2026-11-13",
          ...input,
        })
      );
    expect(errorOf(() => service.posPending(till.id)).details["reason"]).toBe(
      "NOT_POS_ACCOUNT"
    );
    expect(fieldErrorsOf(settle({ date: "x" }).fields)).toEqual({
      date: v.invalidDate,
    });
    expect(
      fieldErrorsOf(
        errorOf(() =>
          service.settlePos({
            posAccountId: loose.id,
            movementIds: [],
            date: "2026-11-13",
          })
        ).fields
      )
    ).toEqual({ bankAccountId: v.required });
    expect(settle({ bankAccountId: till.id }).details["reason"]).toBe(
      "ACCOUNT_KIND_NOT_ALLOWED"
    );
    expect(settle({ bankAccountId: usd.id }).details["reason"]).toBe(
      "CURRENCY_MISMATCH"
    );
    expect(fieldErrorsOf(settle({ movementIds: [] }).fields)).toEqual({
      movementIds: v.required,
    });
    expect(
      settle({ movementIds: [MISSING as MovementId] }).details["reason"]
    ).toBe("NOT_PENDING");
    expect(fieldErrorsOf(settle({ commission: tl(101) }).fields)).toEqual({
      commission: v.amountPositive,
    });
    // A commission that takes it all writes the commission alone.
    const all = service.settlePos({
      posAccountId: pos.id,
      movementIds: [sale.id],
      date: "2026-11-13",
      commission: tl(100),
    });
    expect(all).toMatchObject({ gross: tl(100), commission: tl(100), net: 0 });
    expect(service.getAccount(bank.id).balance).toBe(0);
  });
});

describe("expected payouts cancelled with their sale", () => {
  test("a cancelled sale's waiting payouts go; an arrived one first needs its settlement reversed", () => {
    const { service, events } = setup({ requireReversalReason: true });
    const bank = service.createAccount({ kind: "bank", name: "Banka" });
    service.createIntermediaryContract({
      name: "Garanti",
      intermediaryKind: "bank",
      merchantNo: "1",
      commissionPpm: ppm(2),
      settlementRule: { days: 1 },
      validFrom: "2026-01-01",
      accountId: bank.id,
    });
    const id = (n: number) => `0193a3c4-7e21-7a3b-9c4d-00000000000${String(n)}`;
    service.generateExpected({
      sourceType: "commercialdocument.document",
      rows: [
        {
          sourceId: id(1),
          date: "2026-11-12",
          gross: tl(100),
          merchantNo: "1",
        },
        {
          sourceId: id(2),
          date: "2026-11-12",
          gross: tl(100),
          merchantNo: "1",
        },
      ],
    });
    const cancel = (input: object) =>
      errorOf(() =>
        service.cancelExpected({
          sourceType: "commercialdocument.document",
          sourceIds: [id(1)],
          reason: "iade",
          ...input,
        })
      );
    expect(
      fieldErrorsOf(cancel({ sourceType: "Bad", sourceIds: [] }).fields)
    ).toEqual({
      sourceType: v.invalidSourceType,
      sourceIds: v.required,
    });
    expect(fieldErrorsOf(cancel({ sourceIds: ["x"] }).fields)).toEqual({
      "sourceIds.0": v.invalidSourceId,
    });
    expect(fieldErrorsOf(cancel({ reason: " " }).fields)).toEqual({
      reason: v.reasonRequired,
    });
    const [second] = service
      .expectations({ from: "2026-11-01", to: "2026-12-31" })
      .rows.filter((row) => row.sourceId === id(2));
    service.settleExpected({
      expectedIds: [second!.id],
      amount: tl(98),
      date: "2026-11-13",
    });
    expect(cancel({ sourceIds: [id(2)] }).details["reason"]).toBe(
      "EXPECTED_RECEIVED"
    );
    const done = service.cancelExpected({
      sourceType: "commercialdocument.document",
      sourceIds: [id(1), id(1), id(3)],
      reason: "iade",
    });
    expect(done.cancelled.map((row) => row.sourceId)).toEqual([id(1)]);
    expect(done.missing).toEqual([id(3)]);
    expect(events.at(-1)).toMatchObject({
      type: "treasury.expected_cancelled",
      reason: "iade",
    });
    expect(
      service.cancelExpected({
        sourceType: "commercialdocument.document",
        sourceIds: [id(3)],
        reason: "x",
      })
    ).toEqual({
      cancelled: [],
      missing: [id(3)],
    });
    // A cancelled sale may be expected again.
    expect(
      service.generateExpected({
        sourceType: "commercialdocument.document",
        rows: [
          {
            sourceId: id(1),
            date: "2026-11-12",
            gross: tl(100),
            merchantNo: "1",
          },
        ],
      }).created
    ).toHaveLength(1);
  });
});

describe("small rules", () => {
  test("the next steps several cheques share", () => {
    expect(commonNextStatuses([])).toEqual([]);
    expect(
      commonNextStatuses([
        { direction: "received", status: "in_portfolio" },
        { direction: "received", status: "sent_for_collection" },
      ])
    ).toEqual(
      ["collected", "bounced"].filter((to) => to !== "bounced").concat([])
    );
    expect(
      commonNextStatuses([
        { direction: "received", status: "sent_for_collection" },
        { direction: "received", status: "pledged" },
      ])
    ).toEqual(["collected", "bounced", "in_portfolio"]);
  });

  test("a dollar amount for a lira party that rounds to nothing is refused", () => {
    const { service, ali } = setup();
    const usd = service.createAccount({
      kind: "cash",
      name: "Dolar",
      currency: "USD",
      allowNegative: true,
    });
    expect(
      fieldErrorsOf(
        errorOf(() =>
          service.recordReceipt({
            accountId: usd.id,
            amount: 1 as never,
            date: "2026-11-12",
            partyAccountId: ali,
            rate: rate(0.000001),
          })
        ).fields
      )
    ).toEqual({ amount: v.amountPositive });
  });

  test("a bank charge on a cheque held in another currency needs the rate", () => {
    const { service } = setup();
    const usd = service.createAccount({
      kind: "bank",
      name: "Dolar",
      currency: "USD",
    });
    const { cheques } = service.enterCheques({
      direction: "received",
      date: "2026-11-12",
      items: [
        {
          kind: "cheque",
          serialNo: "1",
          dueDate: "2026-12-01",
          amount: tl(100),
        },
      ],
    });
    service.transitionCheques({
      chequeIds: [cheques[0]!.id],
      to: "pledged",
      date: "2026-11-13",
      accountId: usd.id,
    });
    expect(
      errorOf(() =>
        service.transitionCheques({
          chequeIds: [cheques[0]!.id],
          to: "bounced",
          date: "2026-11-14",
          fee: tl(1),
        })
      ).details["reason"]
    ).toBe("RATE_REQUIRED");
  });
});
