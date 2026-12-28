import { fillText } from "@handijitcom/app-kit";
import { isServiceError, ServiceError } from "@handijitcom/data";
import type {
  FieldIssue,
  JsonValue,
  ServiceErrorOptions,
  ServiceFailure,
} from "@handijitcom/data";

import type { TreasuryTexts } from "./texts";

/**
 * Why an operation was refused (ORTAK §10):
 *
 * - `INVALID`: an input to correct (`fields` names each field).
 * - `NOT_FOUND`: the account, movement, cheque, batch, session, record or party account does
 *   not exist (any more).
 * - `CONFLICT`: a code, serial, owner, category or contract another record holds, a session
 *   already open, or a pre-printed receipt number to confirm.
 * - `WRONG_STATUS`: the record does not take the operation in its state (an inactive account,
 *   a reversed movement, a cheque step its status does not allow, a closed deposit).
 * - `BLOCKED`: something stands on the record (a balance not at zero, a balance too low).
 * - `PERIOD_LOCKED`: the cash register was closed on that day.
 *
 * `details.reason` names the refusal (`TreasuryRefusal`). A refusal with `details.accept` is a
 * question, its `message`: the same input again with that word in `accept` is a yes. A stale `version` and a deleted row
 * come through as `@handijitcom/data`'s `VERSION_CONFLICT` and `DELETED`.
 */
type TreasuryErrorCode =
  | "INVALID"
  | "NOT_FOUND"
  | "CONFLICT"
  | "WRONG_STATUS"
  | "BLOCKED"
  | "PERIOD_LOCKED";

/** The refusal behind an error, in its `details.reason`: a sentence of `texts.errors`. */
type TreasuryRefusal = keyof TreasuryTexts["errors"];

/** The field errors of a form: field name to the sentence shown under it. */
type FieldErrors = Partial<Record<string, string>>;

/** The code of each refusal that is not `INVALID`. */
const TREASURY_REFUSAL_CODES: Readonly<
  Partial<Record<TreasuryRefusal, Exclude<TreasuryErrorCode, "INVALID">>>
> = Object.freeze({
  ACCOUNT_NOT_FOUND: "NOT_FOUND",
  MOVEMENT_NOT_FOUND: "NOT_FOUND",
  SESSION_NOT_FOUND: "NOT_FOUND",
  CHEQUE_NOT_FOUND: "NOT_FOUND",
  PARTY_ACCOUNT_NOT_FOUND: "NOT_FOUND",
  BATCH_NOT_FOUND: "NOT_FOUND",
  CATEGORY_NOT_FOUND: "NOT_FOUND",
  COST_CENTER_NOT_FOUND: "NOT_FOUND",
  PROJECT_NOT_FOUND: "NOT_FOUND",
  CONTRACT_NOT_FOUND: "NOT_FOUND",
  EXPECTED_NOT_FOUND: "NOT_FOUND",
  SETTLEMENT_NOT_FOUND: "NOT_FOUND",
  RECEIPT_BOOK_NOT_FOUND: "NOT_FOUND",
  DEPOSIT_NOT_FOUND: "NOT_FOUND",
  DEPOSIT_EVENT_NOT_FOUND: "NOT_FOUND",
  DUPLICATE_CODE: "CONFLICT",
  DUPLICATE_SERIAL: "CONFLICT",
  DUPLICATE_OWNER: "CONFLICT",
  DUPLICATE_CATEGORY: "CONFLICT",
  DUPLICATE_RECORD_CODE: "CONFLICT",
  CREDIT_DETAIL_EXISTS: "CONFLICT",
  CONTRACT_OVERLAP: "CONFLICT",
  RECEIPT_BOOK_OVERLAP: "CONFLICT",
  SESSION_OPEN: "CONFLICT",
  SESSION_CHANGED: "CONFLICT",
  SEQUENCE_WARNING: "CONFLICT",
  ACCOUNT_INACTIVE: "WRONG_STATUS",
  RECORD_INACTIVE: "WRONG_STATUS",
  NOT_REVERSIBLE: "WRONG_STATUS",
  ALREADY_REVERSED: "WRONG_STATUS",
  STATEMENT_LINE_SET: "WRONG_STATUS",
  TAKE_BACK_FINAL: "WRONG_STATUS",
  SESSION_CLOSED: "WRONG_STATUS",
  SESSION_NOT_OPEN: "WRONG_STATUS",
  SESSION_NOT_CLOSED: "WRONG_STATUS",
  SESSION_NOT_LAST: "WRONG_STATUS",
  HANDOVER_COUNTED: "WRONG_STATUS",
  TRANSITION_NOT_ALLOWED: "WRONG_STATUS",
  NOT_PENDING: "WRONG_STATUS",
  NO_RECEIPT: "WRONG_STATUS",
  EXPECTED_NOT_WAITING: "WRONG_STATUS",
  EXPECTED_RECEIVED: "WRONG_STATUS",
  DEPOSIT_CLOSED: "WRONG_STATUS",
  DEPOSIT_EVENT_NOT_REVERSIBLE: "WRONG_STATUS",
  INSUFFICIENT_BALANCE: "BLOCKED",
  OVER_DEBT: "BLOCKED",
  LARGE_DIFFERENCE: "BLOCKED",
  BALANCE_NOT_ZERO: "BLOCKED",
  DAY_CLOSED: "PERIOD_LOCKED",
});

/**
 * A refusal with a sentence for the user (`message`, Turkish by default, from the program's
 * texts), a `code` (ORTAK §10), the fields to correct and `details.reason`:
 * `@handijitcom/data`'s `ServiceError`, so the data process's bridge carries it to a screen with
 * its class, code, fields and details. A programmer's mistake (a wrong type) is a `TypeError`.
 */
class TreasuryError extends ServiceError<TreasuryErrorCode> {
  constructor(
    message: string,
    code: TreasuryErrorCode,
    options: ServiceErrorOptions = {}
  ) {
    super(message, code, options);
    this.name = "TreasuryError";
  }
}

/** True for a `TreasuryError`, also one from another copy of this package or another process. */
const isTreasuryError = (value: unknown): value is TreasuryError =>
  isServiceError(value, "TreasuryError");

/** A form's field errors as the issues a `ServiceError` carries, in the form's order. */
const toFieldIssues = (fields: FieldErrors): FieldIssue[] =>
  Object.entries(fields).flatMap(([field, message]) =>
    message === undefined ? [] : [{ field, message }]
  );

/** A refusal's issues as a form reads them: field name to its sentence (the first one wins). */
const fieldErrorsOf = (issues: readonly FieldIssue[]): FieldErrors => {
  const fields: FieldErrors = {};
  for (const { field, message } of issues) fields[field] ??= message;
  return fields;
};

/**
 * A `TreasuryError` for a refusal (`reason`, a sentence of `texts.errors`): its sentence with
 * the values filled in, the refusal's code, the fields and `details` with `reason` beside the
 * ones given.
 */
const treasuryError = (
  texts: TreasuryTexts,
  reason: TreasuryRefusal,
  values: Readonly<Record<string, string | number>> = {},
  fields: FieldErrors = {},
  details: Readonly<Record<string, JsonValue>> = {}
): TreasuryError =>
  new TreasuryError(
    fillText(texts.errors[reason], values),
    TREASURY_REFUSAL_CODES[reason] ?? "INVALID",
    { fields: toFieldIssues(fields), details: { reason, ...details } }
  );

/** A `TreasuryError` rebuilt from a failure that crossed a process (data's service client). */
const reviveTreasuryError = (failure: ServiceFailure): TreasuryError =>
  new TreasuryError(failure.message, failure.code as TreasuryErrorCode, {
    fields: failure.fields,
    details: failure.details,
  });

export type { FieldErrors, TreasuryErrorCode, TreasuryRefusal };
export {
  fieldErrorsOf,
  isTreasuryError,
  reviveTreasuryError,
  toFieldIssues,
  TREASURY_REFUSAL_CODES,
  TreasuryError,
  treasuryError,
};
