import { fillText } from "@handijitcom/app-kit";
import { isCalendarDate, isId } from "@handijitcom/data";
import { isIban, isTckn, isVkn } from "@handijitcom/tr";
import { isCurrencyCode } from "@handijitcom/tr-codes";

import type { DepositInput, MovementInput, TransferInput } from "../types/api";
import type {
  CategoryInput,
  CategoryPatch,
  CreditDetailInput,
  DimensionPatch,
  IntermediaryContractPatch,
  ReceiptBookPatch,
} from "../types/finance";
import type { AccountInput, AccountPatch, ChequeInput } from "../types/model";
import {
  ACCOUNT_KINDS,
  CATEGORY_KINDS,
  CHEQUE_KINDS,
  DEPOSIT_KINDS,
  INTERMEDIARY_KINDS,
  PAYMENT_METHODS,
} from "./constants";
import type { FieldErrors } from "./errors";
import type { TreasuryTexts } from "./texts";

/** A whole commission: %100 in parts per million. */
const PPM_WHOLE = 1_000_000;

/** %100 in hundredths of a percent (a VAT rate). */
const PCT2_WHOLE = 10_000;

/** %1 000 in hundredths of a percent: the highest interest rate a credit line takes. */
const INTEREST_MAX = 100_000;

const NAME_MAX = 120;
const TEXT_MAX = 500;

/**
 * A record type of a polymorphic reference (data contract §3.2, G7): `<package short name>.
 * <entity>`, such as `belge.document` or `tahakkuk.accrual`. The pattern `domain-party`'s ledger
 * checks its `source_type` with, until `@handijitcom/data` exports it (data's docs/BACKLOG.md).
 */
const RECORD_TYPE = /^[a-z][a-z0-9]*\.[a-z][a-z0-9_]*$/;

const isBlank = (value: string | null | undefined): boolean =>
  value === null || value === undefined || value.trim() === "";

const isAmount = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value);

const isGiven = <T>(value: T | null | undefined): value is T =>
  value !== null && value !== undefined;

/** Collects the errors of one form. */
const collector = (texts: TreasuryTexts) => {
  const errors: FieldErrors = {};
  const v = texts.validation;
  const fail = (field: string, message: string): void => {
    errors[field] ??= message;
  };
  return {
    errors,
    fail,
    required: (field: string, value: string | null | undefined): void => {
      if (isBlank(value)) fail(field, v.required);
    },
    maxLength: (
      field: string,
      value: string | null | undefined,
      max: number
    ): void => {
      if (typeof value === "string" && value.length > max) {
        fail(field, fillText(v.tooLong, { max }));
      }
    },
    date: (
      field: string,
      value: string | null | undefined,
      isRequired: boolean
    ): void => {
      if (isBlank(value)) {
        if (isRequired) fail(field, v.required);
      } else if (!isCalendarDate(value)) fail(field, v.invalidDate);
    },
    positive: (field: string, value: unknown): void => {
      if (!isAmount(value) || value <= 0) fail(field, v.amountPositive);
    },
    rate: (field: string, value: unknown): void => {
      if (value !== undefined && (!isAmount(value) || value <= 0)) {
        fail(field, v.invalidRate);
      }
    },
    id: (field: string, value: unknown): void => {
      if (!isId(value)) fail(field, v.required);
    },
    currency: (field: string, value: string | undefined): void => {
      if (value !== undefined && !isCurrencyCode(value))
        fail(field, v.invalidCurrency);
    },
    nonNegative: (field: string, value: unknown): void => {
      if (isGiven(value) && (!isAmount(value) || value < 0))
        fail(field, v.amountPositive);
    },
    between: (
      field: string,
      value: unknown,
      max: number,
      message: string
    ): void => {
      if (
        isGiven(value) &&
        (!Number.isInteger(value) ||
          (value as number) < 0 ||
          (value as number) > max)
      )
        fail(field, message);
    },
    optionalId: (field: string, value: unknown): void => {
      if (isGiven(value) && !isId(value)) fail(field, v.required);
    },
    /** A record type and that record's UUIDv7 (data contract §3.2), together or not at all. */
    reference: (
      typeField: string,
      idField: string,
      type: string | null | undefined,
      id: string | null | undefined
    ): void => {
      if (!isGiven(type) && !isGiven(id)) return;
      if (!isGiven(type)) fail(typeField, v.required);
      else if (!RECORD_TYPE.test(type)) fail(typeField, v.invalidSourceType);
      if (!isGiven(id)) fail(idField, v.required);
      else if (!isId(id)) fail(idField, v.invalidSourceId);
    },
    taxId: (field: string, value: string | null | undefined): void => {
      if (
        !isBlank(value) &&
        !isVkn(value as string) &&
        !isTckn(value as string)
      ) {
        fail(field, v.invalidTaxId);
      }
    },
  };
};

const accountFields = (
  check: ReturnType<typeof collector>,
  input: AccountPatch,
  texts: TreasuryTexts
): void => {
  const v = texts.validation;
  check.maxLength("name", input.name, NAME_MAX);
  check.maxLength("code", input.code, 20);
  check.maxLength("bankName", input.bankName, NAME_MAX);
  check.maxLength("branch", input.branch, NAME_MAX);
  check.maxLength("accountNo", input.accountNo, 40);
  check.maxLength("note", input.note, TEXT_MAX);
  if (!isBlank(input.iban) && !isIban(input.iban)) {
    check.fail("iban", v.invalidIban);
  }
  if (
    input.creditLimit !== undefined &&
    input.creditLimit !== null &&
    (!isAmount(input.creditLimit) || input.creditLimit < 0)
  ) {
    check.fail("creditLimit", v.amountPositive);
  }
  const ppm = input.commissionPpm;
  if (
    ppm !== undefined &&
    ppm !== null &&
    (!Number.isInteger(ppm) || ppm < 0 || ppm > PPM_WHOLE)
  ) {
    check.fail("commissionPpm", v.invalidPpm);
  }
  const days = input.settlementDays;
  if (
    days !== undefined &&
    days !== null &&
    (!Number.isInteger(days) || days < 0 || days > 365)
  ) {
    check.fail("settlementDays", v.invalidDays);
  }
  check.reference("ownerType", "ownerId", input.ownerType, input.ownerId);
};

/** The field errors of a new account; empty when it is valid. */
const validateAccountInput = (
  input: AccountInput,
  texts: TreasuryTexts
): FieldErrors => {
  const check = collector(texts);
  if (!ACCOUNT_KINDS.includes(input.kind))
    check.fail("kind", texts.validation.required);
  check.required("name", input.name);
  check.currency("currency", input.currency);
  accountFields(check, input, texts);
  if (input.openingBalance !== undefined && !isAmount(input.openingBalance)) {
    check.fail("openingBalance", texts.validation.amountNonZero);
  }
  check.date("openingDate", input.openingDate, false);
  check.rate("openingRate", input.openingRate);
  check.date("openingRateDate", input.openingRateDate, false);
  return check.errors;
};

/** The field errors of an account's edit; empty when it is valid. */
const validateAccountPatch = (
  patch: AccountPatch,
  texts: TreasuryTexts
): FieldErrors => {
  const check = collector(texts);
  if (patch.name !== undefined) check.required("name", patch.name);
  accountFields(check, patch, texts);
  return check.errors;
};

/** The pre-printed receipt of a movement or a deposit: a series and a number, together. */
const printedFields = (
  check: ReturnType<typeof collector>,
  series: string | null | undefined,
  no: number | null | undefined,
  texts: TreasuryTexts
): void => {
  const hasSeries = !isBlank(series);
  if (hasSeries) check.maxLength("printedSeries", series, 20);
  if (isGiven(no) && (!Number.isSafeInteger(no) || no <= 0))
    check.fail("printedNo", texts.validation.invalidNumber);
  else if (hasSeries !== isGiven(no))
    check.fail(
      hasSeries ? "printedNo" : "printedSeries",
      texts.validation.required
    );
};

/**
 * The field errors of a movement; empty when it is valid. A kind that takes its sign from the
 * amount (`any`) needs a non-zero amount, the others a positive one.
 */
const validateMovementInput = (
  input: MovementInput,
  signed: boolean,
  texts: TreasuryTexts
): FieldErrors => {
  const check = collector(texts);
  check.id("accountId", input.accountId);
  if (signed) {
    if (!isAmount(input.amount) || input.amount === 0) {
      check.fail("amount", texts.validation.amountNonZero);
    }
  } else check.positive("amount", input.amount);
  check.date("date", input.date, true);
  check.date("valueDate", input.valueDate, false);
  check.rate("rate", input.rate);
  check.date("rateDate", input.rateDate, false);
  if (input.partyAccountId !== undefined && input.partyAccountId !== null)
    check.id("partyAccountId", input.partyAccountId);
  check.rate("partyRate", input.partyRate);
  check.date("partyRateDate", input.partyRateDate, false);
  check.maxLength("description", input.description, TEXT_MAX);
  check.maxLength("documentRef", input.documentRef, 60);
  check.maxLength("category", input.category, 60);
  check.maxLength("partyName", input.partyName, NAME_MAX);
  check.reference("sourceType", "sourceId", input.sourceType, input.sourceId);
  check.optionalId("categoryId", input.categoryId);
  check.optionalId("costCenterId", input.costCenterId);
  check.optionalId("projectId", input.projectId);
  check.optionalId("statementLineId", input.statementLineId);
  check.reference(
    "documentRefType",
    "documentRefId",
    input.documentRefType,
    input.documentRefId
  );
  check.between(
    "vatRate",
    input.vatRate,
    PCT2_WHOLE,
    texts.validation.invalidVatRate
  );
  check.nonNegative("vatAmount", input.vatAmount);
  if (isGiven(input.vatAmount) && check.errors.vatAmount === undefined) {
    if (!isGiven(input.vatRate))
      check.fail("vatAmount", texts.validation.vatNeedsRate);
    else if (isAmount(input.amount) && input.vatAmount > Math.abs(input.amount))
      check.fail("vatAmount", texts.validation.vatTooLarge);
  }
  if (isGiven(input.method) && !PAYMENT_METHODS.includes(input.method))
    check.fail("method", texts.validation.required);
  printedFields(check, input.printedSeries, input.printedNo, texts);
  return check.errors;
};

/** The field errors of a transfer; empty when it is valid. */
const validateTransferInput = (
  input: TransferInput,
  texts: TreasuryTexts
): FieldErrors => {
  const check = collector(texts);
  check.id("fromAccountId", input.fromAccountId);
  check.id("toAccountId", input.toAccountId);
  check.positive("amount", input.amount);
  if (input.toAmount !== undefined) check.positive("toAmount", input.toAmount);
  check.date("date", input.date, true);
  check.rate("fromRate", input.fromRate);
  check.rate("toRate", input.toRate);
  check.date("rateDate", input.rateDate, false);
  check.maxLength("description", input.description, TEXT_MAX);
  return check.errors;
};

/** The field errors of one cheque; empty when it is valid. */
const validateChequeInput = (
  input: ChequeInput,
  texts: TreasuryTexts
): FieldErrors => {
  const check = collector(texts);
  if (!CHEQUE_KINDS.includes(input.kind))
    check.fail("kind", texts.validation.required);
  check.required("serialNo", input.serialNo);
  check.maxLength("serialNo", input.serialNo, 40);
  check.date("dueDate", input.dueDate, true);
  check.date("issueDate", input.issueDate, false);
  check.positive("amount", input.amount);
  check.currency("currency", input.currency);
  check.rate("rate", input.rate);
  check.date("rateDate", input.rateDate, false);
  check.maxLength("bankName", input.bankName, NAME_MAX);
  check.maxLength("branch", input.branch, NAME_MAX);
  check.maxLength("accountNo", input.accountNo, 40);
  check.maxLength("drawerName", input.drawerName, NAME_MAX);
  check.maxLength("issuePlace", input.issuePlace, NAME_MAX);
  check.maxLength("note", input.note, TEXT_MAX);
  check.taxId("drawerTaxId", input.drawerTaxId);
  if (
    isCalendarDate(input.issueDate) &&
    isCalendarDate(input.dueDate) &&
    input.dueDate < input.issueDate
  ) {
    check.fail("dueDate", texts.validation.dueBeforeIssue);
  }
  return check.errors;
};

/** The field errors of a new category or a category's edit; empty when it is valid. */
const validateCategoryInput = (
  input: CategoryPatch & Partial<Pick<CategoryInput, "kind">>,
  isNew: boolean,
  texts: TreasuryTexts
): FieldErrors => {
  const check = collector(texts);
  if (isNew && !CATEGORY_KINDS.includes(input.kind as CategoryInput["kind"]))
    check.fail("kind", texts.validation.required);
  if (isNew || input.name !== undefined) check.required("name", input.name);
  check.maxLength("name", input.name, NAME_MAX);
  check.optionalId("parentId", input.parentId);
  check.maxLength("accountingCode", input.accountingCode, 40);
  return check.errors;
};

/** The field errors of a new cost center or project, or of an edit; empty when valid. */
const validateDimensionInput = (
  input: DimensionPatch,
  isNew: boolean,
  texts: TreasuryTexts
): FieldErrors => {
  const check = collector(texts);
  if (isNew || input.code !== undefined) check.required("code", input.code);
  if (isNew || input.name !== undefined) check.required("name", input.name);
  check.maxLength("code", input.code, 20);
  check.maxLength("name", input.name, NAME_MAX);
  check.maxLength("note", input.note, TEXT_MAX);
  return check.errors;
};

/** The field errors of an account's credit terms; empty when they are valid. */
const validateCreditDetailInput = (
  input: CreditDetailInput,
  texts: TreasuryTexts
): FieldErrors => {
  const check = collector(texts);
  check.nonNegative("limit", input.limit);
  check.nonNegative("used", input.used);
  check.between(
    "interestRate",
    input.interestRate,
    INTEREST_MAX,
    texts.validation.invalidInterest
  );
  check.date("renewalOn", input.renewalOn, false);
  check.optionalId("planId", input.planId);
  check.maxLength("note", input.note, TEXT_MAX);
  return check.errors;
};

/** The field errors of a new intermediary contract or an edit; empty when it is valid. */
const validateIntermediaryContractInput = (
  input: IntermediaryContractPatch,
  isNew: boolean,
  texts: TreasuryTexts
): FieldErrors => {
  const check = collector(texts);
  const v = texts.validation;
  const has = (key: keyof IntermediaryContractPatch): boolean =>
    isNew || input[key] !== undefined;
  if (has("name")) check.required("name", input.name);
  check.maxLength("name", input.name, NAME_MAX);
  if (
    has("intermediaryKind") &&
    !INTERMEDIARY_KINDS.includes(
      input.intermediaryKind as NonNullable<typeof input.intermediaryKind>
    )
  )
    check.fail("intermediaryKind", v.required);
  if (has("merchantNo")) check.required("merchantNo", input.merchantNo);
  check.maxLength("merchantNo", input.merchantNo, 40);
  check.maxLength("cardType", input.cardType, 40);
  if (
    isGiven(input.installments) &&
    (!Number.isInteger(input.installments) ||
      input.installments < 1 ||
      input.installments > 36)
  )
    check.fail("installments", v.invalidInstallments);
  if (has("commissionPpm") && !isGiven(input.commissionPpm))
    check.fail("commissionPpm", v.invalidPpm);
  check.between("commissionPpm", input.commissionPpm, PPM_WHOLE, v.invalidPpm);
  check.nonNegative("fixedFee", input.fixedFee);
  if (has("settlementRule")) {
    const rule = input.settlementRule;
    const days = (value: unknown, max: number): boolean =>
      Number.isInteger(value) &&
      (value as number) >= 0 &&
      (value as number) <= max;
    if (
      !isGiven(rule) ||
      !days(rule.days, 365) ||
      (rule.periodDays !== undefined &&
        (!days(rule.periodDays, 365) || rule.periodDays === 0))
    )
      check.fail("settlementRule", v.invalidDays);
  }
  check.date("validFrom", input.validFrom, has("validFrom"));
  check.date("validTo", input.validTo, false);
  if (
    isCalendarDate(input.validFrom) &&
    isCalendarDate(input.validTo) &&
    input.validTo < input.validFrom
  )
    check.fail("validTo", v.validToBeforeFrom);
  if (has("accountId")) check.id("accountId", input.accountId);
  check.maxLength("note", input.note, TEXT_MAX);
  return check.errors;
};

/** The field errors of a new receipt book or an edit; empty when it is valid. */
const validateReceiptBookInput = (
  input: ReceiptBookPatch & { series?: string; firstNo?: number },
  isNew: boolean,
  texts: TreasuryTexts
): FieldErrors => {
  const check = collector(texts);
  const v = texts.validation;
  if (isNew) check.required("series", input.series);
  check.maxLength("series", input.series, 20);
  const number = (field: "firstNo" | "lastNo", value: unknown): void => {
    if (
      (isNew || value !== undefined) &&
      (!Number.isSafeInteger(value) || (value as number) <= 0)
    )
      check.fail(field, v.invalidNumber);
  };
  number("firstNo", input.firstNo);
  number("lastNo", input.lastNo);
  if (
    check.errors.firstNo === undefined &&
    check.errors.lastNo === undefined &&
    isGiven(input.firstNo) &&
    isGiven(input.lastNo) &&
    input.lastNo < input.firstNo
  )
    check.fail("lastNo", v.rangeOrder);
  check.optionalId("accountId", input.accountId);
  check.maxLength("note", input.note, TEXT_MAX);
  return check.errors;
};

/** The field errors of a deposit taken; empty when it is valid. */
const validateDepositInput = (
  input: DepositInput,
  texts: TreasuryTexts
): FieldErrors => {
  const check = collector(texts);
  if (!DEPOSIT_KINDS.includes(input.kind))
    check.fail("kind", texts.validation.required);
  check.id("accountId", input.accountId);
  check.positive("amount", input.amount);
  check.date("date", input.date, true);
  check.rate("rate", input.rate);
  check.date("rateDate", input.rateDate, false);
  check.optionalId("partyAccountId", input.partyAccountId);
  check.rate("partyRate", input.partyRate);
  check.maxLength("partyName", input.partyName, NAME_MAX);
  check.maxLength("note", input.note, TEXT_MAX);
  check.reference("sourceType", "sourceId", input.sourceType, input.sourceId);
  if (isGiven(input.method) && !PAYMENT_METHODS.includes(input.method))
    check.fail("method", texts.validation.required);
  printedFields(check, input.printedSeries, input.printedNo, texts);
  return check.errors;
};

/** Whether a form's errors are empty. */
const hasErrors = (errors: FieldErrors): boolean =>
  Object.keys(errors).length > 0;

export {
  hasErrors,
  validateAccountInput,
  validateAccountPatch,
  validateCategoryInput,
  validateChequeInput,
  validateCreditDetailInput,
  validateDepositInput,
  validateDimensionInput,
  validateIntermediaryContractInput,
  validateMovementInput,
  validateReceiptBookInput,
  validateTransferInput,
};
