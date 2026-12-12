import { isCalendarDate, searchWords } from "@handijitcom/data";
import type { SqlValue } from "@handijitcom/data/sqlite";
import { asKurus, BASE_CURRENCY, BASE_RATE, sum } from "@handijitcom/decimal";
import type { Kurus } from "@handijitcom/decimal";
import type {
  AccountKind,
  BalanceCheck,
  BalanceQuery,
  BalanceReport,
  BatchId,
  CashFlowQuery,
  CashFlowReport,
  CashFlowRow,
  Category,
  CategoryId,
  DaySummary,
  DaySummaryQuery,
  IncomeExpenseQuery,
  IncomeExpenseReport,
  IncomeExpenseRow,
  TreasuryAccountId,
  TreasuryApi,
  TreasuryUsage,
  MovementId,
  PaymentMethod,
  ReceiptData,
  Statement,
  StatementQuery,
} from "@handijitcom/domain-treasury";
import { NUMBERED_KINDS, OPEN_RECEIVED } from "@handijitcom/domain-treasury";

import { nextPeriod, periodStart, rollToWorkingDay } from "./days";
import { sortAccounts } from "./accounts";
import type { Context } from "./context";
import { methodRankSql } from "./order";
import type { AccountRow, BatchRow, ChequeRow, MovementRow } from "./rows";
import {
  ACCOUNT_KIND_SQL,
  ACCOUNT_SELECT,
  CHEQUE_COLUMNS,
  MOVEMENT_COLUMNS,
  toAccount,
  toMovement,
} from "./rows";

const DEFAULT_KINDS: readonly AccountKind[] = ["cash", "bank", "pos"];

const ZERO = asKurus(0);

const createReports = (
  context: Context,
  categoryList: () => Category[]
): Pick<
  TreasuryApi,
  | "statement"
  | "balances"
  | "cashFlow"
  | "usage"
  | "rebuildBalances"
  | "receiptData"
  | "batchReceiptData"
  | "incomeExpense"
  | "daySummary"
> => {
  const { texts, fail, invalid } = context;

  /** A SUM that SQLite gives as null for no rows, as kuruş. */
  const total = (sql: string, ...params: SqlValue[]): Kurus =>
    asKurus(context.get<{ total: number | null }>(sql, ...params)?.total ?? 0);

  const statement = (query: StatementQuery): Statement => {
    const account = context.account(query.accountId);
    const fields: Record<string, string> = {};
    if (query.from != null && !isCalendarDate(query.from))
      fields.from = texts.validation.invalidDate;
    if (query.to != null && !isCalendarDate(query.to))
      fields.to = texts.validation.invalidDate;
    invalid(fields);
    const from = query.from ?? "0000-01-01";
    const to = query.to ?? "9999-12-31";
    const opening = total(
      "SELECT SUM(amount) AS total FROM treasury_movement WHERE account_id = ? AND date < ?",
      account.id,
      from
    );
    const closing = asKurus(
      opening +
        total(
          "SELECT SUM(amount) AS total FROM treasury_movement WHERE account_id = ? AND date >= ? AND date <= ?",
          account.id,
          from,
          to
        )
    );
    const where: string[] = [];
    const params: SqlValue[] = [];
    if (query.kind != null) {
      where.push("kind = ?");
      params.push(query.kind);
    }
    for (const word of searchWords(query.search ?? "", 8)) {
      where.push("search LIKE ?");
      params.push(`%${word}%`);
    }
    const filter = where.length === 0 ? "" : `WHERE ${where.join(" AND ")}`;
    const ranged = `WITH ranged AS (
        SELECT *, ? + SUM(amount) OVER (ORDER BY date, created_at, id ROWS UNBOUNDED PRECEDING)
          AS running
        FROM treasury_movement WHERE account_id = ? AND date >= ? AND date <= ?
      )`;
    const rangeParams: SqlValue[] = [opening, account.id, from, to];
    const summary = context.get<{
      total: number;
      total_in: number | null;
      total_out: number | null;
    }>(
      `${ranged} SELECT COUNT(*) AS total,
         SUM(CASE WHEN amount > 0 THEN amount ELSE 0 END) AS total_in,
         SUM(CASE WHEN amount < 0 THEN -amount ELSE 0 END) AS total_out
       FROM ranged ${filter}`,
      ...rangeParams,
      ...params
    ) as { total: number; total_in: number | null; total_out: number | null };
    const limit = Math.min(Math.max(query.limit ?? 200, 1), 1000);
    const rows = context
      .all<MovementRow & { running: Kurus }>(
        `${ranged} SELECT ${MOVEMENT_COLUMNS}, running FROM ranged ${filter}
         ORDER BY date, created_at, id LIMIT ? OFFSET ?`,
        ...rangeParams,
        ...params,
        limit,
        Math.max(query.offset ?? 0, 0)
      )
      .map((row) => ({ ...toMovement(row), balance: row.running }));
    return {
      account,
      opening,
      closing,
      totalIn: asKurus(summary.total_in ?? 0),
      totalOut: asKurus(summary.total_out ?? 0),
      rows,
      total: summary.total,
    };
  };

  const balances = (query: BalanceQuery = {}): BalanceReport => {
    if (query.asOf != null && !isCalendarDate(query.asOf)) {
      invalid({ asOf: texts.validation.invalidDate });
    }
    const accounts = sortAccounts(
      context
        .all<AccountRow>(
          `${ACCOUNT_SELECT} WHERE a.deleted_at IS NULL${query.includeInactive === true ? "" : " AND a.is_active = 1"}`
        )
        .map(toAccount)
    );
    const asOf = query.asOf ?? null;
    const past =
      asOf === null
        ? new Map<TreasuryAccountId, Kurus>()
        : new Map(
            context
              .all<{ account_id: TreasuryAccountId; total: Kurus }>(
                "SELECT account_id, SUM(amount) AS total FROM treasury_movement WHERE date <= ? GROUP BY account_id",
                asOf
              )
              .map((row) => [row.account_id, row.total])
          );
    const rates = query.rates ?? {};
    const byCurrency = new Map<string, Kurus>();
    const unvalued = new Set<string>();
    const valued: Kurus[] = [];
    const rows = accounts.map((account) => {
      const balance =
        asOf === null ? account.balance : (past.get(account.id) ?? ZERO);
      byCurrency.set(
        account.currency,
        asKurus((byCurrency.get(account.currency) ?? 0) + balance)
      );
      let balanceBase: Kurus | null = balance;
      if (account.currency !== BASE_CURRENCY) {
        const rate = rates[account.currency];
        if (rate === undefined) {
          balanceBase = null;
          unvalued.add(account.currency);
        } else balanceBase = context.baseOf(balance, account.currency, rate);
      }
      if (balanceBase !== null) valued.push(balanceBase);
      return { account, balance, balanceBase };
    });
    return {
      rows,
      byCurrency: [...byCurrency].map(([currency, balance]) => ({
        currency,
        balance,
      })),
      totalBase: sum(valued),
      unvalued: [...unvalued].sort(),
    };
  };

  const cashFlow = (query: CashFlowQuery): CashFlowReport => {
    const fields: Record<string, string> = {};
    if (!isCalendarDate(query.from)) fields.from = texts.validation.invalidDate;
    if (
      !isCalendarDate(query.to) ||
      (isCalendarDate(query.from) && query.to < query.from)
    ) {
      fields.to = texts.validation.invalidDate;
    }
    invalid(fields);
    const granularity = query.granularity ?? "month";
    const kinds = query.accountKinds ?? DEFAULT_KINDS;
    const kindList = kinds.map(() => "?").join(", ");
    const opening = total(
      `SELECT SUM(m.amount_base) AS total FROM treasury_movement m
       JOIN treasury_account a ON a.id = m.account_id
       WHERE ${ACCOUNT_KIND_SQL} IN (${kindList})
         AND (m.date < ? OR (m.kind = 'opening' AND m.date <= ?))`,
      ...kinds,
      query.from,
      query.to
    );
    const internal = [...context.kinds.values()]
      .filter((kind) => kind.internal && kind.id !== "opening")
      .map((kind) => kind.id);
    const internalList = internal.map(() => "?").join(", ");
    const flows = context.all<{ date: string; amount_base: number }>(
      `SELECT m.date, m.amount_base FROM treasury_movement m
       JOIN treasury_account a ON a.id = m.account_id
       WHERE ${ACCOUNT_KIND_SQL} IN (${kindList}) AND m.date >= ? AND m.date <= ? AND m.kind <> 'opening'
         AND NOT (m.kind IN (${internalList}) AND EXISTS (
           SELECT 1 FROM treasury_movement o JOIN treasury_account oa ON oa.id = o.account_id
           WHERE o.group_id = m.group_id AND o.id <> m.id
             AND COALESCE(oa.kind_detail, oa.kind) IN (${kindList})
         ))`,
      ...kinds,
      query.from,
      query.to,
      ...internal,
      ...kinds
    );
    type Bucket = {
      [Key in keyof CashFlowRow]: Key extends "period" ? string : number;
    };
    const buckets = new Map<string, Bucket>();
    for (
      let start: string | null = periodStart(query.from, granularity);
      start !== null && start <= query.to;
      start = nextPeriod(start, granularity)
    ) {
      buckets.set(start, {
        period: start,
        in: 0,
        out: 0,
        net: 0,
        projectedIn: 0,
        projectedOut: 0,
        closing: 0,
      });
    }
    const bucketOf = (date: string): Bucket =>
      buckets.get(periodStart(date, granularity)) as Bucket;
    for (const flow of flows) {
      const bucket = bucketOf(flow.date);
      if (flow.amount_base >= 0) bucket.in += flow.amount_base;
      else bucket.out -= flow.amount_base;
    }
    if (query.includeProjected !== false) {
      const statuses = [...OPEN_RECEIVED, "issued"];
      const cheques = context.all<
        Pick<ChequeRow, "direction" | "due_date" | "amount_base">
      >(
        `SELECT direction, due_date, amount_base FROM treasury_cheque
         WHERE deleted_at IS NULL AND status IN (${statuses.map(() => "?").join(", ")})
           AND due_date <= ?`,
        ...statuses,
        query.to
      );
      for (const cheque of cheques) {
        // A cheque is paid on the first working day from its due day (tr-codes' calendar).
        const due = rollToWorkingDay(cheque.due_date);
        if (due < query.from || due > query.to) continue;
        const bucket = bucketOf(due);
        if (cheque.direction === "received")
          bucket.projectedIn += cheque.amount_base;
        else bucket.projectedOut += cheque.amount_base;
      }
    }
    let running: number = opening;
    const rows = [...buckets.values()].map((bucket): CashFlowRow => {
      const net = bucket.in - bucket.out;
      running += net + bucket.projectedIn - bucket.projectedOut;
      return {
        period: bucket.period,
        in: asKurus(bucket.in),
        out: asKurus(bucket.out),
        net: asKurus(net),
        projectedIn: asKurus(bucket.projectedIn),
        projectedOut: asKurus(bucket.projectedOut),
        closing: asKurus(running),
      };
    });
    const totalOf = (
      key: "in" | "out" | "projectedIn" | "projectedOut"
    ): Kurus => sum(rows.map((row) => row[key]));
    return {
      opening,
      rows,
      totalIn: totalOf("in"),
      totalOut: totalOf("out"),
      projectedIn: totalOf("projectedIn"),
      projectedOut: totalOf("projectedOut"),
      closing: asKurus(running),
    };
  };

  const usage = (at: string = context.now()): TreasuryUsage => {
    // "This month" is the company's month of `at`, read from the movements' own days.
    const month = context.dayOf(at).slice(0, 7);
    // Every real day of the month sorts between its 1st and `-31`, whatever its length.
    const from = `${month}-01`;
    const to = `${month}-31`;
    const count = (sql: string, ...params: SqlValue[]): number =>
      (context.get<{ total: number }>(sql, ...params) as { total: number })
        .total;
    return {
      accounts: count(
        "SELECT COUNT(*) AS total FROM treasury_account WHERE deleted_at IS NULL"
      ),
      bankAccounts: count(
        "SELECT COUNT(*) AS total FROM treasury_account WHERE kind = 'bank' AND kind_detail IS NULL AND deleted_at IS NULL"
      ),
      cheques: count(
        "SELECT COUNT(*) AS total FROM treasury_cheque WHERE deleted_at IS NULL"
      ),
      movementsThisMonth: count(
        "SELECT COUNT(*) AS total FROM treasury_movement WHERE date >= ? AND date <= ? AND reversal_of IS NULL",
        from,
        to
      ),
      posReceiptsThisMonth: count(
        `SELECT COUNT(*) AS total FROM treasury_movement m JOIN treasury_account a ON a.id = m.account_id
         WHERE a.kind = 'pos' AND m.method = 'card' AND m.amount > 0 AND m.reversal_of IS NULL
           AND m.date >= ? AND m.date <= ?`,
        from,
        to
      ),
    };
  };

  const rebuildBalances = (
    accountIds?: readonly TreasuryAccountId[]
  ): BalanceCheck =>
    context.tx(() => {
      const only =
        accountIds === undefined
          ? ""
          : `WHERE a.id IN (${accountIds.map(() => "?").join(", ")})`;
      const rows = context.all<{
        id: TreasuryAccountId;
        currency: string;
        balance: number | null;
        balance_base: number | null;
        total: number | null;
        total_base: number | null;
      }>(
        `SELECT a.id, a.currency, b.balance, b.balance_base,
           (SELECT SUM(amount) FROM treasury_movement WHERE account_id = a.id) AS total,
           (SELECT SUM(amount_base) FROM treasury_movement WHERE account_id = a.id) AS total_base
         FROM treasury_account a LEFT JOIN treasury_balance b ON b.account_id = a.id ${only}
         ORDER BY a.created_at, a.id`,
        ...(accountIds ?? [])
      );
      const fixed: TreasuryAccountId[] = [];
      for (const row of rows) {
        const balance = row.total ?? 0;
        const balanceBase = row.total_base ?? 0;
        if (row.balance === balance && row.balance_base === balanceBase)
          continue;
        // An account without movements needs no row: its balance reads as 0.
        if (row.balance === null && balance === 0 && balanceBase === 0)
          continue;
        context.run(
          `INSERT INTO treasury_balance (account_id, currency, balance, balance_base)
           VALUES (?, ?, ?, ?)
           ON CONFLICT (account_id) DO UPDATE SET balance = excluded.balance,
             balance_base = excluded.balance_base`,
          row.id,
          row.currency,
          balance,
          balanceBase
        );
        fixed.push(row.id);
      }
      return { checked: rows.length, fixed };
    });

  const receiptData = (movementId: MovementId): ReceiptData => {
    const movement = context.movement(movementId);
    if (
      NUMBERED_KINDS[movement.kind] === undefined ||
      movement.number === null
    ) {
      fail("NO_RECEIPT");
    }
    return {
      kind: NUMBERED_KINDS[movement.kind] === "TH" ? "collection" : "payment",
      // A plain receipt or payment reads as it did before these fields.
      ...(movement.kind === "collection" || movement.kind === "payment"
        ? {}
        : { movementKind: movement.kind }),
      ...(movement.printedSeries === null
        ? {}
        : {
            printedSeries: movement.printedSeries,
            printedNo: movement.printedNo,
          }),
      number: movement.number as string,
      date: movement.date,
      amount: asKurus(Math.abs(movement.amount)),
      currency: movement.currency,
      rate: movement.rate,
      amountBase: asKurus(Math.abs(movement.amountBase)),
      method: movement.method,
      accountName: context.account(movement.accountId).name,
      partyName: movement.partyName,
      description: movement.description,
      documentRef: movement.documentRef,
      cheques: [],
      createdBy: movement.createdBy,
    };
  };

  const batchReceiptData = (batchId: BatchId): ReceiptData => {
    const batch =
      context.get<BatchRow>(
        "SELECT * FROM treasury_batch WHERE id = ? AND deleted_at IS NULL",
        batchId
      ) ?? fail("BATCH_NOT_FOUND");
    if (batch.kind !== "entry" && batch.kind !== "exit") fail("NO_RECEIPT");
    const cheques = context.all<ChequeRow>(
      `SELECT ${CHEQUE_COLUMNS} FROM treasury_cheque WHERE id IN (
         SELECT cheque_id FROM treasury_cheque_event WHERE batch_id = ?
       ) ORDER BY due_date, created_at, id`,
      batchId
    );
    const currencies = new Set(cheques.map((cheque) => cheque.currency));
    const single = currencies.size === 1 ? (cheques[0] as ChequeRow) : null;
    const amount = sum(cheques.map((cheque) => cheque.amount));
    const kinds = new Set(cheques.map((cheque) => cheque.kind));
    return {
      kind: batch.kind === "entry" ? "collection" : "payment",
      number: batch.number,
      date: batch.date,
      amount: single === null ? batch.total_base : amount,
      currency: single === null ? BASE_CURRENCY : single.currency,
      rate:
        single === null || single.currency === BASE_CURRENCY
          ? BASE_RATE
          : single.rate,
      amountBase: batch.total_base,
      method:
        kinds.size === 1 && kinds.has("promissory_note")
          ? "promissory_note"
          : "cheque",
      accountName: texts.batchKinds[batch.kind],
      partyName: batch.party_name,
      description: batch.note,
      documentRef: null,
      cheques: cheques.map((cheque) => ({
        kind: cheque.kind,
        serialNo: cheque.serial_no,
        bankName: cheque.bank_name,
        dueDate: cheque.due_date,
        amount: cheque.amount,
        currency: cheque.currency,
      })),
      createdBy: batch.created_by,
    };
  };

  const incomeExpense = (query: IncomeExpenseQuery): IncomeExpenseReport => {
    const fields: Record<string, string> = {};
    if (!isCalendarDate(query.from)) fields.from = texts.validation.invalidDate;
    if (!isCalendarDate(query.to) || query.to < query.from)
      fields.to = texts.validation.invalidDate;
    invalid(fields);
    const months: string[] = [];
    for (
      let month: string | null = `${query.from.slice(0, 7)}-01`;
      month !== null && month <= query.to;
      month = nextPeriod(month, "month")
    )
      months.push(month.slice(0, 7));
    // Only income and expense: money between own accounts, receipts and payments that settle
    // a party, deposits, down payments and a payout's gross earn and spend nothing. A movement
    // with a category counts unless it is internal.
    const internal: string[] = [];
    const pnl: string[] = [];
    for (const kind of context.kinds.values()) {
      if (kind.internal) internal.push(kind.id);
      if (kind.pnl ?? !kind.internal) pnl.push(kind.id);
    }
    // Neither list is ever empty: the module's own kinds hold both.
    const marks = (ids: readonly string[]): string =>
      ids.map(() => "?").join(", ");
    // A reversal counts the way its original went: a cancelled expense takes the expense down.
    const sums = context.all<{
      category_id: CategoryId | null;
      month: string;
      way: "income" | "expense";
      total: number;
    }>(
      `SELECT m.category_id, substr(m.date, 1, 7) AS month,
         CASE WHEN COALESCE(o.amount_base, m.amount_base) > 0 THEN 'income' ELSE 'expense' END AS way,
         SUM(m.amount_base) AS total
       FROM treasury_movement m LEFT JOIN treasury_movement o ON o.id = m.reversal_of
       WHERE m.date >= ? AND m.date <= ? AND m.amount_base <> 0
         AND (m.kind IN (${marks(pnl)})
           OR (m.category_id IS NOT NULL AND m.kind NOT IN (${marks(internal)})))
       GROUP BY m.category_id, month, way`,
      query.from,
      query.to,
      ...pnl,
      ...internal
    );
    const categories = categoryList();
    const index = new Map(months.map((month, at) => [month, at]));
    const blank = (): Kurus[] => months.map(() => ZERO);
    const lines = new Map<string, IncomeExpenseRow>();
    const lineOf = (
      categoryId: CategoryId | null,
      way: "income" | "expense"
    ): IncomeExpenseRow => {
      const key = categoryId ?? way;
      let line = lines.get(key);
      if (line === undefined) {
        const found = categories.find((each) => each.id === categoryId);
        line = {
          categoryId,
          name: found?.name ?? texts.uncategorized[way],
          kind: found?.kind ?? way,
          depth: found?.depth ?? 0,
          amounts: blank(),
          total: ZERO,
        };
        lines.set(key, line);
      }
      return line;
    };
    for (const row of sums) {
      const line = lineOf(row.category_id, row.way);
      const at = index.get(row.month) as number;
      // A category's own way counts up; money the other way (a refund) counts down.
      const signed = line.kind === "income" ? row.total : -row.total;
      line.amounts[at] = asKurus((line.amounts[at] as Kurus) + signed);
      line.total = asKurus(line.total + signed);
    }
    const order = (line: IncomeExpenseRow): number => {
      const at = categories.findIndex((each) => each.id === line.categoryId);
      return at === -1 ? categories.length : at;
    };
    const rows = [...lines.values()].sort(
      (a, b) =>
        (a.kind === b.kind ? 0 : a.kind === "income" ? -1 : 1) ||
        order(a) - order(b)
    );
    const column = (kind: "income" | "expense"): Kurus[] =>
      months.map((_, at) =>
        sum(
          rows
            .filter((row) => row.kind === kind)
            .map((row) => row.amounts[at] as Kurus)
        )
      );
    const income = column("income");
    const expense = column("expense");
    return {
      months,
      rows,
      income,
      expense,
      net: months.map((_, at) =>
        asKurus((income[at] as Kurus) - (expense[at] as Kurus))
      ),
      totalIncome: sum(income),
      totalExpense: sum(expense),
    };
  };

  const daySummary = (query: DaySummaryQuery): DaySummary => {
    if (!isCalendarDate(query.date))
      invalid({ date: texts.validation.invalidDate });
    const ids = query.accountIds ?? null;
    const only =
      ids === null
        ? ""
        : ` AND m.account_id IN (${ids.map(() => "?").join(", ")})`;
    const rows = context.all<{
      account_id: TreasuryAccountId;
      name: string;
      currency: string;
      method: PaymentMethod | null;
      total_in: number;
      total_out: number;
      in_base: number;
      out_base: number;
    }>(
      `SELECT m.account_id, a.name, a.currency, COALESCE(m.method_detail, m.method) AS method,
         SUM(CASE WHEN m.amount > 0 THEN m.amount ELSE 0 END) AS total_in,
         SUM(CASE WHEN m.amount < 0 THEN -m.amount ELSE 0 END) AS total_out,
         SUM(CASE WHEN m.amount_base > 0 THEN m.amount_base ELSE 0 END) AS in_base,
         SUM(CASE WHEN m.amount_base < 0 THEN -m.amount_base ELSE 0 END) AS out_base
       FROM treasury_movement m JOIN treasury_account a ON a.id = m.account_id
       WHERE m.date = ?${only}
       GROUP BY m.account_id, 4 ORDER BY a.name, m.account_id, ${methodRankSql("method")}`,
      query.date,
      ...(ids ?? [])
    );
    const byMethod = new Map<
      PaymentMethod | null,
      { method: PaymentMethod | null; inBase: Kurus; outBase: Kurus }
    >();
    for (const row of rows) {
      const line = byMethod.get(row.method) ?? {
        method: row.method,
        inBase: ZERO,
        outBase: ZERO,
      };
      line.inBase = asKurus(line.inBase + row.in_base);
      line.outBase = asKurus(line.outBase + row.out_base);
      byMethod.set(row.method, line);
    }
    return {
      date: query.date,
      rows: rows.map((row) => ({
        accountId: row.account_id,
        accountName: row.name,
        currency: row.currency,
        method: row.method,
        in: asKurus(row.total_in),
        out: asKurus(row.total_out),
      })),
      byMethod: [...byMethod.values()],
    };
  };

  return {
    statement,
    balances,
    cashFlow,
    usage,
    rebuildBalances,
    receiptData,
    batchReceiptData,
    incomeExpense,
    daySummary,
  };
};

export { createReports };
