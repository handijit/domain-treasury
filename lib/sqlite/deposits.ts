import { isCalendarDate, newId } from "@handijitcom/data";
import type { SqlValue } from "@handijitcom/data/sqlite";
import { asKurus, BASE_CURRENCY, mulDiv } from "@handijitcom/decimal";
import type { Kurus, Rate6 } from "@handijitcom/decimal";
import type { Movement as PartyMovement } from "@handijitcom/domain-party";
import type {
  PartyAccountId,
  PartyMovementId,
  Deposit,
  DepositDetail,
  DepositEvent,
  DepositEventId,
  DepositId,
  DepositInput,
  DepositOffsetInput,
  DepositQuery,
  DepositRefundInput,
  FieldErrors,
  TreasuryAccountId,
  TreasuryApi,
  Movement,
  MovementId,
  ReverseInput,
} from "@handijitcom/domain-treasury";
import {
  NUMBERED_KINDS,
  PAYMENT_METHODS,
  validateDepositInput,
} from "@handijitcom/domain-treasury";

import type { Context } from "./context";
import { SOURCE } from "./context";
import type { PrintedNumber } from "./receipt-books";

// Deposits and guarantees taken (depozito, teminat; membership engine G7, catalog §2.3): the
// receipt, refunds and offsets (mahsup, which move no money), each a step of the deposit's
// history and each taken back by a later step.

type DepositRow = {
  id: DepositId;
  version: number;
  kind: Deposit["kind"];
  account_id: TreasuryAccountId;
  party_account_id: PartyAccountId | null;
  party_name: string | null;
  date: string;
  amount: Kurus;
  currency: string;
  rate: Rate6;
  rate_date: string | null;
  amount_base: Kurus;
  refunded_amount: Kurus;
  offset_amount: Kurus;
  status: Deposit["status"];
  source_type: string | null;
  source_id: string | null;
  movement_id: MovementId;
  note: string | null;
  created_at: string;
  updated_at: string;
};

type DepositEventRow = {
  id: DepositEventId;
  deposit_id: DepositId;
  kind: DepositEvent["kind"];
  date: string;
  amount: Kurus;
  movement_id: MovementId | null;
  reference: string | null;
  note: string | null;
  reverses: DepositEventId | null;
  created_at: string;
  created_by: string | null;
};

const toDeposit = (row: DepositRow): Deposit => ({
  id: row.id,
  version: row.version,
  kind: row.kind,
  accountId: row.account_id,
  partyAccountId: row.party_account_id,
  partyName: row.party_name,
  date: row.date,
  amount: row.amount,
  currency: row.currency,
  rate: row.rate,
  rateDate: row.rate_date,
  amountBase: row.amount_base,
  refunded: row.refunded_amount,
  offset: row.offset_amount,
  remaining: asKurus(row.amount - row.refunded_amount - row.offset_amount),
  status: row.status,
  sourceType: row.source_type,
  sourceId: row.source_id,
  movementId: row.movement_id,
  note: row.note,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const toEvent = (row: DepositEventRow): DepositEvent => ({
  id: row.id,
  depositId: row.deposit_id,
  kind: row.kind,
  date: row.date,
  amount: row.amount,
  movementId: row.movement_id,
  reference: row.reference,
  note: row.note,
  reverses: row.reverses,
  createdAt: row.created_at,
  createdBy: row.created_by,
});

/** What each step's undoing is, and what it gives back to the deposit. */
const UNDO = {
  received: "cancelled",
  refund: "refund_cancelled",
  offset: "offset_cancelled",
} as const;

const clean = (value: string | null | undefined): string | null =>
  value?.trim() || null;

type DepositHelpers = {
  assertPrinted: (printed: PrintedNumber) => {
    printedSeries: string | null;
    printedNo: number | null;
  };
  reverseLegs: (
    legs: readonly Movement[],
    date: string,
    reason: string | null
  ) => Movement[];
  reasonOf: (reason: string | null | undefined) => string | null;
};

const createDeposits = (
  context: Context,
  helpers: DepositHelpers
): Pick<
  TreasuryApi,
  | "receiveDeposit"
  | "refundDeposit"
  | "offsetDeposit"
  | "reverseDepositEvent"
  | "getDeposit"
  | "listDeposits"
> => {
  const { tx, texts, fail, invalid, stores } = context;

  const depositRow = (id: DepositId): DepositRow =>
    context.get<DepositRow>(
      "SELECT * FROM treasury_deposit WHERE id = ? AND deleted_at IS NULL",
      id
    ) ?? fail("DEPOSIT_NOT_FOUND");

  const getDeposit = (id: DepositId): DepositDetail => ({
    deposit: toDeposit(depositRow(id)),
    events: context
      .all<DepositEventRow>(
        "SELECT * FROM treasury_deposit_event WHERE deposit_id = ? ORDER BY created_at, id",
        id
      )
      .map(toEvent),
  });

  const listDeposits = (query: DepositQuery = {}): Deposit[] => {
    const where = ["deleted_at IS NULL"];
    const params: SqlValue[] = [];
    const filter = (column: string, value: SqlValue | undefined): void => {
      if (value == null) return;
      where.push(`${column} = ?`);
      params.push(value);
    };
    filter("kind", query.kind);
    filter("status", query.status);
    filter("party_account_id", query.partyAccountId);
    filter("source_type", query.sourceType);
    filter("source_id", query.sourceId);
    return context
      .all<DepositRow>(
        `SELECT * FROM treasury_deposit WHERE ${where.join(" AND ")} ORDER BY date DESC, created_at DESC, id`,
        ...params
      )
      .map(toDeposit);
  };

  /** The deposit's history step and the event that tells the host, in the transaction. */
  const step = (
    deposit: DepositRow,
    values: {
      id?: DepositEventId;
      kind: DepositEvent["kind"];
      date: string;
      amount: Kurus;
      movement?: Movement | null;
      reference?: string | null;
      note?: string | null;
      reverses?: DepositEventId | null;
    }
  ): DepositDetail => {
    const row = stores.depositEvent.insert({
      ...(values.id === undefined ? {} : { id: values.id }),
      deposit_id: deposit.id,
      kind: values.kind,
      date: values.date,
      amount: values.amount,
      movement_id: values.movement?.id ?? null,
      reference: values.reference ?? null,
      note: values.note ?? null,
      reverses: values.reverses ?? null,
      created_by: context.user(),
    });
    const detail = getDeposit(deposit.id);
    context.emit({
      type: "treasury.deposit_event",
      deposit: detail.deposit,
      event: toEvent(row as unknown as DepositEventRow),
      movement: values.movement ?? null,
    });
    return detail;
  };

  /** The deposit's live posting on the party, when it is posted as a kind of its own. */
  const heldPosting = (deposit: DepositRow) => {
    if (context.depositPartyKind === null || deposit.party_account_id === null)
      return null;
    // A deposit on a party always has its posting; one taken before the option is a collection.
    const posted = context
      .ledger()
      .get(
        context.movement(deposit.movement_id).partyMovementId as PartyMovementId
      ) as PartyMovement;
    return posted.kind === context.depositPartyKind ? posted : null;
  };

  /** Matches a debit with what the deposit's credit still has open on the party. */
  const closeAgainstDeposit = (
    deposit: DepositRow,
    debitId: PartyMovementId
  ): void => {
    const held = heldPosting(deposit);
    if (held === null || held.openAmount === 0) return;
    context.ledger().allocate(debitId, held.id);
  };

  /**
   * An offset on the party (mahsup): the held part leaves the deposit's kind (a debit matched
   * with the deposit's credit) and comes back as a `collection` the host allocates, so the
   * balance stays and the money set off now pays. Its amounts are the deposit's own, at the
   * deposit's rates, taken cumulatively so the parts add up to the posting.
   */
  const postOffset = (
    deposit: DepositRow,
    eventId: DepositEventId,
    amount: Kurus,
    date: string,
    reference: string | null,
    note: string | null
  ): void => {
    const held = heldPosting(deposit);
    if (held === null) return;
    const before = deposit.refunded_amount + deposit.offset_amount;
    const share = (total: number): Kurus =>
      asKurus(
        mulDiv(total, before + amount, deposit.amount) -
          mulDiv(total, before, deposit.amount)
      );
    const legs = {
      partyAccountId: deposit.party_account_id as PartyAccountId,
      partyRate: held.rate,
      partyRateDate: held.rateDate,
      rateField: "partyRate",
      amount,
      accountAmount: share(held.amount),
      currency: deposit.currency,
      rate: deposit.rate,
      rateDate: deposit.rate_date,
      amountBase: share(held.amountBase),
      date,
      sourceId: eventId,
      reference:
        reference ?? (context.movement(deposit.movement_id).number as string),
      description: note,
    };
    const out = context.postToParty({
      ...legs,
      side: "debit",
      kind: context.depositPartyKind as string,
      sourceType: SOURCE.depositEvent,
    }).movement;
    context.ledger().allocate(out.id, held.id);
    context.postToParty({
      ...legs,
      side: "credit",
      kind: "collection",
      sourceType: SOURCE.depositOffset,
    });
  };

  /** Takes an offset's party postings back (the collection first, with its allocations). */
  const reverseOffset = (
    eventId: DepositEventId,
    date: string,
    reason: string | null
  ): void => {
    if (context.depositPartyKind === null) return;
    for (const sourceType of [SOURCE.depositOffset, SOURCE.depositEvent]) {
      const posted = context.ledger().findBySource(sourceType, eventId);
      if (posted !== null) context.reverseParty(posted.id, date, reason);
    }
  };

  const receiveDeposit = (input: DepositInput): DepositDetail =>
    tx(() => {
      invalid(validateDepositInput(input, texts));
      const account = context.activeAccount(input.accountId);
      const printed = helpers.assertPrinted({
        series: input.printedSeries,
        no: input.printedNo,
        accept: input.acceptSequenceWarning,
      });
      const foreign = account.currency !== BASE_CURRENCY;
      const rate = context.rateFor(account.currency, input.rate);
      const rateDate = foreign ? (input.rateDate ?? null) : null;
      const amountBase = context.baseOf(input.amount, account.currency, rate);
      const depositId = newId<"treasury.deposit">();
      const movementId = newId<"treasury.movement">();
      const number = context.nextNumber(
        NUMBERED_KINDS[input.kind] as string,
        input.date
      );
      const note = clean(input.note);
      const partyAccountId = input.partyAccountId ?? null;
      let partyName = clean(input.partyName);
      let partyMovementId: Movement["partyMovementId"] = null;
      if (partyAccountId !== null) {
        const posted = context.postToParty({
          partyAccountId,
          partyRate: input.partyRate,
          rateField: "partyRate",
          side: "credit",
          // Held, not paid: a kind of its own keeps it out of the allocation (G7).
          kind: context.depositPartyKind ?? "collection",
          amount: input.amount,
          currency: account.currency,
          rate,
          rateDate,
          amountBase,
          date: input.date,
          sourceType: SOURCE.movement,
          sourceId: movementId,
          reference: number,
          description: note,
        });
        partyMovementId = posted.movement.id;
        partyName = posted.account.name;
      }
      const movement = context.insertMovement({
        id: movementId,
        number,
        accountId: account.id,
        kind: input.kind,
        amount: input.amount,
        amountBase,
        date: input.date,
        rate,
        rateDate,
        method: input.method ?? null,
        partyAccountId,
        partyName,
        partyMovementId,
        description: note,
        sourceType: SOURCE.deposit,
        sourceId: depositId,
        ...printed,
      });
      stores.deposit.insert({
        id: depositId,
        kind: input.kind,
        account_id: account.id,
        party_account_id: partyAccountId,
        party_name: partyName,
        date: input.date,
        amount: input.amount,
        currency: account.currency,
        rate,
        rate_date: rateDate,
        amount_base: amountBase,
        refunded_amount: 0,
        offset_amount: 0,
        status: "open",
        source_type: input.sourceType ?? null,
        source_id: input.sourceId ?? null,
        movement_id: movement.id,
        note,
      });
      return step(depositRow(depositId), {
        kind: "received",
        date: input.date,
        amount: input.amount,
        movement,
        note,
      });
    });

  /** The part of a deposit still held, checked against what a refund or offset takes. */
  const portionOf = (
    deposit: DepositRow,
    amount: Kurus | undefined,
    date: string,
    fields: FieldErrors
  ): Kurus => {
    if (deposit.status !== "open") fail("DEPOSIT_CLOSED");
    const remaining = asKurus(
      deposit.amount - deposit.refunded_amount - deposit.offset_amount
    );
    if (!isCalendarDate(date) || date < deposit.date)
      fields.date = texts.validation.invalidDate;
    if (amount !== undefined && (!Number.isSafeInteger(amount) || amount <= 0))
      fields.amount = texts.validation.amountPositive;
    invalid(fields);
    const taken = amount ?? remaining;
    if (taken > remaining)
      fail("DEPOSIT_EXCEEDED", {
        remaining: context.money(remaining, deposit.currency),
      });
    return taken;
  };

  /** Writes the deposit's totals and its status after a step. */
  const settle = (
    deposit: DepositRow,
    refunded: number,
    offset: number,
    status?: Deposit["status"]
  ): DepositRow => {
    stores.deposit.update(deposit.id, deposit.version, {
      refunded_amount: refunded,
      offset_amount: offset,
      status:
        status ?? (refunded + offset === deposit.amount ? "closed" : "open"),
    });
    return depositRow(deposit.id);
  };

  const refundDeposit = (
    id: DepositId,
    input: DepositRefundInput
  ): DepositDetail =>
    tx(() => {
      const deposit = depositRow(id);
      const fields: FieldErrors = {};
      if (input.method != null && !PAYMENT_METHODS.includes(input.method))
        fields.method = texts.validation.required;
      const amount = portionOf(deposit, input.amount, input.date, fields);
      const account = context.activeAccount(
        input.accountId ?? deposit.account_id
      );
      if (account.currency !== deposit.currency)
        fail("CURRENCY_MISMATCH", {
          expected: deposit.currency,
          actual: account.currency,
        });
      const foreign = account.currency !== BASE_CURRENCY;
      const rate = context.rateFor(account.currency, input.rate);
      const rateDate = foreign ? (input.rateDate ?? null) : null;
      const amountBase = context.baseOf(amount, account.currency, rate);
      const kind = `${deposit.kind}_refund`;
      const movementId = newId<"treasury.movement">();
      const number = context.nextNumber(
        NUMBERED_KINDS[kind] as string,
        input.date
      );
      const note = clean(input.note);
      let partyMovementId: Movement["partyMovementId"] = null;
      if (deposit.party_account_id !== null) {
        partyMovementId = context.postToParty({
          partyAccountId: deposit.party_account_id,
          partyRate: input.partyRate,
          rateField: "partyRate",
          side: "debit",
          kind: "payment",
          amount,
          currency: account.currency,
          rate,
          rateDate,
          amountBase,
          date: input.date,
          sourceType: SOURCE.movement,
          sourceId: movementId,
          reference: number,
          description: note,
        }).movement.id;
        // The refund pays the deposit back: it closes the deposit's credit, nothing else.
        closeAgainstDeposit(deposit, partyMovementId);
      }
      const movement = context.insertMovement({
        id: movementId,
        number,
        accountId: account.id,
        kind,
        amount: asKurus(-amount),
        amountBase: asKurus(-amountBase),
        date: input.date,
        rate,
        rateDate,
        method: input.method ?? null,
        partyAccountId: deposit.party_account_id,
        partyName: deposit.party_name,
        partyMovementId,
        description: note,
        sourceType: SOURCE.deposit,
        sourceId: deposit.id,
      });
      const after = settle(
        deposit,
        deposit.refunded_amount + amount,
        deposit.offset_amount
      );
      return step(after, {
        kind: "refund",
        date: input.date,
        amount,
        movement,
        note,
      });
    });

  const offsetDeposit = (
    id: DepositId,
    input: DepositOffsetInput
  ): DepositDetail =>
    tx(() => {
      const deposit = depositRow(id);
      const fields: FieldErrors = {};
      const note = clean(input.note);
      if (note === null) fields.note = texts.validation.required;
      const amount = portionOf(deposit, input.amount, input.date, fields);
      const eventId = newId<"treasury.deposit_event">();
      const reference = clean(input.reference);
      postOffset(deposit, eventId, amount, input.date, reference, note);
      const after = settle(
        deposit,
        deposit.refunded_amount,
        deposit.offset_amount + amount
      );
      return step(after, {
        id: eventId,
        kind: "offset",
        date: input.date,
        amount,
        reference,
        note,
      });
    });

  const reverseDepositEvent = (
    eventId: DepositEventId,
    input: ReverseInput = {}
  ): DepositDetail =>
    tx(() => {
      const event =
        context.get<DepositEventRow>(
          "SELECT * FROM treasury_deposit_event WHERE id = ? AND deleted_at IS NULL",
          eventId
        ) ?? fail("DEPOSIT_EVENT_NOT_FOUND");
      const undo =
        (UNDO[event.kind as keyof typeof UNDO] as
          (typeof UNDO)[keyof typeof UNDO] | undefined) ??
        fail("DEPOSIT_EVENT_NOT_REVERSIBLE");
      const deposit = depositRow(event.deposit_id);
      if (
        context.get(
          "SELECT 1 FROM treasury_deposit_event WHERE reverses = ? AND deleted_at IS NULL",
          event.id
        ) !== undefined ||
        (undo === "cancelled" &&
          deposit.refunded_amount + deposit.offset_amount > 0)
      )
        fail("DEPOSIT_EVENT_NOT_REVERSIBLE");
      const date = input.date ?? context.today();
      if (!isCalendarDate(date) || date < event.date)
        invalid({ date: texts.validation.invalidDate });
      const reason = helpers.reasonOf(input.reason);
      if (undo === "offset_cancelled") reverseOffset(event.id, date, reason);
      const reversal =
        event.movement_id === null
          ? null
          : (helpers.reverseLegs(
              [context.movement(event.movement_id)],
              date,
              reason
            )[0] as Movement);
      const after =
        undo === "cancelled"
          ? settle(deposit, 0, 0, "cancelled")
          : settle(
              deposit,
              deposit.refunded_amount -
                (undo === "refund_cancelled" ? event.amount : 0),
              deposit.offset_amount -
                (undo === "offset_cancelled" ? event.amount : 0)
            );
      return step(after, {
        kind: undo,
        date,
        amount: event.amount,
        movement: reversal,
        note: reason,
        reverses: event.id,
      });
    });

  return {
    receiveDeposit,
    refundDeposit,
    offsetDeposit,
    reverseDepositEvent,
    getDeposit,
    listDeposits,
  };
};

export { createDeposits };
