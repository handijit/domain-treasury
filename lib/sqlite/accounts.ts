import { fillText } from "@handijitcom/app-kit";
import { searchWords, uniqueKey } from "@handijitcom/data";
import type { TableSpec } from "@handijitcom/data";
import type { SqlValue } from "@handijitcom/data/sqlite";
import { BASE_CURRENCY } from "@handijitcom/decimal";
import type {
  Account,
  AccountInput,
  AccountKind,
  AccountPatch,
  AccountQuery,
  MovementId,
  TreasuryAccountId,
  TreasuryApi,
} from "@handijitcom/domain-treasury";
import {
  ACCOUNT_KINDS,
  CREDIT_ACCOUNT_KINDS,
  validateAccountInput,
  validateAccountPatch,
} from "@handijitcom/domain-treasury";
import { compareTr, formatIban } from "@handijitcom/tr";
import { currencyLabelOf } from "@handijitcom/tr-codes";

import type { Context } from "./context";
import type { AccountRow } from "./rows";
import { ACCOUNT_KIND_SQL, ACCOUNT_SELECT, toAccount } from "./rows";
import { TREASURY_TABLES } from "./tables";

/**
 * Whether a record of the module names the account `?1`, but for its opening balance: every column
 * that refers to an account is asked, so a new table is not forgotten. The balance is derived.
 */
const ACCOUNT_USED_SQL = Object.values<TableSpec>(TREASURY_TABLES)
  .filter(({ name }) => name !== TREASURY_TABLES.balance.name)
  .flatMap(({ columns, name }) =>
    Object.entries(columns)
      .filter(
        ([, { references }]) => references === TREASURY_TABLES.account.name
      )
      .map(
        ([column]) =>
          `SELECT 1 FROM ${name} WHERE ${column} = ?1${
            name === TREASURY_TABLES.movement.name
              ? " AND kind <> 'opening'"
              : ""
          }`
      )
  )
  .join(" UNION ALL ");

const clean = (value: string | null | undefined): string | null => {
  const trimmed = value?.trim() ?? "";
  return trimmed === "" ? null : trimmed;
};

/** An IBAN the validation passed, in its storage form: upper case, no spaces. */
const cleanIban = (value: string | null | undefined): string | null => {
  const trimmed = clean(value);
  return trimmed === null
    ? null
    : (formatIban(trimmed) as string).replaceAll(" ", "");
};

/** The folded key of a code (data contract §8.4): "IŞIK" and "ışık" are the same code. */
const codeKey = (code: string | null): string | null =>
  code === null ? null : uniqueKey(code);

/**
 * The kinds version 1's `kind` check cannot hold, stored as their detail under the kind they
 * belong to: a term deposit is a bank account, a lease a loan.
 */
const STORED_KIND: Partial<Record<AccountKind, AccountKind>> = {
  term_deposit: "bank",
  lease: "loan",
};

/** An account's owner record: both parts or neither (the validation holds them together). */
const ownerOf = (
  input: Pick<AccountInput, "ownerType" | "ownerId">
): { type: string | null; id: string | null } => ({
  type: input.ownerType ?? null,
  id: input.ownerId ?? null,
});

/** The order the screens list accounts in: by kind, then by name in Turkish order (§8.3). */
const sortAccounts = (accounts: Account[]): Account[] =>
  accounts.sort(
    (a, b) =>
      ACCOUNT_KINDS.indexOf(a.kind) - ACCOUNT_KINDS.indexOf(b.kind) ||
      compareTr(a.name, b.name) ||
      a.id.localeCompare(b.id)
  );

const createAccounts = (
  context: Context,
  { reverseMovement }: Pick<TreasuryApi, "reverseMovement">
): Pick<
  TreasuryApi,
  | "createAccount"
  | "updateAccount"
  | "setAccountActive"
  | "takeBackAccount"
  | "getAccount"
  | "listAccounts"
> => {
  const { tx, texts, fail, invalid, stores } = context;

  const assertCodeFree = (
    code: string | null,
    exceptId: TreasuryAccountId | null
  ): void => {
    if (
      code !== null &&
      context.get(
        "SELECT 1 FROM treasury_account WHERE code_key = ? AND deleted_at IS NULL AND id IS NOT ?",
        codeKey(code),
        exceptId
      ) !== undefined
    ) {
      fail(
        "DUPLICATE_CODE",
        { code },
        { code: fillText(texts.errors.DUPLICATE_CODE, { code }) }
      );
    }
  };

  const assertOwnerFree = (
    owner: { type: string | null; id: string | null },
    currency: string,
    exceptId: TreasuryAccountId | null
  ): void => {
    if (
      owner.type !== null &&
      context.get(
        `SELECT 1 FROM treasury_account WHERE owner_type = ? AND owner_id = ? AND currency = ?
           AND deleted_at IS NULL AND id IS NOT ?`,
        owner.type,
        owner.id,
        currency,
        exceptId
      ) !== undefined
    ) {
      fail("DUPLICATE_OWNER", { currency: currencyLabelOf(currency) });
    }
  };

  const assertSettlementAccount = (
    id: TreasuryAccountId | null | undefined
  ): void => {
    if (id === null || id === undefined) return;
    if (context.account(id).kind !== "bank") {
      fail("ACCOUNT_KIND_NOT_ALLOWED", { kinds: texts.accountKinds.bank });
    }
  };

  const createAccount = (input: AccountInput): Account =>
    tx(() => {
      invalid(validateAccountInput(input, texts));
      const code = clean(input.code);
      assertCodeFree(code, null);
      assertSettlementAccount(input.settlementAccountId);
      const allowNegative =
        input.allowNegative ?? CREDIT_ACCOUNT_KINDS.includes(input.kind);
      const owner = ownerOf(input);
      assertOwnerFree(owner, input.currency ?? BASE_CURRENCY, null);
      const row = stores.account.insert({
        kind: STORED_KIND[input.kind] ?? input.kind,
        kind_detail: STORED_KIND[input.kind] === undefined ? null : input.kind,
        owner_type: owner.type,
        owner_id: owner.id,
        name: input.name.trim(),
        code,
        code_key: codeKey(code),
        currency: input.currency ?? BASE_CURRENCY,
        bank_name: clean(input.bankName),
        branch: clean(input.branch),
        iban: cleanIban(input.iban),
        account_no: clean(input.accountNo),
        credit_limit: input.creditLimit ?? null,
        commission_ppm: input.commissionPpm ?? null,
        settlement_days: input.settlementDays ?? null,
        settlement_account_id: input.settlementAccountId ?? null,
        allow_negative: allowNegative,
        is_active: true,
        note: clean(input.note),
      });
      const id = row.id as TreasuryAccountId;
      const opening = input.openingBalance ?? 0;
      if (opening !== 0) {
        context.insertMovement({
          accountId: id,
          kind: "opening",
          amount: input.openingBalance as NonNullable<
            AccountInput["openingBalance"]
          >,
          date: input.openingDate ?? context.today(),
          rate: input.openingRate ?? null,
          rateDate: input.openingRateDate ?? null,
          skipBalanceCheck: true,
        });
      }
      return context.account(id);
    });

  const updateAccount = (
    id: TreasuryAccountId,
    version: number,
    patch: AccountPatch
  ): Account =>
    tx(() => {
      const current = context.account(id);
      invalid(validateAccountPatch(patch, texts));
      const has = (key: keyof AccountPatch): boolean => key in patch;
      const changes: Record<string, unknown> = {};
      if (has("name")) changes.name = (patch.name as string).trim();
      if (has("code")) {
        const code = clean(patch.code);
        assertCodeFree(code, id);
        changes.code = code;
        changes.code_key = codeKey(code);
      }
      if (has("settlementAccountId")) {
        const settlement = patch.settlementAccountId ?? null;
        if (settlement === id) {
          fail("ACCOUNT_KIND_NOT_ALLOWED", {
            kinds: texts.accountKinds.bank,
          });
        }
        assertSettlementAccount(settlement);
        changes.settlement_account_id = settlement;
      }
      if (has("bankName")) changes.bank_name = clean(patch.bankName);
      if (has("branch")) changes.branch = clean(patch.branch);
      if (has("iban")) changes.iban = cleanIban(patch.iban);
      if (has("accountNo")) changes.account_no = clean(patch.accountNo);
      if (has("creditLimit")) changes.credit_limit = patch.creditLimit ?? null;
      if (has("commissionPpm"))
        changes.commission_ppm = patch.commissionPpm ?? null;
      if (has("settlementDays"))
        changes.settlement_days = patch.settlementDays ?? null;
      if (has("allowNegative"))
        changes.allow_negative = patch.allowNegative ?? false;
      if (has("note")) changes.note = clean(patch.note);
      if (has("ownerType") || has("ownerId")) {
        const owner = ownerOf(patch);
        assertOwnerFree(owner, current.currency, id);
        changes.owner_type = owner.type;
        changes.owner_id = owner.id;
      }
      stores.account.update(current.id, version, changes);
      return context.account(id);
    });

  const setAccountActive = (
    id: TreasuryAccountId,
    version: number,
    isActive: boolean
  ): Account =>
    tx(() => {
      const current = context.account(id);
      if (!isActive && current.balance !== 0) {
        fail("BALANCE_NOT_ZERO", {
          name: current.name,
          balance: context.money(current.balance, current.currency),
        });
      }
      stores.account.update(current.id, version, { is_active: isActive });
      return context.account(id);
    });

  const takeBackAccount = (
    id: TreasuryAccountId,
    version: number,
    reason: string | null = null
  ): Account | null =>
    tx(() => {
      const live = context.all<{ id: MovementId; kind: string }>(
        `SELECT id, kind FROM treasury_movement
         WHERE account_id = ? AND reversed_by IS NULL AND reversal_of IS NULL LIMIT 2`,
        id
      );
      // Money the user wrote since keeps the opening balance too.
      const [opening] = live;
      if (live.length === 1 && opening?.kind === "opening")
        reverseMovement(opening.id, { reason });
      if (context.get(`${ACCOUNT_USED_SQL} LIMIT 1`, id) === undefined) {
        stores.account.remove(id, version);
        return null;
      }
      return setAccountActive(id, version, false);
    });

  const listAccounts = ({
    kind,
    includeInactive,
    search,
    ownerType,
    ownerId,
  }: AccountQuery = {}): Account[] => {
    const where = ["a.deleted_at IS NULL"];
    const params: SqlValue[] = [];
    if (kind !== null && kind !== undefined) {
      where.push(`${ACCOUNT_KIND_SQL} = ?`);
      params.push(kind);
    }
    if (ownerType != null) {
      where.push("a.owner_type = ? AND a.owner_id = ?");
      params.push(ownerType, ownerId ?? "");
    }
    if (includeInactive !== true) where.push("a.is_active = 1");
    for (const word of searchWords(search ?? "", 8)) {
      where.push("a.search LIKE ?");
      params.push(`%${word}%`);
    }
    return sortAccounts(
      context
        .all<AccountRow>(
          `${ACCOUNT_SELECT} WHERE ${where.join(" AND ")}`,
          ...params
        )
        .map(toAccount)
    );
  };

  return {
    createAccount,
    updateAccount,
    setAccountActive,
    takeBackAccount,
    getAccount: (id) => context.account(id),
    listAccounts,
  };
};

export { createAccounts, sortAccounts };
