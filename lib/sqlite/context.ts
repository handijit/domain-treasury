import { formatMoney, mergeTexts, todayIso } from "@handijitcom/app-kit";
import type { JsonValue, Row } from "@handijitcom/data";
import { createSequences, createStore } from "@handijitcom/data/sqlite";
import type {
  DataContext,
  Sequences,
  SqlStatement,
  SqlValue,
  Store,
  Transaction,
} from "@handijitcom/data/sqlite";
import {
  asKurus,
  BASE_CURRENCY,
  BASE_RATE,
  convert,
  toBase,
} from "@handijitcom/decimal";
import type { Kurus, Pct2, Rate6 } from "@handijitcom/decimal";
import type {
  Account as PartyAccount,
  LedgerService,
  Movement as PartyMovement,
} from "@handijitcom/domain-party";
import {
  hasErrors,
  TREASURY_RECORD_TYPES,
  TREASURY_TEXTS,
  treasuryError,
  MOVEMENT_KINDS,
} from "@handijitcom/domain-treasury";
import type {
  Account,
  PartyAccountId,
  PartyMovementId,
  CategoryId,
  ChequeId,
  CostCenterId,
  FieldErrors,
  TreasuryAccountId,
  TreasuryRefusal,
  TreasuryEvent,
  TreasuryTextOverrides,
  TreasuryTexts,
  Movement,
  MovementId,
  MovementKindDefinition,
  PaymentMethod,
  ProjectId,
  SessionId,
} from "@handijitcom/domain-treasury";
import { currencyLabelOf, minorUnitOf } from "@handijitcom/tr-codes";

import type { AccountRow, MovementRow } from "./rows";
import {
  ACCOUNT_SELECT,
  MOVEMENT_COLUMNS,
  toAccount,
  toMovement,
} from "./rows";
import { TREASURY_TABLES } from "./tables";

/** What the service asks before it writes, or refuses; nothing of it by default. */
type TreasuryAsks = {
  /** A receipt above what the party owes is asked (`OVER_DEBT`); a down payment never is. */
  overDebt?: boolean;
  /** A day end whose difference reaches this (minor units) is asked (`LARGE_DIFFERENCE`). */
  largeDifference?: Kurus;
  /** Money or a closing dated after today is refused (`FUTURE_DATE`), with no yes to it. */
  futureDate?: boolean;
};

/** Options of `createTreasuryService`. */
type TreasuryServiceOptions = {
  /**
   * The party ledger's service face (`@handijitcom/domain-party`'s `LedgerService`, data contract
   * §7.2), or a function that gives it (when the party store is made after this service, with
   * its `cashBridge`). Receipts, payments and cheque steps with a party account post through it
   * in the same transaction; without it a party account is refused.
   */
  ledger?: LedgerService | (() => LedgerService);
  /**
   * The company's time zone, where "today" and "this month" are taken. Default
   * `Europe/Istanbul`.
   */
  timeZone?: string;
  /** Movement kinds a sector package adds (aidat, hakediş, prim…), with their labels. */
  extraMovementKinds?: readonly MovementKindDefinition[];
  /** The program's words over `TREASURY_TEXTS` (app-kit's `mergeTexts`). */
  texts?: TreasuryTextOverrides;
  /** Told of every write, inside its transaction (a throw undoes the write). */
  onEvent?: (event: TreasuryEvent) => void;
  /**
   * Every reversal (iptal) needs its reason: a movement's, a settlement's, a deposit step's.
   * Who took it back is the reversal's `createdBy`. Default false.
   */
  requireReversalReason?: boolean;
  /**
   * The party movement kind a deposit or guarantee taken is posted as (`deposit`), which the
   * host adds to `createCariStore`'s `kinds` and keeps out of the automatic allocation: then the
   * money held is never taken as a payment of dues, a refund closes it, and an offset (mahsup)
   * turns the part set off into a `collection` the host allocates. Default none: the deposit is
   * posted as a `collection` (an advance the allocation may close) and an offset posts nothing.
   */
  depositPartyKind?: string;
  /** The mistakes a program wants asked or refused at the till. */
  ask?: TreasuryAsks;
};

/**
 * What a line does about an account it would take below zero, said by every caller: a line that may
 * ask (`insufficient_balance`) without a way to take the yes would leave "Evet, yine de" unheard.
 */
type BalanceAnswer =
  | {
      /** Money in, and what is a fact or a correction: a bank's charge, a mistake taken back. */
      skipBalanceCheck: true;
      accept?: never;
    }
  | {
      skipBalanceCheck?: never;
      /** The questions the caller's input answered with yes. */
      accept: readonly string[] | undefined;
    };

/** A movement to write: the account's currency, rate and session are worked out here. */
type NewMovement = {
  /** The id to give it (a party posting already names it as its source); default a new one. */
  id?: MovementId;
  /** The receipt number (`nextNumber`), taken before a party posting shows it; default none. */
  number?: string | null;
  accountId: TreasuryAccountId;
  kind: string;
  /** Signed, in the account's currency. */
  amount: Kurus;
  date: string;
  valueDate?: string | null;
  /** The rate of a foreign account; ignored for a TRY account. */
  rate?: Rate6 | null;
  rateDate?: string | null;
  /** The lira value when it is fixed by another leg (a transfer, a settlement's split). */
  amountBase?: Kurus;
  method?: PaymentMethod | null;
  partyAccountId?: PartyAccountId | null;
  partyName?: string | null;
  partyMovementId?: PartyMovementId | null;
  category?: string | null;
  documentRef?: string | null;
  description?: string | null;
  groupId?: string | null;
  chequeId?: ChequeId | null;
  reversalOf?: MovementId | null;
  sourceType?: string | null;
  sourceId?: string | null;
  categoryId?: CategoryId | null;
  costCenterId?: CostCenterId | null;
  projectId?: ProjectId | null;
  vatRate?: Pct2 | null;
  vatAmount?: Kurus | null;
  documentRefType?: string | null;
  documentRefId?: string | null;
  statementLineId?: string | null;
  printedSeries?: string | null;
  printedNo?: number | null;
} & BalanceAnswer;

/**
 * The payment methods version 1's `method` check cannot hold: stored as `other` with the
 * method itself in `method_detail`.
 */
const DETAILED_METHODS: ReadonlySet<string> = new Set([
  "payment_link",
  "deduction",
  "offset",
]);

/** A posting to the party ledger from a cash amount: converted to the account's currency here. */
type PartyPost = {
  partyAccountId: PartyAccountId;
  /** The rate of the party account's currency, when it is neither TRY nor `currency`. */
  partyRate?: Rate6 | null | undefined;
  partyRateDate?: string | null | undefined;
  /** Where the input put the party rate, for the refusal. */
  rateField: string;
  side: "debit" | "credit";
  kind: string;
  /** Above zero, in `currency`. */
  amount: Kurus;
  /** The posting's amount in the account's currency when the caller holds it already. */
  accountAmount?: Kurus;
  currency: string;
  rate: Rate6;
  rateDate: string | null;
  /** The lira value of `amount`: what both sides are worth (data contract §7.2). */
  amountBase: Kurus;
  date: string;
  dueDate?: string | null;
  sourceType: string;
  sourceId: string;
  /** The makbuz number or the cheque's serial, shown on the statement. */
  reference: string;
  description: string | null;
  /** Given for a receipt whose amount may be asked against the debt (`ask.overDebt`): the yeses. */
  acceptOverDebt?: readonly string[];
};

/** The record stores of the module's synced tables (`@handijitcom/data`'s `createStore`). */
type TreasuryStores = {
  account: Store;
  session: Store;
  batch: Store;
  cheque: Store;
  endorsement: Store;
  movement: Store;
  chequeEvent: Store;
  category: Store;
  costCenter: Store;
  project: Store;
  creditDetail: Store;
  intermediaryContract: Store;
  expectedReceipt: Store;
  receiptBook: Store;
  deposit: Store;
  depositEvent: Store;
};

/** What the parts of the service share. */
type Context = {
  data: DataContext;
  get: <T>(sql: string, ...params: SqlValue[]) => T | undefined;
  all: <T>(sql: string, ...params: SqlValue[]) => T[];
  run: (sql: string, ...params: SqlValue[]) => void;
  tx: Transaction;
  stores: TreasuryStores;
  sequences: Sequences;
  texts: TreasuryTexts;
  /** The file's clock: an ISO 8601 UTC instant. */
  now: () => string;
  /** Today in the company's time zone. */
  today: () => string;
  /** The signed-in user (an `access` user id), or null. */
  user: () => string | null;
  kinds: ReadonlyMap<string, MovementKindDefinition>;
  kindLabel: (kind: string) => string;
  emit: (event: TreasuryEvent) => void;
  fail: (
    code: TreasuryRefusal,
    values?: Readonly<Record<string, string | number>>,
    fields?: FieldErrors,
    details?: Readonly<Record<string, JsonValue>>
  ) => never;
  /** Refuses a day after today, when the program wants it (`ask.futureDate`). */
  assertNotFuture: (date: string) => void;
  ask: TreasuryAsks;
  invalid: (fields: FieldErrors) => void;
  money: (amount: number, currency: string) => string;
  account: (id: TreasuryAccountId) => Account;
  activeAccount: (id: TreasuryAccountId) => Account;
  movement: (id: MovementId) => Movement;
  nextNumber: (prefix: string, date: string) => string;
  openSessionId: (accountId: TreasuryAccountId) => SessionId | null;
  assertDayOpen: (account: Account, date: string) => void;
  rateFor: (
    currency: string,
    rate: Rate6 | null | undefined,
    field?: string
  ) => Rate6;
  baseOf: (amount: Kurus, currency: string, rate: Rate6) => Kurus;
  insertMovement: (movement: NewMovement) => Movement;
  partyAccount: (id: PartyAccountId) => PartyAccount;
  postToParty: (post: PartyPost) => {
    movement: PartyMovement;
    account: PartyAccount;
  };
  reverseParty: (
    id: PartyMovementId | null,
    date: string,
    reason: string | null
  ) => PartyMovementId | null;
  /** The party ledger's service face (a `TypeError` without the `party` option). */
  ledger: () => LedgerService;
  /** `depositPartyKind`, or null. */
  depositPartyKind: string | null;
};

/**
 * The shared part of the service over the host's data context: the record stores, the number
 * series, the texts, the account and movement readers, the movement writer that keeps the
 * derived balance, and the party ledger's port.
 */
const createContext = (
  data: DataContext,
  options: TreasuryServiceOptions
): Context => {
  const timeZone = options.timeZone ?? "Europe/Istanbul";
  const texts = mergeTexts(TREASURY_TEXTS, options.texts);
  const kinds = new Map(
    [...MOVEMENT_KINDS, ...(options.extraMovementKinds ?? [])].map((kind) => [
      kind.id,
      kind,
    ])
  );
  const depositPartyKind = options.depositPartyKind ?? null;
  if (
    depositPartyKind !== null &&
    (!/^[a-z][a-z0-9_]{0,39}$/.test(depositPartyKind) ||
      depositPartyKind === "collection" ||
      depositPartyKind === "payment")
  )
    throw new TypeError(
      `createTreasuryService: depositPartyKind is a party movement kind of its own (lower-case letters, digits and _, not collection or payment), received ${JSON.stringify(depositPartyKind)}`
    );
  for (const kind of options.extraMovementKinds ?? []) {
    if (!/^[a-z][a-z0-9_]{0,39}$/.test(kind.id))
      throw new TypeError(
        `createTreasuryService: a movement kind is lower-case letters, digits and _ (at most 40), received ${JSON.stringify(kind.id)}`
      );
  }
  // Prepared once per SQL text: the service's statements are a fixed set.
  const statements = new Map<string, SqlStatement>();
  const prepare = (sql: string): SqlStatement => {
    let statement = statements.get(sql);
    if (statement === undefined) {
      statement = data.db.prepare(sql);
      statements.set(sql, statement);
    }
    return statement;
  };
  const get = <T>(sql: string, ...params: SqlValue[]): T | undefined =>
    prepare(sql).get(...params) as T | undefined;
  const all = <T>(sql: string, ...params: SqlValue[]): T[] =>
    prepare(sql).all(...params) as T[];
  const run = (sql: string, ...params: SqlValue[]): void => {
    prepare(sql).run(...params);
  };
  const store = (
    table: (typeof TREASURY_TABLES)[keyof typeof TREASURY_TABLES]
  ) => createStore<Row>(data, table);
  const stores: TreasuryStores = {
    account: store(TREASURY_TABLES.account),
    session: store(TREASURY_TABLES.session),
    batch: store(TREASURY_TABLES.batch),
    cheque: store(TREASURY_TABLES.cheque),
    endorsement: store(TREASURY_TABLES.endorsement),
    movement: store(TREASURY_TABLES.movement),
    chequeEvent: store(TREASURY_TABLES.chequeEvent),
    category: store(TREASURY_TABLES.category),
    costCenter: store(TREASURY_TABLES.costCenter),
    project: store(TREASURY_TABLES.project),
    creditDetail: store(TREASURY_TABLES.creditDetail),
    intermediaryContract: store(TREASURY_TABLES.intermediaryContract),
    expectedReceipt: store(TREASURY_TABLES.expectedReceipt),
    receiptBook: store(TREASURY_TABLES.receiptBook),
    deposit: store(TREASURY_TABLES.deposit),
    depositEvent: store(TREASURY_TABLES.depositEvent),
  };
  const sequences = createSequences(data);

  const fail: Context["fail"] = (code, values = {}, fields = {}, details) => {
    throw treasuryError(texts, code, values, fields, details);
  };
  const ask = options.ask ?? {};
  const today = (): string => todayIso(data.now(), timeZone);
  const assertNotFuture = (date: string): void => {
    if (ask.futureDate === true && date > today())
      fail("FUTURE_DATE", {}, { date: texts.errors.FUTURE_DATE });
  };

  const money = (amount: number, currency: string): string =>
    formatMoney(asKurus(amount), currency);

  const account = (id: TreasuryAccountId): Account => {
    const row = get<AccountRow>(
      `${ACCOUNT_SELECT} WHERE a.id = ? AND a.deleted_at IS NULL`,
      id
    );
    return row === undefined ? fail("ACCOUNT_NOT_FOUND") : toAccount(row);
  };

  const activeAccount = (id: TreasuryAccountId): Account => {
    const found = account(id);
    if (!found.isActive) fail("ACCOUNT_INACTIVE", { name: found.name });
    return found;
  };

  const movement = (id: MovementId): Movement => {
    const row = get<MovementRow>(
      `SELECT ${MOVEMENT_COLUMNS} FROM treasury_movement WHERE id = ?`,
      id
    );
    return row === undefined ? fail("MOVEMENT_NOT_FOUND") : toMovement(row);
  };

  const nextNumber = (prefix: string, date: string): string => {
    const year = date.slice(0, 4);
    return sequences.next(`treasury.${prefix.toLowerCase()}.${year}`, {
      prefix: `${prefix}-${year}-`,
      width: 6,
    }).text;
  };

  const openSessionId = (accountId: TreasuryAccountId): SessionId | null =>
    get<{ id: SessionId }>(
      "SELECT id FROM treasury_session WHERE account_id = ? AND status = 'open' AND deleted_at IS NULL",
      accountId
    )?.id ?? null;

  const assertDayOpen = (target: Account, date: string): void => {
    if (target.kind !== "cash") return;
    const closed = get<{ day: string | null }>(
      "SELECT MAX(closing_date) AS day FROM treasury_session WHERE account_id = ? AND status = 'closed' AND deleted_at IS NULL",
      target.id
    )?.day;
    if (closed !== null && closed !== undefined && date < closed) {
      fail("DAY_CLOSED", { name: target.name, date: closed });
    }
  };

  const rateFor: Context["rateFor"] = (currency, rate, field = "rate") => {
    if (currency === BASE_CURRENCY) return BASE_RATE;
    return rate === null || rate === undefined
      ? fail(
          "RATE_REQUIRED",
          { currency: currencyLabelOf(currency) },
          { [field]: texts.validation.invalidRate }
        )
      : rate;
  };

  const baseOf = (amount: Kurus, currency: string, rate: Rate6): Kurus =>
    currency === BASE_CURRENCY
      ? amount
      : toBase(amount, rate, { minorDigits: minorUnitOf(currency) });

  const insertMovement = (input: NewMovement): Movement => {
    const target = activeAccount(input.accountId);
    assertDayOpen(target, input.date);
    const foreign = target.currency !== BASE_CURRENCY;
    const rate = rateFor(target.currency, input.rate);
    const amountBase =
      input.amountBase ?? baseOf(input.amount, target.currency, rate);
    const numberText = input.number ?? null;
    const method = input.method ?? null;
    const detailed = method !== null && DETAILED_METHODS.has(method);
    const balance = target.balance + input.amount;
    if (
      input.skipBalanceCheck !== true &&
      input.amount < 0 &&
      !target.allowNegative &&
      balance < 0 &&
      input.accept?.includes("insufficient_balance") !== true
    ) {
      fail(
        "INSUFFICIENT_BALANCE",
        {
          name: target.name,
          balance: money(target.balance, target.currency),
          needed: money(-input.amount, target.currency),
        },
        {},
        {
          accept: "insufficient_balance",
          field: "amount",
          accountId: target.id,
          balance: target.balance,
          needed: -input.amount,
        }
      );
    }
    const row = stores.movement.insert({
      ...(input.id === undefined ? {} : { id: input.id }),
      account_id: target.id,
      number: numberText,
      date: input.date,
      value_date: input.valueDate ?? null,
      kind: input.kind,
      amount: input.amount,
      currency: target.currency,
      rate,
      rate_date: foreign ? (input.rateDate ?? null) : null,
      amount_base: amountBase,
      method: detailed ? "other" : method,
      method_detail: detailed ? method : null,
      party_account_id: input.partyAccountId ?? null,
      party_name: input.partyName ?? null,
      party_movement_id: input.partyMovementId ?? null,
      category: input.category ?? null,
      document_ref: input.documentRef ?? null,
      description: input.description ?? null,
      group_id: input.groupId ?? null,
      cheque_id: input.chequeId ?? null,
      session_id: target.kind === "cash" ? openSessionId(target.id) : null,
      reversal_of: input.reversalOf ?? null,
      reversed_by: null,
      settlement_id: null,
      source_type: input.sourceType ?? null,
      source_id: input.sourceId ?? null,
      category_id: input.categoryId ?? null,
      cost_center_id: input.costCenterId ?? null,
      project_id: input.projectId ?? null,
      vat_rate: input.vatRate ?? null,
      vat_amount: input.vatAmount ?? null,
      document_ref_type: input.documentRefType ?? null,
      document_ref_id: input.documentRefId ?? null,
      statement_line_id: input.statementLineId ?? null,
      printed_series: input.printedSeries ?? null,
      printed_no: input.printedNo ?? null,
      created_by: data.actor(),
    });
    // The derived balance (data contract §1): never the account's own row.
    run(
      `INSERT INTO treasury_balance (account_id, currency, balance, balance_base) VALUES (?, ?, ?, ?)
       ON CONFLICT (account_id) DO UPDATE SET balance = balance + excluded.balance,
         balance_base = balance_base + excluded.balance_base`,
      target.id,
      target.currency,
      input.amount,
      amountBase
    );
    return movement(row.id as MovementId);
  };

  const ledgerOf = (): LedgerService => {
    const given = options.ledger;
    if (given === undefined)
      throw new TypeError(
        "createTreasuryService: a party account needs the ledger option (domain-party's LedgerService)"
      );
    return typeof given === "function" ? given() : given;
  };

  const partyAccount = (id: PartyAccountId): PartyAccount =>
    ledgerOf().account(id) ?? fail("PARTY_ACCOUNT_NOT_FOUND");

  const postToParty: Context["postToParty"] = (post) => {
    const target = partyAccount(post.partyAccountId);
    const same = target.currency === post.currency;
    // The posting is in the account's currency (data contract §7.2): the cash amount itself, or
    // converted through the two rates once; its lira value is the cash side's.
    const rate = same
      ? post.rate
      : rateFor(target.currency, post.partyRate, post.rateField);
    const amount = same
      ? post.amount
      : (post.accountAmount ??
        convert(post.amount, {
          fromRate: post.rate,
          toRate: rate,
          fromMinorDigits: minorUnitOf(post.currency),
          toMinorDigits: minorUnitOf(target.currency),
        }));
    if (amount <= 0)
      fail("INVALID_INPUT", {}, { amount: texts.validation.amountPositive });
    if (
      ask.overDebt === true &&
      post.acceptOverDebt?.includes("over_debt") === false
    ) {
      const debt = Math.max(0, ledgerOf().balance(target.id).balance);
      const over = amount - debt;
      if (over > 0)
        fail(
          "OVER_DEBT",
          {
            debt: money(debt, target.currency),
            over: money(over, target.currency),
          },
          {},
          { accept: "over_debt", field: "amount", debt, over }
        );
    }
    const foreign = target.currency !== BASE_CURRENCY;
    const posted = ledgerOf().post({
      accountId: target.id,
      date: post.date,
      ...(post.dueDate === undefined ? {} : { dueDate: post.dueDate }),
      kind: post.kind,
      side: post.side,
      amount,
      ...(foreign
        ? {
            rate,
            rateDate: same ? post.rateDate : (post.partyRateDate ?? null),
          }
        : {}),
      amountBase: post.amountBase,
      sourceType: post.sourceType,
      sourceId: post.sourceId,
      reference: post.reference,
      ...(post.description === null ? {} : { description: post.description }),
    });
    return { movement: posted, account: target };
  };

  const reverseParty: Context["reverseParty"] = (id, date, reason) => {
    if (id === null) return null;
    const ledger = ledgerOf();
    // Reversed in the ledger already (from the party side): the cash side links that reversal.
    const posted = ledger.get(id);
    if (posted !== null && posted.reversedBy !== null) return posted.reversedBy;
    return ledger.reverse(id, {
      date,
      ...(reason === null ? {} : { reason }),
    }).id;
  };

  return {
    data,
    get,
    all,
    run,
    tx: data.transaction,
    stores,
    sequences,
    texts,
    now: data.now,
    today,
    user: data.actor,
    kinds,
    kindLabel: (kind) =>
      (texts.movementKinds as Readonly<Record<string, string>>)[kind] ??
      kinds.get(kind)?.label ??
      kind,
    emit: (event) => options.onEvent?.(event),
    fail,
    ask,
    assertNotFuture,
    invalid: (fields) => {
      if (hasErrors(fields)) fail("INVALID_INPUT", {}, fields);
    },
    money,
    account,
    activeAccount,
    movement,
    nextNumber,
    openSessionId,
    assertDayOpen,
    rateFor,
    baseOf,
    insertMovement,
    partyAccount,
    postToParty,
    reverseParty,
    ledger: ledgerOf,
    depositPartyKind,
  };
};

/** The source type of the cash module's records in the party ledger. */
const SOURCE = TREASURY_RECORD_TYPES;

export { createContext, SOURCE };
export type {
  PartyPost,
  Context,
  TreasuryAsks,
  TreasuryServiceOptions,
  NewMovement,
};
