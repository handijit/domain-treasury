import type {
  CategoryKind,
  DepositKind,
  IntermediaryKind,
} from "../types/finance";
import type {
  AccountKind,
  ChequeDirection,
  ChequeKind,
  ChequeStatus,
  PaymentMethod,
} from "../types/model";

/** The kinds of account, in the order the screens list them. */
const ACCOUNT_KINDS: readonly AccountKind[] = [
  "cash",
  "bank",
  "pos",
  "credit_card",
  "loan",
  "term_deposit",
  "lease",
];

/** The kinds of account that take credit terms (`treasury_credit_detail`). */
const CREDIT_ACCOUNT_KINDS: readonly AccountKind[] = [
  "loan",
  "credit_card",
  "lease",
];

/** The kinds of category. */
const CATEGORY_KINDS: readonly CategoryKind[] = ["income", "expense"];

/** The kinds of intermediary. */
const INTERMEDIARY_KINDS: readonly IntermediaryKind[] = [
  "bank",
  "payment_institution",
];

/** The kinds of deposit: each is its receipt's movement kind, `<kind>_iade` its refund's. */
const DEPOSIT_KINDS: readonly DepositKind[] = ["deposit", "guarantee"];

/** The payment methods, in the order the screens offer them. */
const PAYMENT_METHODS: readonly PaymentMethod[] = [
  "cash",
  "wire_transfer",
  "eft",
  "card",
  "cheque",
  "promissory_note",
  "other",
  "payment_link",
  "deduction",
  "offset",
];

/** Which way a movement kind moves money: in, out, or either (its amount carries the sign). */
type MovementSign = "in" | "out" | "any";

/** A kind of movement: its id, its sign, and whether a user may record it by hand. */
type MovementKindDefinition = {
  /** Lower-case letters, digits and `_` (at most 40). */
  id: string;
  /**
   * The name the screens and printouts show for a kind a sector package adds (`TREASURY_TEXTS`
   * names the module's own; a program renames those through the texts).
   */
  label?: string;
  sign: MovementSign;
  /** Recorded by hand through `recordMovement` (the others come from transfers, cheques…). */
  manual: boolean;
  /** Money between own accounts: left out of the cash flow's in and out. */
  internal: boolean;
  /**
   * Income or expense (kâr ve zarar): counted in the income and expense table. A receipt or
   * payment that settles a party, a deposit, a down payment or a payout's gross moves money
   * without earning or spending it. Default for a kind a sector package adds: not `internal`.
   * A movement of any kind but an internal one counts too when it carries a category.
   */
  pnl?: boolean;
};

/** The movement kinds the module knows. A sector package adds its own (`extraMovementKinds`). */
const MOVEMENT_KINDS: readonly MovementKindDefinition[] = [
  { id: "collection", sign: "in", manual: true, internal: false, pnl: false },
  { id: "payment", sign: "out", manual: true, internal: false, pnl: false },
  { id: "income", sign: "in", manual: true, internal: false, pnl: true },
  { id: "expense", sign: "out", manual: true, internal: false, pnl: true },
  { id: "bank_charge", sign: "out", manual: true, internal: false, pnl: true },
  {
    id: "fx_difference",
    sign: "any",
    manual: true,
    internal: false,
    pnl: true,
  },
  { id: "adjustment", sign: "any", manual: true, internal: false, pnl: true },
  { id: "opening", sign: "any", manual: false, internal: true, pnl: false },
  { id: "transfer", sign: "any", manual: false, internal: true, pnl: false },
  {
    id: "pos_settlement",
    sign: "any",
    manual: false,
    internal: true,
    pnl: false,
  },
  { id: "commission", sign: "out", manual: false, internal: false, pnl: true },
  {
    id: "cheque_collection",
    sign: "in",
    manual: false,
    internal: false,
    pnl: false,
  },
  {
    id: "cheque_payment",
    sign: "out",
    manual: false,
    internal: false,
    pnl: false,
  },
  // A count's shortage or surplus (kasa açığı, kasa fazlası) is a loss or a gain.
  {
    id: "count_difference",
    sign: "any",
    manual: false,
    internal: false,
    pnl: true,
  },
  // A down payment (kapora) and a refund to a party (iade): receipts posted to the ledger.
  { id: "down_payment", sign: "in", manual: true, internal: false, pnl: false },
  { id: "refund", sign: "out", manual: true, internal: false, pnl: false },
  // A deposit or guarantee taken and paid back (a debt, not income): the deposit operations.
  { id: "deposit", sign: "in", manual: false, internal: false, pnl: false },
  {
    id: "deposit_refund",
    sign: "out",
    manual: false,
    internal: false,
    pnl: false,
  },
  { id: "guarantee", sign: "in", manual: false, internal: false, pnl: false },
  {
    id: "guarantee_refund",
    sign: "out",
    manual: false,
    internal: false,
    pnl: false,
  },
  // An intermediary's payout of expected receipts (settleExpected): the sale was the income,
  // the payout's gross collects it; its commission is the expense.
  {
    id: "intermediary_collection",
    sign: "in",
    manual: false,
    internal: false,
    pnl: false,
  },
];

/**
 * The movement kinds that get a receipt number, and the number's prefix: every receipt shares
 * the tahsilat series and every payment the tediye series, so neither has gaps.
 */
const NUMBERED_KINDS: Readonly<Record<string, string>> = {
  collection: "TH",
  payment: "TD",
  down_payment: "TH",
  refund: "TD",
  deposit: "TH",
  deposit_refund: "TD",
  guarantee: "TH",
  guarantee_refund: "TD",
};

/** The prefix of a batch's number. */
const BATCH_PREFIX = "BR";

/**
 * The record types of this package (`<short name>.<entity>`, catalog §2.6), as the party ledger
 * names the sources of its movements (`source_type`) and other modules their references.
 */
const TREASURY_RECORD_TYPES = {
  account: "treasury.account",
  movement: "treasury.movement",
  cheque: "treasury.cheque",
  chequeEvent: "treasury.cheque_event",
  batch: "treasury.batch",
  session: "treasury.session",
  category: "treasury.category",
  costCenter: "treasury.cost_center",
  project: "treasury.project",
  creditDetail: "treasury.credit_detail",
  intermediaryContract: "treasury.intermediary_contract",
  expectedReceipt: "treasury.expected_receipt",
  receiptBook: "treasury.receipt_book",
  deposit: "treasury.deposit",
  depositEvent: "treasury.deposit_event",
  /** The `collection` an offset (mahsup) posts to the party, by the offset's event id. */
  depositOffset: "treasury.deposit_offset",
} as const;

/** The kinds of cheque. */
const CHEQUE_KINDS: readonly ChequeKind[] = ["cheque", "promissory_note"];

/** The directions of a cheque. */
const CHEQUE_DIRECTIONS: readonly ChequeDirection[] = ["received", "issued"];

/** The status a cheque enters with. */
const ENTRY_STATUS: Readonly<Record<ChequeDirection, ChequeStatus>> = {
  received: "in_portfolio",
  issued: "issued",
};

/** Statuses of a received cheque that still stand for money to come, in the portfolio's sense. */
const OPEN_RECEIVED: readonly ChequeStatus[] = [
  "in_portfolio",
  "sent_for_collection",
  "pledged",
  "endorsement_returned",
];

/** The statuses of each direction, in the order the screens show them. */
const CHEQUE_STATUSES: Readonly<
  Record<ChequeDirection, readonly ChequeStatus[]>
> = {
  received: [
    "in_portfolio",
    "sent_for_collection",
    "pledged",
    "endorsed",
    "endorsement_returned",
    "collected",
    "paid",
    "bounced",
    "in_follow_up",
    "returned",
  ],
  issued: ["issued", "paid", "bounced", "taken_back"],
};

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
  TREASURY_RECORD_TYPES,
  MOVEMENT_KINDS,
  NUMBERED_KINDS,
  OPEN_RECEIVED,
  PAYMENT_METHODS,
};
export type { MovementKindDefinition, MovementSign };
