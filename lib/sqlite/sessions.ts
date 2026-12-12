import { isCalendarDate } from "@handijitcom/data";
import { fillText } from "@handijitcom/app-kit";
import { asKurus } from "@handijitcom/decimal";
import type { Kurus } from "@handijitcom/decimal";
import type {
  CashSession,
  CloseSessionInput,
  FieldErrors,
  TreasuryAccountId,
  TreasuryApi,
  OpenSessionInput,
  PaymentMethod,
  SessionId,
  SessionQuery,
  SessionSummary,
} from "@handijitcom/domain-treasury";
import { countDifference, countTotal } from "@handijitcom/domain-treasury";

import type { Context } from "./context";
import { byKind as byKindOrder, byMethod as byMethodOrder } from "./order";
import type { SessionRow } from "./rows";
import { toSession } from "./rows";

const createSessions = (
  context: Context,
  transfer: TreasuryApi["transfer"]
): Pick<
  TreasuryApi,
  | "openSession"
  | "currentSession"
  | "sessionSummary"
  | "closeSession"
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

  const openSession = (input: OpenSessionInput): CashSession =>
    tx(() => {
      const account = cashAccount(input.accountId);
      if (!isCalendarDate(input.date))
        invalid({ date: texts.validation.invalidDate });
      if (context.openSessionId(account.id) !== null) {
        fail("SESSION_OPEN", { name: account.name });
      }
      const openingCount = input.openingCount ?? account.balance;
      if (!Number.isSafeInteger(openingCount) || openingCount < 0) {
        invalid({ openingCount: texts.validation.invalidCount });
      }
      if (openingCount !== account.balance) {
        // The till holds what was counted: the gap is written before the shift starts, so
        // the shift's expected cash begins at the count.
        context.insertMovement({
          accountId: account.id,
          kind: "count_difference",
          amount: asKurus(openingCount - account.balance),
          date: input.date,
          description: texts.screens.cashCount.openingCount,
          skipBalanceCheck: true,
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
      });
      const session = toSession(sessionRow(row.id as SessionId));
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
       FROM treasury_movement WHERE session_id = ?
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
    const session = toSession(sessionRow(sessionId));
    const { totalIn, totalOut, movementCount, byKind, byMethod } =
      totals(sessionId);
    // A closed shift's expected is what it was when it closed (the difference movement came
    // after the count).
    const expected =
      session.expected ?? asKurus(session.openingCount + totalIn - totalOut);
    return {
      session,
      account: context.account(session.accountId),
      expected,
      totalIn,
      totalOut,
      byMethod,
      byKind,
      movementCount,
    };
  };

  const closeSession = (input: CloseSessionInput): CashSession =>
    tx(() => {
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
      const { totalIn, totalOut } = totals(row.id);
      const expected = asKurus(row.opening_count + totalIn - totalOut);
      const difference = countDifference(expected, counted as Kurus);
      const note = input.note?.trim() ?? "";
      if (difference !== 0 && note === "") {
        const shown = context.money(difference, account.currency);
        fail(
          "NOTE_REQUIRED",
          { difference: shown },
          { note: fillText(texts.errors.NOTE_REQUIRED, { difference: shown }) }
        );
      }
      let differenceMovementId: CashSession["differenceMovementId"] = null;
      if (difference !== 0 && input.postDifference !== false) {
        differenceMovementId = context.insertMovement({
          accountId: account.id,
          kind: "count_difference",
          amount: difference,
          date: input.date,
          description: note,
          skipBalanceCheck: true,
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
      const handed = handover?.amount ?? (counted as Kurus);
      if (handover !== null && handed > 0) {
        // After the close: the transfer is the day's, not the shift's.
        const target = context.activeAccount(handover.accountId);
        if (target.currency !== account.currency)
          fail("CURRENCY_MISMATCH", {
            expected: account.currency,
            actual: target.currency,
          });
        const legs = transfer({
          fromAccountId: account.id,
          toAccountId: target.id,
          amount: handed,
          date: input.date,
          description:
            handover.description?.trim() || texts.screens.cashCount.handover,
        });
        const closed = sessionRow(row.id);
        stores.session.update(row.id, closed.version, {
          handover_account_id: target.id,
          handover_amount: handed,
          handover_group_id: (legs[0] as (typeof legs)[number]).groupId,
        });
      }
      const session = toSession(sessionRow(row.id));
      context.emit({ type: "treasury.session_closed", session });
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
    listSessions,
  };
};

export { createSessions };
