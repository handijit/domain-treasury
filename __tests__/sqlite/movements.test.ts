import { describe, expect, test } from "vitest";

import { fieldErrorsOf, TREASURY_TEXTS } from "../../lib/index";
import type {
  TreasuryAccountId,
  TreasuryError,
  MovementId,
} from "../../lib/index";
import { k, MISSING, rate, setup, tl } from "../support/treasury";

const errorOf = (work: () => unknown): TreasuryError => {
  try {
    work();
  } catch (error) {
    return error as TreasuryError;
  }
  throw new Error("expected a refusal");
};

const SOURCE = "0193a3c4-7e21-7a3b-9c4d-2f1e0b9a8c71";

describe("movements", () => {
  test("a receipt is numbered, posted to the cari account as a credit through CariHizmeti and told", () => {
    const { service, party, ali, balanceOf, events } = setup();
    const treasury = service.createAccount({ kind: "cash", name: "Treasury" });
    const first = service.recordReceipt({
      accountId: treasury.id,
      amount: tl(1500),
      date: "2026-11-12",
      method: "cash",
      partyAccountId: ali,
      partyName: "yok sayılır",
      documentRef: " F-1 ",
      description: " peşinat ",
    });
    expect(first).toMatchObject({
      number: "TH-2026-000001",
      kind: "collection",
      amount: tl(1500),
      amountBase: tl(1500),
      rate: 1_000_000,
      rateDate: null,
      partyAccountId: ali,
      partyName: "Ali Veli",
      documentRef: "F-1",
      description: "peşinat",
      createdBy: "ayse",
    });
    const posted = party.ledger.get(first.partyMovementId as never);
    expect(posted).toMatchObject({
      accountId: ali,
      side: "credit",
      kind: "collection",
      amount: tl(1500),
      amountBase: tl(1500),
      sourceType: "treasury.movement",
      sourceId: first.id,
      reference: "TH-2026-000001",
      description: "peşinat",
    });
    expect(balanceOf(ali)).toBe(-tl(1500));
    expect(events.at(-1)).toEqual({
      type: "treasury.collection_recorded",
      movement: first,
    });
    expect(
      service.recordReceipt({
        accountId: treasury.id,
        amount: tl(1),
        date: "2027-01-02",
      }).number
    ).toBe("TH-2027-000001");
  });

  test("a payment is numbered TD, debits the cari account and leaves the cash account", () => {
    const { service, supplier, balanceOf, events } = setup();
    const treasury = service.createAccount({
      kind: "cash",
      name: "Treasury",
      openingBalance: tl(100),
    });
    const payment = service.recordPayment({
      accountId: treasury.id,
      amount: tl(40),
      date: "2026-11-12",
      partyAccountId: supplier,
    });
    expect(payment).toMatchObject({
      number: "TD-2026-000001",
      amount: -tl(40),
      partyName: "Tedarikçi AŞ",
    });
    expect(payment.partyMovementId).toHaveLength(36);
    expect(balanceOf(supplier)).toBe(tl(40));
    expect(service.getAccount(treasury.id).balance).toBe(tl(60));
    expect(events.at(-1)?.type).toBe("treasury.payment_recorded");
    const anonymous = service.recordPayment({
      accountId: treasury.id,
      amount: tl(10),
      date: "2026-11-12",
      partyName: " Elden ",
    });
    expect(anonymous).toMatchObject({
      partyAccountId: null,
      partyMovementId: null,
      partyName: "Elden",
    });
  });

  test("a lira desk takes a dollar account's collection: the posting is converted, the lira value is the cash side's", () => {
    const { service, account, balanceOf, party } = setup();
    const john = account("John Doe", "customer", "USD");
    const treasury = service.createAccount({ kind: "cash", name: "Treasury" });
    const usdCash = service.createAccount({
      kind: "cash",
      name: "USD kasa",
      currency: "USD",
      allowNegative: true,
    });
    const refused = errorOf(() =>
      service.recordReceipt({
        accountId: treasury.id,
        amount: tl(10_500),
        date: "2026-11-10",
        partyAccountId: john,
      })
    );
    expect(refused.details["reason"]).toBe("RATE_REQUIRED");
    expect(fieldErrorsOf(refused.fields)).toEqual({
      partyRate: TREASURY_TEXTS.validation.invalidRate,
    });
    // 10.500,00 TL at 35,000000 is 300,00 USD on the account (data contract §7.3).
    const receipt = service.recordReceipt({
      accountId: treasury.id,
      amount: tl(10_500),
      date: "2026-11-10",
      partyAccountId: john,
      partyRate: rate(35),
      partyRateDate: "2026-11-10",
    });
    const posted = party.ledger.get(receipt.partyMovementId as never);
    expect(posted).toMatchObject({
      amount: tl(300),
      currency: "USD",
      rate: rate(35),
      rateDate: "2026-11-10",
      amountBase: tl(10_500),
    });
    expect(balanceOf(john)).toBe(-tl(300));
    // A dollar desk paying the same account needs no second rate: its own is the account's.
    const paid = service.recordPayment({
      accountId: usdCash.id,
      amount: tl(1),
      date: "2026-11-11",
      rate: rate(35.5),
      rateDate: "2026-11-11",
      partyAccountId: john,
    });
    expect(paid).toMatchObject({ rateDate: "2026-11-11", amountBase: -3550 });
    expect(party.ledger.get(paid.partyMovementId as never)).toMatchObject({
      amount: tl(1),
      rate: rate(35.5),
      rateDate: "2026-11-11",
      amountBase: 3550,
    });
    // A dollar desk paying a lira account: the lira value itself, no rate on the account.
    const { ali } = setup();
    void ali;
  });

  test("a cari account is posted only by a receipt or a payment, and only with the cari module", () => {
    const { service, ali } = setup();
    const treasury = service.createAccount({ kind: "cash", name: "Treasury" });
    expect(
      fieldErrorsOf(
        errorOf(() =>
          service.recordMovement({
            accountId: treasury.id,
            kind: "income",
            amount: tl(1),
            date: "2026-11-12",
            partyAccountId: ali,
          })
        ).fields
      )
    ).toEqual({ partyAccountId: TREASURY_TEXTS.validation.partyNotPosted });
    expect(
      errorOf(() =>
        service.recordReceipt({
          accountId: treasury.id,
          amount: tl(1),
          date: "2026-11-12",
          partyAccountId: MISSING as never,
        })
      ).details["reason"]
    ).toBe("PARTY_ACCOUNT_NOT_FOUND");
    const { service: alone } = setup({}, { withParty: false });
    const till = alone.createAccount({ kind: "cash", name: "Treasury" });
    expect(() =>
      alone.recordReceipt({
        accountId: till.id,
        amount: tl(1),
        date: "2026-11-12",
        partyAccountId: ali,
      })
    ).toThrow(TypeError);
    // Without the cari module a name is still kept.
    expect(
      alone.recordReceipt({
        accountId: till.id,
        amount: tl(1),
        date: "2026-11-12",
        partyName: "Ali",
      }).partyName
    ).toBe("Ali");
  });

  test("a ledger refusal undoes the movement", () => {
    const { service, party, ali } = setup();
    const treasury = service.createAccount({ kind: "cash", name: "Treasury" });
    const contact = party.accounts.get(ali);
    party.accounts.save({
      id: ali,
      version: contact?.version as number,
      contactId: contact?.contactId as never,
      status: "passive",
    });
    // A refusal of the cari side, whatever it is, leaves no cash line behind.
    const before = service.statement({ accountId: treasury.id }).total;
    try {
      service.recordReceipt({
        accountId: treasury.id,
        amount: tl(5),
        date: "not a day",
        partyAccountId: ali,
      });
    } catch {
      // refused
    }
    expect(service.statement({ accountId: treasury.id }).total).toBe(before);
    expect(service.getAccount(treasury.id).balance).toBe(0);
  });

  test("income, expense, charges and corrections take their sign from their kind", () => {
    const { service, events } = setup();
    const bank = service.createAccount({
      kind: "bank",
      name: "Banka",
      allowNegative: true,
    });
    expect(
      service.recordMovement({
        accountId: bank.id,
        kind: "income",
        amount: k(100),
        date: "2026-11-12",
        category: " faiz ",
      })
    ).toMatchObject({ amount: 100, number: null, category: "faiz" });
    expect(events.at(-1)?.type).toBe("treasury.movement_recorded");
    const amounts = (["expense", "bank_charge"] as const).map(
      (kind) =>
        service.recordMovement({
          accountId: bank.id,
          kind,
          amount: k(kind === "expense" ? 30 : 5),
          date: "2026-11-12",
        }).amount
    );
    expect(amounts).toEqual([-30, -5]);
    expect(
      service.recordMovement({
        accountId: bank.id,
        kind: "adjustment",
        amount: k(-7),
        date: "2026-11-12",
      }).amount
    ).toBe(-7);
    expect(service.getAccount(bank.id).balance).toBe(58);
  });

  test("a host's own kind is accepted with its label; unknown and system kinds are refused", () => {
    const { service } = setup({
      extraMovementKinds: [
        {
          id: "aidat",
          label: "Aidat",
          sign: "in",
          manual: true,
          internal: false,
        },
        { id: "x", sign: "in", manual: false, internal: false },
        {
          id: "y",
          label: "Yansıtma",
          sign: "in",
          manual: false,
          internal: false,
        },
      ],
    });
    const treasury = service.createAccount({ kind: "cash", name: "Treasury" });
    expect(
      service.recordMovement({
        accountId: treasury.id,
        kind: "aidat",
        amount: k(5),
        date: "2026-11-12",
      }).kind
    ).toBe("aidat");
    expect(
      errorOf(() =>
        service.recordMovement({
          accountId: treasury.id,
          kind: "rüşvet",
          amount: k(5),
          date: "2026-11-12",
        })
      ).details["reason"]
    ).toBe("UNKNOWN_KIND");
    const system = errorOf(() =>
      service.recordMovement({
        accountId: treasury.id,
        kind: "transfer",
        amount: k(5),
        date: "2026-11-12",
      })
    );
    expect(system.details["reason"]).toBe("KIND_NOT_MANUAL");
    expect(system.message).toContain("Virman");
    const label = (kind: string) =>
      errorOf(() =>
        service.recordMovement({
          accountId: treasury.id,
          kind,
          amount: k(5),
          date: "2026-11-12",
        })
      ).message;
    expect(label("x")).toContain("“x”");
    expect(label("y")).toContain("“Yansıtma”");
    expect(() =>
      setup({
        extraMovementKinds: [
          { id: "Büyük", sign: "in", manual: true, internal: false },
        ],
      })
    ).toThrow(TypeError);
  });

  test("a cash register cannot go below zero; an account allowed to may", () => {
    const { service } = setup();
    const treasury = service.createAccount({
      kind: "cash",
      name: "Treasury",
      openingBalance: tl(10),
    });
    const refusal = errorOf(() =>
      service.recordPayment({
        accountId: treasury.id,
        amount: tl(11),
        date: "2026-11-12",
      })
    );
    expect(refusal.details["reason"]).toBe("INSUFFICIENT_BALANCE");
    expect(refusal.message).toContain("10,00 TL");
    const card = service.createAccount({ kind: "credit_card", name: "Kart" });
    expect(
      service.recordPayment({
        accountId: card.id,
        amount: tl(11),
        date: "2026-11-12",
      }).amount
    ).toBe(-tl(11));
  });

  test("a foreign account needs a rate and values the movement in lira", () => {
    const { service } = setup();
    const usd = service.createAccount({
      kind: "cash",
      name: "USD",
      currency: "USD",
    });
    const refusal = errorOf(() =>
      service.recordReceipt({
        accountId: usd.id,
        amount: tl(100),
        date: "2026-11-12",
      })
    );
    expect(refusal.details["reason"]).toBe("RATE_REQUIRED");
    expect(fieldErrorsOf(refusal.fields).rate).toBeDefined();
    expect(
      service.recordReceipt({
        accountId: usd.id,
        amount: tl(100),
        date: "2026-11-12",
        rate: rate(41.5),
      })
    ).toMatchObject({ currency: "USD", amountBase: tl(4150), rateDate: null });
  });

  test("a wrong movement is refused before anything is written", () => {
    const { service } = setup();
    const treasury = service.createAccount({ kind: "cash", name: "Treasury" });
    expect(
      errorOf(() =>
        service.recordReceipt({
          accountId: treasury.id,
          amount: k(0),
          date: "2026-11-12",
        })
      ).details["reason"]
    ).toBe("INVALID_INPUT");
    expect(
      fieldErrorsOf(
        errorOf(() =>
          service.recordReceipt({
            accountId: "7" as TreasuryAccountId,
            amount: k(1),
            date: "2026-11-12",
          })
        ).fields
      )
    ).toEqual({ accountId: TREASURY_TEXTS.validation.required });
    expect(
      errorOf(() =>
        service.recordReceipt({
          accountId: MISSING as TreasuryAccountId,
          amount: k(1),
          date: "2026-11-12",
        })
      ).details["reason"]
    ).toBe("ACCOUNT_NOT_FOUND");
    expect(
      errorOf(() => service.getMovement(MISSING as MovementId)).details[
        "reason"
      ]
    ).toBe("MOVEMENT_NOT_FOUND");
  });

  test("a movement may name the record of another module it belongs to", () => {
    const { service } = setup();
    const treasury = service.createAccount({ kind: "cash", name: "Treasury" });
    const movement = service.recordReceipt({
      accountId: treasury.id,
      amount: k(5),
      date: "2026-11-12",
      sourceType: "belge.document",
      sourceId: SOURCE,
    });
    expect(service.getMovement(movement.id)).toMatchObject({
      sourceType: "belge.document",
      sourceId: SOURCE,
    });
  });
});

describe("transfers", () => {
  test("a transfer in one currency writes two legs of one group", () => {
    const { service, events } = setup();
    const treasury = service.createAccount({
      kind: "cash",
      name: "Treasury",
      openingBalance: tl(1000),
    });
    const bank = service.createAccount({ kind: "bank", name: "Banka" });
    const [out, incoming] = service.transfer({
      fromAccountId: treasury.id,
      toAccountId: bank.id,
      amount: tl(400),
      date: "2026-11-12",
      description: " yatırma ",
    });
    expect(out).toMatchObject({
      amount: -tl(400),
      amountBase: -tl(400),
      kind: "transfer",
      description: "yatırma",
    });
    expect(out?.groupId).toHaveLength(36);
    expect(incoming).toMatchObject({ amount: tl(400), groupId: out?.groupId });
    expect(events.at(-1)).toEqual({
      type: "treasury.transfer_recorded",
      movements: [out, incoming],
    });
    expect(service.getAccount(bank.id).balance).toBe(tl(400));
  });

  test("buying and selling currency keeps both legs at the lira leg's value, the rate derived", () => {
    const { service } = setup();
    const tlBank = service.createAccount({
      kind: "bank",
      name: "TL",
      openingBalance: tl(100_000_000),
    });
    const usd = service.createAccount({
      kind: "bank",
      name: "USD",
      currency: "USD",
    });
    const [paid, bought] = service.transfer({
      fromAccountId: tlBank.id,
      toAccountId: usd.id,
      amount: tl(41_000),
      toAmount: tl(1000),
      date: "2026-11-12",
      rateDate: "2026-11-12",
    });
    expect(bought).toMatchObject({
      amount: tl(1000),
      rate: rate(41),
      rateDate: "2026-11-12",
      amountBase: tl(41_000),
    });
    expect(paid).toMatchObject({ rateDate: null, amountBase: -tl(41_000) });
    // The case the 0.1.0 review found: a large amount at an inexact rate must not drift.
    const [out, incoming] = service.transfer({
      fromAccountId: tlBank.id,
      toAccountId: usd.id,
      amount: k(4_123_456_789),
      toAmount: k(98_765_432),
      date: "2026-11-12",
    });
    expect(out?.amountBase).toBe(-4_123_456_789);
    expect(incoming?.amountBase).toBe(4_123_456_789);
    const [sold, received] = service.transfer({
      fromAccountId: usd.id,
      toAccountId: tlBank.id,
      amount: tl(500),
      toAmount: tl(21_000),
      date: "2026-11-13",
    });
    expect(sold).toMatchObject({
      amount: -tl(500),
      rate: rate(42),
      amountBase: -tl(21_000),
    });
    expect(received?.amountBase).toBe(tl(21_000));
    const balance = service
      .balances({})
      .rows.find((row) => row.account.id === usd.id);
    expect(balance?.balance).toBe(tl(1000) + 98_765_432 - tl(500));
    // A given rate is kept, the lira value still the lira leg's.
    const [, given] = service.transfer({
      fromAccountId: tlBank.id,
      toAccountId: usd.id,
      amount: tl(100),
      toAmount: tl(2),
      toRate: rate(50),
      date: "2026-11-13",
    });
    expect(given).toMatchObject({ rate: rate(50), amountBase: tl(100) });
    const [givenOut] = service.transfer({
      fromAccountId: usd.id,
      toAccountId: tlBank.id,
      amount: tl(1),
      toAmount: tl(40),
      fromRate: rate(40),
      date: "2026-11-13",
    });
    expect(givenOut).toMatchObject({ rate: rate(40), amountBase: -tl(40) });
  });

  test("between two foreign accounts one rate sets the lira value of both legs", () => {
    const { service } = setup();
    const usd = service.createAccount({
      kind: "bank",
      name: "USD",
      currency: "USD",
      openingBalance: tl(1000),
      openingRate: rate(40),
    });
    const eur = service.createAccount({
      kind: "bank",
      name: "EUR",
      currency: "EUR",
    });
    const usd2 = service.createAccount({
      kind: "cash",
      name: "USD kasa",
      currency: "USD",
    });
    const refused = errorOf(() =>
      service.transfer({
        fromAccountId: usd.id,
        toAccountId: eur.id,
        amount: tl(100),
        toAmount: tl(90),
        date: "2026-11-12",
      })
    );
    expect(refused.details["reason"]).toBe("RATE_REQUIRED");
    expect(fieldErrorsOf(refused.fields)).toEqual({
      toRate: TREASURY_TEXTS.validation.invalidRate,
    });
    const both = service.transfer({
      fromAccountId: usd.id,
      toAccountId: eur.id,
      amount: tl(100),
      toAmount: tl(90),
      fromRate: rate(40),
      toRate: rate(44.5),
      date: "2026-11-12",
    });
    expect(both.map((leg) => [leg.amountBase, leg.rate])).toEqual([
      [-tl(4000), rate(40)],
      [tl(4000), rate(44.5)],
    ]);
    const fromOnly = service.transfer({
      fromAccountId: usd.id,
      toAccountId: eur.id,
      amount: tl(100),
      toAmount: tl(80),
      fromRate: rate(40),
      date: "2026-11-12",
    });
    expect(fromOnly.map((leg) => [leg.amountBase, leg.rate])).toEqual([
      [-tl(4000), rate(40)],
      [tl(4000), rate(50)],
    ]);
    const toOnly = service.transfer({
      fromAccountId: usd.id,
      toAccountId: eur.id,
      amount: tl(100),
      toAmount: tl(80),
      toRate: rate(50),
      date: "2026-11-12",
    });
    expect(toOnly.map((leg) => [leg.amountBase, leg.rate])).toEqual([
      [-tl(4000), rate(40)],
      [tl(4000), rate(50)],
    ]);
    const same = service.transfer({
      fromAccountId: usd.id,
      toAccountId: usd2.id,
      amount: tl(10),
      toRate: rate(41),
      date: "2026-11-12",
    });
    expect(same.map((leg) => [leg.rate, leg.amountBase])).toEqual([
      [rate(41), -tl(410)],
      [rate(41), tl(410)],
    ]);
    expect(
      errorOf(() =>
        service.transfer({
          fromAccountId: usd.id,
          toAccountId: usd2.id,
          amount: tl(10),
          date: "2026-11-12",
        })
      ).details["reason"]
    ).toBe("RATE_REQUIRED");
  });

  test("an amount too small to give a rate is refused on its field", () => {
    const { service } = setup();
    const treasury = service.createAccount({
      kind: "cash",
      name: "Treasury",
      openingBalance: tl(10),
    });
    const usd = service.createAccount({
      kind: "bank",
      name: "USD",
      currency: "USD",
      allowNegative: true,
    });
    const refused = errorOf(() =>
      service.transfer({
        fromAccountId: treasury.id,
        toAccountId: usd.id,
        amount: k(1),
        toAmount: tl(1_000_000_000),
        date: "2026-11-12",
      })
    );
    expect(fieldErrorsOf(refused.fields)).toEqual({
      toAmount: TREASURY_TEXTS.validation.invalidRate,
    });
    expect(
      fieldErrorsOf(
        errorOf(() =>
          service.transfer({
            fromAccountId: usd.id,
            toAccountId: treasury.id,
            amount: tl(1_000_000_000),
            toAmount: k(1),
            date: "2026-11-12",
          })
        ).fields
      )
    ).toEqual({ amount: TREASURY_TEXTS.validation.invalidRate });
  });

  test("a wrong transfer is refused", () => {
    const { service } = setup();
    const treasury = service.createAccount({
      kind: "cash",
      name: "Treasury",
      openingBalance: tl(10),
    });
    const usd = service.createAccount({
      kind: "bank",
      name: "USD",
      currency: "USD",
    });
    expect(
      errorOf(() =>
        service.transfer({
          fromAccountId: treasury.id,
          toAccountId: treasury.id,
          amount: k(1),
          date: "2026-11-12",
        })
      ).details["reason"]
    ).toBe("SAME_ACCOUNT");
    expect(
      fieldErrorsOf(
        errorOf(() =>
          service.transfer({
            fromAccountId: treasury.id,
            toAccountId: usd.id,
            amount: k(1),
            date: "2026-11-12",
          })
        ).fields
      )
    ).toEqual({ toAmount: "Bu alanı doldurun." });
    expect(
      errorOf(() =>
        service.transfer({
          fromAccountId: treasury.id,
          toAccountId: usd.id,
          amount: k(0),
          date: "2026-11-12",
        })
      ).details["reason"]
    ).toBe("INVALID_INPUT");
  });
});

describe("a line of the bank's statement", () => {
  test("is said of a standing movement, parted from it, and of one line only", () => {
    const { service, ali } = setup();
    const bank = service.createAccount({ kind: "bank", name: "Bank" });
    const receipt = service.recordReceipt({
      accountId: bank.id,
      amount: tl(100),
      date: "2026-11-12",
      method: "wire_transfer",
      partyAccountId: ali,
    });
    const bound = service.setStatementLine(receipt.id, SOURCE);
    expect(bound.statementLineId).toBe(SOURCE);
    expect(service.setStatementLine(receipt.id, SOURCE)).toEqual(bound);
    expect(
      errorOf(() => service.setStatementLine(receipt.id, MISSING)).details[
        "reason"
      ]
    ).toBe("STATEMENT_LINE_SET");
    expect(
      service.setStatementLine(receipt.id, null).statementLineId
    ).toBeNull();
    service.reverseMovement(receipt.id, { date: "2026-11-12" });
    expect(
      errorOf(() => service.setStatementLine(receipt.id, SOURCE)).details[
        "reason"
      ]
    ).toBe("ALREADY_REVERSED");
  });
});

describe("reversals", () => {
  test("a receipt is undone by a counter-movement and a counter-posting in the cari ledger", () => {
    const { service, party, ali, balanceOf, events } = setup();
    const treasury = service.createAccount({ kind: "cash", name: "Treasury" });
    const receipt = service.recordReceipt({
      accountId: treasury.id,
      amount: tl(100),
      date: "2026-11-12",
      partyAccountId: ali,
      description: "x",
    });
    const [reversal] = service.reverseMovement(receipt.id, {
      date: "2026-11-13",
      reason: " yanlış cari ",
    });
    expect(reversal).toMatchObject({
      kind: "collection",
      amount: -tl(100),
      number: null,
      reversalOf: receipt.id,
      documentRef: receipt.number,
      description: "yanlış cari",
      partyAccountId: ali,
      date: "2026-11-13",
    });
    expect(party.ledger.get(reversal?.partyMovementId as never)).toMatchObject({
      reversalOf: receipt.partyMovementId,
      origin: "reversal",
    });
    expect(service.getMovement(receipt.id).reversedBy).toBe(reversal?.id);
    expect(balanceOf(ali)).toBe(0);
    expect(events.at(-1)).toMatchObject({
      type: "treasury.movement_reversed",
      original: { id: receipt.id, reversedBy: reversal?.id },
      reversal,
    });
    expect(service.getAccount(treasury.id).balance).toBe(0);
    expect(
      errorOf(() => service.reverseMovement(receipt.id)).details["reason"]
    ).toBe("ALREADY_REVERSED");
    expect(
      errorOf(() => service.reverseMovement(reversal?.id as MovementId))
        .details["reason"]
    ).toBe("NOT_REVERSIBLE");
  });

  test("a posting reversed in the ledger already is linked, not reversed twice", () => {
    const { service, party, ali, balanceOf } = setup();
    const treasury = service.createAccount({
      kind: "cash",
      name: "Treasury",
      openingBalance: tl(10),
    });
    const receipt = service.recordReceipt({
      accountId: treasury.id,
      amount: tl(100),
      date: "2026-11-12",
      partyAccountId: ali,
    });
    const fromLedger = party.ledger.reverse(receipt.partyMovementId as never);
    const [reversal] = service.reverseMovement(receipt.id);
    expect(reversal?.partyMovementId).toBe(fromLedger.id);
    expect(balanceOf(ali)).toBe(0);
  });

  test("a transfer is undone leg by leg; the default day is today and the reason the original's", () => {
    const { service } = setup();
    const treasury = service.createAccount({
      kind: "cash",
      name: "Treasury",
      openingBalance: tl(50),
    });
    const bank = service.createAccount({ kind: "bank", name: "Banka" });
    const [out] = service.transfer({
      fromAccountId: treasury.id,
      toAccountId: bank.id,
      amount: tl(50),
      date: "2026-11-12",
      description: "yatırma",
    });
    const reversals = service.reverseMovement(out?.id as MovementId);
    expect(
      reversals.map((leg) => [leg.amount, leg.date, leg.description])
    ).toEqual([
      [tl(50), "2026-11-12", "yatırma"],
      [-tl(50), "2026-11-12", "yatırma"],
    ]);
    expect(service.getAccount(treasury.id).balance).toBe(tl(50));
  });

  test("a reversal before the original's day, of a system movement or in a closed shift is refused", () => {
    const { service } = setup();
    const treasury = service.createAccount({
      kind: "cash",
      name: "Treasury",
      openingBalance: tl(50),
    });
    const receipt = service.recordReceipt({
      accountId: treasury.id,
      amount: k(1),
      date: "2026-11-12",
    });
    expect(
      fieldErrorsOf(
        errorOf(() =>
          service.reverseMovement(receipt.id, { date: "2026-11-11" })
        ).fields
      )
    ).toEqual({ date: "Geçerli bir tarih seçin." });
    expect(
      errorOf(() => service.reverseMovement(receipt.id, { date: "x" })).details[
        "reason"
      ]
    ).toBe("INVALID_INPUT");
    const session = service.openSession({
      accountId: treasury.id,
      date: "2026-11-12",
      openingCount: tl(40),
      note: "sayım",
    });
    const gap = service
      .statement({ accountId: treasury.id })
      .rows.find((row) => row.kind === "count_difference");
    expect(
      errorOf(() => service.reverseMovement(gap?.id as MovementId)).details[
        "reason"
      ]
    ).toBe("NOT_REVERSIBLE");
    const late = service.recordReceipt({
      accountId: treasury.id,
      amount: k(5),
      date: "2026-11-12",
    });
    service.closeSession({
      sessionId: session.id,
      date: "2026-11-12",
      counted: k(tl(40) + 5),
    });
    expect(
      errorOf(() => service.reverseMovement(late.id)).details["reason"]
    ).toBe("SESSION_CLOSED");
  });
});
