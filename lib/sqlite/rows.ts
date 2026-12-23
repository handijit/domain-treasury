import { asKurus } from "@handijitcom/decimal";
import type { Kurus, Ppm, Rate6 } from "@handijitcom/decimal";
import type {
  Account,
  Batch,
  BatchId,
  PartyAccountId,
  PartyMovementId,
  CashSession,
  Cheque,
  ChequeEvent,
  ChequeEventId,
  ChequeId,
  Endorsement,
  EndorsementId,
  TreasuryAccountId,
  Movement,
  MovementId,
  SessionId,
} from "@handijitcom/domain-treasury";

// The rows as SQLite returns them and their records. Ids are UUIDv7 text, instants ISO 8601
// text, money and rates whole numbers at their declared scales (`TREASURY_TABLES`).

type AccountRow = {
  id: TreasuryAccountId;
  version: number;
  kind: Account["kind"];
  name: string;
  code: string | null;
  currency: string;
  bank_name: string | null;
  branch: string | null;
  iban: string | null;
  account_no: string | null;
  credit_limit: Kurus | null;
  commission_ppm: Ppm | null;
  settlement_days: number | null;
  settlement_account_id: TreasuryAccountId | null;
  allow_negative: number;
  is_active: number;
  note: string | null;
  /** A term deposit or a lease, stored under the version 1 kind it belongs to. */
  kind_detail: Account["kind"] | null;
  owner_type: string | null;
  owner_id: string | null;
  /** From `treasury_balance` (`ACCOUNT_SELECT`). */
  balance: Kurus;
  created_at: string;
  updated_at: string;
};

/** An account with its derived balance; filter it with `WHERE` on `a.`. */
const ACCOUNT_SELECT = `SELECT a.*, COALESCE(b.balance, 0) AS balance
  FROM treasury_account a LEFT JOIN treasury_balance b ON b.account_id = a.id`;

/** The kind an account is: its detail (a term deposit, a lease) over its stored kind. */
const ACCOUNT_KIND_SQL = "COALESCE(a.kind_detail, a.kind)";

const toAccount = (row: AccountRow): Account => ({
  id: row.id,
  version: row.version,
  kind: row.kind_detail ?? row.kind,
  name: row.name,
  code: row.code,
  currency: row.currency,
  bankName: row.bank_name,
  branch: row.branch,
  iban: row.iban,
  accountNo: row.account_no,
  creditLimit: row.credit_limit,
  commissionPpm: row.commission_ppm,
  settlementDays: row.settlement_days,
  settlementAccountId: row.settlement_account_id,
  allowNegative: row.allow_negative === 1,
  isActive: row.is_active === 1,
  note: row.note,
  ownerType: row.owner_type,
  ownerId: row.owner_id,
  balance: row.balance,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

type MovementRow = {
  id: MovementId;
  account_id: TreasuryAccountId;
  number: string | null;
  date: string;
  value_date: string | null;
  kind: string;
  amount: Kurus;
  currency: string;
  rate: Rate6;
  rate_date: string | null;
  amount_base: Kurus;
  method: Movement["method"];
  party_account_id: PartyAccountId | null;
  party_name: string | null;
  party_movement_id: PartyMovementId | null;
  category: string | null;
  document_ref: string | null;
  description: string | null;
  group_id: string | null;
  cheque_id: ChequeId | null;
  session_id: SessionId | null;
  reversal_of: MovementId | null;
  reversed_by: MovementId | null;
  settlement_id: string | null;
  source_type: string | null;
  source_id: string | null;
  method_detail: Movement["method"];
  category_id: Movement["categoryId"];
  cost_center_id: Movement["costCenterId"];
  project_id: Movement["projectId"];
  vat_rate: Movement["vatRate"];
  vat_amount: Movement["vatAmount"];
  document_ref_type: string | null;
  document_ref_id: string | null;
  statement_line_id: string | null;
  printed_series: string | null;
  printed_no: number | null;
  first_amount: Kurus | null;
  created_at: string;
  created_by: string | null;
};

const toMovement = (row: MovementRow): Movement => ({
  id: row.id,
  accountId: row.account_id,
  number: row.number,
  date: row.date,
  valueDate: row.value_date,
  kind: row.kind,
  amount: row.amount,
  currency: row.currency,
  rate: row.rate,
  rateDate: row.rate_date,
  amountBase: row.amount_base,
  method: row.method_detail ?? row.method,
  partyAccountId: row.party_account_id,
  partyName: row.party_name,
  partyMovementId: row.party_movement_id,
  category: row.category,
  documentRef: row.document_ref,
  description: row.description,
  groupId: row.group_id,
  chequeId: row.cheque_id,
  sessionId: row.session_id,
  reversalOf: row.reversal_of,
  reversedBy: row.reversed_by,
  settlementId: row.settlement_id,
  sourceType: row.source_type,
  sourceId: row.source_id,
  categoryId: row.category_id,
  costCenterId: row.cost_center_id,
  projectId: row.project_id,
  vatRate: row.vat_rate,
  vatAmount: row.vat_amount,
  documentRefType: row.document_ref_type,
  documentRefId: row.document_ref_id,
  statementLineId: row.statement_line_id,
  printedSeries: row.printed_series,
  printedNo: row.printed_no,
  ...(row.first_amount === null
    ? {}
    : { removedAmount: asKurus(row.first_amount - row.amount) }),
  createdAt: row.created_at,
  createdBy: row.created_by,
});

/** The columns of a movement, for a SELECT that maps with `toMovement`. */
const MOVEMENT_COLUMNS = `id, account_id, number, date, value_date, kind, amount, currency,
  rate, rate_date, amount_base, method, party_account_id, party_name, party_movement_id, category,
  document_ref, description, group_id, cheque_id, session_id, reversal_of, reversed_by,
  settlement_id, source_type, source_id, method_detail, category_id, cost_center_id, project_id,
  vat_rate, vat_amount, document_ref_type, document_ref_id, statement_line_id, printed_series,
  printed_no, first_amount, created_at, created_by`;

type ChequeRow = {
  id: ChequeId;
  version: number;
  kind: Cheque["kind"];
  direction: Cheque["direction"];
  serial_no: string;
  bank_name: string | null;
  branch: string | null;
  account_no: string | null;
  drawer_name: string | null;
  drawer_tax_id: string | null;
  issue_place: string | null;
  issue_date: string | null;
  due_date: string;
  amount: Kurus;
  currency: string;
  rate: Rate6;
  rate_date: string | null;
  amount_base: Kurus;
  party_account_id: PartyAccountId | null;
  party_name: string | null;
  status: Cheque["status"];
  location: Cheque["location"];
  location_account_id: TreasuryAccountId | null;
  location_party_account_id: PartyAccountId | null;
  location_party_name: string | null;
  entry_party_movement_id: PartyMovementId | null;
  endorse_party_movement_id: PartyMovementId | null;
  note: string | null;
  endorsements_version: number;
  created_at: string;
  updated_at: string;
};

const toCheque = (row: ChequeRow): Cheque => ({
  id: row.id,
  version: row.version,
  kind: row.kind,
  direction: row.direction,
  serialNo: row.serial_no,
  bankName: row.bank_name,
  branch: row.branch,
  accountNo: row.account_no,
  drawerName: row.drawer_name,
  drawerTaxId: row.drawer_tax_id,
  issuePlace: row.issue_place,
  issueDate: row.issue_date,
  dueDate: row.due_date,
  amount: row.amount,
  currency: row.currency,
  rate: row.rate,
  rateDate: row.rate_date,
  amountBase: row.amount_base,
  partyAccountId: row.party_account_id,
  partyName: row.party_name,
  status: row.status,
  location: row.location,
  locationAccountId: row.location_account_id,
  locationPartyAccountId: row.location_party_account_id,
  locationPartyName: row.location_party_name,
  note: row.note,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

/** The columns of a cheque, for a SELECT that maps with `toCheque`. */
const CHEQUE_COLUMNS = `id, version, kind, direction, serial_no, bank_name, branch, account_no,
  drawer_name, drawer_tax_id, issue_place, issue_date, due_date, amount, currency, rate,
  rate_date, amount_base, party_account_id, party_name, status, location, location_account_id,
  location_party_account_id, location_party_name, entry_party_movement_id,
  endorse_party_movement_id, note, endorsements_version, created_at, updated_at`;

type ChequeEventRow = {
  id: ChequeEventId;
  cheque_id: ChequeId;
  date: string;
  from_status: ChequeEvent["fromStatus"];
  to_status: ChequeEvent["toStatus"];
  batch_id: BatchId | null;
  account_id: TreasuryAccountId | null;
  party_account_id: PartyAccountId | null;
  movement_id: MovementId | null;
  party_movement_ids: string;
  fee_movement_id: MovementId | null;
  reverses: ChequeEventId | null;
  bank_note: string | null;
  bank_liability: Kurus | null;
  note: string | null;
  created_at: string;
  created_by: string | null;
};

const toChequeEvent = (row: ChequeEventRow): ChequeEvent => ({
  id: row.id,
  chequeId: row.cheque_id,
  date: row.date,
  fromStatus: row.from_status,
  toStatus: row.to_status,
  batchId: row.batch_id,
  accountId: row.account_id,
  partyAccountId: row.party_account_id,
  movementId: row.movement_id,
  partyMovementIds: JSON.parse(row.party_movement_ids) as PartyMovementId[],
  feeMovementId: row.fee_movement_id,
  reverses: row.reverses,
  bankNote: row.bank_note,
  bankLiability: row.bank_liability,
  note: row.note,
  createdAt: row.created_at,
  createdBy: row.created_by,
});

type EndorsementRow = {
  id: EndorsementId;
  cheque_id: ChequeId;
  seq: number;
  name: string;
  tax_id: string | null;
  date: string | null;
  contact: string | null;
};

const toEndorsement = (row: EndorsementRow): Endorsement => ({
  id: row.id,
  chequeId: row.cheque_id,
  seq: row.seq,
  name: row.name,
  taxId: row.tax_id,
  date: row.date,
  contact: row.contact,
});

type BatchRow = {
  id: BatchId;
  number: string;
  kind: Batch["kind"];
  date: string;
  party_account_id: PartyAccountId | null;
  party_name: string | null;
  account_id: TreasuryAccountId | null;
  count: number;
  total_base: Kurus;
  average_due_date: string | null;
  note: string | null;
  created_at: string;
  created_by: string | null;
};

const toBatch = (row: BatchRow): Batch => ({
  id: row.id,
  number: row.number,
  kind: row.kind,
  date: row.date,
  partyAccountId: row.party_account_id,
  partyName: row.party_name,
  accountId: row.account_id,
  count: row.count,
  totalBase: row.total_base,
  averageDueDate: row.average_due_date,
  note: row.note,
  createdAt: row.created_at,
});

type SessionRow = {
  id: SessionId;
  version: number;
  account_id: TreasuryAccountId;
  status: CashSession["status"];
  opened_at: string;
  opening_date: string;
  opening_count: Kurus;
  opened_by: string | null;
  closed_at: string | null;
  closing_date: string | null;
  expected: Kurus | null;
  counted: Kurus | null;
  difference: Kurus | null;
  breakdown: string;
  comparisons: string;
  note: string | null;
  difference_movement_id: MovementId | null;
  closed_by: string | null;
  handover_account_id: TreasuryAccountId | null;
  handover_amount: Kurus | null;
  handover_group_id: string | null;
  removed: Kurus;
  removed_before: Kurus;
  closed_totals: string | null;
};

const toSession = (row: SessionRow): CashSession => ({
  id: row.id,
  version: row.version,
  accountId: row.account_id,
  status: row.status,
  openedAt: row.opened_at,
  openingDate: row.opening_date,
  openingCount: row.opening_count,
  openedBy: row.opened_by,
  closedAt: row.closed_at,
  closingDate: row.closing_date,
  expected: row.expected,
  counted: row.counted,
  difference: row.difference,
  breakdown: JSON.parse(row.breakdown) as CashSession["breakdown"],
  comparisons: JSON.parse(row.comparisons) as CashSession["comparisons"],
  note: row.note,
  differenceMovementId: row.difference_movement_id,
  closedBy: row.closed_by,
  handoverAccountId: row.handover_account_id,
  handoverAmount: row.handover_amount,
  handoverGroupId: row.handover_group_id,
});

export {
  ACCOUNT_KIND_SQL,
  ACCOUNT_SELECT,
  CHEQUE_COLUMNS,
  MOVEMENT_COLUMNS,
  toAccount,
  toBatch,
  toCheque,
  toChequeEvent,
  toEndorsement,
  toMovement,
  toSession,
};
export type {
  AccountRow,
  BatchRow,
  ChequeEventRow,
  ChequeRow,
  EndorsementRow,
  MovementRow,
  SessionRow,
};
