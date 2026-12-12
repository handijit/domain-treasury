import { fillText } from "@handijitcom/app-kit";
import type {
  TreasuryAccountId,
  TreasuryApi,
  ReceiptBook,
  ReceiptBookId,
  ReceiptBookInput,
  ReceiptBookPatch,
  SequenceIssue,
} from "@handijitcom/domain-treasury";
import { validateReceiptBookInput } from "@handijitcom/domain-treasury";
import { compareTr } from "@handijitcom/tr";

import type { Context } from "./context";

// The books of pre-printed receipts (matbu makbuz koçanı, membership engine G7): a series and
// a range of numbers. A hand-written number outside every live book of its series, written
// before or leaving numbers out needs the user's confirmation (`SEQUENCE_WARNING`).

type ReceiptBookRow = {
  id: ReceiptBookId;
  version: number;
  series: string;
  first_no: number;
  last_no: number;
  account_id: TreasuryAccountId | null;
  is_active: number;
  note: string | null;
  created_at: string;
  updated_at: string;
};

/** A series as it is printed and compared: trimmed, upper case in Turkish. */
const seriesOf = (value: string): string =>
  value.trim().toLocaleUpperCase("tr");

const clean = (value: string | null | undefined): string | null =>
  value?.trim() || null;

/** A pre-printed number to check before it is written. */
type PrintedNumber = {
  series: string | null | undefined;
  no: number | null | undefined;
  accept: boolean | undefined;
};

/** The written series and number, or nulls. */
type Printed = { printedSeries: string | null; printedNo: number | null };

/** The API part, and the check every pre-printed number goes through. */
type ReceiptBooksPart = {
  api: Pick<
    TreasuryApi,
    | "listReceiptBooks"
    | "createReceiptBook"
    | "updateReceiptBook"
    | "checkPrintedReceipt"
  >;
  assertPrinted: (printed: PrintedNumber) => Printed;
};

const createReceiptBooks = (context: Context): ReceiptBooksPart => {
  const { tx, texts, fail, invalid, stores } = context;

  const usage = (row: ReceiptBookRow) =>
    context.get<{ used: number; last: number | null }>(
      `SELECT COUNT(DISTINCT printed_no) AS used, MAX(printed_no) AS last FROM treasury_movement
       WHERE printed_series = ? AND printed_no BETWEEN ? AND ? AND reversal_of IS NULL`,
      row.series,
      row.first_no,
      row.last_no
    ) as { used: number; last: number | null };

  const toBook = (row: ReceiptBookRow): ReceiptBook => {
    const { used, last } = usage(row);
    const next = last === null ? row.first_no : last + 1;
    return {
      id: row.id,
      version: row.version,
      series: row.series,
      firstNo: row.first_no,
      lastNo: row.last_no,
      accountId: row.account_id,
      isActive: row.is_active === 1,
      note: row.note,
      used,
      lastUsedNo: last,
      nextNo: next > row.last_no ? null : next,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  };

  const bookRow = (id: ReceiptBookId): ReceiptBookRow =>
    context.get<ReceiptBookRow>(
      "SELECT * FROM treasury_receipt_book WHERE id = ? AND deleted_at IS NULL",
      id
    ) ?? fail("RECEIPT_BOOK_NOT_FOUND");

  const assertNoOverlap = (
    series: string,
    first: number,
    last: number,
    exceptId: ReceiptBookId | null
  ): void => {
    if (
      context.get(
        `SELECT 1 FROM treasury_receipt_book WHERE series = ? AND deleted_at IS NULL AND id IS NOT ?
           AND first_no <= ? AND last_no >= ?`,
        series,
        exceptId,
        last,
        first
      ) !== undefined
    )
      fail("RECEIPT_BOOK_OVERLAP", { series, first, last });
  };

  const assertAccount = (id: TreasuryAccountId | null | undefined): void => {
    if (id != null) context.account(id);
  };

  const listReceiptBooks = ({
    includeInactive,
  }: { includeInactive?: boolean } = {}): ReceiptBook[] =>
    context
      .all<ReceiptBookRow>(
        `SELECT * FROM treasury_receipt_book WHERE deleted_at IS NULL${includeInactive === true ? "" : " AND is_active = 1"}`
      )
      .sort(
        (a, b) =>
          // Live books of a series never overlap: their first numbers differ.
          compareTr(a.series, b.series) || a.first_no - b.first_no
      )
      .map(toBook);

  const createReceiptBook = (input: ReceiptBookInput): ReceiptBook =>
    tx(() => {
      invalid(validateReceiptBookInput(input, true, texts));
      const series = seriesOf(input.series);
      assertAccount(input.accountId);
      assertNoOverlap(series, input.firstNo, input.lastNo, null);
      const row = stores.receiptBook.insert({
        series,
        first_no: input.firstNo,
        last_no: input.lastNo,
        account_id: input.accountId ?? null,
        is_active: true,
        note: clean(input.note),
      });
      return toBook(bookRow(row.id as ReceiptBookId));
    });

  const updateReceiptBook = (
    id: ReceiptBookId,
    version: number,
    patch: ReceiptBookPatch
  ): ReceiptBook =>
    tx(() => {
      const current = bookRow(id);
      invalid(
        validateReceiptBookInput(
          { ...patch, firstNo: current.first_no },
          false,
          texts
        )
      );
      const changes: Record<string, unknown> = {};
      if (patch.lastNo !== undefined) {
        assertNoOverlap(current.series, current.first_no, patch.lastNo, id);
        changes.last_no = patch.lastNo;
      }
      if (patch.accountId !== undefined) {
        assertAccount(patch.accountId);
        changes.account_id = patch.accountId;
      }
      if (patch.note !== undefined) changes.note = clean(patch.note);
      if (patch.isActive !== undefined) changes.is_active = patch.isActive;
      stores.receiptBook.update(id, version, changes);
      return toBook(bookRow(id));
    });

  const checkPrintedReceipt = (series: string, no: number): SequenceIssue[] => {
    const key = seriesOf(series);
    const issues: SequenceIssue[] = [];
    const book = context.get<ReceiptBookRow>(
      `SELECT * FROM treasury_receipt_book WHERE series = ? AND deleted_at IS NULL AND is_active = 1
         AND first_no <= ? AND last_no >= ?`,
      key,
      no,
      no
    );
    if (book === undefined) issues.push({ code: "out_of_range" });
    if (
      context.get(
        "SELECT 1 FROM treasury_movement WHERE printed_series = ? AND printed_no = ? AND reversal_of IS NULL",
        key,
        no
      ) !== undefined
    )
      issues.push({ code: "repeated" });
    else if (book !== undefined) {
      // The numbers before this one in its book that were never written.
      const { last } = usage(book);
      const from = last === null ? book.first_no : last + 1;
      if (no > from) issues.push({ code: "skipped", from, to: no - 1 });
    }
    return issues;
  };

  /**
   * Refuses a pre-printed number that needs confirming, unless confirmed; returns the series
   * and number to write (or nulls).
   */
  const assertPrinted = ({
    series,
    no,
    accept,
  }: PrintedNumber): {
    printedSeries: string | null;
    printedNo: number | null;
  } => {
    if (series == null || no == null)
      return { printedSeries: null, printedNo: null };
    const key = seriesOf(series);
    const issues = checkPrintedReceipt(key, no);
    if (issues.length > 0 && accept !== true) {
      const listed = issues
        .map((issue) =>
          fillText(
            texts.sequenceIssues[issue.code],
            issue.code === "skipped" ? { from: issue.from, to: issue.to } : {}
          )
        )
        .join("; ");
      const values = { series: key, no, issues: listed };
      fail("SEQUENCE_WARNING", values, {
        printedNo: fillText(texts.errors.SEQUENCE_WARNING, values),
      });
    }
    return { printedSeries: key, printedNo: no };
  };

  const api: ReceiptBooksPart["api"] = {
    listReceiptBooks,
    createReceiptBook,
    updateReceiptBook,
    checkPrintedReceipt,
  };
  return { api, assertPrinted };
};

export { createReceiptBooks };
export type { PrintedNumber };
