import { asKurus } from "@handijitcom/decimal";
import type {
  Movement,
  MovementId,
  TreasuryAccountId,
} from "@handijitcom/domain-treasury";

import type { Context } from "./context";
import { SOURCE } from "./context";
import { movementState } from "./undo";

/** Writes the line that takes a movement's money back, and answers it. */
type MoneyBack = (
  id: MovementId,
  date: string,
  reason: string | null
) => Movement;

/**
 * Money a cheque's step or a deposit wrote, taken back: its counter-line, or an adjustment of the
 * day it is taken back on once its own day is closed. A till that works with days is opened first.
 */
const createMoneyBack =
  (
    context: Context,
    {
      openTill,
      reverseLegs,
    }: {
      readonly openTill: (accountId: TreasuryAccountId) => void;
      readonly reverseLegs: (
        legs: readonly Movement[],
        date: string,
        reason: string | null
      ) => Movement[];
    }
  ): MoneyBack =>
  (id, date, reason) => {
    const line = context.movement(id);
    openTill(line.accountId);
    if (!movementState(context, id).isDayClosed)
      return reverseLegs([line], date, reason)[0] as Movement;
    return context.insertMovement({
      accountId: line.accountId,
      kind: "adjustment",
      amount: asKurus(-line.amount),
      amountBase: asKurus(-line.amountBase),
      date,
      rate: line.rate,
      rateDate: line.rateDate,
      method: line.method,
      partyAccountId: line.partyAccountId,
      partyName: line.partyName,
      partyMovementId: context.reverseParty(line.partyMovementId, date, reason),
      documentRef: line.number ?? line.documentRef,
      description: reason ?? line.description,
      chequeId: line.chequeId,
      sourceType: line.sourceType,
      sourceId: line.sourceId,
      documentRefType: SOURCE.movement,
      documentRefId: line.id,
      skipBalanceCheck: true,
    });
  };

export { createMoneyBack };
export type { MoneyBack };
