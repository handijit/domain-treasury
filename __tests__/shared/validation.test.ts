import { describe, expect, test } from "vitest";

import {
  TREASURY_TEXTS,
  validateAccountInput,
  validateAccountPatch,
  validateChequeInput,
  validateMovementInput,
} from "../../lib/index";

const v = TREASURY_TEXTS.validation;

describe("input validation", () => {
  test("an account's kind, IBAN, limit, commission, payout days and opening are checked", () => {
    expect(
      validateAccountInput(
        {
          kind: "safe" as never,
          name: "Kasa",
          iban: "TR330006100519786457841327",
          creditLimit: -1 as never,
          commissionPpm: 1_000_001 as never,
          settlementDays: 366,
          openingBalance: 1.5 as never,
        },
        TREASURY_TEXTS
      )
    ).toEqual({
      kind: v.required,
      iban: v.invalidIban,
      creditLimit: v.amountPositive,
      commissionPpm: v.invalidPpm,
      settlementDays: v.invalidDays,
      openingBalance: v.amountNonZero,
    });
    expect(
      validateAccountPatch(
        {
          iban: " tr33 0006 1005 1978 6457 8413 26 ",
          creditLimit: null,
          commissionPpm: null,
          settlementDays: null,
        },
        TREASURY_TEXTS
      )
    ).toEqual({});
    expect(
      validateAccountPatch(
        { commissionPpm: 1.5 as never, settlementDays: -1 },
        TREASURY_TEXTS
      )
    ).toEqual({
      commissionPpm: v.invalidPpm,
      settlementDays: v.invalidDays,
    });
  });

  test("a signed movement needs an amount other than nought", () => {
    const base = {
      accountId: "0193a3c4-7e21-7a3b-9c4d-000000000001" as never,
      kind: "adjustment",
      date: "2026-11-12",
    };
    expect(
      validateMovementInput(
        { ...base, amount: 0 as never },
        true,
        TREASURY_TEXTS
      )
    ).toEqual({
      amount: v.amountNonZero,
    });
    expect(
      validateMovementInput(
        { ...base, amount: -5 as never },
        true,
        TREASURY_TEXTS
      )
    ).toEqual({});
  });

  test("a cheque's kind, drawer's tax number and due day after its issue are checked", () => {
    const base = {
      kind: "cheque" as const,
      serialNo: "1",
      dueDate: "2026-12-01",
      amount: 100 as never,
    };
    expect(
      validateChequeInput(
        {
          ...base,
          kind: "draft" as never,
          drawerTaxId: "123",
          issueDate: "2026-12-02",
        },
        TREASURY_TEXTS
      )
    ).toEqual({
      kind: v.required,
      drawerTaxId: v.invalidTaxId,
      dueDate: v.dueBeforeIssue,
    });
    expect(
      validateChequeInput(
        { ...base, drawerTaxId: "1000031676", issueDate: "2026-11-01" },
        TREASURY_TEXTS
      )
    ).toEqual({});
    expect(
      validateChequeInput(
        { ...base, drawerTaxId: "10000000146" },
        TREASURY_TEXTS
      )
    ).toEqual({});
    expect(
      validateChequeInput({ ...base, dueDate: "" }, TREASURY_TEXTS)
    ).toEqual({ dueDate: v.required });
  });
});
