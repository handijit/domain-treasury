import { DataError } from "@handijitcom/data";
import { describe, expect, test } from "vitest";

import { fieldErrorsOf, TREASURY_TEXTS } from "../../lib/index";
import type { TreasuryAccountId, TreasuryError } from "../../lib/index";
import { MISSING, NOW, ppm, rate, setup, tl } from "../support/treasury";

const errorOf = (work: () => unknown): TreasuryError => {
  try {
    work();
  } catch (error) {
    return error as TreasuryError;
  }
  throw new Error("expected a refusal");
};

const missing = MISSING as TreasuryAccountId;

describe("accounts", () => {
  test("createAccount keeps the fields, normalises the IBAN and writes the opening balance", () => {
    const { service } = setup();
    const bank = service.createAccount({
      kind: "bank",
      name: "  Ziraat TL ",
      code: " ZB ",
      bankName: "Ziraat",
      branch: "Merkez",
      iban: "tr33 0006 1005 1978 6457 8413 26",
      accountNo: "123",
      creditLimit: tl(10_000),
      note: "maaş",
      openingBalance: tl(500),
      openingDate: "2026-11-01",
    });
    expect(bank).toMatchObject({
      version: 1,
      kind: "bank",
      name: "Ziraat TL",
      code: "ZB",
      currency: "TRY",
      iban: "TR330006100519786457841326",
      creditLimit: tl(10_000),
      allowNegative: false,
      isActive: true,
      balance: tl(500),
      note: "maaş",
      createdAt: "2026-11-12T07:00:00.005Z",
    });
    expect(bank.id).toHaveLength(36);
    expect(service.statement({ accountId: bank.id }).rows[0]).toMatchObject({
      kind: "opening",
      date: "2026-11-01",
      rateDate: null,
    });
  });

  test("a card or loan account may go negative by default; a foreign opening needs its rate", () => {
    const { service } = setup();
    expect(
      service.createAccount({ kind: "credit_card", name: "Kart" }).allowNegative
    ).toBe(true);
    expect(
      service.createAccount({ kind: "loan", name: "Kredi" }).allowNegative
    ).toBe(true);
    const refused = errorOf(() =>
      service.createAccount({
        kind: "cash",
        name: "USD",
        currency: "USD",
        openingBalance: tl(1),
      })
    );
    expect(refused.details["reason"]).toBe("RATE_REQUIRED");
    expect(fieldErrorsOf(refused.fields)).toEqual({
      rate: TREASURY_TEXTS.validation.invalidRate,
    });
    const usd = service.createAccount({
      kind: "cash",
      name: "USD kasa",
      currency: "USD",
      openingBalance: tl(100),
      openingRate: rate(40),
      openingRateDate: "2026-11-11",
    });
    expect(service.statement({ accountId: usd.id }).rows[0]).toMatchObject({
      amountBase: tl(4000),
      rate: rate(40),
      rateDate: "2026-11-11",
      date: "2026-11-12",
    });
    // A gram of gold has three digits: 12,345 g at 3.050 TL is 37.652,25 TL (§4.2).
    const gold = service.createAccount({
      kind: "cash",
      name: "Has kasası",
      currency: "HAS-G",
      openingBalance: tl(123.45),
      openingRate: rate(3050),
    });
    expect(gold.balance).toBe(12_345);
    expect(service.statement({ accountId: gold.id }).rows[0]?.amountBase).toBe(
      tl(37_652.25)
    );
  });

  test("a wrong account is refused with its fields; a code is unique among live accounts, case folded", () => {
    const { service } = setup();
    expect(
      fieldErrorsOf(
        errorOf(() => service.createAccount({ kind: "cash", name: "" })).fields
      )
    ).toEqual({ name: TREASURY_TEXTS.validation.required });
    expect(
      fieldErrorsOf(
        errorOf(() =>
          service.createAccount({ kind: "cash", name: "X", currency: "XYZ" })
        ).fields
      )
    ).toEqual({ currency: TREASURY_TEXTS.validation.invalidCurrency });
    service.createAccount({ kind: "cash", name: "A", code: "ışık" });
    const duplicate = errorOf(() =>
      service.createAccount({ kind: "cash", name: "B", code: "IŞIK" })
    );
    expect(duplicate.details["reason"]).toBe("DUPLICATE_CODE");
    expect(fieldErrorsOf(duplicate.fields).code).toContain("IŞIK");
  });

  test("a POS account pays out to a bank only", () => {
    const { service } = setup();
    const treasury = service.createAccount({ kind: "cash", name: "Treasury" });
    expect(
      errorOf(() =>
        service.createAccount({
          kind: "pos",
          name: "POS",
          settlementAccountId: treasury.id,
        })
      ).details["reason"]
    ).toBe("ACCOUNT_KIND_NOT_ALLOWED");
    expect(
      errorOf(() =>
        service.createAccount({
          kind: "pos",
          name: "POS",
          settlementAccountId: missing,
        })
      ).details["reason"]
    ).toBe("ACCOUNT_NOT_FOUND");
  });

  test("updateAccount changes what it is given under the optimistic lock and keeps the rest", () => {
    const { service, setNow } = setup();
    const bank = service.createAccount({ kind: "bank", name: "Banka" });
    const pos = service.createAccount({ kind: "pos", name: "POS", code: "P" });
    setNow(NOW + 1000);
    const updated = service.updateAccount(pos.id, pos.version, {
      name: "POS 1",
      commissionPpm: ppm(1.75),
      settlementDays: 1,
      settlementAccountId: bank.id,
      iban: "",
      allowNegative: true,
      bankName: "Garanti",
      branch: "Şube",
      accountNo: "9",
      creditLimit: tl(5),
      note: "not",
    });
    expect(updated).toMatchObject({
      version: 2,
      name: "POS 1",
      code: "P",
      commissionPpm: 17_500,
      settlementDays: 1,
      settlementAccountId: bank.id,
      iban: null,
      allowNegative: true,
      bankName: "Garanti",
      creditLimit: tl(5),
    });
    expect(updated.updatedAt > pos.updatedAt).toBe(true);
    expect(
      service.updateAccount(pos.id, updated.version, {
        code: null,
        iban: "TR330006100519786457841326",
        settlementAccountId: null,
        allowNegative: undefined,
        creditLimit: null,
        commissionPpm: null,
        settlementDays: null,
      })
    ).toMatchObject({
      version: 3,
      code: null,
      iban: "TR330006100519786457841326",
      settlementAccountId: null,
      allowNegative: false,
      creditLimit: null,
    });
    // The version the user saw is stale now.
    expect(() =>
      service.updateAccount(pos.id, updated.version, { name: "Eski" })
    ).toThrow(DataError);
    expect(
      errorOf(() => service.updateAccount(pos.id, 3, { name: "" })).details[
        "reason"
      ]
    ).toBe("INVALID_INPUT");
    expect(
      errorOf(() =>
        service.updateAccount(bank.id, 1, { settlementAccountId: bank.id })
      ).details["reason"]
    ).toBe("ACCOUNT_KIND_NOT_ALLOWED");
    expect(
      errorOf(() => service.updateAccount(missing, 1, {})).details["reason"]
    ).toBe("ACCOUNT_NOT_FOUND");
    // A code of another live account is refused; its own code is not.
    service.createAccount({ kind: "cash", name: "K", code: "K1" });
    expect(
      errorOf(() => service.updateAccount(bank.id, 1, { code: "k1" })).details[
        "reason"
      ]
    ).toBe("DUPLICATE_CODE");
    expect(service.updateAccount(bank.id, 1, { code: "B" }).code).toBe("B");
    expect(service.updateAccount(bank.id, 2, { code: "b" }).code).toBe("b");
  });

  test("an account with money on it cannot be retired; a retired one takes no movement", () => {
    const { service } = setup();
    const treasury = service.createAccount({
      kind: "cash",
      name: "Treasury",
      openingBalance: tl(5),
    });
    expect(
      errorOf(() =>
        service.setAccountActive(treasury.id, treasury.version, false)
      ).message
    ).toContain("5,00 TL");
    service.recordPayment({
      accountId: treasury.id,
      amount: tl(5),
      date: "2026-11-12",
    });
    const retired = service.setAccountActive(
      treasury.id,
      treasury.version,
      false
    );
    expect(retired).toMatchObject({ isActive: false, version: 2 });
    expect(
      errorOf(() =>
        service.recordReceipt({
          accountId: treasury.id,
          amount: tl(1),
          date: "2026-11-12",
        })
      ).message
    ).toContain("Treasury");
    expect(service.listAccounts()).toEqual([]);
    expect(service.listAccounts({ includeInactive: true })).toHaveLength(1);
    expect(service.setAccountActive(treasury.id, 2, true).isActive).toBe(true);
  });

  test("listAccounts orders by kind then Turkish name, filters by kind and searches folded text", () => {
    const { service } = setup();
    const is = service.createAccount({
      kind: "bank",
      name: "İş Bankası",
      iban: "TR330006100519786457841326",
    });
    service.createAccount({ kind: "bank", name: "Çağ Bank" });
    service.createAccount({ kind: "bank", name: "Ziraat" });
    service.createAccount({ kind: "cash", name: "Şube kasası" });
    service.createAccount({ kind: "loan", name: "Kredi" });
    service.createAccount({ kind: "credit_card", name: "Kart" });
    service.createAccount({ kind: "pos", name: "POS" });
    expect(service.listAccounts().map((account) => account.name)).toEqual([
      "Şube kasası",
      "Çağ Bank",
      "İş Bankası",
      "Ziraat",
      "POS",
      "Kart",
      "Kredi",
    ]);
    expect(
      service.listAccounts({ kind: "bank" }).map((account) => account.name)
    ).toEqual(["Çağ Bank", "İş Bankası", "Ziraat"]);
    expect(
      service.listAccounts({ search: "sube" }).map((account) => account.name)
    ).toEqual(["Şube kasası"]);
    expect(service.listAccounts({ search: "is banka" })).toHaveLength(1);
    expect(service.getAccount(is.id).name).toBe("İş Bankası");
  });
});
