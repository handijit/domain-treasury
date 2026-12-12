import { asPct2 } from "@handijitcom/decimal";
import { describe, expect, test } from "vitest";

import { fieldErrorsOf, TREASURY_TEXTS } from "../../lib/index";
import type { TreasuryAccountId, TreasuryError } from "../../lib/index";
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

describe("term deposits, leases and owned tills", () => {
  test("a term deposit is a bank account and a lease a loan underneath, each listed and filtered as itself", () => {
    const { service, db } = setup();
    const deposit = service.createAccount({
      kind: "term_deposit",
      name: "Vadeli",
      openingBalance: tl(50_000),
    });
    const lease = service.createAccount({ kind: "lease", name: "Leasing" });
    const bank = service.createAccount({ kind: "bank", name: "Ziraat" });
    expect(deposit).toMatchObject({
      kind: "term_deposit",
      allowNegative: false,
    });
    expect(lease).toMatchObject({ kind: "lease", allowNegative: true });
    expect(
      db
        .prepare(
          "SELECT kind, kind_detail FROM treasury_account ORDER BY created_at"
        )
        .all()
    ).toEqual([
      { kind: "bank", kind_detail: "term_deposit" },
      { kind: "loan", kind_detail: "lease" },
      { kind: "bank", kind_detail: null },
    ]);
    expect(
      service.listAccounts({ kind: "bank" }).map((each) => each.id)
    ).toEqual([bank.id]);
    expect(
      service.listAccounts({ kind: "term_deposit" }).map((each) => each.id)
    ).toEqual([deposit.id]);
    expect(service.listAccounts().map((each) => each.kind)).toEqual([
      "bank",
      "term_deposit",
      "lease",
    ]);
    // A bank's trial count leaves the term deposit out; the cash flow counts it as no cash.
    expect(service.usage().bankAccounts).toBe(1);
    expect(
      service.cashFlow({ from: "2026-11-01", to: "2026-11-30" }).opening
    ).toBe(0);
    expect(
      service.cashFlow({
        from: "2026-11-01",
        to: "2026-11-30",
        accountKinds: ["term_deposit"],
      }).opening
    ).toBe(tl(50_000));
    // A term deposit is not a bank for a POS payout.
    expect(
      errorOf(() =>
        service.createAccount({
          kind: "pos",
          name: "POS",
          settlementAccountId: deposit.id,
        })
      ).details["reason"]
    ).toBe("ACCOUNT_KIND_NOT_ALLOWED");
  });

  test("a till belongs to a record, one per record and currency; the owner moves under the same rule", () => {
    const { service } = setup();
    const owner = { ownerType: "arac.vehicle", ownerId: MISSING };
    const van = service.createAccount({
      kind: "cash",
      name: "Araç 1",
      ...owner,
    });
    expect(van).toMatchObject(owner);
    expect(
      errorOf(() =>
        service.createAccount({ kind: "cash", name: "Araç 1b", ...owner })
      ).details["reason"]
    ).toBe("DUPLICATE_OWNER");
    const dollars = service.createAccount({
      kind: "cash",
      name: "Araç 1 USD",
      currency: "USD",
      ...owner,
    });
    const other = service.createAccount({ kind: "cash", name: "Ofis" });
    expect(
      service
        .listAccounts(owner)
        .map((each) => each.id)
        .sort()
    ).toEqual([van.id, dollars.id].sort());
    expect(
      service.listAccounts({ ownerType: "arac.vehicle" }).map((each) => each.id)
    ).toEqual([]);
    expect(
      errorOf(() => service.updateAccount(other.id, other.version, owner))
        .details["reason"]
    ).toBe("DUPLICATE_OWNER");
    const freed = service.updateAccount(van.id, van.version, {
      ownerType: null,
      ownerId: null,
    });
    expect(freed).toMatchObject({ ownerType: null, ownerId: null });
    expect(service.updateAccount(other.id, other.version, owner)).toMatchObject(
      owner
    );
    expect(
      fieldErrorsOf(
        errorOf(() =>
          service.createAccount({
            kind: "cash",
            name: "X",
            ownerType: "Arac",
            ownerId: "x",
          })
        ).fields
      )
    ).toEqual({
      ownerType: v.invalidSourceType,
      ownerId: v.invalidSourceId,
    });
    expect(
      fieldErrorsOf(
        errorOf(() =>
          service.createAccount({ kind: "cash", name: "X", ownerId: MISSING })
        ).fields
      )
    ).toEqual({ ownerType: v.required });
  });
});

describe("credit terms", () => {
  test("a loan, card or lease takes its terms once; an edit goes under the lock", () => {
    const { service } = setup();
    const loan = service.createAccount({ kind: "loan", name: "Kredi" });
    expect(service.getCreditDetail(loan.id)).toBeNull();
    const detail = service.saveCreditDetail(loan.id, {
      limit: tl(100_000),
      used: tl(40_000),
      interestRate: asPct2(349),
      revolving: true,
      renewalOn: "2027-06-30",
      planId: MISSING,
      note: " KMH ",
    });
    expect(detail).toMatchObject({
      version: 1,
      accountId: loan.id,
      limit: tl(100_000),
      used: tl(40_000),
      interestRate: 349,
      revolving: true,
      renewalOn: "2027-06-30",
      planId: MISSING,
      note: "KMH",
    });
    expect(service.getCreditDetail(loan.id)).toEqual(detail);
    expect(
      errorOf(() => service.saveCreditDetail(loan.id, { limit: tl(1) }))
        .details["reason"]
    ).toBe("CREDIT_DETAIL_EXISTS");
    const changed = service.saveCreditDetail(
      loan.id,
      { used: null, revolving: false, note: "", interestRate: null },
      detail.version
    );
    expect(changed).toMatchObject({
      version: 2,
      limit: tl(100_000),
      used: null,
      revolving: false,
      note: null,
      interestRate: null,
    });
    // Without any field: the defaults.
    const card = service.createAccount({ kind: "credit_card", name: "Kart" });
    expect(service.saveCreditDetail(card.id, {})).toMatchObject({
      limit: null,
      used: null,
      revolving: false,
      planId: null,
    });
    const lease = service.createAccount({ kind: "lease", name: "Leasing" });
    expect(
      errorOf(() => service.saveCreditDetail(lease.id, {}, 1)).details["reason"]
    ).toBe("ACCOUNT_NOT_FOUND");
    const bank = service.createAccount({ kind: "bank", name: "Banka" });
    expect(
      errorOf(() => service.getCreditDetail(bank.id)).details["reason"]
    ).toBe("NOT_CREDIT_ACCOUNT");
    expect(
      errorOf(() => service.saveCreditDetail(MISSING as TreasuryAccountId, {}))
        .details["reason"]
    ).toBe("ACCOUNT_NOT_FOUND");
  });

  test("the terms' fields are checked at their edges", () => {
    const { service } = setup();
    const loan = service.createAccount({ kind: "loan", name: "Kredi" });
    expect(
      service.saveCreditDetail(loan.id, {
        limit: tl(0),
        used: tl(0),
        interestRate: asPct2(100_000),
      })
    ).toMatchObject({ limit: 0, used: 0, interestRate: 100_000 });
    const refused = errorOf(() =>
      service.saveCreditDetail(
        loan.id,
        {
          limit: -1 as never,
          used: 1.5 as never,
          interestRate: asPct2(100_001),
          renewalOn: "2027-02-30",
          planId: "x",
          note: "n".repeat(501),
        },
        1
      )
    );
    expect(fieldErrorsOf(refused.fields)).toEqual({
      limit: v.amountPositive,
      used: v.amountPositive,
      interestRate: v.invalidInterest,
      renewalOn: v.invalidDate,
      planId: v.required,
      note: "En çok 500 karakter yazın.",
    });
  });

  test("the summary gives each line's debt, used part and room, with lira totals over the valued ones", () => {
    const { service } = setup();
    const loan = service.createAccount({
      kind: "loan",
      name: "Kredi",
      openingBalance: tl(-30_000),
    });
    service.saveCreditDetail(loan.id, { limit: tl(100_000) });
    const card = service.createAccount({
      kind: "credit_card",
      name: "Kart",
      openingBalance: tl(500),
    });
    service.saveCreditDetail(card.id, {
      limit: tl(20_000),
      used: tl(2_000),
    });
    const lease = service.createAccount({
      kind: "lease",
      name: "Leasing USD",
      currency: "USD",
      openingBalance: tl(-1_000),
      openingRate: rate(40),
    });
    service.saveCreditDetail(lease.id, { limit: tl(5_000) });
    service.createAccount({
      kind: "loan",
      name: "Kredi EUR",
      currency: "EUR",
      openingBalance: tl(-10),
      openingRate: rate(45),
    });
    const retired = service.createAccount({ kind: "loan", name: "Eski" });
    service.setAccountActive(retired.id, retired.version, false);
    service.createAccount({ kind: "bank", name: "Banka" });

    const summary = service.creditSummary({ rates: { USD: rate(41) } });
    expect(
      summary.rows.map(({ account, debt, limit, used, remaining }) => ({
        name: account.name,
        debt,
        limit,
        used,
        remaining,
      }))
    ).toEqual([
      {
        name: "Kart",
        debt: 0,
        limit: tl(20_000),
        used: tl(2_000),
        remaining: tl(18_000),
      },
      {
        name: "Kredi",
        debt: tl(30_000),
        limit: tl(100_000),
        used: tl(30_000),
        remaining: tl(70_000),
      },
      {
        name: "Kredi EUR",
        debt: tl(10),
        limit: null,
        used: tl(10),
        remaining: null,
      },
      {
        name: "Leasing USD",
        debt: tl(1_000),
        limit: tl(5_000),
        used: tl(1_000),
        remaining: tl(4_000),
      },
    ]);
    expect(summary.rows[2]?.detail).toBeNull();
    expect(summary).toMatchObject({
      totalDebtBase: tl(30_000 + 41_000),
      totalLimitBase: tl(20_000 + 100_000 + 205_000),
      totalRemainingBase: tl(18_000 + 70_000 + 164_000),
      unvalued: ["EUR"],
    });
    expect(service.creditSummary({ includeInactive: true }).rows).toHaveLength(
      5
    );
    expect(service.creditSummary().unvalued).toEqual(["EUR", "USD"]);
  });
});
