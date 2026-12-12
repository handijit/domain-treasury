import type { Kurus, Pct2, Rate6, Ppm } from "@handijitcom/decimal";
import type { AccountId as PartyAccountId } from "@handijitcom/domain-party";
import type {
  TreasuryAccountId,
  MovementId,
  CategoryId,
  CostCenterId,
  ProjectId,
  CreditDetailId,
  IntermediaryContractId,
  ExpectedReceiptId,
  ReceiptBookId,
  DepositId,
  DepositEventId,
} from "./ids";

/** Whether a category collects money in (`income`) or out (`expense`). */
type CategoryKind = "income" | "expense";
/** An income or expense category, in a tree; its accounting code goes to the accountant. */
type Category = {
  id: CategoryId;
  version: number;
  kind: CategoryKind;
  name: string;
  parentId: CategoryId | null;
  /** The account code of the chart of accounts it is exported to (`770.01`), or null. */
  accountingCode: string | null;
  isActive: boolean;
  /** 0 for a root, its parent's depth plus one below it. */
  depth: number;
  /** The names from the root, joined with " / ". */
  path: string;
  createdAt: string;
  updatedAt: string;
};
/** A new category. */
type CategoryInput = {
  kind: CategoryKind;
  name: string;
  /** A category of the same kind; default a root. */
  parentId?: CategoryId | null;
  accountingCode?: string | null;
};
/** What a category's edit may change (its kind stays). */
type CategoryPatch = {
  name?: string;
  parentId?: CategoryId | null;
  accountingCode?: string | null;
  isActive?: boolean;
};
/** A cost center or a project: a code the user types, a name, and whether it is in use. */
type Dimension<I extends CostCenterId | ProjectId> = {
  id: I;
  version: number;
  /** Unique among live records of its kind, case folded. */
  code: string;
  name: string;
  isActive: boolean;
  note: string | null;
  createdAt: string;
  updatedAt: string;
};
/** A cost center (masraf merkezi). */
type CostCenter = Dimension<CostCenterId>;
/** A project (proje). */
type Project = Dimension<ProjectId>;
/** A new cost center or project. */
type DimensionInput = {
  code: string;
  name: string;
  note?: string | null;
};
/** What a cost center's or project's edit may change. */
type DimensionPatch = Partial<DimensionInput> & {
  isActive?: boolean;
};
/** The credit terms of a loan, credit card or lease account, one per account. */
type CreditDetail = {
  id: CreditDetailId;
  version: number;
  accountId: TreasuryAccountId;
  /** The credit line, in the account's currency, or null. */
  limit: Kurus | null;
  /** The part of the line in use as the bank states it, or null (then the account's debt). */
  used: Kurus | null;
  /** The interest rate in hundredths of a percent (%3,49 is 349), or null. */
  interestRate: Pct2 | null;
  /** A revolving line (rotatif, KMH). */
  revolving: boolean;
  /** The day the line is renewed, or null. */
  renewalOn: string | null;
  /** The repayment plan in `@handijitcom/domain-billing-schedule` (`billingschedule_plan`). */
  planId: string | null;
  note: string | null;
  createdAt: string;
  updatedAt: string;
};
/** The fields of an account's credit terms. */
type CreditDetailInput = {
  limit?: Kurus | null;
  used?: Kurus | null;
  interestRate?: Pct2 | null;
  revolving?: boolean;
  renewalOn?: string | null;
  planId?: string | null;
  note?: string | null;
};
/** Who collects for us: a bank (POS) or a payment institution (marketplace, meal card…). */
type IntermediaryKind = "bank" | "payment_institution";
/**
 * When an intermediary pays a sale out: `days` after the sale (1: the next day; the blocked
 * days otherwise), rolled to a working day; an instalment sale paid per instalment pays its
 * `n`-th share `periodDays` (default 30) times `n - 1` later than the first.
 */
type SettlementRule = {
  days: number;
  perInstallment?: boolean;
  periodDays?: number;
};
/** An intermediary's terms for one merchant number, card type and instalment count. */
type IntermediaryContract = {
  id: IntermediaryContractId;
  version: number;
  /** The intermediary's name (the bank, the platform). */
  name: string;
  intermediaryKind: IntermediaryKind;
  merchantNo: string;
  /** The card type the terms are for (`bireysel`, `ticari`, a program's own), or null: any. */
  cardType: string | null;
  installments: number;
  /** Terms for cards issued abroad. */
  foreignCard: boolean;
  commissionPpm: Ppm;
  /** A fixed fee per sale, in the account's currency. */
  fixedFee: Kurus;
  settlementRule: SettlementRule;
  validFrom: string;
  /** The last day it applies, or null: open-ended. */
  validTo: string | null;
  /** The account the payouts land in. */
  accountId: TreasuryAccountId;
  isActive: boolean;
  note: string | null;
  createdAt: string;
  updatedAt: string;
};
/** A new intermediary contract. */
type IntermediaryContractInput = {
  name: string;
  intermediaryKind: IntermediaryKind;
  merchantNo: string;
  cardType?: string | null;
  /** Default 1. */
  installments?: number;
  foreignCard?: boolean;
  commissionPpm: Ppm;
  fixedFee?: Kurus;
  settlementRule: SettlementRule;
  validFrom: string;
  validTo?: string | null;
  accountId: TreasuryAccountId;
  note?: string | null;
};
/** What a contract's edit may change. */
type IntermediaryContractPatch = Partial<IntermediaryContractInput> & {
  isActive?: boolean;
};
/**
 * Where an expected payout stands: waiting, arrived in full, arrived short, or still waiting
 * past its day (`late`, worked out when read).
 */
type ExpectedStatus = "waiting" | "received" | "short" | "late";
/** A payout expected from an intermediary for a sale (or one instalment of it). */
type ExpectedReceipt = {
  id: ExpectedReceiptId;
  version: number;
  contractId: IntermediaryContractId;
  accountId: TreasuryAccountId;
  /** The sale (`posmutabakat.transaction`, `belge.document`) and its UUIDv7. */
  sourceType: string;
  sourceId: string;
  /** 1 for a single payout, the instalment's number otherwise. */
  seq: number;
  saleDate: string;
  expectedDate: string;
  gross: Kurus;
  commission: Kurus;
  expectedNet: Kurus;
  currency: string;
  status: ExpectedStatus;
  /** What arrived for it, or null while waiting. */
  received: Kurus | null;
  receivedDate: string | null;
  /** The bank statement line it was matched to, or null. */
  statementLineId: string | null;
  /** The settlement that took it (its movements share it as their group), or null. */
  settlementId: string | null;
  note: string | null;
  createdAt: string;
  updatedAt: string;
};
/** A book of pre-printed receipts (matbu makbuz): a series and its range of numbers. */
type ReceiptBook = {
  id: ReceiptBookId;
  version: number;
  /** Upper case, as printed (`A`, `KS-2026`). */
  series: string;
  firstNo: number;
  lastNo: number;
  /** The account it is used at, or null: any. */
  accountId: TreasuryAccountId | null;
  isActive: boolean;
  note: string | null;
  /** The numbers of the range written on movements. */
  used: number;
  /** The highest number of the range written, or null. */
  lastUsedNo: number | null;
  /** The number the book goes on with, or null when it is used up. */
  nextNo: number | null;
  createdAt: string;
  updatedAt: string;
};
/** A new book of pre-printed receipts. */
type ReceiptBookInput = {
  series: string;
  firstNo: number;
  lastNo: number;
  accountId?: TreasuryAccountId | null;
  note?: string | null;
};
/** What a receipt book's edit may change. */
type ReceiptBookPatch = {
  lastNo?: number;
  accountId?: TreasuryAccountId | null;
  note?: string | null;
  isActive?: boolean;
};
/**
 * Why a pre-printed receipt number needs a confirmation: outside every live book of its series
 * (`out_of_range`), written before (`repeated`), or leaving numbers out (`skipped`, `from`–`to`).
 */
type SequenceIssue =
  | {
      code: "out_of_range";
    }
  | {
      code: "repeated";
    }
  | {
      code: "skipped";
      from: number;
      to: number;
    };
/** A deposit (depozito) or a guarantee (teminat) taken from someone. */
type DepositKind = "deposit" | "guarantee";
/** Held (`open`), refunded or offset in full (`closed`), or taken back (`cancelled`). */
type DepositStatus = "open" | "closed" | "cancelled";
/** A deposit or guarantee held, with what was refunded and offset of it. */
type Deposit = {
  id: DepositId;
  version: number;
  kind: DepositKind;
  /** The account it was received into. */
  accountId: TreasuryAccountId;
  partyAccountId: PartyAccountId | null;
  partyName: string | null;
  date: string;
  amount: Kurus;
  currency: string;
  rate: Rate6;
  /** The day of a foreign deposit's rate, or null (TRY, or not given). */
  rateDate: string | null;
  amountBase: Kurus;
  refunded: Kurus;
  offset: Kurus;
  /** Still held: the amount less what was refunded and offset. */
  remaining: Kurus;
  status: DepositStatus;
  /** The record it is held for (a rental, a contract) and its UUIDv7, or null. */
  sourceType: string | null;
  sourceId: string | null;
  /** The receipt movement. */
  movementId: MovementId;
  note: string | null;
  createdAt: string;
  updatedAt: string;
};
/** What a step of a deposit's history did. */
type DepositEventKind =
  | "received"
  | "refund"
  | "offset"
  | "cancelled"
  | "refund_cancelled"
  | "offset_cancelled";
/** One step of a deposit's history. */
type DepositEvent = {
  id: DepositEventId;
  depositId: DepositId;
  kind: DepositEventKind;
  date: string;
  amount: Kurus;
  /** The movement the step wrote, or null (an offset moves no money). */
  movementId: MovementId | null;
  /** What an offset was set against (an accrual, an invoice number), or null. */
  reference: string | null;
  note: string | null;
  /** The step this one takes back, or null. */
  reverses: DepositEventId | null;
  createdAt: string;
  createdBy: string | null;
};

export type {
  Category,
  CategoryInput,
  CategoryKind,
  CategoryPatch,
  CostCenter,
  CreditDetail,
  CreditDetailInput,
  Deposit,
  DepositEvent,
  DepositEventKind,
  DepositKind,
  DepositStatus,
  Dimension,
  DimensionInput,
  DimensionPatch,
  ExpectedReceipt,
  ExpectedStatus,
  IntermediaryContract,
  IntermediaryContractInput,
  IntermediaryContractPatch,
  IntermediaryKind,
  Project,
  ReceiptBook,
  ReceiptBookInput,
  ReceiptBookPatch,
  SequenceIssue,
  SettlementRule,
};
