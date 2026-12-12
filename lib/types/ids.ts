import type { Id } from "@handijitcom/data";
import type {
  AccountId as PartyAccountId,
  MovementId as PartyMovementId,
} from "@handijitcom/domain-party";

/** A cash register, bank, POS, credit card or loan account (`treasury_account`). */
type TreasuryAccountId = Id<"treasury.account">;
/** A line of an account (`treasury_movement`). */
type MovementId = Id<"treasury.movement">;
/** A shift of a cash register (`treasury_session`). */
type SessionId = Id<"treasury.session">;
/** A cheque or promissory note (`treasury_cheque`). */
type ChequeId = Id<"treasury.cheque">;
/** A step of a cheque's history (`treasury_cheque_event`). */
type ChequeEventId = Id<"treasury.cheque_event">;
/** An endorser on the back of a cheque (`treasury_endorsement`). */
type EndorsementId = Id<"treasury.endorsement">;
/** A batch of cheques moved together (`treasury_batch`). */
type BatchId = Id<"treasury.batch">;
/** An income or expense category (`treasury_category`). */
type CategoryId = Id<"treasury.category">;
/** A cost center (`treasury_cost_center`). */
type CostCenterId = Id<"treasury.cost_center">;
/** A project (`treasury_project`). */
type ProjectId = Id<"treasury.project">;
/** The credit terms of a loan, card or lease account (`treasury_credit_detail`). */
type CreditDetailId = Id<"treasury.credit_detail">;
/** An intermediary's collection contract (`treasury_intermediary_contract`). */
type IntermediaryContractId = Id<"treasury.intermediary_contract">;
/** A payout expected from an intermediary (`treasury_expected_receipt`). */
type ExpectedReceiptId = Id<"treasury.expected_receipt">;
/** A book of pre-printed receipts (`treasury_receipt_book`). */
type ReceiptBookId = Id<"treasury.receipt_book">;
/** A deposit or guarantee held (`treasury_deposit`). */
type DepositId = Id<"treasury.deposit">;
/** A step of a deposit's history (`treasury_deposit_event`). */
type DepositEventId = Id<"treasury.deposit_event">;

export type {
  BatchId,
  PartyAccountId,
  PartyMovementId,
  CategoryId,
  ChequeEventId,
  ChequeId,
  CostCenterId,
  CreditDetailId,
  DepositEventId,
  DepositId,
  EndorsementId,
  ExpectedReceiptId,
  IntermediaryContractId,
  TreasuryAccountId,
  MovementId,
  ProjectId,
  ReceiptBookId,
  SessionId,
};
