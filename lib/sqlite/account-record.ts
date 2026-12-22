import { mergeTexts } from "@handijitcom/app-kit";
import type {
  Account,
  AccountInput,
  AccountKind,
  AccountPatch,
  FieldErrors,
  TreasuryAccountId,
  TreasuryApi,
  TreasuryTextOverrides,
} from "@handijitcom/domain-treasury";
import {
  ACCOUNT_KINDS,
  CREDIT_ACCOUNT_KINDS,
  TREASURY_TEXTS,
  treasuryError,
} from "@handijitcom/domain-treasury";
import { compareTr } from "@handijitcom/tr";

/** An account as its record answers it (`@handijitcom/engine-kit`'s `RecordServiceRow`). */
type AccountRecordRow = Readonly<Record<string, unknown>> & {
  readonly id: string;
  readonly version: number;
};

type RecordItem = { readonly id: string; readonly version: number };

/** The accounts as `@handijitcom/engine-kit`'s `RecordService`: `serviceRecordOps` takes it. */
type AccountRecord = {
  readonly list: (query: {
    readonly search: string;
    readonly filters: Readonly<Record<string, unknown>>;
    readonly sort: {
      readonly field: string;
      readonly direction: "asc" | "desc";
    };
    readonly offset: number;
    readonly limit: number;
  }) => { readonly rows: readonly AccountRecordRow[]; readonly total: number };
  readonly get: (id: string) => AccountRecordRow | null;
  readonly save: (
    save: {
      readonly id: string | null;
      readonly version: number | null;
      readonly values: Readonly<Record<string, unknown>>;
    },
    previous: AccountRecordRow | null
  ) => string;
  /** Makes the account passive: it keeps its history. */
  readonly remove: (item: RecordItem) => void;
  /** Takes the opening balance an import wrote back first, then makes the account passive. */
  readonly undoInsert: (item: RecordItem) => void;
};

type AccountRecordOptions = {
  /**
   * The kinds of account the record serves; another kind's account is not there for it. The
   * first is a new account's when the save names none. Default every kind.
   */
  readonly kinds?: readonly AccountKind[];
  /** The program's words over `TREASURY_TEXTS`, as `createTreasuryService` takes them. */
  readonly texts?: TreasuryTextOverrides;
  /** The program's day, which dates an opening balance; default the file's clock. */
  readonly today?: () => string;
};

/** The record's fields a save may change, and the account's own names for them. */
const PATCH_FIELDS = {
  name: "name",
  code: "code",
  bank_name: "bankName",
  branch: "branch",
  iban: "iban",
  account_no: "accountNo",
  credit_limit: "creditLimit",
  commission_ppm: "commissionPpm",
  settlement_days: "settlementDays",
  settlement_account_id: "settlementAccountId",
  allow_negative: "allowNegative",
  note: "note",
} as const satisfies Record<string, keyof AccountPatch>;

const rowOf = (account: Account): AccountRecordRow => ({
  id: account.id,
  version: account.version,
  created_at: account.createdAt,
  updated_at: account.updatedAt,
  deleted_at: null,
  kind: account.kind,
  currency: account.currency,
  is_active: account.isActive,
  balance: account.balance,
  ...Object.fromEntries(
    Object.entries(PATCH_FIELDS).map(([field, key]) => [field, account[key]])
  ),
});

/** Only the fields the save gives, by the account's names: the rest stay as they are. */
const patchOf = (values: Readonly<Record<string, unknown>>): AccountPatch =>
  Object.fromEntries(
    Object.entries(PATCH_FIELDS).flatMap(([field, key]) => {
      if (!(field in values)) return [];
      // An emptied name is refused by the service with its sentence, not thrown on.
      return [[key, values[field] ?? (field === "name" ? "" : null)]];
    })
  );

/** Text in Turkish order, numbers and booleans by value; an empty value last either way. */
const compareValues = (a: unknown, b: unknown, sign: number): number => {
  if (a == null || b == null) return Number(a == null) - Number(b == null);
  return (
    sign *
    (typeof a === "string" ? compareTr(a, b as string) : Number(a) - Number(b))
  );
};

/** The row's field a filter asks about: its id by the field's name, `active` for `is_active`. */
const filteredField = (id: string): string =>
  id === "active" ? "is_active" : id.replaceAll("-", "_");

/** Whether a row passes the list's filters: any of the values given, or yes or no. */
const passes = (
  row: AccountRecordRow,
  filters: Readonly<Record<string, unknown>>
): boolean =>
  Object.entries(filters).every(([id, wanted]) => {
    const value = row[filteredField(id)];
    return Array.isArray(wanted)
      ? wanted.length === 0 || wanted.includes(value)
      : typeof wanted !== "boolean" || value === wanted;
  });

/**
 * The cash, bank and card accounts as a record of the engine's own (`ACCOUNT_FIELDS`): a till of
 * the service program, "Kasa ve banka" of a bookkeeper. A save writes only the fields it gives,
 * so an IBAN the form does not show stays; a removal makes the account passive, for it keeps its
 * movements.
 */
const accountRecord = (
  treasury: Pick<
    TreasuryApi,
    | "listAccounts"
    | "createAccount"
    | "updateAccount"
    | "setAccountActive"
    | "statement"
    | "reverseMovement"
  >,
  { kinds = ACCOUNT_KINDS, texts: overrides, today }: AccountRecordOptions = {}
): AccountRecord => {
  const texts = mergeTexts(TREASURY_TEXTS, overrides);
  const accounts = (search?: string): Account[] =>
    treasury
      .listAccounts({ includeInactive: true, ...(search ? { search } : {}) })
      .filter((account) => kinds.includes(account.kind));

  const setActive = (id: string, version: number, isActive: boolean): string =>
    treasury.setAccountActive(id as TreasuryAccountId, version, isActive).id;

  const create = (values: Readonly<Record<string, unknown>>): string => {
    const kind = (values["kind"] ?? kinds[0]) as AccountKind;
    const opening = (values["opening_balance"] ?? null) as number | null;
    const rate = values["opening_rate"] ?? null;
    const account = treasury.createAccount({
      name: "",
      ...patchOf(values),
      kind,
      ...(values["currency"] == null
        ? {}
        : { currency: values["currency"] as string }),
      ...(opening === null
        ? {}
        : {
            // A card, a loan and a lease start with what is owed on them.
            openingBalance: (CREDIT_ACCOUNT_KINDS.includes(kind)
              ? -opening
              : opening) as NonNullable<AccountInput["openingBalance"]>,
            ...(today === undefined ? {} : { openingDate: today() }),
            ...(rate === null
              ? {}
              : {
                  openingRate: rate as NonNullable<AccountInput["openingRate"]>,
                }),
          }),
    });
    return values["is_active"] === false
      ? setActive(account.id, account.version, false)
      : account.id;
  };

  const change = (
    version: number,
    values: Readonly<Record<string, unknown>>,
    previous: AccountRecordRow
  ): string => {
    const fields: FieldErrors = {};
    for (const field of ["kind", "currency"])
      if (values[field] != null && values[field] !== previous[field])
        fields[field] = texts.validation.fixedAfterCreate;
    for (const field of ["opening_balance", "opening_rate"])
      if (values[field]) fields[field] = texts.validation.fixedAfterCreate;
    if (Object.keys(fields).length > 0)
      throw treasuryError(texts, "INVALID_INPUT", {}, fields);
    const id = previous.id as TreasuryAccountId;
    const patch = patchOf(values);
    const current =
      Object.keys(patch).length === 0
        ? version
        : treasury.updateAccount(id, version, patch).version;
    const isActive = values["is_active"];
    return typeof isActive === "boolean" && isActive !== previous["is_active"]
      ? setActive(id, current, isActive)
      : id;
  };

  return {
    list: ({ search, filters, sort, offset, limit }) => {
      const sign = sort.direction === "desc" ? -1 : 1;
      const rows = accounts(search)
        .map(rowOf)
        .filter((row) => passes(row, filters))
        .sort((a, b) => compareValues(a[sort.field], b[sort.field], sign));
      return { rows: rows.slice(offset, offset + limit), total: rows.length };
    },
    get: (id) => {
      const account = accounts().find((each) => each.id === id);
      return account === undefined ? null : rowOf(account);
    },
    save: ({ version, values }, previous) =>
      previous === null
        ? create(values)
        : change(version as number, values, previous),
    remove: ({ id, version }) => {
      setActive(id, version, false);
    },
    undoInsert: ({ id, version }) => {
      const live = treasury
        .statement({ accountId: id as TreasuryAccountId })
        .rows.filter(
          (row) => row.reversedBy === null && row.reversalOf === null
        );
      // Anything but the import's own opening line is the user's: the balance then refuses.
      const [opening] = live;
      if (live.length === 1 && opening?.kind === "opening")
        treasury.reverseMovement(opening.id, { reason: texts.importUndone });
      setActive(id, version, false);
    },
  };
};

export { accountRecord };
export type { AccountRecord, AccountRecordOptions, AccountRecordRow };
