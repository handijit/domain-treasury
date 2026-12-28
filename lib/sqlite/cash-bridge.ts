import { isId, newId } from "@handijitcom/data";
import type {
  CashBridge,
  CashEntry,
  CashRecord,
} from "@handijitcom/domain-party";
import type {
  TreasuryAccountId,
  TreasuryApi,
  MovementId,
  PaymentMethod,
} from "@handijitcom/domain-treasury";
import { NUMBERED_KINDS, PAYMENT_METHODS } from "@handijitcom/domain-treasury";

import type { Context } from "./context";
import { SOURCE } from "./context";
import type { MovementRow } from "./rows";
import { MOVEMENT_COLUMNS } from "./rows";

/**
 * The payment method a ledger entry names: one of `PAYMENT_METHODS` (`cash`, `wire_transfer` …)
 * or its name in the texts ("Nakit", "Havale"), in any case; anything else is none.
 */
const methodOf = (
  name: string,
  labels: Readonly<Record<PaymentMethod, string>>
): PaymentMethod | null => {
  const key = name.trim().toLocaleLowerCase("tr");
  return (
    PAYMENT_METHODS.find(
      (method) =>
        method === key || labels[method].toLocaleLowerCase("tr") === key
    ) ?? null
  );
};

/**
 * The cash side of `@handijitcom/domain-party`'s collections and payments (data contract §7.2,
 * `CashBridge`, owned by `domain-party` and implemented here). `record` writes a receipt or a
 * payment on the cash account in its own currency and rate, and posts the ledger movement
 * itself through `LedgerService.post` (source `treasury.movement`), with the cash side's lira value,
 * so the line keeps its `party_movement_id`; the ledger then finds that movement as its own.
 * `reverse` takes the line back, and its ledger movement with it.
 */
const createCashBridge = (
  context: Context,
  service: Pick<TreasuryApi, "reverseMovement">
): CashBridge => {
  const { fail } = context;

  const record = (
    entry: CashEntry & { readonly accept?: readonly string[] }
  ): CashRecord =>
    context.tx(() => {
      context.assertNotFuture(entry.date);
      if (!isId(entry.cashAccountId)) fail("ACCOUNT_NOT_FOUND");
      const account = context.activeAccount(
        entry.cashAccountId as TreasuryAccountId
      );
      // The cash side in its own currency: what the host gave, else the account's amount.
      const cash = entry.cash ?? {
        amount: entry.amount,
        currency: entry.currency,
        rate: entry.rate,
        rateDate: entry.rateDate,
      };
      if (cash.currency !== account.currency) {
        fail("CURRENCY_MISMATCH", {
          expected: cash.currency,
          actual: account.currency,
        });
      }
      const rate = context.rateFor(account.currency, cash.rate);
      const amountBase = context.baseOf(cash.amount, account.currency, rate);
      const kind = entry.direction === "in" ? "collection" : "payment";
      const id = newId<"treasury.movement">();
      const number = context.nextNumber(
        NUMBERED_KINDS[kind] as string,
        entry.date
      );
      const posted = context.postToParty({
        partyAccountId: entry.accountId,
        partyRate: entry.rate,
        partyRateDate: entry.rateDate,
        rateField: "rate",
        side: entry.direction === "in" ? "credit" : "debit",
        kind: entry.direction === "in" ? "collection" : "payment",
        amount: cash.amount,
        accountAmount: entry.amount,
        currency: account.currency,
        rate,
        rateDate: cash.rateDate ?? null,
        amountBase,
        date: entry.date,
        sourceType: SOURCE.movement,
        sourceId: id,
        reference: entry.reference === "" ? number : entry.reference,
        description: entry.description === "" ? null : entry.description,
        ...(kind === "collection"
          ? { acceptOverDebt: entry.accept ?? [] }
          : {}),
      });
      const signed = entry.direction === "in" ? cash.amount : -cash.amount;
      const movement = context.insertMovement({
        id,
        number,
        accountId: account.id,
        kind,
        amount: signed as typeof cash.amount,
        amountBase: (entry.direction === "in"
          ? amountBase
          : -amountBase) as typeof amountBase,
        date: entry.date,
        rate,
        rateDate: cash.rateDate ?? null,
        method: methodOf(entry.method, context.texts.methods),
        partyAccountId: entry.accountId,
        partyName: posted.account.name,
        partyMovementId: posted.movement.id,
        documentRef: entry.reference === "" ? null : entry.reference,
        description: entry.description === "" ? null : entry.description,
        accept: entry.accept,
      });
      context.emit({
        type:
          entry.direction === "in"
            ? "treasury.collection_recorded"
            : "treasury.payment_recorded",
        movement,
      });
      return { sourceType: SOURCE.movement, sourceId: movement.id };
    });

  const reverse: NonNullable<CashBridge["reverse"]> = (request) => {
    if (request.sourceType !== SOURCE.movement) return;
    const line =
      context.get<Pick<MovementRow, "id" | "reversed_by">>(
        `SELECT ${MOVEMENT_COLUMNS} FROM treasury_movement WHERE id = ?`,
        request.sourceId
      ) ?? fail("MOVEMENT_NOT_FOUND");
    if (line.reversed_by !== null) return;
    service.reverseMovement(line.id as MovementId, {
      date: request.date,
      reason: request.reason,
    });
  };

  return { record, reverse };
};

export { createCashBridge };
