import {
  COMMON_COLUMNS_SQL,
  migrateModule,
  moduleSchemaVersion,
  SEARCH_COLUMN_SQL,
} from "@handijitcom/data/sqlite";
import type {
  ModuleStep,
  SqlConnection,
  Transaction,
} from "@handijitcom/data/sqlite";

import { TREASURY_TABLES } from "./tables";

const CURRENCY_CHECK = "CHECK (length(currency) BETWEEN 3 AND 8)";

/**
 * Version 1 of the module's tables (data contract 1.1; declared in `TREASURY_TABLES`).
 *
 * - Main tables (`treasury_account`, `treasury_session`, `treasury_cheque`, `treasury_endorsement`) carry the
 *   common columns: a UUIDv7 `id`, `version`, ISO 8601 `created_at` and `updated_at`, and
 *   `deleted_at`. An account's code is unique among live accounts through its folded key
 *   (`code_key`), a cheque's serial through `serial_key`; never `COLLATE NOCASE`.
 * - `treasury_batch` is a document, final when written (`finalized_at`); its number comes from
 *   `@handijitcom/data`'s series, the node's prefix first, so two branches never clash.
 * - The ledgers `treasury_movement` and `treasury_cheque_event` are only ever added to; a movement's
 *   bond columns are `reversed_by`, `settlement_id` (a POS receipt paid out) and
 *   `statement_line_id` (the bank's own line of it).
 * - `treasury_balance` is derived: rebuilt from the movements on every computer
 *   (`rebuildBalances`) and never synced, so a movement never touches the account's row.
 * - A party reference is `@handijitcom/domain-party`'s account (`party_account`) or ledger
 *   movement (`party_movement`): migrate `domain-party` first.
 */
const TREASURY_SCHEMA_SQL = `
CREATE TABLE treasury_account (
  ${COMMON_COLUMNS_SQL},
  kind TEXT NOT NULL CHECK (kind IN ('cash', 'bank', 'pos', 'credit_card', 'loan')),
  name TEXT NOT NULL,
  code TEXT,
  code_key TEXT,
  currency TEXT NOT NULL ${CURRENCY_CHECK},
  bank_name TEXT,
  branch TEXT,
  iban TEXT,
  account_no TEXT,
  credit_limit INTEGER CHECK (credit_limit IS NULL OR credit_limit >= 0),
  commission_ppm INTEGER
    CHECK (commission_ppm IS NULL OR commission_ppm BETWEEN 0 AND 1000000),
  settlement_days INTEGER CHECK (settlement_days IS NULL OR settlement_days BETWEEN 0 AND 365),
  settlement_account_id TEXT REFERENCES treasury_account (id),
  allow_negative INTEGER NOT NULL DEFAULT 0 CHECK (allow_negative IN (0, 1)),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  note TEXT,
  kind_detail TEXT
  CHECK (kind_detail IS NULL OR (kind_detail = 'term_deposit' AND kind = 'bank')
    OR (kind_detail = 'lease' AND kind = 'loan')),
  owner_type TEXT,
  owner_id TEXT
  CHECK ((owner_type IS NULL) = (owner_id IS NULL)),
  ${SEARCH_COLUMN_SQL},
  CHECK ((code IS NULL) = (code_key IS NULL))
);
CREATE UNIQUE INDEX treasury_account_code_idx ON treasury_account (code_key)
  WHERE code_key IS NOT NULL AND deleted_at IS NULL;

CREATE TABLE treasury_session (
  ${COMMON_COLUMNS_SQL},
  account_id TEXT NOT NULL REFERENCES treasury_account (id),
  status TEXT NOT NULL CHECK (status IN ('open', 'closed')),
  opened_at TEXT NOT NULL,
  opening_date TEXT NOT NULL,
  opening_count INTEGER NOT NULL CHECK (opening_count >= 0),
  opened_by TEXT,
  closed_at TEXT,
  closing_date TEXT,
  expected INTEGER,
  counted INTEGER CHECK (counted IS NULL OR counted >= 0),
  difference INTEGER,
  breakdown TEXT NOT NULL DEFAULT '[]',
  comparisons TEXT NOT NULL DEFAULT '[]',
  note TEXT,
  difference_movement_id TEXT REFERENCES treasury_movement (id),
  closed_by TEXT,
  handover_account_id TEXT REFERENCES treasury_account (id),
  handover_amount INTEGER
  CHECK (handover_amount IS NULL OR handover_amount > 0),
  handover_group_id TEXT
);
CREATE UNIQUE INDEX treasury_session_open_idx ON treasury_session (account_id)
  WHERE status = 'open' AND deleted_at IS NULL;
CREATE INDEX treasury_session_account_idx ON treasury_session (account_id, opened_at);

CREATE TABLE treasury_batch (
  ${COMMON_COLUMNS_SQL},
  number TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('entry', 'exit', 'to_collection', 'to_pledge', 'endorsement', 'refund',
    'collection', 'payment', 'bounced', 'other')),
  date TEXT NOT NULL,
  party_account_id TEXT REFERENCES party_account (id),
  party_name TEXT,
  account_id TEXT REFERENCES treasury_account (id),
  count INTEGER NOT NULL CHECK (count > 0),
  currency TEXT NOT NULL DEFAULT 'TRY' CHECK (currency = 'TRY'),
  total_base INTEGER NOT NULL,
  average_due_date TEXT,
  note TEXT,
  finalized_at TEXT,
  created_by TEXT
);
CREATE UNIQUE INDEX treasury_batch_number_idx ON treasury_batch (number) WHERE deleted_at IS NULL;

CREATE TABLE treasury_cheque (
  ${COMMON_COLUMNS_SQL},
  kind TEXT NOT NULL CHECK (kind IN ('cheque', 'promissory_note')),
  direction TEXT NOT NULL CHECK (direction IN ('received', 'issued')),
  serial_no TEXT NOT NULL,
  serial_key TEXT NOT NULL,
  bank_name TEXT,
  branch TEXT,
  account_no TEXT,
  drawer_name TEXT,
  drawer_tax_id TEXT,
  issue_place TEXT,
  issue_date TEXT,
  due_date TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  currency TEXT NOT NULL ${CURRENCY_CHECK},
  rate INTEGER NOT NULL CHECK (rate > 0),
  rate_date TEXT,
  amount_base INTEGER NOT NULL,
  party_account_id TEXT REFERENCES party_account (id),
  party_name TEXT,
  status TEXT NOT NULL,
  location TEXT NOT NULL,
  location_account_id TEXT REFERENCES treasury_account (id),
  location_party_account_id TEXT REFERENCES party_account (id),
  location_party_name TEXT,
  entry_party_movement_id TEXT REFERENCES party_movement (id),
  endorse_party_movement_id TEXT REFERENCES party_movement (id),
  note TEXT,
  endorsements_version INTEGER NOT NULL DEFAULT 0 CHECK (endorsements_version >= 0),
  ${SEARCH_COLUMN_SQL}
);
CREATE UNIQUE INDEX treasury_cheque_serial_idx ON treasury_cheque (direction, serial_key)
  WHERE deleted_at IS NULL;
CREATE INDEX treasury_cheque_status_idx ON treasury_cheque (direction, status, due_date);
CREATE INDEX treasury_cheque_due_idx ON treasury_cheque (due_date);
CREATE INDEX treasury_cheque_party_idx ON treasury_cheque (party_account_id)
  WHERE party_account_id IS NOT NULL;

CREATE TABLE treasury_endorsement (
  ${COMMON_COLUMNS_SQL},
  cheque_id TEXT NOT NULL REFERENCES treasury_cheque (id),
  seq INTEGER NOT NULL CHECK (seq >= 1),
  name TEXT NOT NULL,
  tax_id TEXT,
  date TEXT,
  contact TEXT
);
CREATE UNIQUE INDEX treasury_endorsement_seq_idx ON treasury_endorsement (cheque_id, seq)
  WHERE deleted_at IS NULL;

CREATE TABLE treasury_movement (
  ${COMMON_COLUMNS_SQL},
  account_id TEXT NOT NULL REFERENCES treasury_account (id),
  number TEXT,
  date TEXT NOT NULL,
  value_date TEXT,
  kind TEXT NOT NULL,
  amount INTEGER NOT NULL,
  currency TEXT NOT NULL ${CURRENCY_CHECK},
  rate INTEGER NOT NULL CHECK (rate > 0),
  rate_date TEXT,
  amount_base INTEGER NOT NULL,
  method TEXT CHECK (method IS NULL OR method IN ('cash', 'wire_transfer', 'eft', 'card', 'cheque',
    'promissory_note', 'other')),
  party_account_id TEXT REFERENCES party_account (id),
  party_name TEXT,
  party_movement_id TEXT REFERENCES party_movement (id),
  category TEXT,
  document_ref TEXT,
  description TEXT,
  group_id TEXT,
  cheque_id TEXT REFERENCES treasury_cheque (id),
  session_id TEXT REFERENCES treasury_session (id),
  reversal_of TEXT REFERENCES treasury_movement (id),
  reversed_by TEXT REFERENCES treasury_movement (id),
  settlement_id TEXT,
  source_type TEXT,
  source_id TEXT,
  created_by TEXT,
  method_detail TEXT
  CHECK (method_detail IS NULL OR (method = 'other'
    AND method_detail IN ('payment_link', 'deduction', 'offset'))),
  category_id TEXT REFERENCES treasury_category (id),
  cost_center_id TEXT REFERENCES treasury_cost_center (id),
  project_id TEXT REFERENCES treasury_project (id),
  vat_rate INTEGER
  CHECK (vat_rate IS NULL OR vat_rate BETWEEN 0 AND 10000),
  vat_amount INTEGER
  CHECK (vat_amount IS NULL OR (vat_amount >= 0 AND vat_rate IS NOT NULL)),
  document_ref_type TEXT,
  document_ref_id TEXT
  CHECK ((document_ref_type IS NULL) = (document_ref_id IS NULL)),
  statement_line_id TEXT,
  printed_series TEXT,
  printed_no INTEGER
  CHECK ((printed_series IS NULL) = (printed_no IS NULL) AND (printed_no IS NULL OR printed_no > 0)),
  ${SEARCH_COLUMN_SQL},
  CHECK ((source_type IS NULL) = (source_id IS NULL))
);
CREATE UNIQUE INDEX treasury_movement_number_idx ON treasury_movement (number)
  WHERE number IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX treasury_movement_account_idx ON treasury_movement (account_id, date, created_at);
CREATE INDEX treasury_movement_date_idx ON treasury_movement (date);
CREATE INDEX treasury_movement_party_idx ON treasury_movement (party_account_id)
  WHERE party_account_id IS NOT NULL;
CREATE INDEX treasury_movement_group_idx ON treasury_movement (group_id) WHERE group_id IS NOT NULL;
CREATE INDEX treasury_movement_session_idx ON treasury_movement (session_id)
  WHERE session_id IS NOT NULL;
CREATE INDEX treasury_movement_cheque_idx ON treasury_movement (cheque_id) WHERE cheque_id IS NOT NULL;
CREATE INDEX treasury_movement_source_idx ON treasury_movement (source_type, source_id)
  WHERE source_type IS NOT NULL;
CREATE INDEX treasury_movement_pending_idx ON treasury_movement (account_id, value_date)
  WHERE method = 'card' AND settlement_id IS NULL;

CREATE TABLE treasury_cheque_event (
  ${COMMON_COLUMNS_SQL},
  cheque_id TEXT NOT NULL REFERENCES treasury_cheque (id),
  date TEXT NOT NULL,
  from_status TEXT,
  to_status TEXT NOT NULL,
  batch_id TEXT REFERENCES treasury_batch (id),
  account_id TEXT REFERENCES treasury_account (id),
  party_account_id TEXT REFERENCES party_account (id),
  movement_id TEXT REFERENCES treasury_movement (id),
  party_movement_ids TEXT NOT NULL DEFAULT '[]',
  note TEXT,
  created_by TEXT
);
CREATE INDEX treasury_cheque_event_cheque_idx ON treasury_cheque_event (cheque_id, created_at);
CREATE INDEX treasury_cheque_event_batch_idx ON treasury_cheque_event (batch_id);

CREATE TABLE treasury_balance (
  account_id TEXT PRIMARY KEY REFERENCES treasury_account (id),
  currency TEXT NOT NULL ${CURRENCY_CHECK},
  balance INTEGER NOT NULL DEFAULT 0,
  balance_base INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE treasury_category (
  ${COMMON_COLUMNS_SQL},
  kind TEXT NOT NULL CHECK (kind IN ('income', 'expense')),
  name TEXT NOT NULL,
  name_key TEXT NOT NULL,
  parent_id TEXT REFERENCES treasury_category (id),
  accounting_code TEXT,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  ${SEARCH_COLUMN_SQL},
  CHECK (parent_id IS NULL OR parent_id <> id)
);
CREATE UNIQUE INDEX treasury_category_name_idx ON treasury_category (kind, IFNULL(parent_id, ''), name_key)
  WHERE deleted_at IS NULL;

CREATE TABLE treasury_cost_center (
  ${COMMON_COLUMNS_SQL},
  code TEXT NOT NULL,
  code_key TEXT NOT NULL,
  name TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  note TEXT,
  ${SEARCH_COLUMN_SQL}
);
CREATE UNIQUE INDEX treasury_cost_center_code_idx ON treasury_cost_center (code_key)
  WHERE deleted_at IS NULL;

CREATE TABLE treasury_project (
  ${COMMON_COLUMNS_SQL},
  code TEXT NOT NULL,
  code_key TEXT NOT NULL,
  name TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  note TEXT,
  ${SEARCH_COLUMN_SQL}
);
CREATE UNIQUE INDEX treasury_project_code_idx ON treasury_project (code_key) WHERE deleted_at IS NULL;

CREATE UNIQUE INDEX treasury_account_owner_idx ON treasury_account (owner_type, owner_id, currency)
  WHERE owner_type IS NOT NULL AND deleted_at IS NULL;

CREATE INDEX treasury_movement_category_idx ON treasury_movement (category_id, date)
  WHERE category_id IS NOT NULL;
CREATE INDEX treasury_movement_printed_idx ON treasury_movement (printed_series, printed_no)
  WHERE printed_series IS NOT NULL;
CREATE INDEX treasury_movement_document_idx ON treasury_movement (document_ref_type, document_ref_id)
  WHERE document_ref_type IS NOT NULL;


CREATE TABLE treasury_credit_detail (
  ${COMMON_COLUMNS_SQL},
  account_id TEXT NOT NULL REFERENCES treasury_account (id),
  limit_amount INTEGER CHECK (limit_amount IS NULL OR limit_amount >= 0),
  used_amount INTEGER CHECK (used_amount IS NULL OR used_amount >= 0),
  interest_rate INTEGER CHECK (interest_rate IS NULL OR interest_rate BETWEEN 0 AND 100000),
  revolving INTEGER NOT NULL DEFAULT 0 CHECK (revolving IN (0, 1)),
  renewal_on TEXT,
  plan_id TEXT,
  note TEXT
);
CREATE UNIQUE INDEX treasury_credit_detail_account_idx ON treasury_credit_detail (account_id)
  WHERE deleted_at IS NULL;

CREATE TABLE treasury_intermediary_contract (
  ${COMMON_COLUMNS_SQL},
  name TEXT NOT NULL,
  intermediary_kind TEXT NOT NULL CHECK (intermediary_kind IN ('bank', 'payment_institution')),
  merchant_no TEXT NOT NULL,
  card_type TEXT,
  installments INTEGER NOT NULL DEFAULT 1 CHECK (installments BETWEEN 1 AND 36),
  foreign_card INTEGER NOT NULL DEFAULT 0 CHECK (foreign_card IN (0, 1)),
  commission_ppm INTEGER NOT NULL CHECK (commission_ppm BETWEEN 0 AND 1000000),
  fixed_fee INTEGER NOT NULL DEFAULT 0 CHECK (fixed_fee >= 0),
  settlement_rule TEXT NOT NULL DEFAULT '{}',
  valid_from TEXT NOT NULL,
  valid_to TEXT,
  account_id TEXT NOT NULL REFERENCES treasury_account (id),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  note TEXT,
  ${SEARCH_COLUMN_SQL},
  CHECK (valid_to IS NULL OR valid_to >= valid_from)
);
CREATE UNIQUE INDEX treasury_intermediary_contract_key_idx ON treasury_intermediary_contract
  (merchant_no, IFNULL(card_type, ''), installments, foreign_card, valid_from)
  WHERE deleted_at IS NULL;

CREATE TABLE treasury_expected_receipt (
  ${COMMON_COLUMNS_SQL},
  contract_id TEXT NOT NULL REFERENCES treasury_intermediary_contract (id),
  account_id TEXT NOT NULL REFERENCES treasury_account (id),
  source_type TEXT NOT NULL,
  source_id TEXT NOT NULL,
  seq INTEGER NOT NULL DEFAULT 1 CHECK (seq >= 1),
  sale_date TEXT NOT NULL,
  expected_date TEXT NOT NULL,
  gross INTEGER NOT NULL CHECK (gross > 0),
  commission INTEGER NOT NULL CHECK (commission >= 0),
  expected_net INTEGER NOT NULL,
  currency TEXT NOT NULL ${CURRENCY_CHECK},
  status TEXT NOT NULL CHECK (status IN ('waiting', 'received', 'short')),
  received INTEGER,
  received_date TEXT,
  statement_line_id TEXT,
  settlement_id TEXT,
  note TEXT
);
CREATE UNIQUE INDEX treasury_expected_receipt_source_idx ON treasury_expected_receipt
  (source_type, source_id, seq) WHERE deleted_at IS NULL;
CREATE INDEX treasury_expected_receipt_due_idx ON treasury_expected_receipt (status, expected_date);
CREATE INDEX treasury_expected_receipt_settlement_idx ON treasury_expected_receipt (settlement_id)
  WHERE settlement_id IS NOT NULL;

CREATE TABLE treasury_receipt_book (
  ${COMMON_COLUMNS_SQL},
  series TEXT NOT NULL,
  first_no INTEGER NOT NULL CHECK (first_no > 0),
  last_no INTEGER NOT NULL,
  account_id TEXT REFERENCES treasury_account (id),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  note TEXT,
  CHECK (last_no >= first_no)
);
CREATE INDEX treasury_receipt_book_series_idx ON treasury_receipt_book (series, first_no);

CREATE TABLE treasury_deposit (
  ${COMMON_COLUMNS_SQL},
  kind TEXT NOT NULL CHECK (kind IN ('deposit', 'guarantee')),
  account_id TEXT NOT NULL REFERENCES treasury_account (id),
  party_account_id TEXT REFERENCES party_account (id),
  party_name TEXT,
  date TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  currency TEXT NOT NULL ${CURRENCY_CHECK},
  rate INTEGER NOT NULL CHECK (rate > 0),
  rate_date TEXT,
  amount_base INTEGER NOT NULL,
  refunded_amount INTEGER NOT NULL DEFAULT 0 CHECK (refunded_amount >= 0),
  offset_amount INTEGER NOT NULL DEFAULT 0 CHECK (offset_amount >= 0),
  status TEXT NOT NULL CHECK (status IN ('open', 'closed', 'cancelled')),
  source_type TEXT,
  source_id TEXT,
  movement_id TEXT NOT NULL REFERENCES treasury_movement (id),
  note TEXT,
  ${SEARCH_COLUMN_SQL},
  CHECK (refunded_amount + offset_amount <= amount),
  CHECK ((source_type IS NULL) = (source_id IS NULL))
);
CREATE INDEX treasury_deposit_status_idx ON treasury_deposit (status, date);
CREATE INDEX treasury_deposit_party_idx ON treasury_deposit (party_account_id)
  WHERE party_account_id IS NOT NULL;
CREATE INDEX treasury_deposit_source_idx ON treasury_deposit (source_type, source_id)
  WHERE source_type IS NOT NULL;

CREATE TABLE treasury_deposit_event (
  ${COMMON_COLUMNS_SQL},
  deposit_id TEXT NOT NULL REFERENCES treasury_deposit (id),
  kind TEXT NOT NULL CHECK (kind IN ('received', 'refund', 'offset', 'cancelled', 'refund_cancelled',
    'offset_cancelled')),
  date TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  movement_id TEXT REFERENCES treasury_movement (id),
  reference TEXT,
  note TEXT,
  reverses TEXT REFERENCES treasury_deposit_event (id),
  created_by TEXT
);
CREATE INDEX treasury_deposit_event_deposit_idx ON treasury_deposit_event (deposit_id, created_at);
CREATE UNIQUE INDEX treasury_deposit_event_reverses_idx ON treasury_deposit_event (reverses)
  WHERE reverses IS NOT NULL AND deleted_at IS NULL;
`;

/**
 * Version 2: what is settled against the lines of a bank statement (`@handijitcom/matching`'s
 * `settledSql`) reads only the movements that name one, not the whole ledger.
 */
const STATEMENT_LINE_INDEX_SQL = `
CREATE INDEX treasury_movement_statement_line_idx ON treasury_movement (statement_line_id)
  WHERE statement_line_id IS NOT NULL;
`;

/**
 * Version 3: a cheque's step names the charge it wrote and the step it takes back; a dishonour
 * keeps the bank's note on the leaf and the amount the bank answers for (Law 5941 article 3).
 */
const CHEQUE_STEP_SQL = `
ALTER TABLE treasury_cheque_event ADD COLUMN fee_movement_id TEXT REFERENCES treasury_movement (id);
ALTER TABLE treasury_cheque_event ADD COLUMN reverses TEXT REFERENCES treasury_cheque_event (id);
ALTER TABLE treasury_cheque_event ADD COLUMN bank_note TEXT;
ALTER TABLE treasury_cheque_event ADD COLUMN bank_liability INTEGER CHECK (bank_liability >= 0);
CREATE UNIQUE INDEX treasury_cheque_event_reverses_idx ON treasury_cheque_event (reverses)
  WHERE reverses IS NOT NULL AND deleted_at IS NULL;
`;

/**
 * Version 4: what a customer's removal took out of a line and a day. The line keeps the amount its
 * receipt was printed with, a closed day the totals its report was printed with. `removed` left
 * the shift's own lines after it closed; `removed_before` was in the till when the open shift
 * began, so it lowers what the count is checked against.
 */
const REMOVAL_SQL = `
ALTER TABLE treasury_movement ADD COLUMN first_amount INTEGER;
ALTER TABLE treasury_movement ADD COLUMN first_amount_base INTEGER;
ALTER TABLE treasury_session ADD COLUMN removed INTEGER NOT NULL DEFAULT 0;
ALTER TABLE treasury_session ADD COLUMN removed_before INTEGER NOT NULL DEFAULT 0;
ALTER TABLE treasury_session ADD COLUMN closed_totals TEXT
  CHECK (closed_totals IS NULL OR json_valid(closed_totals));
`;

/**
 * Version 5: the card payments with all a report over years asks of them (what waits, what was paid
 * out, what was taken back), so that it reads this index alone and not every wide line. The columns
 * are those of `countedMovementSql` and of the day's order; leaving one out sends SQLite to the lines.
 */
const CARD_INDEX_SQL = `
CREATE INDEX treasury_movement_card_idx ON treasury_movement (account_id, date, id, amount, amount_base,
  settlement_id, kind, reversed_by, reversal_of, document_ref_type, document_ref_id)
  WHERE method = 'card';
`;

/** The steps, in order; one that was released never changes, the next one is added after it. */
const TREASURY_SCHEMA_STEPS: readonly ModuleStep[] = Object.freeze([
  TREASURY_SCHEMA_SQL,
  STATEMENT_LINE_INDEX_SQL,
  CHEQUE_STEP_SQL,
  REMOVAL_SQL,
  CARD_INDEX_SQL,
]);

/** The version this package's service expects. */
const TREASURY_SCHEMA_VERSION = TREASURY_SCHEMA_STEPS.length;

/** Options of `migrateTreasurySchema`. */
type MigrateTreasuryOptions = {
  /** The host's transaction helper; default savepoints, which nest in the host's transaction. */
  transaction?: Transaction;
};

/**
 * Brings the module's tables to `TREASURY_SCHEMA_VERSION` with `@handijitcom/data`'s module migration
 * (`migrateModule`, version in `treasury_schema`), inside one transaction. Idempotent. Call it from
 * a step of the host's migration chain after `migrateDataTables` and `@handijitcom/domain-party`'s
 * `migratePartySchema` (the tables refer to party accounts and movements), never on its own at
 * start-up. A database newer than this package throws data's `SchemaTooNewError` instead of
 * being changed.
 */
const migrateTreasurySchema = (
  db: SqlConnection,
  { transaction }: MigrateTreasuryOptions = {}
): { from: number; to: number } =>
  migrateModule(db, {
    name: "treasury",
    steps: TREASURY_SCHEMA_STEPS,
    ...(transaction === undefined ? {} : { transaction }),
  });

/**
 * The module as an engine's migration chain takes it (`@handijitcom/engine-kit`'s
 * `defineEngineModule`): its name, layer, tables and steps. It refers to
 * `@handijitcom/domain-party`'s accounts and movements, so `party` migrates first.
 */
const TREASURY_MODULE = Object.freeze({
  name: "treasury",
  layer: "domain",
  tables: Object.freeze(Object.values(TREASURY_TABLES)),
  steps: TREASURY_SCHEMA_STEPS,
  after: Object.freeze(["party"]),
} as const);

/** The version of the module's tables in `db` (0: none). Reads only. */
const treasurySchemaVersion = (db: SqlConnection): number =>
  moduleSchemaVersion(db, "treasury");

export type { MigrateTreasuryOptions };
export {
  migrateTreasurySchema,
  TREASURY_MODULE,
  TREASURY_SCHEMA_SQL,
  TREASURY_SCHEMA_STEPS,
  TREASURY_SCHEMA_VERSION,
  treasurySchemaVersion,
};
