import { isCalendarDate } from "@handijitcom/data";
import { asKurus } from "@handijitcom/decimal";
import type {
  AccountKind,
  Movement,
  MovementId,
  PaymentMethod,
  TakeBackInput,
  TreasuryAccountId,
  TreasuryApi,
} from "@handijitcom/domain-treasury";
import { NUMBERED_KINDS } from "@handijitcom/domain-treasury";

import type { Context } from "./context";
import { SOURCE } from "./context";
import { isCorrection, movementState, undoDay, undoOf } from "./undo";

/** How money leaves an account of each kind when it is not the receipt's own. */
const METHOD_OF: Partial<Record<AccountKind, PaymentMethod>> = {
  cash: "cash",
  bank: "wire_transfer",
  pos: "card",
};

/** The bank a card receipt was paid out to; none when the commission took all of it. */
const payoutBank = (
  context: Context,
  original: Movement
): TreasuryAccountId | null =>
  original.settlementId === null
    ? null
    : (context.get<{ account_id: TreasuryAccountId }>(
        `SELECT account_id FROM treasury_movement
         WHERE group_id = ? AND kind = 'pos_settlement' AND amount > 0`,
        original.settlementId
      )?.account_id ?? null);

/** What `takeBack` takes from the other parts of the service. */
type TakeBackHelpers = Pick<TreasuryApi, "reverseMovement" | "openSession"> & {
  legsOf: (original: Movement) => Movement[];
  reasonOf: (reason: string | null | undefined) => string | null;
};

/**
 * Opens a till that works with cash days and is closed now: money that moved while it was
 * closed would show again as a difference at its next count.
 */
const createTillOpener =
  (context: Context, openSession: TreasuryApi["openSession"]) =>
  (accountId: TreasuryAccountId): void => {
    if (context.openSessionId(accountId) !== null) return;
    const hasDays = context.get(
      "SELECT 1 FROM treasury_session WHERE account_id = ? AND deleted_at IS NULL LIMIT 1",
      accountId
    );
    if (hasDays !== undefined)
      openSession({ accountId, date: context.today() });
  };

const createTakeBack = (
  context: Context,
  { reverseMovement, openSession, legsOf, reasonOf }: TakeBackHelpers
): Pick<TreasuryApi, "takeBack"> => {
  const { tx, texts, fail, invalid } = context;

  const openTill = createTillOpener(context, openSession);

  const takeBack = (id: MovementId, input: TakeBackInput = {}): Movement[] =>
    tx(() => {
      const original = context.movement(id);
      const state = movementState(context, id);
      const accountId = input.accountId ?? original.accountId;
      const isElsewhere = accountId !== original.accountId;
      const undo = undoOf(context, original, state, isElsewhere);
      if (undo === null) {
        if (original.reversedBy !== null || state.takenBackBy !== null)
          fail("ALREADY_REVERSED");
        if (isCorrection(original)) fail("TAKE_BACK_FINAL");
        fail(state.isDayClosed ? "SESSION_CLOSED" : "NOT_REVERSIBLE");
      }
      const date = input.date ?? undoDay(context, original);
      if (!isCalendarDate(date) || date < original.date)
        invalid({ date: texts.validation.invalidDate });
      const reason = reasonOf(input.reason);
      if (undo === "reversal") {
        for (const leg of legsOf(original)) openTill(leg.accountId);
        return reverseMovement(id, { date, reason });
      }
      const target = context.activeAccount(
        isElsewhere ? accountId : (payoutBank(context, original) ?? accountId)
      );
      if (target.currency !== original.currency)
        fail("CURRENCY_MISMATCH", {
          expected: original.currency,
          actual: target.currency,
        });
      openTill(target.id);
      const kind = undo === "refund" ? "refund" : "adjustment";
      const prefix = NUMBERED_KINDS[kind];
      const movement = context.insertMovement({
        number: prefix === undefined ? null : context.nextNumber(prefix, date),
        accountId: target.id,
        kind,
        amount: asKurus(-original.amount),
        amountBase: asKurus(-original.amountBase),
        date,
        rate: original.rate,
        rateDate: original.rateDate,
        method: isElsewhere
          ? (METHOD_OF[target.kind] ?? original.method)
          : original.method,
        partyAccountId: original.partyAccountId,
        partyName: original.partyName,
        // The receipt's own posting is reversed, so what it paid is open again: a new debit
        // beside it would leave the debt paid and the account owing without a document.
        partyMovementId: context.reverseParty(
          original.partyMovementId,
          date,
          reason
        ),
        category: original.category,
        documentRef: original.number ?? original.documentRef,
        description: reason ?? original.description,
        sourceType: original.sourceType,
        sourceId: original.sourceId,
        categoryId: original.categoryId,
        costCenterId: original.costCenterId,
        projectId: original.projectId,
        vatRate: original.vatRate,
        vatAmount: original.vatAmount,
        documentRefType: SOURCE.movement,
        documentRefId: original.id,
        skipBalanceCheck: true,
      });
      context.emit({
        type: "treasury.movement_taken_back",
        original,
        movement,
      });
      return [movement];
    });

  return { takeBack };
};

export { createTakeBack, createTillOpener, METHOD_OF, payoutBank };
