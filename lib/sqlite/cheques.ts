import {
  isCalendarDate,
  newId,
  searchWords,
  uniqueKey,
} from "@handijitcom/data";
import type { SqlValue } from "@handijitcom/data/sqlite";
import type { Movement as PartyMovement } from "@handijitcom/domain-party";
import { asKurus, BASE_CURRENCY, sum } from "@handijitcom/decimal";
import type { Kurus, Rate6 } from "@handijitcom/decimal";
import type {
  Batch,
  BatchId,
  BatchKind,
  PartyAccountId,
  PartyEffect,
  PartyMovementId,
  Cheque,
  ChequeDetail,
  ChequeEntryInput,
  ChequeEvent,
  ChequeEventId,
  ChequeId,
  ChequeInput,
  ChequePage,
  ChequeQuery,
  ChequeRisk,
  ChequeTransition,
  ChequeTransitionInput,
  ChequeTransitionResult,
  Endorsement,
  EndorsementInput,
  FieldErrors,
  TreasuryAccountId,
  TreasuryApi,
  Movement,
  MovementId,
  ReverseInput,
} from "@handijitcom/domain-treasury";
import {
  CHEQUE_DIRECTIONS,
  ENTRY_STATUS,
  findTransition,
  nextStatuses,
  OPEN_RECEIVED,
  validateChequeInput,
} from "@handijitcom/domain-treasury";
import { BATCH_PREFIX } from "@handijitcom/domain-treasury";

import type { Context } from "./context";
import { SOURCE } from "./context";
import { averageDueDate } from "./days";
import type {
  BatchRow,
  ChequeEventRow,
  ChequeRow,
  EndorsementRow,
} from "./rows";
import {
  CHEQUE_COLUMNS,
  toBatch,
  toCheque,
  toChequeEvent,
  toEndorsement,
} from "./rows";
import { movementState } from "./undo";

const clean = (value: string | null | undefined): string | null => {
  const trimmed = value?.trim() ?? "";
  return trimmed === "" ? null : trimmed;
};

const DEFAULT_LIMIT = 200;
const MAX_LIMIT = 1000;

/** The party ledger's kind of a cheque's posting. */
const PARTY_KIND = { cheque: "cheque", promissory_note: "note" } as const;

/** A cheque's serial, unique per direction among live cheques: kind, folded serial and bank. */
const serialKeyOf = (item: {
  kind: string;
  serialNo: string;
  bankName?: string | null;
}): string =>
  `${item.kind}|${uniqueKey(item.serialNo)}|${uniqueKey(item.bankName ?? "")}`;

/** What the steps' taking back shares with the movements'. */
type ChequeHelpers = {
  reverseLegs: (
    legs: readonly Movement[],
    date: string,
    reason: string | null
  ) => Movement[];
  reasonOf: (reason: string | null | undefined) => string | null;
  openTill: (accountId: TreasuryAccountId) => void;
};

const createCheques = (
  context: Context,
  { openTill, reasonOf, reverseLegs }: ChequeHelpers
): Pick<
  TreasuryApi,
  | "enterCheques"
  | "transitionCheques"
  | "takeBackChequeStep"
  | "getCheque"
  | "listCheques"
  | "addEndorsement"
  | "chequeRisk"
> => {
  const { tx, texts, fail, invalid, stores } = context;

  const chequeRow = (id: ChequeId): ChequeRow =>
    context.get<ChequeRow>(
      `SELECT ${CHEQUE_COLUMNS} FROM treasury_cheque WHERE id = ? AND deleted_at IS NULL`,
      id
    ) ?? fail("CHEQUE_NOT_FOUND");

  const insertEndorsement = (
    chequeId: ChequeId,
    input: EndorsementInput
  ): Endorsement => {
    const seq =
      (context.get<{ seq: number | null }>(
        "SELECT MAX(seq) AS seq FROM treasury_endorsement WHERE cheque_id = ? AND deleted_at IS NULL",
        chequeId
      )?.seq ?? 0) + 1;
    const row = stores.endorsement.insert({
      cheque_id: chequeId,
      seq,
      name: input.name.trim(),
      tax_id: clean(input.taxId),
      date: clean(input.date),
      contact: clean(input.contact),
    });
    return toEndorsement(row as unknown as EndorsementRow);
  };

  const insertBatch = (
    kind: BatchKind,
    date: string,
    cheques: readonly Cheque[],
    extra: {
      partyAccountId: PartyAccountId | null;
      partyName: string | null;
      accountId: TreasuryAccountId | null;
      note: string | null;
    }
  ): Batch => {
    const row = stores.batch.insert({
      number: context.nextNumber(BATCH_PREFIX, date),
      kind,
      date,
      party_account_id: extra.partyAccountId,
      party_name: extra.partyName,
      account_id: extra.accountId,
      count: cheques.length,
      currency: BASE_CURRENCY,
      total_base: sum(cheques.map((cheque) => cheque.amountBase)),
      average_due_date: averageDueDate(
        cheques.map((cheque) => ({
          dueDate: cheque.dueDate,
          amount: cheque.amountBase,
        }))
      ),
      note: extra.note,
      // A batch is final when written: it records what happened.
      finalized_at: context.now(),
      created_by: context.user(),
    });
    return toBatch(row as unknown as BatchRow);
  };

  const insertEvent = (event: {
    id: ChequeEventId;
    chequeId: ChequeId;
    date: string;
    from: Cheque["status"] | null;
    to: Cheque["status"];
    batchId: BatchId | null;
    accountId: TreasuryAccountId | null;
    partyAccountId: PartyAccountId | null;
    movementId: MovementId | null;
    partyMovementIds: readonly PartyMovementId[];
    feeMovementId?: MovementId | null;
    reverses?: ChequeEventId;
    bankNote?: string | null;
    bankLiability?: Kurus | null;
    note: string | null;
  }): void => {
    stores.chequeEvent.insert({
      id: event.id,
      cheque_id: event.chequeId,
      date: event.date,
      from_status: event.from,
      to_status: event.to,
      batch_id: event.batchId,
      account_id: event.accountId,
      party_account_id: event.partyAccountId,
      movement_id: event.movementId,
      party_movement_ids: [...event.partyMovementIds],
      fee_movement_id: event.feeMovementId ?? null,
      reverses: event.reverses ?? null,
      bank_note: event.bankNote ?? null,
      bank_liability: event.bankLiability ?? null,
      note: event.note,
      created_by: context.user(),
    });
  };

  /** A cheque step's posting to a party account: the cheque's amount at its own rate. */
  const postCheque = (
    row: Pick<
      ChequeRow,
      "kind" | "amount" | "currency" | "rate" | "rate_date" | "amount_base"
    > & { serial_no: string },
    post: {
      partyAccountId: PartyAccountId;
      partyRate: Rate6 | undefined;
      side: "debit" | "credit";
      kind: string;
      date: string;
      dueDate?: string;
      eventId: ChequeEventId;
      description: string | null;
    }
  ) =>
    context.postToParty({
      partyAccountId: post.partyAccountId,
      partyRate: post.partyRate,
      rateField: "partyRate",
      side: post.side,
      kind: post.kind,
      amount: row.amount,
      currency: row.currency,
      rate: row.rate,
      rateDate: row.rate_date,
      amountBase: row.amount_base,
      date: post.date,
      ...(post.dueDate === undefined ? {} : { dueDate: post.dueDate }),
      // Each step is its own source: a cheque's entry, endorsement and repost never clash.
      sourceType: SOURCE.chequeEvent,
      sourceId: post.eventId,
      reference: row.serial_no,
      description: post.description,
    });

  const enterCheques = (input: ChequeEntryInput): ChequeTransitionResult =>
    tx(() => {
      const fields: FieldErrors = {};
      if (!CHEQUE_DIRECTIONS.includes(input.direction))
        fields.direction = texts.validation.required;
      if (!isCalendarDate(input.date))
        fields.date = texts.validation.invalidDate;
      if (input.items.length === 0) fields.items = texts.validation.required;
      const seen = new Set<string>();
      input.items.forEach((item: ChequeInput, index) => {
        for (const [field, message] of Object.entries(
          validateChequeInput(item, texts)
        )) {
          fields[`items.${String(index)}.${field}`] = message;
        }
        if (typeof item.serialNo === "string" && item.serialNo.trim() !== "") {
          const key = serialKeyOf(item);
          if (seen.has(key)) {
            fields[`items.${String(index)}.serialNo`] =
              texts.validation.duplicateInBatch;
          }
          seen.add(key);
        }
      });
      invalid(fields);
      const partyAccountId = input.partyAccountId ?? null;
      const partyName =
        partyAccountId === null
          ? clean(input.partyName)
          : context.partyAccount(partyAccountId).name;
      const status = ENTRY_STATUS[input.direction];
      const entered: Cheque[] = [];
      const steps = new Map<
        ChequeId,
        { eventId: ChequeEventId; movements: PartyMovementId[] }
      >();
      for (const item of input.items) {
        const serialNo = item.serialNo.trim();
        const bankName = clean(item.bankName);
        const serialKey = serialKeyOf(item);
        if (
          context.get(
            "SELECT 1 FROM treasury_cheque WHERE direction = ? AND serial_key = ? AND deleted_at IS NULL",
            input.direction,
            serialKey
          ) !== undefined
        ) {
          fail("DUPLICATE_SERIAL", { serial: serialNo });
        }
        const currency = item.currency ?? BASE_CURRENCY;
        const rate = context.rateFor(currency, item.rate);
        const rateDate =
          currency === BASE_CURRENCY ? null : (item.rateDate ?? null);
        const amountBase = context.baseOf(item.amount, currency, rate);
        const eventId = newId<"treasury.cheque_event">();
        const movements: PartyMovementId[] = [];
        let entryMovement: PartyMovementId | null = null;
        if (partyAccountId !== null) {
          entryMovement = postCheque(
            {
              kind: item.kind,
              amount: item.amount,
              currency,
              rate,
              rate_date: rateDate,
              amount_base: amountBase,
              serial_no: serialNo,
            },
            {
              partyAccountId,
              partyRate: input.partyRate,
              side: input.direction === "received" ? "credit" : "debit",
              kind: PARTY_KIND[item.kind],
              date: input.date,
              dueDate: item.dueDate,
              eventId,
              description: clean(item.note),
            }
          ).movement.id;
          movements.push(entryMovement);
        }
        const given = input.direction === "issued";
        const row = stores.cheque.insert({
          kind: item.kind,
          direction: input.direction,
          serial_no: serialNo,
          serial_key: serialKey,
          bank_name: bankName,
          branch: clean(item.branch),
          account_no: clean(item.accountNo),
          drawer_name: clean(item.drawerName),
          drawer_tax_id: clean(item.drawerTaxId),
          issue_place: clean(item.issuePlace),
          issue_date: clean(item.issueDate),
          due_date: item.dueDate,
          amount: item.amount,
          currency,
          rate,
          rate_date: rateDate,
          amount_base: amountBase,
          party_account_id: partyAccountId,
          party_name: partyName,
          status,
          location: given ? "party" : "portfolio",
          location_account_id: null,
          location_party_account_id: given ? partyAccountId : null,
          location_party_name: given ? partyName : null,
          entry_party_movement_id: entryMovement,
          endorse_party_movement_id: null,
          note: clean(item.note),
        });
        const id = row.id as ChequeId;
        for (const endorsement of item.endorsements ?? []) {
          if (endorsement.name.trim() !== "")
            insertEndorsement(id, endorsement);
        }
        steps.set(id, { eventId, movements });
        entered.push(toCheque(chequeRow(id)));
      }
      const note = clean(input.note);
      const batch = insertBatch(
        input.direction === "received" ? "entry" : "exit",
        input.date,
        entered,
        { partyAccountId, partyName, accountId: null, note }
      );
      for (const cheque of entered) {
        const step = steps.get(cheque.id) as {
          eventId: ChequeEventId;
          movements: PartyMovementId[];
        };
        insertEvent({
          id: step.eventId,
          chequeId: cheque.id,
          date: input.date,
          from: null,
          to: status,
          batchId: batch.id,
          accountId: null,
          partyAccountId,
          movementId: null,
          partyMovementIds: step.movements,
          note,
        });
        context.emit({
          type: "treasury.cheque_status_changed",
          cheque,
          from: null,
          batch,
        });
      }
      return { batch, cheques: entered };
    });

  const transitionCheques = (
    input: ChequeTransitionInput
  ): ChequeTransitionResult =>
    tx(() => {
      const ids = [...new Set(input.chequeIds)];
      const fields: FieldErrors = {};
      if (ids.length === 0) fields.chequeIds = texts.validation.required;
      if (!isCalendarDate(input.date))
        fields.date = texts.validation.invalidDate;
      const fee = input.fee ?? 0;
      if (!Number.isSafeInteger(fee) || fee < 0)
        fields.fee = texts.validation.amountPositive;
      const isDishonour = input.to === "bounced";
      const bankLiability = isDishonour ? (input.bankLiability ?? null) : null;
      if (
        bankLiability !== null &&
        (!Number.isSafeInteger(bankLiability) || bankLiability < 0)
      )
        fields.bankLiability = texts.validation.amountPositive;
      const rate = input.rate;
      if (
        rate !== null &&
        rate !== undefined &&
        (!Number.isSafeInteger(rate) || rate <= 0)
      ) {
        fields.rate = texts.validation.invalidRate;
      }
      invalid(fields);
      const rows = ids.map(chequeRow);
      const steps = rows.map((row) => {
        const transition = findTransition(row.direction, row.status, input.to);
        return (
          transition ??
          fail("TRANSITION_NOT_ALLOWED", {
            serial: row.serial_no,
            from: texts.chequeStatuses[row.status],
            to: texts.chequeStatuses[input.to],
          })
        );
      });
      const first = steps[0] as (typeof steps)[number];
      const partyAccountId = input.partyAccountId ?? null;
      const partyName =
        partyAccountId === null
          ? clean(input.partyName)
          : context.partyAccount(partyAccountId).name;
      if (first.needs === "party" && partyName === null) {
        fail("PARTY_REQUIRED", {}, { partyName: texts.validation.required });
      }
      const note = clean(input.note);
      const resolveAccount = (row: ChequeRow, needed: boolean) => {
        const id = input.accountId ?? row.location_account_id;
        if (id === null) {
          if (needed) invalid({ accountId: texts.validation.required });
          return null;
        }
        return context.activeAccount(id);
      };
      const updated: Cheque[] = [];
      const pending: {
        row: ChequeRow;
        eventId: ChequeEventId;
        accountId: TreasuryAccountId | null;
        movementId: MovementId | null;
        feeMovementId: MovementId | null;
        partyMovementIds: PartyMovementId[];
      }[] = [];
      rows.forEach((row, index) => {
        const transition = steps[index] as (typeof steps)[number];
        const account = resolveAccount(
          row,
          transition.needs === "account" || (transition.fee && fee > 0)
        );
        if (
          transition.needs === "account" &&
          account !== null &&
          !transition.accountKinds.includes(account.kind)
        ) {
          fail("ACCOUNT_KIND_NOT_ALLOWED", {
            kinds: transition.accountKinds
              .map((kind) => texts.accountKinds[kind])
              .join(", "),
          });
        }
        const eventId = newId<"treasury.cheque_event">();
        const partyMovementIds: PartyMovementId[] = [];
        let entryMovement = row.entry_party_movement_id;
        let endorseMovement = row.endorse_party_movement_id;
        const reason = note ?? texts.chequeStatuses[input.to];
        for (const effect of transition.party as readonly PartyEffect[]) {
          if (effect === "post-endorse") {
            if (partyAccountId !== null) {
              endorseMovement = postCheque(row, {
                partyAccountId,
                partyRate: input.partyRate,
                side: "debit",
                kind: PARTY_KIND[row.kind],
                date: input.date,
                dueDate: row.due_date,
                eventId,
                description: note,
              }).movement.id;
              partyMovementIds.push(endorseMovement);
            }
          } else if (effect === "reverse-endorse") {
            const id = context.reverseParty(
              endorseMovement,
              input.date,
              reason
            );
            if (id !== null) partyMovementIds.push(id);
            endorseMovement = null;
          } else if (effect === "reverse-entry") {
            const id = context.reverseParty(entryMovement, input.date, reason);
            if (id !== null) partyMovementIds.push(id);
            entryMovement = null;
          } else if (row.party_account_id !== null) {
            // A bounced cheque paid after all: the money settles the account as cash would.
            entryMovement = postCheque(row, {
              partyAccountId: row.party_account_id,
              partyRate: input.partyRate,
              side: row.direction === "received" ? "credit" : "debit",
              kind: row.direction === "received" ? "collection" : "payment",
              date: input.date,
              eventId,
              description: note,
            }).movement.id;
            partyMovementIds.push(entryMovement);
          }
        }
        let movementId: MovementId | null = null;
        if (transition.money !== null && account !== null) {
          if (account.currency !== row.currency) {
            fail("CURRENCY_MISMATCH", {
              expected: row.currency,
              actual: account.currency,
            });
          }
          movementId = context.insertMovement({
            accountId: account.id,
            kind:
              transition.money === "in"
                ? "cheque_collection"
                : "cheque_payment",
            amount:
              transition.money === "in" ? row.amount : asKurus(-row.amount),
            date: input.date,
            rate: input.rate ?? row.rate,
            rateDate: input.rateDate ?? row.rate_date,
            method: row.kind,
            partyAccountId: row.party_account_id,
            partyName: row.party_name,
            documentRef: row.serial_no,
            description: note,
            chequeId: row.id,
          }).id;
        }
        let feeMovementId: MovementId | null = null;
        if (transition.fee && fee > 0) {
          const target = account as NonNullable<typeof account>;
          feeMovementId = context.insertMovement({
            accountId: target.id,
            kind: "bank_charge",
            amount: asKurus(-fee),
            date: input.date,
            rate:
              input.rate ??
              (target.currency === row.currency ? row.rate : null),
            rateDate: input.rateDate ?? null,
            documentRef: row.serial_no,
            description: note ?? texts.chequeStatuses[input.to],
            chequeId: row.id,
            // The bank has already taken it: a charge is a fact, not a request.
            skipBalanceCheck: true,
          }).id;
        }
        const isEndorsed = transition.to === "endorsed";
        const atParty = transition.location === "party";
        const locationPartyAccountId = isEndorsed
          ? partyAccountId
          : atParty
            ? row.location_party_account_id
            : null;
        const locationPartyName = isEndorsed
          ? partyName
          : atParty
            ? row.location_party_name
            : null;
        const locationAccountId =
          transition.needs === "account" && account !== null
            ? account.id
            : transition.location === "closed"
              ? row.location_account_id
              : null;
        stores.cheque.update(row.id, row.version, {
          status: transition.to,
          location: transition.location,
          location_account_id: locationAccountId,
          location_party_account_id: locationPartyAccountId,
          location_party_name: locationPartyName,
          entry_party_movement_id: entryMovement,
          endorse_party_movement_id: endorseMovement,
        });
        if (isEndorsed) {
          insertEndorsement(row.id, {
            name: partyName as string,
            taxId: input.partyTaxId ?? null,
            date: input.date,
          });
        }
        updated.push(toCheque(chequeRow(row.id)));
        pending.push({
          row,
          eventId,
          accountId: account?.id ?? null,
          movementId,
          feeMovementId,
          partyMovementIds,
        });
      });
      const accountIds = [...new Set(pending.map((item) => item.accountId))];
      const atParty = first.needs === "party";
      const batch = insertBatch(first.batch, input.date, updated, {
        partyAccountId: atParty ? partyAccountId : null,
        partyName: atParty ? partyName : null,
        accountId:
          accountIds.length === 1
            ? (accountIds[0] as TreasuryAccountId | null)
            : null,
        note,
      });
      pending.forEach((item, index) => {
        insertEvent({
          id: item.eventId,
          chequeId: item.row.id,
          date: input.date,
          from: item.row.status,
          to: input.to,
          batchId: batch.id,
          accountId: item.accountId,
          partyAccountId: atParty ? partyAccountId : null,
          movementId: item.movementId,
          partyMovementIds: item.partyMovementIds,
          feeMovementId: item.feeMovementId,
          bankNote: isDishonour ? clean(input.bankNote) : null,
          bankLiability,
          note,
        });
        context.emit({
          type: "treasury.cheque_status_changed",
          cheque: updated[index] as Cheque,
          from: item.row.status,
          batch,
        });
      });
      return { batch, cheques: updated };
    });

  /** Money a step wrote, taken back: its counter-line, or an adjustment once its day is closed. */
  const takeMoneyBack = (
    id: MovementId,
    date: string,
    reason: string | null
  ): void => {
    const line = context.movement(id);
    openTill(line.accountId);
    if (!movementState(context, id).isDayClosed) {
      reverseLegs([line], date, reason);
      return;
    }
    context.insertMovement({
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
      documentRef: line.documentRef,
      description: reason ?? line.description,
      chequeId: line.chequeId,
      documentRefType: SOURCE.movement,
      documentRefId: line.id,
    });
  };

  /** The posting a step had reversed, written again. Its source is free: what named it is gone. */
  const postAgain = (original: PartyMovement, date: string): PartyMovementId =>
    context.ledger().post({
      accountId: original.accountId,
      date,
      dueDate: original.dueDate,
      kind: original.kind,
      side: original.side,
      amount: original.amount,
      ...(original.currency === BASE_CURRENCY
        ? {}
        : { rate: original.rate, rateDate: original.rateDate }),
      amountBase: original.amountBase,
      sourceType: original.sourceType as string,
      sourceId: original.sourceId as string,
      reference: original.reference,
      description: original.description,
    }).id;

  const takeBackChequeStep = (
    id: ChequeId,
    input: ReverseInput = {}
  ): ChequeDetail | null =>
    tx(() => {
      const row = chequeRow(id);
      const { endorsements, events } = getCheque(id);
      const takenBack = new Set(events.map(({ reverses }) => reverses));
      const standing = events.filter(
        (event) => event.reverses === null && !takenBack.has(event.id)
      );
      // A cheque lives as long as its entry stands: there is always a last step.
      const last = standing.at(-1) as ChequeEvent;
      const before = standing.at(-2) ?? null;
      const date = input.date ?? context.today();
      if (!isCalendarDate(date) || date < last.date)
        invalid({ date: texts.validation.invalidDate });
      const reason = reasonOf(input.reason);
      const eventId = newId<"treasury.cheque_event">();
      for (const movement of [last.movementId, last.feeMovementId])
        if (movement !== null) takeMoneyBack(movement, date, reason);
      const posting = {
        entry: row.entry_party_movement_id,
        endorse: row.endorse_party_movement_id,
      };
      const ledger = context.ledger;
      const partyMovementIds = last.partyMovementIds.map((movement) => {
        const { reversalOf, side } = ledger().get(movement) as PartyMovement;
        const original =
          reversalOf === null
            ? null
            : (ledger().get(reversalOf) as PartyMovement);
        // A received cheque is the customer's credit; the debit is of whom it was endorsed to.
        const of =
          row.direction === "received" && (original?.side ?? side) === "debit"
            ? "endorse"
            : "entry";
        const written =
          original === null
            ? // The one that stands now: the step's own may have been reversed and written again.
              (context.reverseParty(
                posting[of],
                date,
                reason
              ) as PartyMovementId)
            : postAgain(original, date);
        posting[of] = original === null ? null : written;
        return written;
      });
      if (last.toStatus === "endorsed") {
        const { id: own } = endorsements.findLast(
          (each) =>
            each.date === last.date && each.name === row.location_party_name
        ) as Endorsement;
        stores.endorsement.remove(
          own,
          stores.endorsement.require(own).version as number
        );
      }
      if (before === null) stores.cheque.remove(id, row.version);
      else {
        // Where the step before it had left the cheque.
        const came =
          before.fromStatus === null
            ? null
            : (findTransition(
                row.direction,
                before.fromStatus,
                before.toStatus
              ) as ChequeTransition);
        const location =
          came?.location ??
          (row.direction === "issued" ? "party" : "portfolio");
        const isEndorsed = before.toStatus === "endorsed";
        const atParty = location === "party";
        stores.cheque.update(id, row.version, {
          status: before.toStatus,
          location,
          location_account_id:
            came?.needs === "account" ? before.accountId : null,
          location_party_account_id: isEndorsed
            ? before.partyAccountId
            : atParty
              ? row.party_account_id
              : null,
          location_party_name: isEndorsed
            ? context.get<{ name: string }>(
                "SELECT party_name AS name FROM treasury_batch WHERE id = ?",
                before.batchId
              )?.name
            : atParty
              ? row.party_name
              : null,
          entry_party_movement_id: posting.entry,
          endorse_party_movement_id: posting.endorse,
        });
      }
      insertEvent({
        id: eventId,
        chequeId: id,
        date,
        from: last.toStatus,
        to: before?.toStatus ?? last.toStatus,
        batchId: null,
        accountId: last.accountId,
        partyAccountId: last.partyAccountId,
        movementId: null,
        partyMovementIds,
        reverses: last.id,
        note: reason,
      });
      const detail = before === null ? null : getCheque(id);
      context.emit({
        type: "treasury.cheque_step_taken_back",
        chequeId: id,
        cheque: detail?.cheque ?? null,
        takenBack: last,
      });
      return detail;
    });

  const getCheque = (id: ChequeId): ChequeDetail => {
    const cheque = toCheque(chequeRow(id));
    return {
      cheque,
      events: context
        .all<ChequeEventRow>(
          "SELECT * FROM treasury_cheque_event WHERE cheque_id = ? ORDER BY created_at, id",
          id
        )
        .map(toChequeEvent),
      endorsements: context
        .all<EndorsementRow>(
          "SELECT * FROM treasury_endorsement WHERE cheque_id = ? AND deleted_at IS NULL ORDER BY seq",
          id
        )
        .map(toEndorsement),
      next: nextStatuses(cheque.direction, cheque.status),
    };
  };

  const listCheques = (query: ChequeQuery = {}): ChequePage => {
    const where = ["deleted_at IS NULL"];
    const params: SqlValue[] = [];
    const add = (clause: string, ...values: SqlValue[]): void => {
      where.push(clause);
      params.push(...values);
    };
    if (query.direction != null) add("direction = ?", query.direction);
    if (query.kind != null) add("kind = ?", query.kind);
    if (query.statuses != null && query.statuses.length > 0) {
      add(
        `status IN (${query.statuses.map(() => "?").join(", ")})`,
        ...query.statuses
      );
    }
    if (query.partyAccountId != null)
      add(
        "(party_account_id = ? OR location_party_account_id = ?)",
        query.partyAccountId,
        query.partyAccountId
      );
    if (query.dueFrom != null) add("due_date >= ?", query.dueFrom);
    if (query.dueTo != null) add("due_date <= ?", query.dueTo);
    for (const word of searchWords(query.search ?? "", 8))
      add("search LIKE ?", `%${word}%`);
    const filter = `WHERE ${where.join(" AND ")}`;
    const order =
      query.sort === "amount"
        ? "amount_base DESC, id"
        : query.sort === "created"
          ? "created_at DESC, id DESC"
          : "due_date, created_at, id";
    const limit = Math.min(
      Math.max(query.limit ?? DEFAULT_LIMIT, 1),
      MAX_LIMIT
    );
    const offset = Math.max(query.offset ?? 0, 0);
    const summary = context.get<{ total: number; total_base: number | null }>(
      `SELECT COUNT(*) AS total, SUM(amount_base) AS total_base FROM treasury_cheque ${filter}`,
      ...params
    ) as { total: number; total_base: number | null };
    // The average due day of the whole filter, one row per due day: the same rule a batch uses.
    const dueDays = context.all<{ due_date: string; amount: number }>(
      `SELECT due_date, SUM(amount_base) AS amount FROM treasury_cheque ${filter} GROUP BY due_date`,
      ...params
    );
    return {
      rows: context
        .all<ChequeRow>(
          `SELECT ${CHEQUE_COLUMNS} FROM treasury_cheque ${filter} ORDER BY ${order} LIMIT ? OFFSET ?`,
          ...params,
          limit,
          offset
        )
        .map(toCheque),
      total: summary.total,
      totalBase: asKurus(summary.total_base ?? 0),
      averageDueDate: averageDueDate(
        dueDays.map((row) => ({ dueDate: row.due_date, amount: row.amount }))
      ),
    };
  };

  // An endorser is a row of the cheque: it is added under the cheque's lock, and the cheque's
  // version grows with it, so two people adding at once never take the same place in the chain.
  const addEndorsement = (
    chequeId: ChequeId,
    version: number,
    input: EndorsementInput
  ): ChequeDetail =>
    tx(() => {
      const row = chequeRow(chequeId);
      if (typeof input.name !== "string" || input.name.trim() === "") {
        invalid({ name: texts.validation.required });
      }
      stores.cheque.update(chequeId, version, {
        endorsements_version: row.endorsements_version + 1,
      });
      insertEndorsement(chequeId, input);
      return getCheque(chequeId);
    });

  const chequeRisk = (partyAccountId: PartyAccountId): ChequeRisk => {
    const total = (statuses: readonly string[], isPosted = false): Kurus =>
      asKurus(
        context.get<{ total: number | null }>(
          `SELECT SUM(amount_base) AS total FROM treasury_cheque
           WHERE direction = 'received' AND party_account_id = ? AND deleted_at IS NULL
             AND status IN (${statuses.map(() => "?").join(", ")})${
               isPosted ? " AND entry_party_movement_id IS NOT NULL" : ""
             }`,
          partyAccountId,
          ...statuses
        )?.total ?? 0
      );
    const back = ["bounced", "in_follow_up"];
    return {
      partyAccountId,
      portfolio: total(OPEN_RECEIVED),
      endorsed: total(["endorsed"]),
      bounced: total(back),
      total: total([...OPEN_RECEIVED, "endorsed", ...back], true),
    };
  };

  return {
    enterCheques,
    transitionCheques,
    takeBackChequeStep,
    getCheque,
    listCheques,
    addEndorsement,
    chequeRisk,
  };
};

export { createCheques };
