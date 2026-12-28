import type { Kurus, Pct2, Rate6 } from "@handijitcom/decimal";
import type { ServiceClient } from "@handijitcom/data";
import type { AccountId as PartyAccountId } from "@handijitcom/domain-party";
import type {
  TreasuryAccountId,
  MovementId,
  SessionId,
  ChequeId,
  BatchId,
  CategoryId,
  CostCenterId,
  ProjectId,
  IntermediaryContractId,
  ExpectedReceiptId,
  ReceiptBookId,
  DepositId,
  DepositEventId,
} from "./ids";
import type {
  CategoryKind,
  Category,
  CategoryInput,
  CategoryPatch,
  CostCenter,
  Project,
  DimensionInput,
  DimensionPatch,
  CreditDetail,
  CreditDetailInput,
  IntermediaryContract,
  IntermediaryContractInput,
  IntermediaryContractPatch,
  ExpectedReceipt,
  ReceiptBook,
  ReceiptBookInput,
  ReceiptBookPatch,
  SequenceIssue,
  DepositKind,
  DepositStatus,
  Deposit,
  DepositEvent,
} from "./finance";
import type {
  AccountKind,
  Account,
  AccountInput,
  AccountPatch,
  PaymentMethod,
  Movement,
  StatementRow,
  ChequeKind,
  ChequeDirection,
  ChequeStatus,
  Cheque,
  ChequeInput,
  EndorsementInput,
  Endorsement,
  ChequeEvent,
  Batch,
  DenominationCount,
  ClosingComparison,
  CashSession,
} from "./model";

/** Money in or out of one account. */
type MovementInput = {
  accountId: TreasuryAccountId;
  /** `collection`, `payment`, `income`, `expense`, `bank_charge`, `adjustment` or a kind the host added. */
  kind: string;
  /** Above zero; the kind decides the sign (a `adjustment` takes its sign from here). */
  amount: Kurus;
  date: string;
  valueDate?: string | null;
  /** Required when the account's currency is not TRY: its lira rate now. */
  rate?: Rate6;
  /** The day of `rate`. */
  rateDate?: string | null;
  method?: PaymentMethod | null;
  /**
   * The party account a receipt (`collection`) or payment (`payment`) is posted to through
   * `LedgerService.post`, in the same transaction. Needs the service's `party` option.
   */
  partyAccountId?: PartyAccountId | null;
  /**
   * The party account currency's lira rate, when it is neither TRY nor the cash account's own
   * currency: the posting's amount is converted from this movement's (data contract §7.2).
   */
  partyRate?: Rate6;
  partyRateDate?: string | null;
  /** A payee's name without a party account (a one-off expense); the account's name otherwise. */
  partyName?: string | null;
  category?: string | null;
  documentRef?: string | null;
  description?: string | null;
  /** The record of another module this movement belongs to (`belge.document`) and its UUIDv7. */
  sourceType?: string | null;
  sourceId?: string | null;
  /**
   * A live category whose kind matches the money's way (`income` in, `expense` out); either kind
   * for a kind that goes either way (`adjustment`: a refunded expense).
   */
  categoryId?: CategoryId | null;
  costCenterId?: CostCenterId | null;
  projectId?: ProjectId | null;
  /** The VAT rate (%20 is 2 000); the VAT inside the amount is worked out when not given. */
  vatRate?: Pct2 | null;
  /** The VAT inside the amount; needs `vatRate`. */
  vatAmount?: Kurus | null;
  /** The document it pays or collects (`belge.document`) and its UUIDv7, given together. */
  documentRefType?: string | null;
  documentRefId?: string | null;
  /** The bank statement line it comes from (a UUIDv7). */
  statementLineId?: string | null;
  /** The pre-printed receipt written by hand: its series and number, given together. */
  printedSeries?: string | null;
  printedNo?: number | null;
  /**
   * Write the pre-printed number although it is outside its books, written before or leaves
   * numbers out (`SEQUENCE_WARNING`, which `checkPrintedReceipt` tells before the save).
   */
  acceptSequenceWarning?: boolean;
  /**
   * The questions already answered with yes: the words refusals carried in `details.accept`
   * (`insufficient_balance`, `over_debt`).
   */
  accept?: readonly string[];
};
/** A receipt from (tahsilat) or a payment to (tediye) a party, posted to the ledger. */
type PartyMovementInput = Omit<MovementInput, "kind">;
/** Money given back to a party: what it paid and is owed again. */
type RefundPartyInput = {
  partyAccountId: PartyAccountId;
  /** Above zero, in the party account's currency; never above what the party is owed. */
  amount: Kurus;
  /** Default today. */
  date?: string;
  /**
   * The account the money goes out of. Default the accounts the party's receipts came into, the
   * newest receipt first; a card receipt paid out since goes back from its bank.
   */
  accountId?: TreasuryAccountId | null;
  description?: string | null;
  /** The record the money goes back for; both or neither. */
  sourceType?: string | null;
  sourceId?: string | null;
  /**
   * The questions already answered with yes: the words refusals carried in `details.accept`
   * (`insufficient_balance`, `over_debt`).
   */
  accept?: readonly string[];
};
/** Opening a closed cash day again. */
type ReopenSessionInput = {
  /** Written on the lines that take the closing back. */
  reason?: string | null;
};
/**
 * Money from one own account to another, in one or two currencies. Both legs carry the same
 * lira value: a TRY leg's amount, else the value at the rate given.
 */
type TransferInput = {
  fromAccountId: TreasuryAccountId;
  toAccountId: TreasuryAccountId;
  date: string;
  /** Above zero, in the source account's currency. */
  amount: Kurus;
  /** In the target account's currency; required when the currencies differ. */
  toAmount?: Kurus;
  /** The source currency's lira rate (a foreign source). */
  fromRate?: Rate6;
  /** The target currency's lira rate (a foreign target). */
  toRate?: Rate6;
  /** The day of the rates. */
  rateDate?: string | null;
  description?: string | null;
  /**
   * The questions already answered with yes: the words refusals carried in `details.accept`
   * (`insufficient_balance`, `over_debt`).
   */
  accept?: readonly string[];
};
/** Undoing a movement with a counter-movement. */
type ReverseInput = {
  /** Default today, or the movement's own day when that is still ahead. */
  date?: string;
  reason?: string | null;
};
/** How a movement may be taken back now. */
type MovementUndo =
  /** By its counter-line (`reverseMovement`): its cash day is open and it is not paid out. */
  | "reversal"
  /**
   * By a numbered `refund` today: the till closed the day of the receipt, the card receipt was
   * paid out to the bank, or the money goes back from another account.
   */
  | "refund"
  /** By an `adjustment` today with the same category: income, expense or a payment of a closed day. */
  | "adjustment";
/** Taking a movement back, whatever happened to it since. */
type TakeBackInput = ReverseInput & {
  /**
   * The account the money goes back from (or into), in the movement's currency. Default the
   * movement's own; for a card receipt already paid out, the bank it was paid out to.
   */
  accountId?: TreasuryAccountId | null;
};
/** Which movements to list, of every account. */
type MovementListQuery = {
  /** Only these movements (one, to know how it may be taken back). */
  ids?: readonly MovementId[] | null;
  from?: string | null;
  to?: string | null;
  accountId?: TreasuryAccountId | null;
  accountKinds?: readonly AccountKind[] | null;
  kinds?: readonly string[] | null;
  /** Only the movements of these categories; a sub-category is named itself. */
  categoryIds?: readonly CategoryId[] | null;
  /** Leaves out a movement its counter-line took back, and the counter-line. Default false. */
  onlyStanding?: boolean;
  partyAccountId?: PartyAccountId | null;
  /** The record the movement belongs to; both or neither. */
  sourceType?: string | null;
  sourceId?: string | null;
  search?: string | null;
  offset?: number;
  /** Default 200, at most 1000. */
  limit?: number;
  /** Counts no further than this: a list of many thousand opens without counting them all. */
  countLimit?: number;
};
/** A movement as a list of every account shows it. */
type MovementListRow = Movement & {
  accountName: string;
  accountKind: AccountKind;
  /** The refund or adjustment that took it back after its day closed, or null. */
  takenBackBy: MovementId | null;
  /** How `takeBack` would take it back, or null when it cannot. */
  undo: MovementUndo | null;
};
/** One page of movements, newest first. */
type MovementPage = {
  rows: MovementListRow[];
  /** Rows matching the query (all pages). */
  total: number;
  /** The count stopped at the query's `countLimit`: there are more than `total`. */
  isTotalCapped?: true;
};
/** Whose down payments (kapora) to list. */
type DownPaymentQuery = {
  /** The record they were taken for (a work order, an appointment); both or neither. */
  sourceType?: string | null;
  sourceId?: string | null;
  partyAccountId?: PartyAccountId | null;
};
/** A down payment still standing: not reversed, not refunded. */
type DownPayment = Movement & {
  /**
   * What is not set off against a debt yet, in `openCurrency`: the party movement's open amount,
   * or the whole amount without a party account.
   */
  open: Kurus;
  /** The party account's currency, or the movement's without one. */
  openCurrency: string;
};
/** Which accounts to list. */
type AccountQuery = {
  kind?: AccountKind | null;
  includeInactive?: boolean;
  search?: string | null;
  /** Only the accounts of this record (a vehicle's, a team's till). */
  ownerType?: string | null;
  ownerId?: string | null;
};
/** One page of an account statement. */
type StatementQuery = {
  accountId: TreasuryAccountId;
  from?: string | null;
  to?: string | null;
  kind?: string | null;
  search?: string | null;
  /** The newest line first, each still with the balance after it; default oldest first. */
  newestFirst?: boolean;
  offset?: number;
  /** Default 200, at most 1000. */
  limit?: number;
};
/** An account statement: the balance before `from`, the rows, and the balance at `to`. */
type Statement = {
  account: Account;
  opening: Kurus;
  closing: Kurus;
  totalIn: Kurus;
  totalOut: Kurus;
  rows: StatementRow[];
  /** Rows in the range (all pages). */
  total: number;
};
/** A card receipt waiting at a POS account for its payout. */
type PosPendingItem = {
  movementId: MovementId;
  date: string;
  valueDate: string | null;
  amount: Kurus;
  /** The commission the account's rate expects. */
  expectedCommission: Kurus;
  description: string | null;
};
/** Paying out card receipts from a POS account to a bank. */
type PosSettlementInput = {
  posAccountId: TreasuryAccountId;
  /** The card receipts paid out (`posPending`). */
  movementIds: readonly MovementId[];
  date: string;
  /** Default the POS account's settlement account. */
  bankAccountId?: TreasuryAccountId | null;
  /** The commission the bank kept; default the account's rate on the gross. */
  commission?: Kurus | null;
  description?: string | null;
  /** The questions already answered with yes (`insufficient_balance`). */
  accept?: readonly string[];
};
/** What a settlement wrote. */
type PosSettlement = {
  /** A UUIDv7 the settlement's movements share. */
  settlementId: string;
  gross: Kurus;
  commission: Kurus;
  net: Kurus;
  movementIds: MovementId[];
};
/** Cheques taken into the portfolio (received) or given out, as one bordro. */
type ChequeEntryInput = {
  direction: ChequeDirection;
  date: string;
  /** The party account the cheques come from or go to: posted through `LedgerService.post`. */
  partyAccountId?: PartyAccountId | null;
  /** A name without a party account; the account's name otherwise. */
  partyName?: string | null;
  /** The party account currency's lira rate, when a cheque's currency differs from it. */
  partyRate?: Rate6;
  items: readonly ChequeInput[];
  note?: string | null;
};
/** Moving cheques to the next step of their flow, as one bordro. */
type ChequeTransitionInput = {
  chequeIds: readonly ChequeId[];
  to: ChequeStatus;
  date: string;
  /** The bank (collection, guarantee) or the account the money lands in or leaves from. */
  accountId?: TreasuryAccountId | null;
  /** The party account a cheque is endorsed to. */
  partyAccountId?: PartyAccountId | null;
  /** The endorsee's name without a party account; the account's name otherwise. */
  partyName?: string | null;
  /** The endorsee account currency's lira rate, when a cheque's currency differs from it. */
  partyRate?: Rate6;
  /** The endorsee's tax number, written on the endorsement chain. */
  partyTaxId?: string | null;
  /** A bank charge per cheque, in the account's currency (collection or bounce fee). */
  fee?: Kurus | null;
  /** The rate of a cheque in another currency on the day of the step, and its day. */
  rate?: Rate6 | null;
  rateDate?: string | null;
  /** On a dishonour (`bounced`): what the bank wrote on the leaf; ignored on another step. */
  bankNote?: string | null;
  /** On a dishonour: what the bank answers for of each cheque; ignored on another step. */
  bankLiability?: Kurus | null;
  note?: string | null;
  /** The questions already answered with yes (`insufficient_balance`). */
  accept?: readonly string[];
};
/** What a transition wrote. */
type ChequeTransitionResult = {
  batch: Batch;
  cheques: Cheque[];
};
/** Which cheques to list. */
type ChequeQuery = {
  direction?: ChequeDirection | null;
  kind?: ChequeKind | null;
  statuses?: readonly ChequeStatus[] | null;
  /** Received from or endorsed to this party account. */
  partyAccountId?: PartyAccountId | null;
  dueFrom?: string | null;
  dueTo?: string | null;
  search?: string | null;
  /** Default `due`. */
  sort?: "due" | "amount" | "created";
  offset?: number;
  limit?: number;
};
/** One page of cheques with the totals of the whole filter. */
type ChequePage = {
  rows: Cheque[];
  total: number;
  /** In kuruş of TRY, over every matching cheque. */
  totalBase: Kurus;
  averageDueDate: string | null;
};
/** A cheque with its history and its endorsement chain. */
type ChequeDetail = {
  cheque: Cheque;
  events: ChequeEvent[];
  endorsements: Endorsement[];
  /** The steps it may take next. */
  next: ChequeStatus[];
};
/** A party account's risk from received cheques, in kuruş of TRY. */
type ChequeRisk = {
  partyAccountId: PartyAccountId;
  /** In the portfolio, at a bank for collection or as a guarantee. */
  portfolio: Kurus;
  /** Endorsed onwards and not yet paid: we answer for them until they are. */
  endorsed: Kurus;
  /** Bounced or in legal follow-up. */
  bounced: Kurus;
  /**
   * What the account's balance does not show: the unpaid cheques whose entry still stands on the
   * account. A bounced one's debt is back on the balance, so it is not counted again.
   */
  total: Kurus;
};
/** Opening a cash register's shift. */
type OpenSessionInput = {
  accountId: TreasuryAccountId;
  date: string;
  /** Default the account's balance. */
  openingCount?: Kurus;
  /** Why the count differs from the balance: required when it does. */
  note?: string | null;
  /** The lira rate of a foreign till's difference; default its last movement's. */
  rate?: Rate6;
  rateDate?: string | null;
};
/** Closing a cash register's shift. */
type CloseSessionInput = {
  sessionId: SessionId;
  date: string;
  /** The notes and coins counted; their total is the count. */
  breakdown?: readonly DenominationCount[];
  /** The count when it is not broken down. Ignored when `breakdown` is given. */
  counted?: Kurus;
  /** What the person counting was shown; the close is refused when the till no longer holds it. */
  expected?: Kurus;
  comparisons?: readonly ClosingComparison[];
  /** Required when the count differs from the expected. */
  note?: string | null;
  /** The lira rate of a foreign till's difference and handover; default its last movement's. */
  rate?: Rate6;
  rateDate?: string | null;
  /** The questions already answered with yes (`large_difference`). */
  accept?: readonly string[];
  /** Write the difference as a `count_difference` movement, so the balance is the count. Default true. */
  postDifference?: boolean;
  /**
   * Hand the counted cash over to another account at the close (a vehicle's till to the
   * office): a transfer on the closing day, after the count. `amount` defaults to the count.
   */
  handover?: {
    accountId: TreasuryAccountId;
    amount?: Kurus;
    description?: string | null;
  } | null;
};
/** Where a shift stands: its expected cash, broken down by kind and method. */
type SessionSummary = {
  session: CashSession;
  account: Account;
  expected: Kurus;
  totalIn: Kurus;
  totalOut: Kurus;
  /** In and out per payment method (null: no method). */
  byMethod: {
    method: PaymentMethod | null;
    in: Kurus;
    out: Kurus;
  }[];
  /** In and out per movement kind. */
  byKind: {
    kind: string;
    in: Kurus;
    out: Kurus;
  }[];
  movementCount: number;
  /**
   * What removed customers and vehicles took out of the shift's lines after it closed: a screen
   * says it beside in and out, the printed report never does. Absent when nothing was.
   */
  removed?: Kurus;
  /**
   * What they took out of the money the open shift began with: `expected` is opening, in and out
   * less this. Absent when nothing was.
   */
  removedBefore?: Kurus;
  /** The totals as the closed shift's report was printed with, when a removal changed them since. */
  asClosed?: Pick<SessionSummary, "totalIn" | "totalOut" | "byKind">;
};
/** A page of shifts. */
type SessionQuery = {
  accountId?: TreasuryAccountId | null;
  offset?: number;
  limit?: number;
};
/** Balances, optionally on a past day, with lira equivalents. */
type BalanceQuery = {
  asOf?: string | null;
  includeInactive?: boolean;
  /** The rates to value foreign balances with; a currency without one is not valued. */
  rates?: Readonly<Record<string, Rate6>>;
};
/** One account's balance. */
type BalanceRow = {
  account: Account;
  balance: Kurus;
  /** Null when no rate was given for its currency. */
  balanceBase: Kurus | null;
};
/** Balances and their totals. */
type BalanceReport = {
  rows: BalanceRow[];
  /** Per currency, in that currency. */
  byCurrency: {
    currency: string;
    balance: Kurus;
  }[];
  /** In kuruş of TRY, over the valued rows. */
  totalBase: Kurus;
  /** Currencies that had no rate. */
  unvalued: string[];
};
/** How a cash flow report buckets the days. */
type Granularity = "day" | "week" | "month";
/** A cash flow report's range. */
type CashFlowQuery = {
  from: string;
  to: string;
  granularity?: Granularity;
  /** Add the cheques and card receipts falling due in the range. Default true. */
  includeProjected?: boolean;
  /** Which kinds of account count as cash. Default cash, bank and pos. */
  accountKinds?: readonly AccountKind[];
};
/** One bucket of a cash flow report, in kuruş of TRY. */
type CashFlowRow = {
  /** The bucket's first day. */
  period: string;
  in: Kurus;
  out: Kurus;
  net: Kurus;
  projectedIn: Kurus;
  projectedOut: Kurus;
  /** Cash at the end of the bucket, the projections included. */
  closing: Kurus;
};
/** A cash flow report. */
type CashFlowReport = {
  opening: Kurus;
  rows: CashFlowRow[];
  totalIn: Kurus;
  totalOut: Kurus;
  projectedIn: Kurus;
  projectedOut: Kurus;
  closing: Kurus;
};
/** The data of a printed receipt (tahsilat or tediye makbuzu), the company left to the host. */
type ReceiptData = {
  /** Money in (tahsilat) or out (tediye). */
  kind: "collection" | "payment";
  /** The movement's kind (`down_payment`, `refund`, `deposit` …), which titles the receipt. */
  movementKind?: string | null;
  /** The pre-printed receipt's series and number, when one was written. */
  printedSeries?: string | null;
  printedNo?: number | null;
  number: string;
  date: string;
  amount: Kurus;
  currency: string;
  rate: Rate6;
  amountBase: Kurus;
  method: PaymentMethod | null;
  accountName: string;
  partyName: string | null;
  description: string | null;
  documentRef: string | null;
  /** The cheques the money came or went in. */
  cheques: {
    kind: ChequeKind;
    serialNo: string;
    bankName: string | null;
    dueDate: string;
    amount: Kurus;
    currency: string;
  }[];
  createdBy: string | null;
  /** How the receipt was taken back; left out while it stands. */
  takenBack?: {
    /** By its counter-line (`reversal`) or by a refund of a later day (`refund`). */
    how: "reversal" | "refund";
    date: string;
    /** The refund's receipt number; null for a reversal. */
    number: string | null;
  };
};
/** What `rebuildBalances` found. */
type BalanceCheck = {
  checked: number;
  /** Accounts whose derived balance differed from their movements and was corrected. */
  fixed: TreasuryAccountId[];
};
/** Which categories to list. */
type CategoryQuery = {
  kind?: CategoryKind | null;
  includeInactive?: boolean;
};
/** Which cost centers or projects to list. */
type DimensionQuery = {
  includeInactive?: boolean;
  search?: string | null;
};
/** The credit summary's valuation. */
type CreditSummaryQuery = {
  includeInactive?: boolean;
  /** The rates to value foreign lines with; a currency without one is not valued. */
  rates?: Readonly<Record<string, Rate6>>;
};
/** One loan, card or lease account in the credit summary, in its currency. */
type CreditSummaryRow = {
  account: Account;
  detail: CreditDetail | null;
  /** What the account owes: its balance below zero, else 0. */
  debt: Kurus;
  limit: Kurus | null;
  /** The used part as the bank states it, else the debt. */
  used: Kurus;
  /** The limit less the used part, or null without a limit. */
  remaining: Kurus | null;
};
/** The credit debt and limit summary (kredi borç ve limit özeti). */
type CreditSummary = {
  rows: CreditSummaryRow[];
  /** In kuruş of TRY, over the valued rows. */
  totalDebtBase: Kurus;
  totalLimitBase: Kurus;
  totalRemainingBase: Kurus;
  /** Currencies that had no rate. */
  unvalued: string[];
};
/** One sale an intermediary will pay out. */
type ExpectedSaleInput = {
  /** The sale's UUIDv7. */
  sourceId: string;
  date: string;
  /** Above zero, in the contract's account's currency. */
  gross: Kurus;
  merchantNo: string;
  cardType?: string | null;
  /** Default 1. */
  installments?: number;
  foreignCard?: boolean;
};
/** Sales of one record type whose payouts to expect. */
type GenerateExpectedInput = {
  /** The sales' record type (`posmutabakat.transaction`, `belge.document`). */
  sourceType: string;
  rows: readonly ExpectedSaleInput[];
};
/** What `generateExpected` wrote. */
type GenerateExpectedResult = {
  created: ExpectedReceipt[];
  /** Sales expected already (their payouts were left as they are). */
  skipped: string[];
  /** Sales no live contract covers on their day. */
  unmatched: string[];
};
/** Sales whose waiting payouts to take back (a sale cancelled, refunded or charged back). */
type CancelExpectedInput = {
  /** The sales' record type, as `generateExpected` was given it. */
  sourceType: string;
  /** The sales' UUIDv7s. */
  sourceIds: readonly string[];
  /** Why; required when the service is made with `requireReversalReason`. */
  reason?: string | null;
};
/** What `cancelExpected` took back. */
type CancelExpectedResult = {
  /** The payouts taken back (deleted), as they were. */
  cancelled: ExpectedReceipt[];
  /** Sales with no payout expected. */
  missing: string[];
};
/** The range of expected payouts to read. */
type ExpectationQuery = {
  from: string;
  to: string;
  accountId?: TreasuryAccountId | null;
};
/** Expected payouts day by day, with the late ones of any day. */
type Expectations = {
  /** The waiting payouts of each day in the range, in kuruş of the accounts' currencies. */
  days: {
    date: string;
    expectedNet: Kurus;
    count: number;
  }[];
  /** Every payout of the range, whatever its status. */
  rows: ExpectedReceipt[];
  /** Waiting payouts whose day has passed, of any day. */
  late: ExpectedReceipt[];
  /** The waiting total of the range. */
  totalExpected: Kurus;
};
/** What arrived from an intermediary for a set of expected payouts. */
type SettleExpectedInput = {
  expectedIds: readonly ExpectedReceiptId[];
  /** What arrived, in the account's currency (zero or more). */
  amount: Kurus;
  date: string;
  /** The account it arrived in; default the payouts' own. */
  accountId?: TreasuryAccountId | null;
  /** The lira rate of a foreign account's payout, and its day. */
  rate?: Rate6;
  rateDate?: string | null;
  statementLineId?: string | null;
  description?: string | null;
};
/** What a settlement of expected payouts wrote. */
type ExpectedSettlement = {
  settlementId: string;
  gross: Kurus;
  commission: Kurus;
  expectedNet: Kurus;
  received: Kurus;
  /** Received less expected: below zero, the intermediary paid short. */
  difference: Kurus;
  movementIds: MovementId[];
  receipts: ExpectedReceipt[];
};
/** A deposit or guarantee taken into an account. */
type DepositInput = {
  kind: DepositKind;
  accountId: TreasuryAccountId;
  amount: Kurus;
  date: string;
  rate?: Rate6;
  rateDate?: string | null;
  method?: PaymentMethod | null;
  /** The party account it is posted to (a credit); none: held off the ledger. */
  partyAccountId?: PartyAccountId | null;
  partyName?: string | null;
  partyRate?: Rate6;
  sourceType?: string | null;
  sourceId?: string | null;
  note?: string | null;
  printedSeries?: string | null;
  printedNo?: number | null;
  acceptSequenceWarning?: boolean;
};
/** Paying a deposit back, in whole or in part. */
type DepositRefundInput = {
  date: string;
  /** Default what is still held. */
  amount?: Kurus;
  /** Default the account it was received into; the same currency. */
  accountId?: TreasuryAccountId | null;
  method?: PaymentMethod | null;
  rate?: Rate6;
  rateDate?: string | null;
  /** The party account currency's lira rate, when it differs from the account's. */
  partyRate?: Rate6;
  note?: string | null;
  /** The questions already answered with yes (`insufficient_balance`). */
  accept?: readonly string[];
};
/** Setting a deposit off against a claim (mahsup): no money moves. */
type DepositOffsetInput = {
  date: string;
  /** Default what is still held. */
  amount?: Kurus;
  /** What it was set against (an accrual, an invoice number). */
  reference?: string | null;
  /** Why; required. */
  note: string;
};
/** Which deposits to list. */
type DepositQuery = {
  kind?: DepositKind | null;
  status?: DepositStatus | null;
  partyAccountId?: PartyAccountId | null;
  sourceType?: string | null;
  sourceId?: string | null;
};
/** A deposit with its history. */
type DepositDetail = {
  deposit: Deposit;
  events: DepositEvent[];
};
/** The income and expense table's range (gelir gider tablosu). */
type IncomeExpenseQuery = {
  from: string;
  to: string;
};
/** One category's line of the income and expense table, in kuruş of TRY. */
type IncomeExpenseRow = {
  /** Null for the money of that way with no category. */
  categoryId: CategoryId | null;
  name: string;
  kind: CategoryKind;
  depth: number;
  /** One amount per month of `months`; an income in, an expense out, both above zero. */
  amounts: Kurus[];
  total: Kurus;
};
/** Income and expense by category and month, in kuruş of TRY. */
type IncomeExpenseReport = {
  /** `yyyy-MM`, from the range's first month to its last. */
  months: string[];
  rows: IncomeExpenseRow[];
  income: Kurus[];
  expense: Kurus[];
  net: Kurus[];
  totalIncome: Kurus;
  totalExpense: Kurus;
};
/** The day whose money to sum up by method. */
type DaySummaryQuery = {
  date: string;
  /** Default every account. */
  accountIds?: readonly TreasuryAccountId[] | null;
};
/** A day's money in and out by account and payment method, in each account's currency. */
type DaySummary = {
  date: string;
  rows: {
    accountId: TreasuryAccountId;
    accountName: string;
    currency: string;
    method: PaymentMethod | null;
    in: Kurus;
    out: Kurus;
  }[];
  /** In kuruş of TRY, per method. */
  byMethod: {
    method: PaymentMethod | null;
    inBase: Kurus;
    outBase: Kurus;
  }[];
};
/**
 * Everything the module does, as the data process runs it. The screens talk to the same
 * methods through `TreasuryClient`, which returns promises (the host routes them over IPC).
 */
type TreasuryApi = {
  createAccount: (input: AccountInput) => Account;
  /** Changes an account under the optimistic lock: `version` is the one the user saw. */
  updateAccount: (
    id: TreasuryAccountId,
    version: number,
    patch: AccountPatch
  ) => Account;
  setAccountActive: (
    id: TreasuryAccountId,
    version: number,
    isActive: boolean
  ) => Account;
  /**
   * Takes back an account opened by mistake: its opening balance is reversed, and an account that
   * was never used is gone (`null`), its name and code free again. One with a movement, a cash day
   * or another record of its own becomes passive instead, as `setAccountActive` makes it: refused
   * while money stands on it. `reason` is written on the reversal.
   */
  takeBackAccount: (
    id: TreasuryAccountId,
    version: number,
    reason?: string | null
  ) => Account | null;
  getAccount: (id: TreasuryAccountId) => Account;
  listAccounts: (query?: AccountQuery) => Account[];
  recordMovement: (input: MovementInput) => Movement;
  recordReceipt: (input: PartyMovementInput) => Movement;
  recordPayment: (input: PartyMovementInput) => Movement;
  transfer: (input: TransferInput) => Movement[];
  reverseMovement: (id: MovementId, input?: ReverseInput) => Movement[];
  /**
   * Says which line of the bank's statement a standing movement is (`null`: of none), whoever
   * wrote it: one entered by hand before the statement came, a collection through the party's
   * ledger, a transfer's leg. One bound to another line is refused.
   */
  setStatementLine: (id: MovementId, lineId: string | null) => Movement;
  /**
   * Takes a movement back whatever happened since: its counter-lines while its day is open, else
   * a numbered refund (a receipt, a down payment) or an adjustment (income, expense) today. A
   * till that works with cash days is opened first when it is closed. Answers the lines written.
   */
  takeBack: (id: MovementId, input?: TakeBackInput) => Movement[];
  /**
   * Gives a party money back: `refund` lines out of the accounts its receipts came into, posted to
   * its account. Refused above what the party is owed (`REFUND_TOO_MUCH`, `details.refundable`).
   */
  refundParty: (input: RefundPartyInput) => Movement[];
  getMovement: (id: MovementId) => Movement;
  /** The movements of every account, newest first, each with how it may be taken back. */
  movements: (query?: MovementListQuery) => MovementPage;
  /** The down payments that stand, oldest first, with what is still open of each. */
  downPayments: (query?: DownPaymentQuery) => DownPayment[];
  statement: (query: StatementQuery) => Statement;
  receiptData: (movementId: MovementId) => ReceiptData;
  batchReceiptData: (batchId: BatchId) => ReceiptData;
  posPending: (posAccountId: TreasuryAccountId) => PosPendingItem[];
  settlePos: (input: PosSettlementInput) => PosSettlement;
  enterCheques: (input: ChequeEntryInput) => ChequeTransitionResult;
  transitionCheques: (input: ChequeTransitionInput) => ChequeTransitionResult;
  getCheque: (id: ChequeId) => ChequeDetail;
  listCheques: (query?: ChequeQuery) => ChequePage;
  addEndorsement: (
    chequeId: ChequeId,
    version: number,
    input: EndorsementInput
  ) => ChequeDetail;
  /**
   * Takes back the last standing step of a cheque: its money, its charge and its party postings
   * by their counter-lines, and the cheque to where it was. Null when that step was its entry:
   * the cheque is then removed and its serial is free again.
   */
  takeBackChequeStep: (
    id: ChequeId,
    input?: ReverseInput
  ) => ChequeDetail | null;
  chequeRisk: (partyAccountId: PartyAccountId) => ChequeRisk;
  openSession: (input: OpenSessionInput) => CashSession;
  currentSession: (accountId: TreasuryAccountId) => CashSession | null;
  sessionSummary: (sessionId: SessionId) => SessionSummary;
  closeSession: (input: CloseSessionInput) => CashSession;
  /**
   * Closes several tills in one transaction (lira, dollar and gold at one day end): every count
   * first, then the handovers, so a till that receives another's cash is closed on its own.
   */
  closeSessions: (inputs: readonly CloseSessionInput[]) => CashSession[];
  /**
   * Opens an account's last closed day again: its count difference and its handover are taken back,
   * and what was written since is that day's. A day opened after it goes with it.
   */
  reopenSession: (id: SessionId, input?: ReopenSessionInput) => CashSession;
  listSessions: (query?: SessionQuery) => {
    rows: CashSession[];
    total: number;
  };
  balances: (query?: BalanceQuery) => BalanceReport;
  cashFlow: (query: CashFlowQuery) => CashFlowReport;
  /** Recomputes the derived balances from the movements (of these accounts, or all). */
  rebuildBalances: (accountIds?: readonly TreasuryAccountId[]) => BalanceCheck;
  /** The categories as a tree: each after its parent, siblings in Turkish order. */
  listCategories: (query?: CategoryQuery) => Category[];
  createCategory: (input: CategoryInput) => Category;
  updateCategory: (
    id: CategoryId,
    version: number,
    patch: CategoryPatch
  ) => Category;
  listCostCenters: (query?: DimensionQuery) => CostCenter[];
  createCostCenter: (input: DimensionInput) => CostCenter;
  updateCostCenter: (
    id: CostCenterId,
    version: number,
    patch: DimensionPatch
  ) => CostCenter;
  listProjects: (query?: DimensionQuery) => Project[];
  createProject: (input: DimensionInput) => Project;
  updateProject: (
    id: ProjectId,
    version: number,
    patch: DimensionPatch
  ) => Project;
  /** A loan, card or lease account's credit terms, or null. */
  getCreditDetail: (accountId: TreasuryAccountId) => CreditDetail | null;
  /** Writes an account's credit terms: new without `version`, else under the lock. */
  saveCreditDetail: (
    accountId: TreasuryAccountId,
    input: CreditDetailInput,
    version?: number
  ) => CreditDetail;
  creditSummary: (query?: CreditSummaryQuery) => CreditSummary;
  listIntermediaryContracts: (query?: {
    accountId?: TreasuryAccountId | null;
    includeInactive?: boolean;
  }) => IntermediaryContract[];
  createIntermediaryContract: (
    input: IntermediaryContractInput
  ) => IntermediaryContract;
  updateIntermediaryContract: (
    id: IntermediaryContractId,
    version: number,
    patch: IntermediaryContractPatch
  ) => IntermediaryContract;
  /** Writes the payouts the contracts expect for sales (valör, working days, instalments). */
  generateExpected: (input: GenerateExpectedInput) => GenerateExpectedResult;
  /**
   * Takes back the waiting payouts of sales (the undoing of `generateExpected`); a sale with a
   * payout that arrived is refused (`EXPECTED_RECEIVED`), and a sale may be expected again.
   */
  cancelExpected: (input: CancelExpectedInput) => CancelExpectedResult;
  expectations: (query: ExpectationQuery) => Expectations;
  /** Books what arrived for expected payouts: the bank entry, the commission, the status. */
  settleExpected: (input: SettleExpectedInput) => ExpectedSettlement;
  /** Takes a settlement back with counter-movements; its payouts wait again. */
  reverseExpectedSettlement: (
    settlementId: string,
    input?: ReverseInput
  ) => ExpectedReceipt[];
  listReceiptBooks: (query?: { includeInactive?: boolean }) => ReceiptBook[];
  createReceiptBook: (input: ReceiptBookInput) => ReceiptBook;
  updateReceiptBook: (
    id: ReceiptBookId,
    version: number,
    patch: ReceiptBookPatch
  ) => ReceiptBook;
  /** What a pre-printed receipt number would need confirming for (empty: nothing). */
  checkPrintedReceipt: (series: string, no: number) => SequenceIssue[];
  receiveDeposit: (input: DepositInput) => DepositDetail;
  refundDeposit: (id: DepositId, input: DepositRefundInput) => DepositDetail;
  offsetDeposit: (id: DepositId, input: DepositOffsetInput) => DepositDetail;
  /** Takes a step back: a refund or an offset, or the receipt when nothing else was done. */
  reverseDepositEvent: (
    eventId: DepositEventId,
    input?: ReverseInput
  ) => DepositDetail;
  getDeposit: (id: DepositId) => DepositDetail;
  listDeposits: (query?: DepositQuery) => Deposit[];
  incomeExpense: (query: IncomeExpenseQuery) => IncomeExpenseReport;
  daySummary: (query: DaySummaryQuery) => DaySummary;
};
/** The names of `TreasuryApi`'s methods, for a host that routes them over IPC. */
type TreasuryMethod = keyof TreasuryApi;
/** `TreasuryApi` as a renderer calls it: every method returns a promise (data's `ServiceClient`). */
type TreasuryClient = ServiceClient<TreasuryApi, TreasuryMethod>;

export type {
  AccountQuery,
  BalanceCheck,
  BalanceQuery,
  BalanceReport,
  BalanceRow,
  CancelExpectedInput,
  CancelExpectedResult,
  PartyMovementInput,
  CashFlowQuery,
  CashFlowReport,
  CashFlowRow,
  CategoryQuery,
  ChequeDetail,
  ChequeEntryInput,
  ChequePage,
  ChequeQuery,
  ChequeRisk,
  ChequeTransitionInput,
  ChequeTransitionResult,
  CloseSessionInput,
  CreditSummary,
  CreditSummaryQuery,
  CreditSummaryRow,
  DaySummary,
  DaySummaryQuery,
  DepositDetail,
  DepositInput,
  DepositOffsetInput,
  DepositQuery,
  DepositRefundInput,
  DimensionQuery,
  DownPayment,
  DownPaymentQuery,
  ExpectationQuery,
  Expectations,
  ExpectedSaleInput,
  ExpectedSettlement,
  GenerateExpectedInput,
  GenerateExpectedResult,
  Granularity,
  IncomeExpenseQuery,
  IncomeExpenseReport,
  IncomeExpenseRow,
  TreasuryApi,
  TreasuryClient,
  TreasuryMethod,
  MovementInput,
  MovementListQuery,
  MovementListRow,
  MovementPage,
  MovementUndo,
  OpenSessionInput,
  PosPendingItem,
  PosSettlement,
  PosSettlementInput,
  ReceiptData,
  RefundPartyInput,
  ReopenSessionInput,
  ReverseInput,
  SessionQuery,
  SessionSummary,
  SettleExpectedInput,
  Statement,
  StatementQuery,
  TakeBackInput,
  TransferInput,
};
