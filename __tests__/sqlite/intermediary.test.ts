import { describe, expect, test } from "vitest";

import { fieldErrorsOf, TREASURY_TEXTS } from "../../lib/index";
import type {
  ExpectedReceiptId,
  IntermediaryContractId,
  TreasuryAccountId,
  TreasuryError,
} from "../../lib/index";
import { k, MISSING, ppm, rate, setup, tl } from "../support/treasury";

const errorOf = (work: () => unknown): TreasuryError => {
  try {
    work();
  } catch (error) {
    return error as TreasuryError;
  }
  throw new Error("expected a refusal");
};

const v = TREASURY_TEXTS.validation;

/** UUIDv7s for the sales, readable in failures. */
const sale = (n: number): string =>
  `0193a3c4-7e21-7a3b-9c4d-${String(n).padStart(12, "0")}`;

const withBank = (options = {}) => {
  const context = setup(options);
  const bank = context.service.createAccount({ kind: "bank", name: "Garanti" });
  const contract = (input: Record<string, unknown> = {}) =>
    context.service.createIntermediaryContract({
      name: "Garanti POS",
      intermediaryKind: "bank",
      merchantNo: "123",
      commissionPpm: ppm(1.7925),
      settlementRule: { days: 1 },
      validFrom: "2026-01-01",
      accountId: bank.id,
      ...input,
    });
  return { ...context, bank, contract };
};

describe("intermediary contracts", () => {
  test("terms are kept with their rule's defaults; validities of one key never overlap", () => {
    const { service, bank, contract } = withBank();
    const first = contract({
      cardType: " bireysel ",
      fixedFee: tl(0.25),
      validTo: "2026-06-30",
      note: " ana ",
    });
    expect(first).toMatchObject({
      version: 1,
      name: "Garanti POS",
      intermediaryKind: "bank",
      merchantNo: "123",
      cardType: "bireysel",
      installments: 1,
      foreignCard: false,
      commissionPpm: 17_925,
      fixedFee: 25,
      settlementRule: { days: 1, perInstallment: false, periodDays: 30 },
      validFrom: "2026-01-01",
      validTo: "2026-06-30",
      accountId: bank.id,
      isActive: true,
      note: "ana",
    });
    const overlap = errorOf(() =>
      contract({ cardType: "bireysel", validFrom: "2026-06-30" })
    );
    expect(overlap.details["reason"]).toBe("CONTRACT_OVERLAP");
    expect(overlap.message).toContain("2026-01-01");
    // The next day, another card type, instalment count or a foreign card: no overlap.
    const second = contract({ cardType: "bireysel", validFrom: "2026-07-01" });
    contract({ cardType: "ticari" });
    contract({ installments: 3 });
    contract({ foreignCard: true });
    expect(
      errorOf(() =>
        service.updateIntermediaryContract(first.id, first.version, {
          validTo: null,
        })
      ).details["reason"]
    ).toBe("CONTRACT_OVERLAP");
    const moved = service.updateIntermediaryContract(
      second.id,
      second.version,
      {
        name: " Garanti ",
        intermediaryKind: "payment_institution",
        commissionPpm: ppm(2),
        fixedFee: tl(1),
        settlementRule: { days: 3, perInstallment: true, periodDays: 15 },
        merchantNo: " 124 ",
        cardType: null,
        installments: 2,
        foreignCard: true,
        validFrom: "2026-08-01",
        validTo: "2026-12-31",
        isActive: false,
        note: null,
      }
    );
    expect(moved).toMatchObject({
      version: 2,
      name: "Garanti",
      intermediaryKind: "payment_institution",
      merchantNo: "124",
      cardType: null,
      installments: 2,
      foreignCard: true,
      commissionPpm: 20_000,
      fixedFee: tl(1),
      settlementRule: { days: 3, perInstallment: true, periodDays: 15 },
      validFrom: "2026-08-01",
      validTo: "2026-12-31",
      isActive: false,
      note: null,
    });
    const unchanged = service.updateIntermediaryContract(
      moved.id,
      moved.version,
      { foreignCard: false }
    );
    expect(unchanged.foreignCard).toBe(false);
    expect(service.listIntermediaryContracts()).toHaveLength(4);
    expect(
      service.listIntermediaryContracts({ includeInactive: true })
    ).toHaveLength(5);
    const other = service.createAccount({ kind: "bank", name: "Akbank" });
    expect(service.listIntermediaryContracts({ accountId: other.id })).toEqual(
      []
    );
    expect(
      service.updateIntermediaryContract(unchanged.id, unchanged.version, {
        accountId: other.id,
      }).accountId
    ).toBe(other.id);
    expect(
      fieldErrorsOf(
        errorOf(() =>
          service.updateIntermediaryContract(first.id, first.version, {
            validFrom: "2026-07-01",
          })
        ).fields
      )
    ).toEqual({ validTo: v.validToBeforeFrom });
    expect(
      errorOf(() =>
        service.updateIntermediaryContract(
          MISSING as IntermediaryContractId,
          1,
          {}
        )
      ).details["reason"]
    ).toBe("CONTRACT_NOT_FOUND");
  });

  test("a contract's fields are checked", () => {
    const { service, contract } = withBank();
    const refused = errorOf(() =>
      service.createIntermediaryContract({
        name: "",
        intermediaryKind: "x" as never,
        merchantNo: " ",
        cardType: "c".repeat(41),
        installments: 37,
        commissionPpm: undefined as never,
        fixedFee: -1 as never,
        settlementRule: { days: 366 },
        validFrom: "2026-13-01",
        validTo: "2026-01-01",
        accountId: "x" as TreasuryAccountId,
        note: "n".repeat(501),
      })
    );
    expect(fieldErrorsOf(refused.fields)).toEqual({
      name: v.required,
      intermediaryKind: v.required,
      merchantNo: v.required,
      cardType: "En çok 40 karakter yazın.",
      installments: v.invalidInstallments,
      commissionPpm: v.invalidPpm,
      fixedFee: v.amountPositive,
      settlementRule: v.invalidDays,
      validFrom: v.invalidDate,
      accountId: v.required,
      note: "En çok 500 karakter yazın.",
    });
    for (const rule of [
      null,
      { days: -1 },
      { days: 1, periodDays: 0 },
      { days: 1, periodDays: 366 },
    ])
      expect(
        fieldErrorsOf(errorOf(() => contract({ settlementRule: rule })).fields)
      ).toEqual({ settlementRule: v.invalidDays });
    expect(
      fieldErrorsOf(
        errorOf(() =>
          contract({
            commissionPpm: 1_000_001,
            validFrom: "2026-02-01",
            validTo: "2026-01-31",
            installments: 0,
          })
        ).fields
      )
    ).toEqual({
      commissionPpm: v.invalidPpm,
      validTo: v.validToBeforeFrom,
      installments: v.invalidInstallments,
    });
    expect(
      errorOf(() => contract({ accountId: MISSING })).details["reason"]
    ).toBe("ACCOUNT_NOT_FOUND");
    // An edit checks only what it gives.
    const kept = contract();
    expect(
      fieldErrorsOf(
        errorOf(() =>
          service.updateIntermediaryContract(kept.id, kept.version, {
            name: "",
            commissionPpm: null as never,
          })
        ).fields
      )
    ).toEqual({ name: v.required, commissionPpm: v.invalidPpm });
  });
});

describe("expected payouts", () => {
  test("a sale's payout falls on the rule's working day, with its commission and fixed fee", () => {
    const { service, contract, bank } = withBank();
    const terms = contract({ fixedFee: tl(0.25) });
    const result = service.generateExpected({
      sourceType: "posmutabakat.transaction",
      rows: [
        {
          sourceId: sale(1),
          date: "2026-11-12",
          gross: tl(1_000),
          merchantNo: " 123 ",
        },
        // Friday: the next day is a Saturday, paid on Monday.
        {
          sourceId: sale(2),
          date: "2026-11-13",
          gross: tl(100),
          merchantNo: "123",
        },
        // 29 October is a public holiday.
        {
          sourceId: sale(3),
          date: "2026-10-28",
          gross: k(1),
          merchantNo: "123",
        },
        {
          sourceId: sale(4),
          date: "2025-12-31",
          gross: tl(5),
          merchantNo: "123",
        },
        {
          sourceId: sale(5),
          date: "2026-11-12",
          gross: tl(5),
          merchantNo: "999",
        },
      ],
    });
    expect(result.unmatched).toEqual([sale(4), sale(5)]);
    expect(result.skipped).toEqual([]);
    expect(
      result.created.map((row) => ({
        source: row.sourceId,
        expectedDate: row.expectedDate,
        gross: row.gross,
        commission: row.commission,
        expectedNet: row.expectedNet,
        status: row.status,
      }))
    ).toEqual([
      // 1.000,00 × %1,7925 = 17,925 → 17,93; plus 0,25.
      {
        source: sale(1),
        expectedDate: "2026-11-13",
        gross: tl(1_000),
        commission: tl(18.18),
        expectedNet: tl(981.82),
        status: "waiting",
      },
      {
        source: sale(2),
        expectedDate: "2026-11-16",
        gross: tl(100),
        commission: tl(2.04),
        expectedNet: tl(97.96),
        status: "waiting",
      },
      // A commission above the sale takes the sale whole; the payout is past due.
      {
        source: sale(3),
        expectedDate: "2026-10-30",
        gross: 1,
        commission: 1,
        expectedNet: 0,
        status: "late",
      },
    ]);
    expect(result.created[0]).toMatchObject({
      contractId: terms.id,
      accountId: bank.id,
      sourceType: "posmutabakat.transaction",
      seq: 1,
      saleDate: "2026-11-12",
      currency: "TRY",
      received: null,
      settlementId: null,
    });
    // Run again: the sales expected already are left alone.
    const again = service.generateExpected({
      sourceType: "posmutabakat.transaction",
      rows: [
        {
          sourceId: sale(1),
          date: "2026-11-12",
          gross: tl(1_000),
          merchantNo: "123",
        },
      ],
    });
    expect(again).toEqual({ created: [], skipped: [sale(1)], unmatched: [] });
  });

  test("an instalment sale pays per instalment when the rule says so; an exact card type wins over any", () => {
    const { service, contract } = withBank();
    contract({
      installments: 3,
      settlementRule: { days: 1, perInstallment: true },
    });
    contract({
      installments: 3,
      cardType: "ticari",
      commissionPpm: ppm(3),
      settlementRule: { days: 2, perInstallment: true, periodDays: 10 },
    });
    contract({ installments: 6, settlementRule: { days: 40 } });
    contract({ foreignCard: true, commissionPpm: ppm(4) });
    const { created } = service.generateExpected({
      sourceType: "belge.document",
      rows: [
        {
          sourceId: sale(1),
          date: "2026-11-12",
          gross: tl(1_000),
          merchantNo: "123",
          installments: 3,
        },
        {
          sourceId: sale(2),
          date: "2026-11-12",
          gross: tl(100),
          merchantNo: "123",
          installments: 3,
          cardType: "ticari",
        },
        {
          sourceId: sale(3),
          date: "2026-11-12",
          gross: tl(100),
          merchantNo: "123",
          installments: 6,
        },
        {
          sourceId: sale(4),
          date: "2026-11-12",
          gross: tl(100),
          merchantNo: "123",
          foreignCard: true,
        },
        {
          sourceId: sale(5),
          date: "2026-11-12",
          gross: tl(100),
          merchantNo: "123",
          installments: 3,
          cardType: "bireysel",
        },
      ],
    });
    const of = (n: number) =>
      created
        .filter((row) => row.sourceId === sale(n))
        .map((row) => [row.seq, row.expectedDate, row.gross, row.commission]);
    // 17,93 commission over three: 5,97 + 5,98 + 5,98 (the odd kuruş from the last, ORTAK §4); a Sunday rolls to Monday.
    expect(of(1)).toEqual([
      [1, "2026-11-13", tl(333.33), tl(5.97)],
      [2, "2026-12-14", tl(333.33), tl(5.98)],
      [3, "2027-01-12", tl(333.34), tl(5.98)],
    ]);
    expect(of(2)).toEqual([
      [1, "2026-11-16", tl(33.33), tl(1)],
      [2, "2026-11-24", tl(33.33), tl(1)],
      [3, "2026-12-04", tl(33.34), tl(1)],
    ]);
    // Paid at once 40 days later, on a working day.
    expect(of(3)).toEqual([[1, "2026-12-22", tl(100), tl(1.79)]]);
    expect(of(4)).toEqual([[1, "2026-11-13", tl(100), tl(4)]]);
    // "bireysel" has no terms of its own: the contract for any card applies.
    expect(of(5)).toHaveLength(3);
  });

  test("the sales are checked, and a payout past the last day refused", () => {
    const { service, contract } = withBank();
    contract({ settlementRule: { days: 365 } });
    const refused = errorOf(() =>
      service.generateExpected({
        sourceType: "Belge",
        rows: [
          {
            sourceId: "x",
            date: "2026-02-30",
            gross: 0 as never,
            merchantNo: " ",
            installments: 0,
          },
        ],
      })
    );
    expect(fieldErrorsOf(refused.fields)).toEqual({
      sourceType: v.invalidSourceType,
      "rows.0.sourceId": v.invalidSourceId,
      "rows.0.date": v.invalidDate,
      "rows.0.gross": v.amountPositive,
      "rows.0.merchantNo": v.required,
      "rows.0.installments": v.invalidInstallments,
    });
    expect(
      fieldErrorsOf(
        errorOf(() =>
          service.generateExpected({ sourceType: "belge.document", rows: [] })
        ).fields
      )
    ).toEqual({ rows: v.required });
    expect(
      fieldErrorsOf(
        errorOf(() =>
          service.generateExpected({
            sourceType: "belge.document",
            rows: [
              {
                sourceId: sale(1),
                date: "9999-12-30",
                gross: tl(1),
                merchantNo: "123",
              },
            ],
          })
        ).fields
      )
    ).toEqual({ "rows.0.date": v.invalidDate });
  });

  test("the expectations give each day's waiting total and every late payout", () => {
    const { service, contract } = withBank();
    contract();
    const other = service.createAccount({ kind: "bank", name: "Akbank" });
    contract({ merchantNo: "777", accountId: other.id });
    service.generateExpected({
      sourceType: "belge.document",
      rows: [
        {
          sourceId: sale(1),
          date: "2026-11-01",
          gross: tl(100),
          merchantNo: "123",
        },
        {
          sourceId: sale(2),
          date: "2026-11-12",
          gross: tl(100),
          merchantNo: "123",
        },
        {
          sourceId: sale(3),
          date: "2026-11-12",
          gross: tl(200),
          merchantNo: "123",
        },
        {
          sourceId: sale(4),
          date: "2026-11-12",
          gross: tl(50),
          merchantNo: "777",
        },
      ],
    });
    const all = service.expectations({ from: "2026-11-01", to: "2026-11-30" });
    expect(all.days).toEqual([
      { date: "2026-11-02", expectedNet: tl(98.21), count: 1 },
      { date: "2026-11-13", expectedNet: k(34_372), count: 3 },
    ]);
    expect(all.rows).toHaveLength(4);
    expect(all.late.map((row) => row.sourceId)).toEqual([sale(1)]);
    expect(all.totalExpected).toBe(k(44_193));
    const akbank = service.expectations({
      from: "2026-11-01",
      to: "2026-11-30",
      accountId: other.id,
    });
    expect(akbank.rows.map((row) => row.sourceId)).toEqual([sale(4)]);
    expect(akbank.late).toEqual([]);
    // Settled payouts leave the waiting totals.
    service.settleExpected({
      expectedIds: [all.rows[0]?.id as ExpectedReceiptId],
      amount: tl(98.21),
      date: "2026-11-02",
    });
    expect(
      service.expectations({ from: "2026-11-01", to: "2026-11-05" }).days
    ).toEqual([]);
    expect(
      fieldErrorsOf(
        errorOf(() => service.expectations({ from: "x", to: "2026-13-01" }))
          .fields
      )
    ).toEqual({ from: v.invalidDate, to: v.invalidDate });
  });

  test("a payout into an account below zero is money in: its commission asks nothing", () => {
    const { service, contract, bank } = withBank();
    contract();
    const { created } = service.generateExpected({
      sourceType: "belge.document",
      rows: [
        {
          sourceId: sale(1),
          date: "2026-11-12",
          gross: tl(1_000),
          merchantNo: "123",
        },
      ],
    });
    service.recordMovement({
      accountId: bank.id,
      kind: "expense",
      amount: tl(5_000),
      date: "2026-11-12",
      category: "Kira",
      accept: ["insufficient_balance"],
    });
    service.settleExpected({
      expectedIds: created.map(({ id }) => id),
      amount: tl(982.07),
      date: "2026-11-13",
    });
    expect(service.getAccount(bank.id).balance).toBe(tl(-4_017.93));
  });

  test("a payout books its gross in and its commission out; short and excess arrivals are told apart", () => {
    const { service, contract, bank, events } = withBank();
    contract();
    const { created } = service.generateExpected({
      sourceType: "belge.document",
      rows: [
        {
          sourceId: sale(1),
          date: "2026-11-12",
          gross: tl(1_000),
          merchantNo: "123",
        },
        {
          sourceId: sale(2),
          date: "2026-11-12",
          gross: tl(500),
          merchantNo: "123",
        },
      ],
    });
    const ids = created.map((row) => row.id);
    // Expected: 982,07 + 491,04 = 1.473,11; 3,00 short.
    const settled = service.settleExpected({
      expectedIds: [...ids, ids[0] as ExpectedReceiptId],
      amount: tl(1_470.11),
      date: "2026-11-13",
      statementLineId: MISSING,
      description: " Garanti ",
    });
    expect(settled).toMatchObject({
      gross: tl(1_500),
      commission: tl(26.89),
      expectedNet: tl(1_473.11),
      received: tl(1_470.11),
      difference: tl(-3),
    });
    expect(
      settled.receipts.map((row) => [
        row.status,
        row.received,
        row.receivedDate,
      ])
    ).toEqual([
      ["received", tl(982.07), "2026-11-13"],
      ["short", tl(488.04), "2026-11-13"],
    ]);
    expect(settled.receipts[0]).toMatchObject({
      statementLineId: MISSING,
      settlementId: settled.settlementId,
    });
    const legs = settled.movementIds.map((id) => service.getMovement(id));
    expect(legs.map((leg) => [leg.kind, leg.amount, leg.description])).toEqual([
      ["intermediary_collection", tl(1_497), "Garanti"],
      ["commission", tl(-26.89), "Garanti"],
    ]);
    expect(legs[0]?.statementLineId).toBe(MISSING);
    expect(service.getAccount(bank.id).balance).toBe(tl(1_470.11));
    expect(events.at(-1)).toMatchObject({
      type: "treasury.expected_settled",
      settlementId: settled.settlementId,
    });
    // Settled payouts are no longer waiting.
    expect(
      errorOf(() =>
        service.settleExpected({
          expectedIds: ids,
          amount: tl(1),
          date: "2026-11-13",
        })
      ).details["reason"]
    ).toBe("EXPECTED_NOT_WAITING");
    // Reversal is through the settlement only.
    expect(
      errorOf(() => service.reverseMovement(settled.movementIds[0] as never))
        .details["reason"]
    ).toBe("NOT_REVERSIBLE");
    const back = service.reverseExpectedSettlement(settled.settlementId, {
      date: "2026-11-13",
      reason: "yanlış",
    });
    expect(
      back.map((row) => [row.status, row.received, row.settlementId])
    ).toEqual([
      ["waiting", null, null],
      ["waiting", null, null],
    ]);
    expect(service.getAccount(bank.id).balance).toBe(0);
    expect(events.at(-1)).toMatchObject({
      type: "treasury.expected_settlement_reversed",
    });
    expect(
      errorOf(() => service.reverseExpectedSettlement(settled.settlementId))
        .details["reason"]
    ).toBe("SETTLEMENT_NOT_FOUND");
    // An excess goes to the last payout; nothing arrived for a zero-commission, zero payout.
    const excess = service.settleExpected({
      expectedIds: ids,
      amount: tl(1_500),
      date: "2026-11-14",
    });
    expect(excess.receipts.map((row) => [row.status, row.received])).toEqual([
      ["received", tl(982.07)],
      ["received", tl(517.93)],
    ]);
    expect(excess.difference).toBe(tl(26.89));
  });

  test("a payout without commission writes one leg; nothing at all writes none; a foreign one needs its rate", () => {
    const { service, contract } = withBank();
    contract({ commissionPpm: 0 });
    const { created } = service.generateExpected({
      sourceType: "belge.document",
      rows: [
        {
          sourceId: sale(1),
          date: "2026-11-12",
          gross: tl(10),
          merchantNo: "123",
        },
        {
          sourceId: sale(2),
          date: "2026-11-12",
          gross: tl(10),
          merchantNo: "123",
        },
      ],
    });
    const one = service.settleExpected({
      expectedIds: [created[0]?.id as ExpectedReceiptId],
      amount: tl(10),
      date: "2026-11-13",
    });
    expect(one.movementIds).toHaveLength(1);
    const none = service.settleExpected({
      expectedIds: [created[1]?.id as ExpectedReceiptId],
      amount: tl(0),
      date: "2026-11-13",
    });
    expect(none.movementIds).toEqual([]);
    expect(none.receipts[0]?.status).toBe("short");
    expect(
      errorOf(() =>
        service.reverseExpectedSettlement(none.settlementId, {
          date: "2026-11-12",
        })
      ).details["reason"]
    ).toBe("INVALID_INPUT");
    expect(
      service.reverseExpectedSettlement(none.settlementId, {
        date: "2026-11-13",
      })
    ).toHaveLength(1);

    const usd = service.createAccount({
      kind: "bank",
      name: "USD",
      currency: "USD",
    });
    contract({ merchantNo: "USD1", accountId: usd.id });
    const [dollar] = service.generateExpected({
      sourceType: "belge.document",
      rows: [
        {
          sourceId: sale(3),
          date: "2026-11-12",
          gross: tl(100),
          merchantNo: "USD1",
        },
      ],
    }).created;
    expect(dollar?.currency).toBe("USD");
    expect(
      errorOf(() =>
        service.settleExpected({
          expectedIds: [dollar?.id as ExpectedReceiptId],
          amount: tl(98),
          date: "2026-11-13",
        })
      ).details["reason"]
    ).toBe("RATE_REQUIRED");
    const paid = service.settleExpected({
      expectedIds: [dollar?.id as ExpectedReceiptId],
      amount: tl(98),
      date: "2026-11-13",
      rate: rate(40),
      rateDate: "2026-11-13",
    });
    expect(service.getMovement(paid.movementIds[0] as never)).toMatchObject({
      rate: rate(40),
      amountBase: tl(98 * 40 + 1.79 * 40),
    });
    expect(
      errorOf(() =>
        service.settleExpected({
          expectedIds: [created[0]?.id as ExpectedReceiptId],
          amount: tl(1),
          date: "2026-11-13",
          accountId: usd.id,
        })
      ).details["reason"]
    ).toBe("EXPECTED_NOT_WAITING");
  });

  test("a settlement's input is checked; payouts of two accounts or another currency are refused", () => {
    const { service, contract } = withBank();
    contract();
    const usd = service.createAccount({
      kind: "bank",
      name: "USD",
      currency: "USD",
    });
    const second = service.createAccount({ kind: "bank", name: "İş" });
    contract({ merchantNo: "9", accountId: second.id });
    const { created } = service.generateExpected({
      sourceType: "belge.document",
      rows: [
        {
          sourceId: sale(1),
          date: "2026-11-12",
          gross: tl(10),
          merchantNo: "123",
        },
        {
          sourceId: sale(2),
          date: "2026-11-12",
          gross: tl(10),
          merchantNo: "9",
        },
      ],
    });
    const [garanti, is] = created.map((row) => row.id) as [
      ExpectedReceiptId,
      ExpectedReceiptId,
    ];
    expect(
      fieldErrorsOf(
        errorOf(() =>
          service.settleExpected({
            expectedIds: [],
            amount: -1 as never,
            date: "x",
          })
        ).fields
      )
    ).toEqual({
      expectedIds: v.required,
      amount: v.amountPositive,
      date: v.invalidDate,
    });
    expect(
      errorOf(() =>
        service.settleExpected({
          expectedIds: [MISSING as ExpectedReceiptId],
          amount: tl(1),
          date: "2026-11-13",
        })
      ).details["reason"]
    ).toBe("EXPECTED_NOT_FOUND");
    expect(
      errorOf(() =>
        service.settleExpected({
          expectedIds: [garanti, is],
          amount: tl(1),
          date: "2026-11-13",
        })
      ).details["reason"]
    ).toBe("EXPECTED_NOT_WAITING");
    expect(
      errorOf(() =>
        service.settleExpected({
          expectedIds: [garanti],
          amount: tl(1),
          date: "2026-11-13",
          accountId: usd.id,
        })
      ).details["reason"]
    ).toBe("CURRENCY_MISMATCH");
    // Into another TRY account of ours.
    expect(
      service.settleExpected({
        expectedIds: [garanti],
        amount: tl(9.82),
        date: "2026-11-13",
        accountId: second.id,
      }).receipts[0]?.status
    ).toBe("received");
  });

  test("with reasons required, a settlement is taken back only with one", () => {
    const { service, contract } = withBank({ requireReversalReason: true });
    contract();
    const [row] = service.generateExpected({
      sourceType: "belge.document",
      rows: [
        {
          sourceId: sale(1),
          date: "2026-11-12",
          gross: tl(10),
          merchantNo: "123",
        },
      ],
    }).created;
    const settled = service.settleExpected({
      expectedIds: [row?.id as ExpectedReceiptId],
      amount: tl(9.82),
      date: "2026-11-13",
    });
    expect(
      fieldErrorsOf(
        errorOf(() =>
          service.reverseExpectedSettlement(settled.settlementId, {
            date: "2026-11-14",
            reason: " ",
          })
        ).fields
      )
    ).toEqual({ reason: v.reasonRequired });
  });
});
