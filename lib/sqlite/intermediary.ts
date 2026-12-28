import { isCalendarDate, isId, newId } from "@handijitcom/data";
import type { SqlValue } from "@handijitcom/data/sqlite";
import { allocate, asKurus, ppmOf, sum } from "@handijitcom/decimal";
import type { Kurus, Ppm } from "@handijitcom/decimal";
import type {
  CancelExpectedInput,
  CancelExpectedResult,
  ExpectationQuery,
  Expectations,
  ExpectedReceipt,
  ExpectedReceiptId,
  ExpectedSettlement,
  FieldErrors,
  GenerateExpectedInput,
  GenerateExpectedResult,
  IntermediaryContract,
  IntermediaryContractId,
  IntermediaryContractInput,
  IntermediaryContractPatch,
  TreasuryAccountId,
  TreasuryApi,
  Movement,
  ReverseInput,
  SettleExpectedInput,
  SettlementRule,
} from "@handijitcom/domain-treasury";
import { validateIntermediaryContractInput } from "@handijitcom/domain-treasury";
import { compareTr } from "@handijitcom/tr";

import type { Context } from "./context";
import { payoutDay } from "./days";
import type { MovementRow } from "./rows";
import { MOVEMENT_COLUMNS, toMovement } from "./rows";

// Intermediary collection (catalog Ç51, bookkeeping engine §3.3): an intermediary's terms per
// merchant number, card type and instalments; the payouts they expect for each sale, on the
// valör rule's working day; and what arrived for them, with the commission booked.

type ContractRow = {
  id: IntermediaryContractId;
  version: number;
  name: string;
  intermediary_kind: IntermediaryContract["intermediaryKind"];
  merchant_no: string;
  card_type: string | null;
  installments: number;
  foreign_card: number;
  commission_ppm: Ppm;
  fixed_fee: Kurus;
  settlement_rule: string;
  valid_from: string;
  valid_to: string | null;
  account_id: TreasuryAccountId;
  is_active: number;
  note: string | null;
  created_at: string;
  updated_at: string;
};

type ExpectedRow = {
  id: ExpectedReceiptId;
  version: number;
  contract_id: IntermediaryContractId;
  account_id: TreasuryAccountId;
  source_type: string;
  source_id: string;
  seq: number;
  sale_date: string;
  expected_date: string;
  gross: Kurus;
  commission: Kurus;
  expected_net: Kurus;
  currency: string;
  status: "waiting" | "received" | "short";
  received: Kurus | null;
  received_date: string | null;
  statement_line_id: string | null;
  settlement_id: string | null;
  note: string | null;
  created_at: string;
  updated_at: string;
};

/** The record type pattern of a polymorphic reference (data contract §3.2, as `validation`). */
const RECORD_TYPE = /^[a-z][a-z0-9]*\.[a-z][a-z0-9_]*$/;

/** The days between instalment payouts when the rule does not say. */
const DEFAULT_PERIOD = 30;

const clean = (value: string | null | undefined): string | null =>
  value?.trim() || null;

const toContract = (row: ContractRow): IntermediaryContract => ({
  id: row.id,
  version: row.version,
  name: row.name,
  intermediaryKind: row.intermediary_kind,
  merchantNo: row.merchant_no,
  cardType: row.card_type,
  installments: row.installments,
  foreignCard: row.foreign_card === 1,
  commissionPpm: row.commission_ppm,
  fixedFee: row.fixed_fee,
  settlementRule: JSON.parse(row.settlement_rule) as SettlementRule,
  validFrom: row.valid_from,
  validTo: row.valid_to,
  accountId: row.account_id,
  isActive: row.is_active === 1,
  note: row.note,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

/** The rule as stored: every part present. */
const ruleOf = (rule: SettlementRule): Required<SettlementRule> => ({
  days: rule.days,
  perInstallment: rule.perInstallment === true,
  periodDays: rule.periodDays ?? DEFAULT_PERIOD,
});

type IntermediaryHelpers = {
  reverseLegs: (
    legs: readonly Movement[],
    date: string,
    reason: string | null
  ) => Movement[];
  reasonOf: (reason: string | null | undefined) => string | null;
};

const createIntermediary = (
  context: Context,
  helpers: IntermediaryHelpers
): Pick<
  TreasuryApi,
  | "listIntermediaryContracts"
  | "createIntermediaryContract"
  | "updateIntermediaryContract"
  | "generateExpected"
  | "cancelExpected"
  | "expectations"
  | "settleExpected"
  | "reverseExpectedSettlement"
> => {
  const { tx, texts, fail, invalid, stores } = context;

  const contractRow = (id: IntermediaryContractId): ContractRow =>
    context.get<ContractRow>(
      "SELECT * FROM treasury_intermediary_contract WHERE id = ? AND deleted_at IS NULL",
      id
    ) ?? fail("CONTRACT_NOT_FOUND");

  const toExpected = (row: ExpectedRow): ExpectedReceipt => ({
    id: row.id,
    version: row.version,
    contractId: row.contract_id,
    accountId: row.account_id,
    sourceType: row.source_type,
    sourceId: row.source_id,
    seq: row.seq,
    saleDate: row.sale_date,
    expectedDate: row.expected_date,
    gross: row.gross,
    commission: row.commission,
    expectedNet: row.expected_net,
    currency: row.currency,
    status:
      row.status === "waiting" && row.expected_date < context.today()
        ? "late"
        : row.status,
    received: row.received,
    receivedDate: row.received_date,
    statementLineId: row.statement_line_id,
    settlementId: row.settlement_id,
    note: row.note,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });

  // Contracts --------------------------------------------------------------------------------

  /** Refuses terms whose validity meets another live contract's for the same key. */
  const assertNoOverlap = (
    terms: Pick<
      ContractRow,
      | "merchant_no"
      | "card_type"
      | "installments"
      | "foreign_card"
      | "valid_from"
      | "valid_to"
    >,
    exceptId: IntermediaryContractId | null
  ): void => {
    const other = context.get<{ valid_from: string }>(
      `SELECT valid_from FROM treasury_intermediary_contract
       WHERE deleted_at IS NULL AND id IS NOT ? AND merchant_no = ? AND IFNULL(card_type, '') = ?
         AND installments = ? AND foreign_card = ?
         AND valid_from <= ? AND (valid_to IS NULL OR valid_to >= ?)`,
      exceptId,
      terms.merchant_no,
      terms.card_type ?? "",
      terms.installments,
      terms.foreign_card,
      terms.valid_to ?? "9999-12-31",
      terms.valid_from
    );
    if (other !== undefined)
      fail("CONTRACT_OVERLAP", { from: other.valid_from });
  };

  const listIntermediaryContracts = ({
    accountId,
    includeInactive,
  }: {
    accountId?: TreasuryAccountId | null;
    includeInactive?: boolean;
  } = {}) => {
    const where = ["deleted_at IS NULL"];
    const params: SqlValue[] = [];
    if (accountId != null) {
      where.push("account_id = ?");
      params.push(accountId);
    }
    if (includeInactive !== true) where.push("is_active = 1");
    return context
      .all<ContractRow>(
        `SELECT * FROM treasury_intermediary_contract WHERE ${where.join(" AND ")}`,
        ...params
      )
      .sort(
        (a, b) =>
          compareTr(a.name, b.name) ||
          a.merchant_no.localeCompare(b.merchant_no) ||
          a.installments - b.installments ||
          a.valid_from.localeCompare(b.valid_from) ||
          a.id.localeCompare(b.id)
      )
      .map(toContract);
  };

  const createIntermediaryContract = (
    input: IntermediaryContractInput
  ): IntermediaryContract =>
    tx(() => {
      invalid(validateIntermediaryContractInput(input, true, texts));
      context.activeAccount(input.accountId);
      const terms = {
        merchant_no: input.merchantNo.trim(),
        card_type: clean(input.cardType),
        installments: input.installments ?? 1,
        foreign_card: input.foreignCard === true ? 1 : 0,
        valid_from: input.validFrom,
        valid_to: input.validTo ?? null,
      };
      assertNoOverlap(terms, null);
      const row = stores.intermediaryContract.insert({
        ...terms,
        foreign_card: terms.foreign_card === 1,
        name: input.name.trim(),
        intermediary_kind: input.intermediaryKind,
        commission_ppm: input.commissionPpm,
        fixed_fee: input.fixedFee ?? 0,
        settlement_rule: ruleOf(input.settlementRule),
        account_id: input.accountId,
        is_active: true,
        note: clean(input.note),
      });
      return toContract(contractRow(row.id as IntermediaryContractId));
    });

  const updateIntermediaryContract = (
    id: IntermediaryContractId,
    version: number,
    patch: IntermediaryContractPatch
  ): IntermediaryContract =>
    tx(() => {
      const current = contractRow(id);
      invalid(validateIntermediaryContractInput(patch, false, texts));
      if (patch.accountId !== undefined) context.activeAccount(patch.accountId);
      const terms = {
        merchant_no: patch.merchantNo?.trim() ?? current.merchant_no,
        card_type:
          patch.cardType === undefined
            ? current.card_type
            : clean(patch.cardType),
        installments: patch.installments ?? current.installments,
        foreign_card:
          patch.foreignCard === undefined
            ? current.foreign_card
            : patch.foreignCard
              ? 1
              : 0,
        valid_from: patch.validFrom ?? current.valid_from,
        valid_to:
          patch.validTo === undefined ? current.valid_to : patch.validTo,
      };
      if (terms.valid_to !== null && terms.valid_to < terms.valid_from)
        invalid({ validTo: texts.validation.validToBeforeFrom });
      assertNoOverlap(terms, id);
      const changes: Record<string, unknown> = {
        ...terms,
        foreign_card: terms.foreign_card === 1,
      };
      if (patch.name !== undefined) changes.name = patch.name.trim();
      if (patch.intermediaryKind !== undefined)
        changes.intermediary_kind = patch.intermediaryKind;
      if (patch.commissionPpm !== undefined)
        changes.commission_ppm = patch.commissionPpm;
      if (patch.fixedFee !== undefined) changes.fixed_fee = patch.fixedFee;
      if (patch.settlementRule !== undefined)
        changes.settlement_rule = ruleOf(patch.settlementRule);
      if (patch.accountId !== undefined) changes.account_id = patch.accountId;
      if (patch.isActive !== undefined) changes.is_active = patch.isActive;
      if (patch.note !== undefined) changes.note = clean(patch.note);
      stores.intermediaryContract.update(id, version, changes);
      return toContract(contractRow(id));
    });

  // Expected payouts -------------------------------------------------------------------------

  /** The live contract that covers a sale on its day: an exact card type before "any". */
  const contractFor = (
    sale: GenerateExpectedInput["rows"][number]
  ): ContractRow | undefined =>
    context.get<ContractRow>(
      `SELECT * FROM treasury_intermediary_contract
       WHERE deleted_at IS NULL AND is_active = 1 AND merchant_no = ? AND installments = ?
         AND foreign_card = ? AND (card_type = ? OR card_type IS NULL)
         AND valid_from <= ? AND (valid_to IS NULL OR valid_to >= ?)
       ORDER BY card_type IS NULL, valid_from DESC LIMIT 1`,
      sale.merchantNo.trim(),
      sale.installments ?? 1,
      sale.foreignCard === true ? 1 : 0,
      clean(sale.cardType),
      sale.date,
      sale.date
    );

  const validateSales = (input: GenerateExpectedInput): void => {
    const fields: FieldErrors = {};
    const v = texts.validation;
    if (
      typeof input.sourceType !== "string" ||
      !RECORD_TYPE.test(input.sourceType)
    )
      fields.sourceType = v.invalidSourceType;
    if (!Array.isArray(input.rows) || input.rows.length === 0)
      fields.rows = v.required;
    else
      input.rows.forEach((row, index) => {
        const at = (field: string) => `rows.${String(index)}.${field}`;
        if (!isId(row.sourceId)) fields[at("sourceId")] = v.invalidSourceId;
        if (!isCalendarDate(row.date)) fields[at("date")] = v.invalidDate;
        if (!Number.isSafeInteger(row.gross) || row.gross <= 0)
          fields[at("gross")] = v.amountPositive;
        if (typeof row.merchantNo !== "string" || row.merchantNo.trim() === "")
          fields[at("merchantNo")] = v.required;
        const count = row.installments ?? 1;
        if (!Number.isInteger(count) || count < 1 || count > 36)
          fields[at("installments")] = v.invalidInstallments;
      });
    invalid(fields);
  };

  const generateExpected = (
    input: GenerateExpectedInput
  ): GenerateExpectedResult =>
    tx(() => {
      validateSales(input);
      const result: GenerateExpectedResult = {
        created: [],
        skipped: [],
        unmatched: [],
      };
      input.rows.forEach((sale, index) => {
        if (
          context.get(
            "SELECT 1 FROM treasury_expected_receipt WHERE source_type = ? AND source_id = ? AND deleted_at IS NULL",
            input.sourceType,
            sale.sourceId
          ) !== undefined
        ) {
          result.skipped.push(sale.sourceId);
          return;
        }
        const contract = contractFor(sale);
        if (contract === undefined) {
          result.unmatched.push(sale.sourceId);
          return;
        }
        const rule = ruleOf(
          JSON.parse(contract.settlement_rule) as SettlementRule
        );
        const account = context.account(contract.account_id);
        const commission = asKurus(
          Math.min(
            ppmOf(sale.gross, contract.commission_ppm) + contract.fixed_fee,
            sale.gross
          )
        );
        const count = rule.perInstallment ? contract.installments : 1;
        const ones = Array.from({ length: count }, () => 1);
        const grosses = allocate(sale.gross, ones, "lastShare");
        const commissions = allocate(commission, ones, "lastShare");
        grosses.forEach((gross, share) => {
          let expectedDate: string;
          try {
            expectedDate = payoutDay(
              sale.date,
              rule.days + share * rule.periodDays
            );
          } catch {
            return invalid({
              [`rows.${String(index)}.date`]: texts.validation.invalidDate,
            });
          }
          const part = commissions[share] as Kurus;
          const row = stores.expectedReceipt.insert({
            contract_id: contract.id,
            account_id: contract.account_id,
            source_type: input.sourceType,
            source_id: sale.sourceId,
            seq: share + 1,
            sale_date: sale.date,
            expected_date: expectedDate,
            gross,
            commission: part,
            expected_net: gross - part,
            currency: account.currency,
            status: "waiting",
          });
          result.created.push(toExpected(row as unknown as ExpectedRow));
        });
      });
      return result;
    });

  const cancelExpected = (input: CancelExpectedInput): CancelExpectedResult =>
    tx(() => {
      const fields: FieldErrors = {};
      const v = texts.validation;
      if (
        typeof input.sourceType !== "string" ||
        !RECORD_TYPE.test(input.sourceType)
      )
        fields.sourceType = v.invalidSourceType;
      if (!Array.isArray(input.sourceIds) || input.sourceIds.length === 0)
        fields.sourceIds = v.required;
      else
        input.sourceIds.forEach((id, index) => {
          if (!isId(id))
            fields[`sourceIds.${String(index)}`] = v.invalidSourceId;
        });
      invalid(fields);
      const reason = helpers.reasonOf(input.reason);
      const result: CancelExpectedResult = { cancelled: [], missing: [] };
      for (const sourceId of new Set(input.sourceIds)) {
        const rows = context.all<ExpectedRow>(
          `SELECT * FROM treasury_expected_receipt
           WHERE source_type = ? AND source_id = ? AND deleted_at IS NULL ORDER BY seq`,
          input.sourceType,
          sourceId
        );
        if (rows.length === 0) {
          result.missing.push(sourceId);
          continue;
        }
        // A payout that arrived is undone by its settlement's reversal first.
        if (rows.some((row) => row.status !== "waiting"))
          fail("EXPECTED_RECEIVED");
        for (const row of rows) {
          result.cancelled.push(toExpected(row));
          stores.expectedReceipt.remove(row.id, row.version, { reason });
        }
      }
      if (result.cancelled.length > 0)
        context.emit({
          type: "treasury.expected_cancelled",
          sourceType: input.sourceType,
          receipts: result.cancelled,
          reason,
        });
      return result;
    });

  const expectations = (query: ExpectationQuery): Expectations => {
    const fields: FieldErrors = {};
    if (!isCalendarDate(query.from)) fields.from = texts.validation.invalidDate;
    if (!isCalendarDate(query.to)) fields.to = texts.validation.invalidDate;
    invalid(fields);
    const byAccount = query.accountId == null ? "" : " AND account_id = ?";
    const account: SqlValue[] =
      query.accountId == null ? [] : [query.accountId];
    const rows = context
      .all<ExpectedRow>(
        `SELECT * FROM treasury_expected_receipt
         WHERE deleted_at IS NULL AND expected_date >= ? AND expected_date <= ?${byAccount}
         ORDER BY expected_date, created_at, id`,
        query.from,
        query.to,
        ...account
      )
      .map(toExpected);
    const late = context
      .all<ExpectedRow>(
        `SELECT * FROM treasury_expected_receipt
         WHERE deleted_at IS NULL AND status = 'waiting' AND expected_date < ?${byAccount}
         ORDER BY expected_date, created_at, id`,
        context.today(),
        ...account
      )
      .map(toExpected);
    const days = new Map<
      string,
      { date: string; expectedNet: Kurus; count: number }
    >();
    for (const row of rows) {
      if (row.status !== "waiting" && row.status !== "late") continue;
      const day = days.get(row.expectedDate) ?? {
        date: row.expectedDate,
        expectedNet: asKurus(0),
        count: 0,
      };
      day.expectedNet = asKurus(day.expectedNet + row.expectedNet);
      day.count += 1;
      days.set(row.expectedDate, day);
    }
    const waiting = [...days.values()];
    return {
      days: waiting,
      rows,
      late,
      totalExpected: sum(waiting.map((day) => day.expectedNet)),
    };
  };

  const settleExpected = (input: SettleExpectedInput): ExpectedSettlement =>
    tx(() => {
      const fields: FieldErrors = {};
      const ids = [...new Set(input.expectedIds)];
      if (ids.length === 0) fields.expectedIds = texts.validation.required;
      if (!Number.isSafeInteger(input.amount) || input.amount < 0)
        fields.amount = texts.validation.amountPositive;
      if (!isCalendarDate(input.date))
        fields.date = texts.validation.invalidDate;
      invalid(fields);
      const rows = ids.map(
        (id) =>
          context.get<ExpectedRow>(
            "SELECT * FROM treasury_expected_receipt WHERE id = ? AND deleted_at IS NULL",
            id
          ) ?? fail("EXPECTED_NOT_FOUND")
      );
      const first = rows[0] as ExpectedRow;
      if (
        rows.some(
          (row) =>
            row.status !== "waiting" || row.account_id !== first.account_id
        )
      )
        fail("EXPECTED_NOT_WAITING");
      const account = context.activeAccount(
        input.accountId ?? first.account_id
      );
      if (account.currency !== first.currency)
        fail("CURRENCY_MISMATCH", {
          expected: first.currency,
          actual: account.currency,
        });
      const gross = sum(rows.map((row) => row.gross));
      const commission = sum(rows.map((row) => row.commission));
      const expectedNet = sum(rows.map((row) => row.expected_net));
      const settlementId = newId();
      const description = clean(input.description);
      const statementLineId = input.statementLineId ?? null;
      const movements: Movement[] = [];
      // The payout's gross in and its commission out: the account moves by what arrived, the
      // commission is an expense of its own.
      const grossIn = input.amount + commission;
      if (grossIn > 0)
        movements.push(
          context.insertMovement({
            accountId: account.id,
            kind: "intermediary_collection",
            amount: asKurus(grossIn),
            date: input.date,
            rate: input.rate ?? null,
            rateDate: input.rateDate ?? null,
            groupId: settlementId,
            description,
            statementLineId,
            skipBalanceCheck: true,
          })
        );
      if (commission > 0)
        movements.push(
          context.insertMovement({
            accountId: account.id,
            kind: "commission",
            amount: asKurus(-commission),
            date: input.date,
            rate: input.rate ?? null,
            rateDate: input.rateDate ?? null,
            groupId: settlementId,
            description,
            // Kept back from what has just come in, whatever the account held before.
            skipBalanceCheck: true,
          })
        );
      // What arrived goes to the payouts in order; the last one takes any excess.
      let left: number = input.amount;
      const receipts = rows.map((row, index) => {
        const last = index === rows.length - 1;
        const got = last ? left : Math.min(row.expected_net, left);
        left -= got;
        stores.expectedReceipt.update(row.id, row.version, {
          status: got >= row.expected_net ? "received" : "short",
          received: got,
          received_date: input.date,
          statement_line_id: statementLineId,
          settlement_id: settlementId,
        });
        return toExpected(
          context.get<ExpectedRow>(
            "SELECT * FROM treasury_expected_receipt WHERE id = ?",
            row.id
          ) as ExpectedRow
        );
      });
      context.emit({
        type: "treasury.expected_settled",
        settlementId,
        receipts,
        movements,
      });
      return {
        settlementId,
        gross,
        commission,
        expectedNet,
        received: input.amount,
        difference: asKurus(input.amount - expectedNet),
        movementIds: movements.map((movement) => movement.id),
        receipts,
      };
    });

  const reverseExpectedSettlement = (
    settlementId: string,
    input: ReverseInput = {}
  ): ExpectedReceipt[] =>
    tx(() => {
      const rows = context.all<ExpectedRow>(
        "SELECT * FROM treasury_expected_receipt WHERE settlement_id = ? AND deleted_at IS NULL ORDER BY created_at, id",
        settlementId
      );
      if (rows.length === 0) fail("SETTLEMENT_NOT_FOUND");
      const legs = context
        .all<MovementRow>(
          `SELECT ${MOVEMENT_COLUMNS} FROM treasury_movement
           WHERE group_id = ? AND reversal_of IS NULL AND reversed_by IS NULL
           ORDER BY created_at DESC, id DESC`,
          settlementId
        )
        .map(toMovement);
      const date = input.date ?? context.today();
      const paid = (rows[0] as ExpectedRow).received_date as string;
      if (!isCalendarDate(date) || date < paid)
        invalid({ date: texts.validation.invalidDate });
      // The commission back first, so the account never dips below zero on the way.
      helpers.reverseLegs(legs, date, helpers.reasonOf(input.reason));
      const receipts = rows.map((row) => {
        stores.expectedReceipt.update(row.id, row.version, {
          status: "waiting",
          received: null,
          received_date: null,
          statement_line_id: null,
          settlement_id: null,
        });
        return toExpected(
          context.get<ExpectedRow>(
            "SELECT * FROM treasury_expected_receipt WHERE id = ?",
            row.id
          ) as ExpectedRow
        );
      });
      context.emit({
        type: "treasury.expected_settlement_reversed",
        settlementId,
        receipts,
      });
      return receipts;
    });

  return {
    listIntermediaryContracts,
    createIntermediaryContract,
    updateIntermediaryContract,
    generateExpected,
    cancelExpected,
    expectations,
    settleExpected,
    reverseExpectedSettlement,
  };
};

export { createIntermediary };
