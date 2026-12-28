import { isCalendarDate, newId } from "@handijitcom/data";
import {
  asKurus,
  BASE_CURRENCY,
  BASE_RATE,
  mulDiv,
  ppmOf,
  rateFromAmounts,
  sum,
} from "@handijitcom/decimal";
import type { Kurus, Ppm, Rate6 } from "@handijitcom/decimal";
import type {
  PartyMovementInput,
  TreasuryAccountId,
  TreasuryApi,
  Movement,
  MovementId,
  MovementInput,
  PosPendingItem,
  PosSettlement,
  PosSettlementInput,
  ReverseInput,
  TransferInput,
} from "@handijitcom/domain-treasury";
import {
  NUMBERED_KINDS,
  validateMovementInput,
  validateTransferInput,
} from "@handijitcom/domain-treasury";
import { minorUnitOf } from "@handijitcom/tr-codes";

import { payoutDay } from "./days";
import type { Context } from "./context";
import { SOURCE } from "./context";
import type { PrintedNumber } from "./receipt-books";
import type { MovementRow } from "./rows";
import { MOVEMENT_COLUMNS, toMovement } from "./rows";
import {
  isCorrection,
  isPartlyRefunded,
  movementState,
  NOT_REVERSIBLE,
  undoDay,
} from "./undo";

/** The kinds that post to the party ledger, and how (data contract §7.2). */
const PARTY_POSTING = {
  collection: {
    side: "credit",
    kind: "collection",
    event: "treasury.collection_recorded",
  },
  payment: {
    side: "debit",
    kind: "payment",
    event: "treasury.payment_recorded",
  },
  down_payment: {
    side: "credit",
    kind: "collection",
    event: "treasury.collection_recorded",
  },
  refund: {
    side: "debit",
    kind: "payment",
    event: "treasury.payment_recorded",
  },
} as const;

/** %100 in hundredths of a percent. */
const PCT2_WHOLE = 10_000;

/** The VAT inside a gross amount at a rate: gross × rate ÷ (100 % + rate), rounded once. */
const vatInside = (gross: number, rate: number): Kurus =>
  asKurus(mulDiv(gross, rate, PCT2_WHOLE + rate));

const clean = (value: string | null | undefined): string | null =>
  value?.trim() || null;

/** What the movements take from the other parts of the service. */
type MovementHelpers = {
  assertMovementDimensions: (
    input: Pick<MovementInput, "categoryId" | "costCenterId" | "projectId">,
    amount: number,
    eitherWay: boolean
  ) => void;
  assertPrinted: (printed: PrintedNumber) => {
    printedSeries: string | null;
    printedNo: number | null;
  };
  /** A reversal needs its reason (`requireReversalReason`). */
  reasonRequired: boolean;
};

/** The API part, and the undoing the settlements and deposits share. */
type MovementsPart = {
  api: Pick<
    TreasuryApi,
    | "recordMovement"
    | "recordReceipt"
    | "recordPayment"
    | "transfer"
    | "reverseMovement"
    | "setStatementLine"
    | "getMovement"
    | "posPending"
    | "settlePos"
  >;
  reverseLegs: (
    legs: readonly Movement[],
    date: string,
    reason: string | null
  ) => Movement[];
  /** A movement with the other legs of its transfer. */
  legsOf: (original: Movement) => Movement[];
  reasonOf: (reason: string | null | undefined) => string | null;
};

const createMovements = (
  context: Context,
  helpers: MovementHelpers
): MovementsPart => {
  const { tx, texts, fail, invalid } = context;

  /** The reason of a reversal: required when the program says so (an iptal leaves a trace). */
  const reasonOf = (reason: string | null | undefined): string | null => {
    const cleaned = clean(reason);
    if (cleaned === null && helpers.reasonRequired)
      invalid({ reason: texts.validation.reasonRequired });
    return cleaned;
  };

  /**
   * Writes the counter-movement of each leg (and of its party posting) and links it: what a
   * reversal, a settlement's or a deposit's undoing write. The legs' checks are the caller's.
   */
  const reverseLegs = (
    legs: readonly Movement[],
    date: string,
    reason: string | null
  ): Movement[] =>
    legs.map((leg) => {
      if (leg.sessionId !== null) {
        const status = context.get<{ status: string }>(
          "SELECT status FROM treasury_session WHERE id = ?",
          leg.sessionId
        )?.status;
        if (status === "closed") fail("SESSION_CLOSED");
      }
      const partyMovementId = context.reverseParty(
        leg.partyMovementId,
        date,
        reason
      );
      const reversal = context.insertMovement({
        accountId: leg.accountId,
        kind: leg.kind,
        amount: asKurus(-leg.amount),
        amountBase: asKurus(-leg.amountBase),
        date,
        rate: leg.rate,
        rateDate: leg.rateDate,
        method: leg.method,
        partyAccountId: leg.partyAccountId,
        partyName: leg.partyName,
        partyMovementId,
        category: leg.category,
        documentRef: leg.number ?? leg.documentRef,
        description: reason ?? leg.description,
        groupId: leg.groupId,
        chequeId: leg.chequeId,
        reversalOf: leg.id,
        sourceType: leg.sourceType,
        sourceId: leg.sourceId,
        categoryId: leg.categoryId,
        costCenterId: leg.costCenterId,
        projectId: leg.projectId,
        vatRate: leg.vatRate,
        vatAmount: leg.vatAmount,
        documentRefType: leg.documentRefType,
        documentRefId: leg.documentRefId,
        skipBalanceCheck: true,
      });
      context.stores.movement.link(leg.id, "reversed_by", reversal.id);
      context.emit({
        type: "treasury.movement_reversed",
        original: context.movement(leg.id),
        reversal,
      });
      return reversal;
    });

  const recordMovement = (input: MovementInput): Movement =>
    tx(() => {
      const kind =
        context.kinds.get(input.kind) ??
        fail("UNKNOWN_KIND", { kind: input.kind });
      if (!kind.manual)
        fail("KIND_NOT_MANUAL", { kind: context.kindLabel(kind.id) });
      invalid(validateMovementInput(input, kind.sign === "any", texts));
      context.assertNotFuture(input.date);
      const posting = PARTY_POSTING[kind.id as keyof typeof PARTY_POSTING] as
        (typeof PARTY_POSTING)[keyof typeof PARTY_POSTING] | undefined;
      const partyAccountId = input.partyAccountId ?? null;
      if (partyAccountId !== null && posting === undefined)
        invalid({ partyAccountId: texts.validation.partyNotPosted });
      const account = context.activeAccount(input.accountId);
      const amount = asKurus(
        kind.sign === "out" ? -input.amount : input.amount
      );
      helpers.assertMovementDimensions(input, amount, kind.sign === "any");
      const vatRate = input.vatRate ?? null;
      const vatAmount =
        vatRate === null
          ? null
          : (input.vatAmount ?? vatInside(Math.abs(amount), vatRate));
      const printed = helpers.assertPrinted({
        series: input.printedSeries,
        no: input.printedNo,
        accept: input.acceptSequenceWarning,
      });
      const isCard = account.kind === "pos" && amount > 0;
      const method = input.method ?? (isCard ? "card" : null);
      const valueDate =
        input.valueDate ??
        (isCard && method === "card"
          ? payoutDay(input.date, account.settlementDays ?? 0)
          : null);
      const foreign = account.currency !== BASE_CURRENCY;
      const rate = context.rateFor(account.currency, input.rate);
      const rateDate = foreign ? (input.rateDate ?? null) : null;
      const amountBase = context.baseOf(amount, account.currency, rate);
      const id = newId<"treasury.movement">();
      const prefix = NUMBERED_KINDS[kind.id];
      const number =
        prefix === undefined ? null : context.nextNumber(prefix, input.date);
      const documentRef = clean(input.documentRef);
      const description = clean(input.description);
      let partyName = clean(input.partyName);
      let partyMovementId: Movement["partyMovementId"] = null;
      if (partyAccountId !== null && posting !== undefined) {
        // Posted before the line is written: the ledger names this movement as its source.
        const posted = context.postToParty({
          partyAccountId,
          partyRate: input.partyRate,
          partyRateDate: input.partyRateDate,
          rateField: "partyRate",
          side: posting.side,
          kind: posting.kind,
          amount: asKurus(Math.abs(amount)),
          currency: account.currency,
          rate,
          rateDate,
          amountBase: asKurus(Math.abs(amountBase)),
          date: input.date,
          sourceType: SOURCE.movement,
          sourceId: id,
          // Receipts and payments are numbered: the ledger shows the makbuz number.
          reference: number as string,
          description,
          ...(kind.id === "collection"
            ? { acceptOverDebt: input.accept ?? [] }
            : {}),
        });
        partyMovementId = posted.movement.id;
        partyName = posted.account.name;
      }
      const movement = context.insertMovement({
        id,
        number,
        accountId: account.id,
        kind: kind.id,
        amount,
        amountBase,
        date: input.date,
        valueDate,
        rate,
        rateDate,
        method,
        partyAccountId,
        partyName,
        partyMovementId,
        category: clean(input.category),
        documentRef,
        description,
        sourceType: input.sourceType ?? null,
        sourceId: input.sourceId ?? null,
        categoryId: input.categoryId ?? null,
        costCenterId: input.costCenterId ?? null,
        projectId: input.projectId ?? null,
        vatRate,
        vatAmount,
        documentRefType: input.documentRefType ?? null,
        documentRefId: input.documentRefId ?? null,
        statementLineId: input.statementLineId ?? null,
        accept: input.accept,
        ...printed,
      });
      context.emit(
        posting === undefined
          ? { type: "treasury.movement_recorded", movement }
          : { type: posting.event, movement }
      );
      return movement;
    });

  /** A leg's rate from the common lira value, or the refusal of an amount too small for one. */
  const derivedRate = (
    amountBase: Kurus,
    amount: Kurus,
    currency: string,
    field: string
  ): Rate6 => {
    try {
      return rateFromAmounts(amountBase, amount, {
        minorDigits: minorUnitOf(currency),
      });
    } catch {
      return fail(
        "INVALID_INPUT",
        {},
        { [field]: texts.validation.invalidRate }
      );
    }
  };

  const transfer = (input: TransferInput): Movement[] =>
    tx(() => {
      invalid(validateTransferInput(input, texts));
      context.assertNotFuture(input.date);
      if (input.fromAccountId === input.toAccountId) fail("SAME_ACCOUNT");
      const from = context.activeAccount(input.fromAccountId);
      const to = context.activeAccount(input.toAccountId);
      const same = from.currency === to.currency;
      if (!same && input.toAmount === undefined) {
        invalid({ toAmount: texts.validation.required });
      }
      const sent = input.amount;
      const received = same ? sent : (input.toAmount as Kurus);
      // Both legs carry the same lira value (data contract §4.1): a lira leg's own amount,
      // else the value at the rate given; the other leg's rate follows from it.
      let base: Kurus;
      let fromRate: Rate6;
      let toRate: Rate6;
      if (from.currency === BASE_CURRENCY) {
        base = sent;
        fromRate = BASE_RATE;
        toRate =
          to.currency === BASE_CURRENCY
            ? BASE_RATE
            : (input.toRate ??
              derivedRate(base, received, to.currency, "toAmount"));
      } else if (to.currency === BASE_CURRENCY) {
        base = received;
        toRate = BASE_RATE;
        fromRate =
          input.fromRate ?? derivedRate(base, sent, from.currency, "amount");
      } else if (same) {
        fromRate = toRate = context.rateFor(
          from.currency,
          input.fromRate ?? input.toRate,
          "fromRate"
        );
        base = context.baseOf(sent, from.currency, fromRate);
      } else if (input.fromRate !== undefined) {
        fromRate = input.fromRate;
        base = context.baseOf(sent, from.currency, fromRate);
        toRate =
          input.toRate ?? derivedRate(base, received, to.currency, "toAmount");
      } else {
        toRate = context.rateFor(to.currency, input.toRate, "toRate");
        base = context.baseOf(received, to.currency, toRate);
        fromRate = derivedRate(base, sent, from.currency, "amount");
      }
      const groupId = newId();
      const description = clean(input.description);
      const rateDate = input.rateDate ?? null;
      const out = context.insertMovement({
        accountId: from.id,
        kind: "transfer",
        amount: asKurus(-sent),
        amountBase: asKurus(-base),
        date: input.date,
        rate: fromRate,
        rateDate,
        groupId,
        description,
        accept: input.accept,
      });
      const incoming = context.insertMovement({
        accountId: to.id,
        kind: "transfer",
        amount: received,
        amountBase: base,
        date: input.date,
        rate: toRate,
        rateDate,
        groupId,
        description,
        skipBalanceCheck: true,
      });
      const movements = [out, incoming];
      context.emit({ type: "treasury.transfer_recorded", movements });
      return movements;
    });

  const legsOf = (original: Movement): Movement[] =>
    original.groupId === null
      ? [original]
      : context
          .all<MovementRow>(
            `SELECT ${MOVEMENT_COLUMNS} FROM treasury_movement WHERE group_id = ?
             ORDER BY created_at, id`,
            original.groupId
          )
          .map(toMovement);

  const reverseMovement = (
    id: MovementId,
    input: ReverseInput = {}
  ): Movement[] =>
    tx(() => {
      const original = context.movement(id);
      if (
        original.reversedBy !== null ||
        movementState(context, id).takenBackBy !== null
      )
        fail("ALREADY_REVERSED");
      if (isCorrection(original)) fail("TAKE_BACK_FINAL");
      if (
        original.reversalOf !== null ||
        original.chequeId !== null ||
        original.settlementId !== null ||
        isPartlyRefunded(context, original.id) ||
        NOT_REVERSIBLE.has(original.kind)
      ) {
        fail("NOT_REVERSIBLE");
      }
      const date = input.date ?? undoDay(context, original);
      if (!isCalendarDate(date) || date < original.date) {
        invalid({ date: texts.validation.invalidDate });
      }
      return reverseLegs(legsOf(original), date, reasonOf(input.reason));
    });

  const setStatementLine = (id: MovementId, lineId: string | null): Movement =>
    tx(() => {
      const movement = context.movement(id);
      if (movement.reversedBy !== null || movement.reversalOf !== null)
        fail("ALREADY_REVERSED");
      if (movement.statementLineId === lineId) return movement;
      if (movement.statementLineId !== null && lineId !== null)
        fail("STATEMENT_LINE_SET");
      context.stores.movement.link(id, "statement_line_id", lineId);
      return context.movement(id);
    });

  const pendingRows = (posAccountId: TreasuryAccountId): MovementRow[] =>
    context.all<MovementRow>(
      `SELECT ${MOVEMENT_COLUMNS} FROM treasury_movement
       WHERE account_id = ? AND method = 'card' AND settlement_id IS NULL AND amount > 0
         AND reversed_by IS NULL AND reversal_of IS NULL
       ORDER BY COALESCE(value_date, date), created_at, id`,
      posAccountId
    );

  const posAccount = (id: TreasuryAccountId) => {
    const account = context.account(id);
    if (account.kind !== "pos") fail("NOT_POS_ACCOUNT");
    return account;
  };

  const commissionOf = (gross: Kurus, ppm: Ppm | null): Kurus =>
    ppmOf(gross, ppm ?? (0 as Ppm));

  const posPending = (posAccountId: TreasuryAccountId): PosPendingItem[] => {
    const account = posAccount(posAccountId);
    return pendingRows(posAccountId).map((row) => ({
      movementId: row.id,
      date: row.date,
      valueDate: row.value_date,
      amount: row.amount,
      expectedCommission: commissionOf(row.amount, account.commissionPpm),
      description: row.description,
    }));
  };

  const settlePos = (input: PosSettlementInput): PosSettlement =>
    tx(() => {
      const pos = posAccount(input.posAccountId);
      if (!isCalendarDate(input.date))
        invalid({ date: texts.validation.invalidDate });
      const bankId = input.bankAccountId ?? pos.settlementAccountId;
      if (bankId === null)
        invalid({ bankAccountId: texts.validation.required });
      const bank = context.activeAccount(bankId as TreasuryAccountId);
      if (bank.kind !== "bank") {
        fail("ACCOUNT_KIND_NOT_ALLOWED", { kinds: texts.accountKinds.bank });
      }
      if (bank.currency !== pos.currency) {
        fail("CURRENCY_MISMATCH", {
          expected: pos.currency,
          actual: bank.currency,
        });
      }
      const pending = new Map(pendingRows(pos.id).map((row) => [row.id, row]));
      const ids = [...new Set(input.movementIds)];
      if (ids.length === 0) invalid({ movementIds: texts.validation.required });
      const rows = ids.map((id) => pending.get(id) ?? fail("NOT_PENDING"));
      const gross = sum(rows.map((row) => row.amount));
      const grossBase = sum(rows.map((row) => row.amount_base));
      const commission =
        input.commission ?? commissionOf(gross, pos.commissionPpm);
      if (
        !Number.isSafeInteger(commission) ||
        commission < 0 ||
        commission > gross
      ) {
        invalid({ commission: texts.validation.amountPositive });
      }
      const net = asKurus(gross - commission);
      // The settlement's split keeps the receipts' lira value whole: rounded once.
      const commissionBase = asKurus(mulDiv(grossBase, commission, gross));
      const netBase = asKurus(grossBase - commissionBase);
      const rate =
        pos.currency === BASE_CURRENCY
          ? BASE_RATE
          : rateFromAmounts(grossBase, gross, {
              minorDigits: minorUnitOf(pos.currency),
            });
      const settlementId = newId();
      const description = clean(input.description);
      const leg = (
        accountId: TreasuryAccountId,
        kind: string,
        amount: number,
        amountBase: number
      ): Movement =>
        context.insertMovement({
          accountId,
          kind,
          amount: asKurus(amount),
          amountBase: asKurus(amountBase),
          date: input.date,
          rate,
          groupId: settlementId,
          description,
          accept: input.accept,
        });
      const written: Movement[] = [];
      if (net > 0) {
        written.push(
          leg(pos.id, "pos_settlement", -net, -netBase),
          leg(bank.id, "pos_settlement", net, netBase)
        );
      }
      if (commission > 0) {
        written.push(leg(pos.id, "commission", -commission, -commissionBase));
      }
      for (const id of ids) {
        context.stores.movement.link(id, "settlement_id", settlementId);
      }
      context.emit({
        type: "treasury.pos_settled",
        settlementId,
        movements: written,
      });
      return { settlementId, gross, commission, net, movementIds: ids };
    });

  const api: MovementsPart["api"] = {
    recordMovement,
    recordReceipt: (input: PartyMovementInput): Movement =>
      recordMovement({ ...input, kind: "collection" }),
    recordPayment: (input: PartyMovementInput): Movement =>
      recordMovement({ ...input, kind: "payment" }),
    transfer,
    reverseMovement,
    setStatementLine,
    getMovement: (id) => context.movement(id),
    posPending,
    settlePos,
  };
  return { api, reverseLegs, legsOf, reasonOf };
};

export { createMovements };
export type { MovementHelpers, MovementsPart };
