// The pure entry: the rules of the module (the movement kinds, the cheque flow, the cash count,
// the average due day), input validation, the refusals, the Turkish texts, the printed layouts
// for `@handijitcom/doc-template`, the data process's bridge (client and dispatcher over
// `@handijitcom/data`'s) and every type the other entries share. It imports neither `node:*`
// nor React, so it loads in Electron's main process, the data process, a renderer and Node
// alike. This file holds no logic.
export {
  createTreasuryClient,
  createTreasuryDispatcher,
  TREASURY_API_METHODS,
  TREASURY_ERROR_REVIVERS,
  TREASURY_WRITE_METHODS,
} from "./shared/api-methods";
export {
  countDifference,
  countTotal,
  DENOMINATIONS,
  denominationsOf,
} from "./shared/cash-count";
export {
  CHEQUE_TRANSITIONS,
  commonNextStatuses,
  findTransition,
  nextStatuses,
} from "./shared/cheque-flow";
export type { ChequeTransition, PartyEffect } from "./shared/cheque-flow";
export {
  ACCOUNT_KINDS,
  BATCH_PREFIX,
  CATEGORY_KINDS,
  CHEQUE_DIRECTIONS,
  CHEQUE_KINDS,
  CHEQUE_STATUSES,
  CREDIT_ACCOUNT_KINDS,
  DEPOSIT_KINDS,
  ENTRY_STATUS,
  INTERMEDIARY_KINDS,
  MOVEMENT_KINDS,
  NUMBERED_KINDS,
  OPEN_RECEIVED,
  PAYMENT_METHODS,
  TREASURY_RECORD_TYPES,
} from "./shared/constants";
export type { MovementKindDefinition, MovementSign } from "./shared/constants";
export {
  fieldErrorsOf,
  isTreasuryError,
  TREASURY_REFUSAL_CODES,
  TreasuryError,
  treasuryError,
} from "./shared/errors";
export type {
  FieldErrors,
  TreasuryErrorCode,
  TreasuryRefusal,
} from "./shared/errors";
export { countedMovementSql, takesBackSql } from "./shared/counted-sql";
export { cashDayReport, collectedTodayTile } from "./shared/day-report";
export type {
  CashDayReportOptions,
  CollectedTodayOptions,
} from "./shared/day-report";
export {
  receiptLiveData,
  receiptPrintData,
  sessionPrintData,
  TREASURY_TEMPLATE_KEYS,
  treasuryTemplates,
} from "./shared/print";
export type {
  PrintAbout,
  PrintCompany,
  ReceiptLiveData,
  ReceiptPrintData,
  ReceiptPrintOptions,
  SessionPrintData,
  TreasuryLayout,
} from "./shared/print";
export { ACCOUNT_FIELDS } from "./shared/record-fields";
export { formatCashDifference } from "./shared/cash-difference";
export type { CashDifferenceOptions } from "./shared/cash-difference";
export { TREASURY_TEXTS } from "./shared/texts";
export type { TreasuryTextOverrides, TreasuryTexts } from "./shared/texts";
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
} from "./shared/validation";
export type * from "./types/api";
export type * from "./types/events";
export type * from "./types/finance";
export type * from "./types/ids";
export type * from "./types/model";
