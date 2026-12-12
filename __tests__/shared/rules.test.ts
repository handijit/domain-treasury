import { mergeTexts } from "@handijitcom/app-kit";
import { isServiceError, ServiceError } from "@handijitcom/data";
import { asKurus } from "@handijitcom/decimal";
import { describe, expect, test } from "vitest";

import {
  countDifference,
  countTotal,
  createTreasuryClient,
  createTreasuryDispatcher,
  DENOMINATIONS,
  denominationsOf,
  fieldErrorsOf,
  isTreasuryError,
  TREASURY_API_METHODS,
  TREASURY_RECORD_TYPES,
  TREASURY_REFUSAL_CODES,
  TREASURY_TEXTS,
  TREASURY_WRITE_METHODS,
  TreasuryError,
  treasuryError,
  MOVEMENT_KINDS,
  NUMBERED_KINDS,
} from "../../lib/index";
import type { TreasuryApi } from "../../lib/index";

describe("the cash count and the average due day", () => {
  test("countTotal and countDifference add the notes exactly and compare", () => {
    expect(
      countTotal([
        { value: asKurus(20_000), count: 3 },
        { value: asKurus(50), count: 4 },
      ])
    ).toBe(60_200);
    expect(countDifference(asKurus(60_000), asKurus(60_200))).toBe(200);
    expect(denominationsOf("TRY")[0]).toBe(20_000);
    expect(denominationsOf("CHF")).toEqual([]);
    expect(Object.keys(DENOMINATIONS)).toEqual(["TRY", "USD", "EUR", "GBP"]);
    expect(() =>
      countTotal([{ value: asKurus(Number.MAX_SAFE_INTEGER), count: 2 }])
    ).toThrow(RangeError);
  });
});

describe("texts and errors", () => {
  test("app-kit's mergeTexts lays a program's words over TREASURY_TEXTS at any depth", () => {
    const texts = mergeTexts(TREASURY_TEXTS, {
      accountKinds: { cash: "Çekmece" },
      screens: {
        accounts: { title: "Hesaplar" },
        movement: { titles: { collection: "Para al" } },
      },
    });
    expect(texts.accountKinds.cash).toBe("Çekmece");
    expect(texts.accountKinds.bank).toBe("Banka hesabı");
    expect(texts.screens.accounts.title).toBe("Hesaplar");
    expect(texts.screens.accounts.newAccount).toBe("Yeni hesap");
    expect(texts.screens.movement.titles.collection).toBe("Para al");
    expect(texts.screens.movement.titles.payment).toBe("Tediye");
  });

  test("a TreasuryError is data's ServiceError with its code and fields, also across a process boundary", () => {
    const error = treasuryError(
      TREASURY_TEXTS,
      "RATE_REQUIRED",
      { currency: "USD" },
      { rate: "x", empty: undefined }
    );
    expect(error).toBeInstanceOf(TreasuryError);
    expect(error).toBeInstanceOf(ServiceError);
    expect(error.message).toBe("USD işlemi için kur girin.");
    expect(error.fields).toEqual([{ field: "rate", message: "x" }]);
    expect(error.code).toBe("INVALID");
    expect(error.details).toEqual({ reason: "RATE_REQUIRED" });
    expect(new TreasuryError("m", "INVALID").fields).toEqual([]);
    // Every refusal carries an ORTAK §10 code and its reason, and the details given beside it.
    expect(
      treasuryError(TREASURY_TEXTS, "DAY_CLOSED", {}, {}, { day: "2026-11-12" })
    ).toMatchObject({
      code: "PERIOD_LOCKED",
      details: { reason: "DAY_CLOSED", day: "2026-11-12" },
    });
    for (const [reason, code] of Object.entries(TREASURY_REFUSAL_CODES))
      expect(treasuryError(TREASURY_TEXTS, reason as never).code).toBe(code);
    expect(isTreasuryError(error)).toBe(true);
    expect(isServiceError(error, "TreasuryError")).toBe(true);
    const crossed = Object.assign(new Error("m"), {
      name: "TreasuryError",
      code: "INVALID",
      details: { reason: "SAME_ACCOUNT" },
      fields: [],
    });
    expect(isTreasuryError(crossed)).toBe(true);
    expect(
      isTreasuryError({
        name: "TreasuryError",
        details: { reason: "SAME_ACCOUNT" },
      })
    ).toBe(false);
    expect(isTreasuryError(new ServiceError("m", "X"))).toBe(false);
    expect(isTreasuryError(null)).toBe(false);
    expect(
      fieldErrorsOf([
        { field: "a", message: "first" },
        { field: "a", message: "second" },
        { field: "b", message: "b" },
      ])
    ).toEqual({ a: "first", b: "b" });
  });

  test("every movement kind has a label, every numbered kind exists, record types are the package's", () => {
    for (const kind of MOVEMENT_KINDS)
      expect(
        (TREASURY_TEXTS.movementKinds as Record<string, string>)[kind.id]
      ).toBeTypeOf("string");
    for (const kind of Object.keys(NUMBERED_KINDS)) {
      expect(MOVEMENT_KINDS.some((item) => item.id === kind)).toBe(true);
    }
    for (const type of Object.values(TREASURY_RECORD_TYPES))
      expect(type).toMatch(/^treasury\.[a-z_]+$/);
  });

  test("the method list names every API method once, writes after reads", () => {
    expect(new Set(TREASURY_API_METHODS).size).toBe(
      TREASURY_API_METHODS.length
    );
    expect(TREASURY_WRITE_METHODS[0]).toBe("createAccount");
    expect(TREASURY_WRITE_METHODS).not.toContain("listAccounts");
    expect(TREASURY_WRITE_METHODS).toContain("rebuildBalances");
  });

  test("the bridge carries a call and a TreasuryError across a process with its code and fields", async () => {
    const service = {
      getAccount: () => {
        throw treasuryError(
          TREASURY_TEXTS,
          "ACCOUNT_NOT_FOUND",
          {},
          { id: "x" }
        );
      },
      createAccount: (input: { name: string }) => ({ name: input.name }),
    } as unknown as TreasuryApi;
    let readOnly = false;
    const dispatch = createTreasuryDispatcher(service, {
      readOnly: () => readOnly,
    });
    const client = createTreasuryClient(async (method, args) =>
      structuredClone(await dispatch(method, structuredClone(args)))
    );
    await expect(
      client.createAccount({ kind: "cash", name: "Treasury" })
    ).resolves.toEqual({ name: "Treasury" });
    const refusal = await client
      .getAccount("x" as never)
      .catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(TreasuryError);
    expect(refusal).toMatchObject({
      code: "NOT_FOUND",
      details: { reason: "ACCOUNT_NOT_FOUND" },
      fields: [{ field: "id", message: "x" }],
    });
    readOnly = true;
    await expect(
      client.createAccount({ kind: "cash", name: "Treasury" })
    ).rejects.toMatchObject({ code: "READ_ONLY" });
    // Without a read-only switch every write goes through.
    const open = createTreasuryDispatcher(service);
    await expect(open("createAccount", [{ name: "A" }])).resolves.toEqual({
      ok: true,
      value: { name: "A" },
    });
  });
});
