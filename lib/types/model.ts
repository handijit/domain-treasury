import type { Kurus, Pct2, Rate6, Ppm } from "@handijitcom/decimal";
import type {
  AccountId as PartyAccountId,
  MovementId as PartyMovementId,
} from "@handijitcom/domain-party";
import type {
  TreasuryAccountId,
  MovementId,
  SessionId,
  ChequeId,
  ChequeEventId,
  EndorsementId,
  BatchId,
  CategoryId,
  CostCenterId,
  ProjectId,
} from "./ids";

/**
 * What an account is: a cash register, a bank account, a POS, a credit card, a loan, a term
 * deposit (vadeli mevduat) or a lease (finansal kiralama).
 */
type AccountKind =
  "cash" | "bank" | "pos" | "credit_card" | "loan" | "term_deposit" | "lease";
/** A cash register, bank, POS, credit card or loan account. */
type Account = {
  id: TreasuryAccountId;
  /** The optimistic lock: pass it back to change the account. */
  version: number;
  kind: AccountKind;
  name: string;
  /** A short code the user types to pick the account; unique among live accounts when set. */
  code: string | null;
  /** A `@handijitcom/tr-codes` currency code: TRY, USD, EUR, HAS-G… */
  currency: string;
  bankName: string | null;
  branch: string | null;
  iban: string | null;
  accountNo: string | null;
  /** Overdraft or card limit, in the account's currency; null for none. */
  creditLimit: Kurus | null;
  /** Commission of a POS account in parts per million of the gross (%1,89 is 18 900). */
  commissionPpm: Ppm | null;
  /** Days a POS account holds a card receipt before it is paid out. */
  settlementDays: number | null;
  /** The bank account a POS account pays out to. */
  settlementAccountId: TreasuryAccountId | null;
  /** Whether the balance may go below zero (banks with an overdraft, cards, loans). */
  allowNegative: boolean;
  isActive: boolean;
  note: string | null;
  /**
   * The record a cash register belongs to (a vehicle's or a team's till, `<package>.<entity>`)
   * and its UUIDv7, or null.
   */
  ownerType: string | null;
  ownerId: string | null;
  /** The balance now, in the account's currency (from the derived `treasury_balance`). */
  balance: Kurus;
  createdAt: string;
  updatedAt: string;
};
/** The fields a new account takes. */
type AccountInput = {
  kind: AccountKind;
  name: string;
  code?: string | null;
  /** Default TRY. */
  currency?: string;
  bankName?: string | null;
  branch?: string | null;
  iban?: string | null;
  accountNo?: string | null;
  creditLimit?: Kurus | null;
  commissionPpm?: Ppm | null;
  settlementDays?: number | null;
  settlementAccountId?: TreasuryAccountId | null;
  /** Default: false for a cash register and a bank, true for a card, a loan and a lease. */
  allowNegative?: boolean;
  note?: string | null;
  /** The record the account belongs to (a vehicle, a team) and its UUIDv7, given together. */
  ownerType?: string | null;
  ownerId?: string | null;
  /** The balance the account starts with (an `opening` movement), and its day. */
  openingBalance?: Kurus;
  openingDate?: string;
  /** The rate of the opening balance of an account in another currency, and its day. */
  openingRate?: Rate6;
  openingRateDate?: string | null;
};
/** The fields an account's edit may change (its kind and currency stay). */
type AccountPatch = Partial<
  Omit<
    AccountInput,
    | "kind"
    | "currency"
    | "openingBalance"
    | "openingDate"
    | "openingRate"
    | "openingRateDate"
  >
>;
/**
 * How money moved; `payment_link` a payment link, `deduction` a deduction (from a salary, a
 * payout), `offset` an offset against another claim.
 */
type PaymentMethod =
  | "cash"
  | "wire_transfer"
  | "eft"
  | "card"
  | "cheque"
  | "promissory_note"
  | "other"
  | "payment_link"
  | "deduction"
  | "offset";
/** One line of an account: money in (positive) or out (negative). Lines are never edited. */
type Movement = {
  id: MovementId;
  accountId: TreasuryAccountId;
  /** The receipt or payment number (TH-2026-000001), for the kinds that are numbered. */
  number: string | null;
  date: string;
  /** The day the bank credits it (a POS receipt's payout day); null when the same as `date`. */
  valueDate: string | null;
  kind: string;
  /** Signed, in the account's currency. */
  amount: Kurus;
  currency: string;
  /** The currency's lira rate at the moment of the movement (`BASE_RATE` for TRY). */
  rate: Rate6;
  /** The day the rate is of, or null (TRY, or not given). */
  rateDate: string | null;
  /** Signed, in kuruş of TRY. */
  amountBase: Kurus;
  method: PaymentMethod | null;
  /** The party account the movement was posted to, or null. */
  partyAccountId: PartyAccountId | null;
  /** The party's name as printed on the receipt (a copy for display, never a key). */
  partyName: string | null;
  /** The ledger movement `@handijitcom/domain-party` wrote for it, or null. */
  partyMovementId: PartyMovementId | null;
  category: string | null;
  documentRef: string | null;
  description: string | null;
  /** The legs of one transfer or settlement share it (a UUIDv7). */
  groupId: string | null;
  chequeId: ChequeId | null;
  sessionId: SessionId | null;
  /** The movement this one reverses. */
  reversalOf: MovementId | null;
  /** The movement that reversed this one. */
  reversedBy: MovementId | null;
  /** The settlement a POS receipt was paid out in (a UUIDv7). */
  settlementId: string | null;
  /** The record of another module this movement belongs to (`belge.document`, its id). */
  sourceType: string | null;
  sourceId: string | null;
  /** The income or expense category (`treasury_category`), or null. */
  categoryId: CategoryId | null;
  costCenterId: CostCenterId | null;
  projectId: ProjectId | null;
  /** The VAT rate in hundredths of a percent (%20 is 2 000), or null. */
  vatRate: Pct2 | null;
  /** The VAT inside the amount, in the account's currency, or null. */
  vatAmount: Kurus | null;
  /** The document the movement pays or collects (`belge.document`, its UUIDv7), or null. */
  documentRefType: string | null;
  documentRefId: string | null;
  /** The bank statement line it was matched to, or null. */
  statementLineId: string | null;
  /** The series and number of the pre-printed receipt (matbu makbuz) written by hand. */
  printedSeries: string | null;
  printedNo: number | null;
  /**
   * What a removed customer or vehicle took out of it, signed like the amount: the line paid for
   * something that stays too. Absent on a whole line.
   */
  removedAmount?: Kurus;
  createdAt: string;
  /** The `access` user who wrote it, or null. */
  createdBy: string | null;
};
/** A movement with the balance after it, as an account statement lists it. */
type StatementRow = Movement & {
  balance: Kurus;
};
/** Cheque (çek) or promissory note (senet). */
type ChequeKind = "cheque" | "promissory_note";
/** Received from a customer, or given to a supplier. */
type ChequeDirection = "received" | "issued";
/** Where a cheque stands in its flow. */
type ChequeStatus =
  | "in_portfolio"
  | "sent_for_collection"
  | "pledged"
  | "endorsed"
  | "endorsement_returned"
  | "collected"
  | "paid"
  | "bounced"
  | "in_follow_up"
  | "returned"
  | "issued"
  | "taken_back";
/** Where a cheque physically is. */
type ChequeLocation =
  | "portfolio"
  | "bank_collection"
  | "bank_pledge"
  | "party"
  | "lawyer"
  | "closed";
/** A cheque or promissory note. */
type Cheque = {
  id: ChequeId;
  version: number;
  kind: ChequeKind;
  direction: ChequeDirection;
  serialNo: string;
  bankName: string | null;
  branch: string | null;
  accountNo: string | null;
  /** Keşideci (cheque) or borçlu (note). */
  drawerName: string | null;
  drawerTaxId: string | null;
  issuePlace: string | null;
  issueDate: string | null;
  dueDate: string;
  amount: Kurus;
  currency: string;
  rate: Rate6;
  rateDate: string | null;
  amountBase: Kurus;
  /** The party account it came from (received) or went to (given). */
  partyAccountId: PartyAccountId | null;
  partyName: string | null;
  status: ChequeStatus;
  location: ChequeLocation;
  /** The bank account it lies at (collection, guarantee) or was paid from. */
  locationAccountId: TreasuryAccountId | null;
  /** The party account it was endorsed to. */
  locationPartyAccountId: PartyAccountId | null;
  locationPartyName: string | null;
  note: string | null;
  createdAt: string;
  updatedAt: string;
};
/** The fields of one cheque entered into the portfolio or given out. */
type ChequeInput = {
  kind: ChequeKind;
  serialNo: string;
  dueDate: string;
  amount: Kurus;
  /** Default TRY. */
  currency?: string;
  /** Required for a cheque in another currency. */
  rate?: Rate6;
  rateDate?: string | null;
  bankName?: string | null;
  branch?: string | null;
  accountNo?: string | null;
  drawerName?: string | null;
  drawerTaxId?: string | null;
  issuePlace?: string | null;
  issueDate?: string | null;
  note?: string | null;
  /** The endorsers before us, written on the back (received cheques). */
  endorsements?: readonly EndorsementInput[];
};
/** One endorser on the back of a cheque. */
type EndorsementInput = {
  name: string;
  taxId?: string | null;
  date?: string | null;
  contact?: string | null;
};
/** One endorser on the back of a cheque, in order. */
type Endorsement = {
  id: EndorsementId;
  chequeId: ChequeId;
  seq: number;
  name: string;
  taxId: string | null;
  date: string | null;
  contact: string | null;
};
/** One step of a cheque's history. */
type ChequeEvent = {
  id: ChequeEventId;
  chequeId: ChequeId;
  date: string;
  /** Null for the entry. */
  fromStatus: ChequeStatus | null;
  toStatus: ChequeStatus;
  batchId: BatchId | null;
  accountId: TreasuryAccountId | null;
  partyAccountId: PartyAccountId | null;
  movementId: MovementId | null;
  /** The ledger movements the step wrote in `@handijitcom/domain-party`, reversals included. */
  partyMovementIds: PartyMovementId[];
  /** The bank charge the step wrote. */
  feeMovementId: MovementId | null;
  /** The step this one takes back (`takeBackChequeStep`). */
  reverses: ChequeEventId | null;
  /** What the bank wrote on a dishonoured cheque (karşılıksız şerhi). */
  bankNote: string | null;
  /** What the bank answers for of a dishonoured cheque, in the cheque's currency. */
  bankLiability: Kurus | null;
  note: string | null;
  createdAt: string;
  createdBy: string | null;
};
/** What a batch (a batch of cheques moved together) did. */
type BatchKind =
  | "entry"
  | "exit"
  | "to_collection"
  | "to_pledge"
  | "endorsement"
  | "refund"
  | "collection"
  | "payment"
  | "bounced"
  | "other";
/** A batch of cheques handled in one go, with its total and average due. */
type Batch = {
  id: BatchId;
  number: string;
  kind: BatchKind;
  date: string;
  partyAccountId: PartyAccountId | null;
  partyName: string | null;
  accountId: TreasuryAccountId | null;
  count: number;
  /** In kuruş of TRY. */
  totalBase: Kurus;
  averageDueDate: string | null;
  note: string | null;
  createdAt: string;
};
/** One count of a denomination: so many notes or coins of `value` minor units. */
type DenominationCount = {
  value: Kurus;
  count: number;
};
/** A line the host compares at day end: card total, a device's Z report, meal cards. */
type ClosingComparison = {
  label: string;
  expected: Kurus;
  reported: Kurus;
};
/** A shift of a cash register, from its opening count to its closing count. */
type CashSession = {
  id: SessionId;
  version: number;
  accountId: TreasuryAccountId;
  status: "open" | "closed";
  openedAt: string;
  openingDate: string;
  openingCount: Kurus;
  openedBy: string | null;
  closedAt: string | null;
  closingDate: string | null;
  /** Opening count plus the session's movements. */
  expected: Kurus | null;
  counted: Kurus | null;
  /** Counted minus expected: positive is a surplus, negative a shortage. */
  difference: Kurus | null;
  breakdown: DenominationCount[];
  comparisons: ClosingComparison[];
  note: string | null;
  differenceMovementId: MovementId | null;
  closedBy: string | null;
  /** The account the counted cash was handed over to at the close (the office), or null. */
  handoverAccountId: TreasuryAccountId | null;
  handoverAmount: Kurus | null;
  /** The transfer's legs share it. */
  handoverGroupId: string | null;
};

export type {
  Account,
  AccountInput,
  AccountKind,
  AccountPatch,
  Batch,
  BatchKind,
  CashSession,
  Cheque,
  ChequeDirection,
  ChequeEvent,
  ChequeInput,
  ChequeKind,
  ChequeLocation,
  ChequeStatus,
  ClosingComparison,
  DenominationCount,
  Endorsement,
  EndorsementInput,
  Movement,
  PaymentMethod,
  StatementRow,
};
