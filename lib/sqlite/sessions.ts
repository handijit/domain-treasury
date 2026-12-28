import { isCalendarDate } from "@handijitcom/data";
import { fillText } from "@handijitcom/app-kit";
import { asKurus } from "@handijitcom/decimal";
import type { Kurus, Rate6 } from "@handijitcom/decimal";
import type {
  Account,
  CashSession,
  CloseSessionInput,
  FieldErrors,
  TreasuryAccountId,
  TreasuryApi,
  OpenSessionInput,
  PaymentMethod,
  ReopenSessionInput,
  SessionId,
  SessionQuery,
  SessionSummary,
} from "@handijitcom/domain-treasury";
import {
  countDifference,
  countedMovementSql,
  countTotal,
} from "@handijitcom/domain-treasury";
import type { Context } from "./context";
import { byKind as byKindOrder, byMethod as byMethodOrder } from "./order";
import type { MovementsPart } from "./movements";
import type { MovementRow, SessionRow } from "./rows";
import { MOVEMENT_COLUMNS, toMovement, toSession } from "./rows";

type Rate = { rate: Rate6; rateDate: string | null };

/** A closed day's own columns, back to those of an open one. */
const REOPENED = {
  closed_at: null,
  closing_date: null,
  expected: null,
  counted: null,
  difference: null,
  breakdown: [],
  comparisons: [],
  note: null,
  difference_movement_id: null,
  closed_by: null,
  handover_account_id: null,
  handover_amount: null,
  handover_group_id: null,
  removed: 0,
  closed_totals: null,
} as const;

const createSessions = (
  context: Context,
  {
    transfer,
    reverseLegs,
  }: Pick<TreasuryApi, "transfer"> & Pick<MovementsPart, "reverseLegs">
): Pick<
  TreasuryApi,
  | "openSession"
  | "currentSession"
  | "sessionSummary"
  | "closeSession"
  | "closeSessions"
  | "reopenSession"
  | "listSessions"
> => {
  const { tx, texts, fail, invalid, stores } = context;

  const sessionRow = (id: SessionId): SessionRow =>
    context.get<SessionRow>(
      "SELECT * FROM treasury_session WHERE id = ? AND deleted_at IS NULL",
      id
    ) ?? fail("SESSION_NOT_FOUND");

  const cashAccount = (id: TreasuryAccountId) => {
    const account = context.activeAccount(id);
    if (account.kind !== "cash") fail("NOT_CASH_ACCOUNT");
    return account;
  };

  /**
   * The rate a foreign till's difference and handover are valued at: the one given, else its
   * last movement's (a dollar or gold till is counted without anyone typing a rate).
   */
  const rateOf = (
    account: Account,
    input: Pick<CloseSessionInput, "rate" | "rateDate">
  ): Rate | undefined => {
    if (input.rate !== undefined)
      return { rate: input.rate, rateDate: input.rateDate ?? null };
    return context.get<Rate>(
      `SELECT rate, rate_date AS rateDate FROM treasury_movement WHERE account_id = ?
       ORDER BY date DESC, created_at DESC, id DESC LIMIT 1`,
      account.id
    );
  };

  const openSession = (input: OpenSessionInput): CashSession =>
    tx(() => {
      const account = cashAccount(input.accountId);
      if (!isCalendarDate(input.date))
        invalid({ date: texts.validation.invalidDate });
      if (context.openSessionId(account.id) !== null) {
        fail("SESSION_OPEN", { name: account.name });
      }
      context.assertNotFuture(input.date);
      // Money cannot be counted below zero: a till that owes starts at nothing, less what it owes.
      const isOwing = input.openingCount === undefined && account.balance < 0;
      const openingCount = isOwing
        ? asKurus(0)
        : (input.openingCount ?? account.balance);
      if (!Number.isSafeInteger(openingCount) || openingCount < 0) {
        invalid({ openingCount: texts.validation.invalidCount });
      }
      const note = input.note?.trim() ?? "";
      const isDifferent = !isOwing && openingCount !== account.balance;
      if (isDifferent && note === "") {
        const values = {
          balance: context.money(account.balance, account.currency),
          count: context.money(openingCount, account.currency),
        };
        fail("OPENING_NOTE_REQUIRED", values, {
          note: fillText(texts.errors.OPENING_NOTE_REQUIRED, values),
        });
      }
      if (isDifferent) {
        // The till holds what was counted: the gap is written before the shift starts, so
        // the shift's expected cash begins at the count.
        context.insertMovement({
          accountId: account.id,
          kind: "count_difference",
          amount: asKurus(openingCount - account.balance),
          date: input.date,
          description: note,
          skipBalanceCheck: true,
          ...rateOf(account, input),
        });
      }
      const row = stores.session.insert({
        account_id: account.id,
        status: "open",
        opened_at: context.now(),
        opening_date: input.date,
        opening_count: openingCount,
        opened_by: context.user(),
        breakdown: [],
        comparisons: [],
        removed: 0,
        removed_before: isOwing ? -account.balance : 0,
      });
      const session = toSession(sessionRow(row.id as SessionId));
      if (isDifferent)
        context.data.journal.event({
          type: "treasury.opening_difference",
          table: "treasury_session",
          rowId: session.id,
          data: { balance: account.balance, openingCount },
          reason: note,
        });
      context.emit({ type: "treasury.session_opened", session });
      return session;
    });

  const currentSession = (accountId: TreasuryAccountId): CashSession | null => {
    const id = context.openSessionId(accountId);
    return id === null ? null : toSession(sessionRow(id));
  };

  const totals = (sessionId: SessionId) => {
    const rows = context.all<{
      kind: string;
      method: PaymentMethod | null;
      total_in: Kurus;
      total_out: Kurus;
      count: number;
    }>(
      `SELECT kind, COALESCE(method_detail, method) AS method,
         SUM(CASE WHEN amount > 0 THEN amount ELSE 0 END) AS total_in,
         SUM(CASE WHEN amount < 0 THEN -amount ELSE 0 END) AS total_out,
         COUNT(*) AS count
       FROM treasury_movement m WHERE session_id = ? AND ${countedMovementSql("m", "session")}
       GROUP BY kind, COALESCE(method_detail, method) ORDER BY kind, 2`,
      sessionId
    );
    const byKind = new Map<string, { kind: string; in: Kurus; out: Kurus }>();
    const byMethod = new Map<
      PaymentMethod | null,
      { method: PaymentMethod | null; in: Kurus; out: Kurus }
    >();
    let totalIn = asKurus(0);
    let totalOut = asKurus(0);
    let movementCount = 0;
    const add = (a: Kurus, b: Kurus): Kurus => asKurus(a + b);
    for (const row of rows) {
      totalIn = add(totalIn, row.total_in);
      totalOut = add(totalOut, row.total_out);
      movementCount += row.count;
      const kind = byKind.get(row.kind) ?? {
        kind: row.kind,
        in: asKurus(0),
        out: asKurus(0),
      };
      kind.in = add(kind.in, row.total_in);
      kind.out = add(kind.out, row.total_out);
      byKind.set(row.kind, kind);
      const method = byMethod.get(row.method) ?? {
        method: row.method,
        in: asKurus(0),
        out: asKurus(0),
      };
      method.in = add(method.in, row.total_in);
      method.out = add(method.out, row.total_out);
      byMethod.set(row.method, method);
    }
    return {
      totalIn,
      totalOut,
      movementCount,
      byKind: [...byKind.values()].sort((a, b) =>
        byKindOrder([...context.kinds.keys()])(a.kind, b.kind)
      ),
      byMethod: [...byMethod.values()].sort((a, b) =>
        byMethodOrder(a.method, b.method)
      ),
    };
  };

  const sessionSummary = (sessionId: SessionId): SessionSummary => {
    const row = sessionRow(sessionId);
    const session = toSession(row);
    const { totalIn, totalOut, movementCount, byKind, byMethod } =
      totals(sessionId);
    // A closed shift's expected is what it was when it closed (the difference movement came
    // after the count).
    const expected =
      session.expected ??
      asKurus(session.openingCount + totalIn - totalOut - row.removed_before);
    return {
      session,
      account: context.account(session.accountId),
      expected,
      totalIn,
      totalOut,
      byMethod,
      byKind,
      movementCount,
      ...(row.removed === 0 ? {} : { removed: row.removed }),
      ...(row.removed_before === 0
        ? {}
        : { removedBefore: row.removed_before }),
      ...(row.closed_totals === null
        ? {}
        : {
            asClosed: JSON.parse(row.closed_totals) as NonNullable<
              SessionSummary["asClosed"]
            >,
          }),
    };
  };

  /** What a close has counted, for its handover. */
  type Counted = {
    id: SessionId;
    account: Account;
    counted: Kurus;
    input: CloseSessionInput;
  };

  /** Checks and writes the count and its difference: the day is closed after it. */
  const closeCount = (input: CloseSessionInput): Counted => {
    const row = sessionRow(input.sessionId);
    if (row.status !== "open") fail("SESSION_NOT_OPEN");
    const account = context.account(row.account_id);
    const fields: FieldErrors = {};
    if (!isCalendarDate(input.date) || input.date < row.opening_date) {
      fields.date = texts.validation.invalidDate;
    }
    const breakdown = (input.breakdown ?? []).filter(
      (line) => line.count !== 0
    );
    if (
      breakdown.some(
        (line) =>
          !Number.isSafeInteger(line.count) ||
          line.count < 0 ||
          !Number.isSafeInteger(line.value) ||
          line.value <= 0
      )
    ) {
      fields.breakdown = texts.validation.invalidCount;
    }
    const counted =
      input.breakdown !== undefined ? countTotal(breakdown) : input.counted;
    if (
      fields.breakdown === undefined &&
      (counted === undefined || !Number.isSafeInteger(counted) || counted < 0)
    ) {
      fields.counted = texts.validation.invalidCount;
    }
    const handover = input.handover ?? null;
    if (handover !== null) {
      const handed = handover.amount ?? counted;
      if (
        handover.amount !== undefined &&
        (!Number.isSafeInteger(handover.amount) || handover.amount <= 0)
      )
        fields["handover.amount"] = texts.validation.amountPositive;
      else if (
        typeof handed === "number" &&
        typeof counted === "number" &&
        handed > counted
      )
        fields["handover.amount"] = texts.validation.handoverTooLarge;
      if (handover.accountId === account.id) fail("SAME_ACCOUNT");
    }
    invalid(fields);
    context.assertNotFuture(input.date);
    const { totalIn, totalOut } = totals(row.id);
    const expected = asKurus(
      row.opening_count + totalIn - totalOut - row.removed_before
    );
    if (input.expected !== undefined && input.expected !== expected)
      fail("SESSION_CHANGED", {
        expected: context.money(expected, account.currency),
      });
    const difference = countDifference(expected, counted as Kurus);
    const note = input.note?.trim() ?? "";
    if (difference !== 0 && note === "") {
      const shown = context.money(
        asKurus(Math.abs(difference)),
        account.currency
      );
      fail(
        "NOTE_REQUIRED",
        { difference: shown },
        { note: fillText(texts.errors.NOTE_REQUIRED, { difference: shown }) }
      );
    }
    const large = context.ask.largeDifference;
    if (
      large !== undefined &&
      Math.abs(difference) >= large &&
      input.accept?.includes("large_difference") !== true
    )
      fail(
        "LARGE_DIFFERENCE",
        {
          difference: context.money(
            asKurus(Math.abs(difference)),
            account.currency
          ),
        },
        {},
        {
          accept: "large_difference",
          field: "counted",
          accountId: account.id,
          difference,
        }
      );
    let differenceMovementId: CashSession["differenceMovementId"] = null;
    if (difference !== 0 && input.postDifference !== false) {
      differenceMovementId = context.insertMovement({
        accountId: account.id,
        kind: "count_difference",
        amount: difference,
        date: input.date,
        description: note,
        skipBalanceCheck: true,
        ...rateOf(account, input),
      }).id;
    }
    stores.session.update(row.id, row.version, {
      status: "closed",
      closed_at: context.now(),
      closing_date: input.date,
      expected,
      counted: counted as Kurus,
      difference,
      breakdown,
      comparisons: input.comparisons ?? [],
      note: note === "" ? null : note,
      difference_movement_id: differenceMovementId,
      closed_by: context.user(),
    });
    return { id: row.id, account, counted: counted as Kurus, input };
  };

  /** Hands the counted cash over, when asked, and tells the host the day is closed. */
  const handOver = ({ id, account, counted, input }: Counted): CashSession => {
    const handover = input.handover ?? null;
    const handed = handover?.amount ?? counted;
    if (handover !== null && handed > 0) {
      // After the close: the transfer is the day's, not the shift's.
      const target = context.activeAccount(handover.accountId);
      if (target.currency !== account.currency)
        fail("CURRENCY_MISMATCH", {
          expected: account.currency,
          actual: target.currency,
        });
      // Money in the till came with a movement, so there is always a last rate.
      const used = rateOf(account, input) as Rate;
      const legs = transfer({
        fromRate: used.rate,
        rateDate: used.rateDate,
        fromAccountId: account.id,
        toAccountId: target.id,
        amount: handed,
        date: input.date,
        description:
          handover.description?.trim() || texts.screens.cashClose.handover,
        ...(input.accept === undefined ? {} : { accept: input.accept }),
      });
      stores.session.update(id, sessionRow(id).version, {
        handover_account_id: target.id,
        handover_amount: handed,
        handover_group_id: (legs[0] as (typeof legs)[number]).groupId,
      });
    }
    const session = toSession(sessionRow(id));
    context.emit({ type: "treasury.session_closed", session });
    return session;
  };

  const closeSessions = (inputs: readonly CloseSessionInput[]): CashSession[] =>
    tx(() => inputs.map(closeCount).map(handOver));

  const closeSession = (input: CloseSessionInput): CashSession =>
    tx(() => handOver(closeCount(input)));

  const reopenSession = (
    id: SessionId,
    input: ReopenSessionInput = {}
  ): CashSession =>
    tx(() => {
      const row = sessionRow(id);
      if (row.status !== "closed") fail("SESSION_NOT_CLOSED");
      const last = context.get<{ id: SessionId }>(
        `SELECT id FROM treasury_session WHERE account_id = ? AND status = 'closed'
           AND deleted_at IS NULL ORDER BY closed_at DESC, id DESC LIMIT 1`,
        row.account_id
      ) as { id: SessionId };
      if (last.id !== id) fail("SESSION_NOT_LAST");
      const reason = input.reason?.trim() || texts.screens.cashClose.reopened;
      const handed =
        row.handover_group_id === null
          ? []
          : context
              .all<MovementRow>(
                `SELECT ${MOVEMENT_COLUMNS} FROM treasury_movement
                 WHERE group_id = ? AND reversed_by IS NULL AND reversal_of IS NULL
                 ORDER BY created_at, id`,
                row.handover_group_id
              )
              .map(toMovement);
      if (
        handed.some(
          (leg) =>
            leg.sessionId !== null &&
            sessionRow(leg.sessionId).status === "closed"
        )
      )
        fail("HANDOVER_COUNTED");
      const later = context.openSessionId(row.account_id);
      // Two days of one till are never open at once: the later one goes first.
      if (later !== null)
        stores.session.remove(later, sessionRow(later).version);
      stores.session.update(id, row.version, { ...REOPENED, status: "open" });
      // What was written since the count is this day's now.
      for (const line of context.all<{ id: string; session: string | null }>(
        `SELECT id, session_id AS session FROM treasury_movement WHERE account_id = ?1
           AND (session_id = ?2 OR (session_id IS NULL AND created_at >= ?3)) ORDER BY created_at, id`,
        row.account_id,
        later,
        row.closed_at as string
      )) {
        context.run(
          `UPDATE treasury_movement SET session_id = ?, version = version + 1, updated_at = ?
           WHERE id = ?`,
          id,
          context.now(),
          line.id
        );
        context.data.journal.append({
          table: "treasury_movement",
          rowId: line.id,
          op: "update",
          version: null,
          changes: { session_id: [line.session, id] },
          reason,
        });
      }
      const difference =
        row.difference_movement_id === null
          ? []
          : [context.movement(row.difference_movement_id)];
      const today = context.today();
      const day = [row.closing_date as string, today].sort()[1] as string;
      reverseLegs([...handed, ...difference], day, reason);
      // The day goes on from what the till holds, whatever a removal took out of it since.
      const { totalIn, totalOut } = totals(id);
      const { balance } = context.account(row.account_id);
      stores.session.update(id, sessionRow(id).version, {
        removed_before: row.opening_count + totalIn - totalOut - balance,
      });
      const session = toSession(sessionRow(id));
      context.emit({ type: "treasury.session_reopened", session });
      return session;
    });

  const listSessions = ({ accountId, offset, limit }: SessionQuery = {}) => {
    const filter =
      accountId == null
        ? "WHERE deleted_at IS NULL"
        : "WHERE deleted_at IS NULL AND account_id = ?";
    const params = accountId == null ? [] : [accountId];
    return {
      rows: context
        .all<SessionRow>(
          `SELECT * FROM treasury_session ${filter} ORDER BY opened_at DESC, id DESC LIMIT ? OFFSET ?`,
          ...params,
          Math.min(Math.max(limit ?? 50, 1), 500),
          Math.max(offset ?? 0, 0)
        )
        .map(toSession),
      total: (
        context.get<{ total: number }>(
          `SELECT COUNT(*) AS total FROM treasury_session ${filter}`,
          ...params
        ) as { total: number }
      ).total,
    };
  };

  return {
    openSession,
    currentSession,
    sessionSummary,
    closeSession,
    closeSessions,
    reopenSession,
    listSessions,
  };
};

export { createSessions };
