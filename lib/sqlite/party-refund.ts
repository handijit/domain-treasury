import { fillText } from "@handijitcom/app-kit";
import { asKurus, BASE_CURRENCY } from "@handijitcom/decimal";
import type {
  Movement,
  PartyMovementId,
  RefundPartyInput,
  TreasuryAccountId,
  TreasuryApi,
} from "@handijitcom/domain-treasury";

import type { Context } from "./context";
import type { MovementRow } from "./rows";
import { MOVEMENT_COLUMNS, toMovement } from "./rows";
import { METHOD_OF, payoutBank } from "./take-back";
import { REFUND_OF, refundedOf, TAKEN_BACK_SQL } from "./undo";

/** What `refundParty` takes from the other parts of the service. */
type RefundHelpers = Pick<TreasuryApi, "recordMovement" | "takeBack"> & {
  openTill: (accountId: TreasuryAccountId) => void;
};

/** A part of the money given back: the account it leaves and the receipt it came in by. */
type Part = {
  accountId: TreasuryAccountId;
  amount: number;
  receipt: Movement | null;
};

/**
 * Money given back to a party without its debt coming back: a cancelled job was paid for, a
 * customer is owed. Each receipt is given back at most once, in one part or several.
 */
const createPartyRefund = (
  context: Context,
  { recordMovement, takeBack, openTill }: RefundHelpers
): Pick<TreasuryApi, "refundParty"> => {
  const { tx, texts, fail, invalid } = context;

  /** The party's receipts that stand, in its currency, the newest first. */
  const receiptsOf = (partyAccountId: string, currency: string): Movement[] =>
    context
      .all<MovementRow>(
        `SELECT ${MOVEMENT_COLUMNS} FROM treasury_movement m
         WHERE party_account_id = ? AND currency = ? AND kind IN ('collection', 'down_payment')
           AND amount > 0 AND reversed_by IS NULL AND cheque_id IS NULL
           AND ${TAKEN_BACK_SQL} IS NULL
         ORDER BY date DESC, created_at DESC, id DESC`,
        partyAccountId,
        currency
      )
      .map(toMovement);

  const refundParty = (input: RefundPartyInput): Movement[] =>
    tx(() => {
      const party = context.partyAccount(input.partyAccountId);
      if (!Number.isSafeInteger(input.amount) || input.amount <= 0)
        invalid({ amount: texts.validation.amountPositive });
      const ledger = context.ledger();
      const refundable = Math.max(0, -ledger.balance(party.id).balance);
      if (input.amount > refundable) {
        const values = {
          refundable: context.money(refundable, party.currency),
        };
        fail(
          "REFUND_TOO_MUCH",
          values,
          { amount: fillText(texts.errors.REFUND_TOO_MUCH, values) },
          { refundable }
        );
      }
      const chosen = input.accountId ?? null;
      const parts: Part[] = [];
      let left: number = input.amount;
      if (chosen === null) {
        const receipts = receiptsOf(party.id, party.currency);
        for (const receipt of receipts) {
          const amount = Math.min(
            left,
            receipt.amount - refundedOf(context, receipt.id)
          );
          if (amount <= 0) continue;
          parts.push({
            accountId: payoutBank(context, receipt) ?? receipt.accountId,
            amount,
            receipt,
          });
          left -= amount;
        }
      }
      if (left > 0) {
        // Owed for something no receipt says (a return, an opening credit).
        const accountId = chosen ?? parts[0]?.accountId;
        if (accountId === undefined)
          return fail(
            "INVALID_INPUT",
            {},
            { accountId: texts.validation.required }
          );
        parts.push({ accountId, amount: left, receipt: null });
      }
      const date = input.date ?? context.today();
      const description = input.description ?? null;
      return parts.flatMap(({ accountId, amount, receipt }) => {
        const account = context.account(accountId);
        // A card receipt the bank has not paid out yet is cancelled on the device.
        if (account.kind === "pos" && receipt?.amount === amount)
          return takeBack(receipt.id, {
            ...(date < receipt.date ? {} : { date }),
            reason: description,
          });
        openTill(accountId);
        const isSameAccount = receipt?.accountId === accountId;
        const movement = recordMovement({
          accountId,
          kind: "refund",
          amount: asKurus(amount),
          date,
          method: isSameAccount
            ? receipt.method
            : (METHOD_OF[account.kind] ?? null),
          partyAccountId: party.id,
          description,
          sourceType: input.sourceType ?? null,
          sourceId: input.sourceId ?? null,
          ...(receipt === null
            ? {}
            : { documentRefType: REFUND_OF, documentRefId: receipt.id }),
          ...(input.accept === undefined ? {} : { accept: input.accept }),
          ...(receipt === null || account.currency === BASE_CURRENCY
            ? {}
            : { rate: receipt.rate }),
        });
        // What was given back closes what was owed, so neither stands open beside the other.
        ledger.autoAllocate(party.id, {
          movementId: movement.partyMovementId as PartyMovementId,
        });
        return [movement];
      });
    });

  return { refundParty };
};

export { createPartyRefund };
