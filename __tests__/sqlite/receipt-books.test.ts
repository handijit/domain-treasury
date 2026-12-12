import { describe, expect, test } from "vitest";

import { fieldErrorsOf, TREASURY_TEXTS } from "../../lib/index";
import type {
  TreasuryAccountId,
  TreasuryError,
  ReceiptBookId,
} from "../../lib/index";
import { MISSING, setup, tl } from "../support/treasury";

const errorOf = (work: () => unknown): TreasuryError => {
  try {
    work();
  } catch (error) {
    return error as TreasuryError;
  }
  throw new Error("expected a refusal");
};

const v = TREASURY_TEXTS.validation;

describe("pre-printed receipt books", () => {
  test("a book holds a series and a range no other live book of the series overlaps", () => {
    const { service } = setup();
    const till = service.createAccount({ kind: "cash", name: "Treasury" });
    const book = service.createReceiptBook({
      series: " a ",
      firstNo: 1,
      lastNo: 50,
      accountId: till.id,
      note: " koçan 1 ",
    });
    expect(book).toMatchObject({
      version: 1,
      series: "A",
      firstNo: 1,
      lastNo: 50,
      accountId: till.id,
      isActive: true,
      note: "koçan 1",
      used: 0,
      lastUsedNo: null,
      nextNo: 1,
    });
    const overlap = errorOf(() =>
      service.createReceiptBook({ series: "A", firstNo: 50, lastNo: 100 })
    );
    expect(overlap.details["reason"]).toBe("RECEIPT_BOOK_OVERLAP");
    expect(overlap.message).toContain("50–100");
    const next = service.createReceiptBook({
      series: "A",
      firstNo: 51,
      lastNo: 100,
    });
    service.createReceiptBook({ series: "B", firstNo: 1, lastNo: 1 });
    expect(
      errorOf(() =>
        service.updateReceiptBook(book.id, book.version, { lastNo: 51 })
      ).details["reason"]
    ).toBe("RECEIPT_BOOK_OVERLAP");
    const closed = service.updateReceiptBook(next.id, next.version, {
      lastNo: 60,
      accountId: null,
      note: "",
      isActive: false,
    });
    expect(closed).toMatchObject({
      lastNo: 60,
      accountId: null,
      note: null,
      isActive: false,
    });
    expect(
      service.updateReceiptBook(closed.id, closed.version, {
        accountId: till.id,
      }).accountId
    ).toBe(till.id);
    expect(service.listReceiptBooks().map((each) => each.series)).toEqual([
      "A",
      "B",
    ]);
    expect(
      service
        .listReceiptBooks({ includeInactive: true })
        .map((each) => [each.series, each.firstNo])
    ).toEqual([
      ["A", 1],
      ["A", 51],
      ["B", 1],
    ]);
    expect(
      errorOf(() => service.updateReceiptBook(MISSING as ReceiptBookId, 1, {}))
        .details["reason"]
    ).toBe("RECEIPT_BOOK_NOT_FOUND");
    expect(
      errorOf(() =>
        service.createReceiptBook({
          series: "C",
          firstNo: 1,
          lastNo: 2,
          accountId: MISSING as TreasuryAccountId,
        })
      ).details["reason"]
    ).toBe("ACCOUNT_NOT_FOUND");
  });

  test("a book's fields are checked at their edges", () => {
    const { service } = setup();
    expect(
      fieldErrorsOf(
        errorOf(() =>
          service.createReceiptBook({
            series: " ",
            firstNo: 0,
            lastNo: 1.5,
            accountId: "x" as TreasuryAccountId,
            note: "n".repeat(501),
          })
        ).fields
      )
    ).toEqual({
      series: v.required,
      firstNo: v.invalidNumber,
      lastNo: v.invalidNumber,
      accountId: v.required,
      note: "En çok 500 karakter yazın.",
    });
    expect(
      fieldErrorsOf(
        errorOf(() =>
          service.createReceiptBook({
            series: "s".repeat(21),
            firstNo: 10,
            lastNo: 9,
          })
        ).fields
      )
    ).toEqual({ series: "En çok 20 karakter yazın.", lastNo: v.rangeOrder });
    const book = service.createReceiptBook({
      series: "A",
      firstNo: 10,
      lastNo: 10,
    });
    expect(book.nextNo).toBe(10);
    expect(
      fieldErrorsOf(
        errorOf(() =>
          service.updateReceiptBook(book.id, book.version, { lastNo: 9 })
        ).fields
      )
    ).toEqual({ lastNo: v.rangeOrder });
  });

  test("a hand-written number outside the books, repeated or leaving numbers out needs confirming", () => {
    const { service, ali } = setup();
    const till = service.createAccount({ kind: "cash", name: "Treasury" });
    service.createReceiptBook({ series: "A", firstNo: 1, lastNo: 3 });
    const receipt = (printedNo: number, accept?: boolean, series = "a") =>
      service.recordReceipt({
        accountId: till.id,
        amount: tl(10),
        date: "2026-11-12",
        partyAccountId: ali,
        printedSeries: series,
        printedNo,
        ...(accept === undefined ? {} : { acceptSequenceWarning: accept }),
      });
    expect(service.checkPrintedReceipt("a", 1)).toEqual([]);
    expect(receipt(1)).toMatchObject({ printedSeries: "A", printedNo: 1 });
    expect(service.checkPrintedReceipt("A", 1)).toEqual([{ code: "repeated" }]);
    expect(service.checkPrintedReceipt("A", 3)).toEqual([
      { code: "skipped", from: 2, to: 2 },
    ]);
    expect(service.checkPrintedReceipt("A", 4)).toEqual([
      { code: "out_of_range" },
    ]);
    expect(service.checkPrintedReceipt("Z", 1)).toEqual([
      { code: "out_of_range" },
    ]);
    const refused = errorOf(() => receipt(3));
    expect(refused.details["reason"]).toBe("SEQUENCE_WARNING");
    expect(refused.message).toBe(
      "Matbu makbuz A 3: 2–2 numaraları atlanıyor. Doğruysa onaylayarak kaydedin."
    );
    expect(fieldErrorsOf(refused.fields)).toEqual({
      printedNo: refused.message,
    });
    expect(errorOf(() => receipt(1)).message).toContain(
      "bu numara daha önce kullanılmış"
    );
    expect(errorOf(() => receipt(9, false)).message).toContain(
      "serinin hiçbir koçanında bu numara yok"
    );
    expect(receipt(3, true).printedNo).toBe(3);
    // A repeat outside the books is both.
    receipt(9, true);
    expect(service.checkPrintedReceipt("A", 9)).toEqual([
      { code: "out_of_range" },
      { code: "repeated" },
    ]);
    const [book] = service.listReceiptBooks();
    expect(book).toMatchObject({ used: 2, lastUsedNo: 3, nextNo: null });
    // A number needs its series.
    expect(errorOf(() => receipt(1, undefined, " ")).fields).toEqual([
      { field: "printedSeries", message: TREASURY_TEXTS.validation.required },
    ]);
  });

  test("the first number of a book that was never written is a skip from the book's start", () => {
    const { service } = setup();
    const till = service.createAccount({
      kind: "cash",
      name: "Treasury",
      openingBalance: tl(100),
    });
    service.createReceiptBook({ series: "K", firstNo: 100, lastNo: 199 });
    expect(service.checkPrintedReceipt("K", 102)).toEqual([
      { code: "skipped", from: 100, to: 101 },
    ]);
    // Taking a number back keeps it used: it is never written again.
    const written = service.recordMovement({
      accountId: till.id,
      kind: "expense",
      amount: tl(1),
      date: "2026-11-12",
      printedSeries: "K",
      printedNo: 100,
    });
    service.reverseMovement(written.id);
    expect(service.checkPrintedReceipt("K", 100)).toEqual([
      { code: "repeated" },
    ]);
    expect(service.listReceiptBooks()[0]).toMatchObject({
      used: 1,
      nextNo: 101,
    });
    expect(
      fieldErrorsOf(
        errorOf(() =>
          service.recordMovement({
            accountId: till.id,
            kind: "expense",
            amount: tl(1),
            date: "2026-11-12",
            printedSeries: "s".repeat(21),
            printedNo: 0,
          })
        ).fields
      )
    ).toEqual({
      printedSeries: "En çok 20 karakter yazın.",
      printedNo: v.invalidNumber,
    });
    expect(
      fieldErrorsOf(
        errorOf(() =>
          service.recordMovement({
            accountId: till.id,
            kind: "expense",
            amount: tl(1),
            date: "2026-11-12",
            printedSeries: "K",
          })
        ).fields
      )
    ).toEqual({ printedNo: v.required });
    expect(
      fieldErrorsOf(
        errorOf(() =>
          service.recordMovement({
            accountId: till.id,
            kind: "expense",
            amount: tl(1),
            date: "2026-11-12",
            printedNo: 5,
          })
        ).fields
      )
    ).toEqual({ printedSeries: v.required });
  });
});
