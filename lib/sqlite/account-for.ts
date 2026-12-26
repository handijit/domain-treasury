import { BASE_CURRENCY } from "@handijitcom/decimal";
import type {
  Account,
  AccountKind,
  CashSession,
  SessionSummary,
  TreasuryAccountId,
  TreasuryApi,
} from "@handijitcom/domain-treasury";

import type { Context } from "./context";

/** How a customer pays, or the business does: what decides the account. */
type AccountMethod = "cash" | "card" | "wire_transfer";

/** What `accountFor` takes. */
type AccountForInput = {
  method: AccountMethod;
  /** The account the user picked; its kind must fit the method. */
  accountId?: TreasuryAccountId | null;
  /** Default TRY. */
  currency?: string;
};

/** What `dayTills` takes. */
type DayTillsInput = {
  /** The day a till without an open one is opened on: a business day past midnight. Default today. */
  date?: string;
  /** Only the tills of this currency; left out, those of every currency. */
  currency?: string;
};

/** A till to be counted, with its open day. */
type DayTill = { account: Account; session: CashSession };

/** A till as the day end's screen reads it (`CashCloseTill`): `summary` is null while its day is not open. */
type TillToCount = {
  accountId: TreasuryAccountId;
  account: Account;
  summary: SessionSummary | null;
};

/**
 * By age, never by name: money that names no account keeps going to the same one whatever an
 * account added later is called.
 */
const byAge = (a: Account, b: Account): number =>
  a.createdAt === b.createdAt
    ? Number(a.id > b.id) - Number(a.id < b.id)
    : Number(a.createdAt > b.createdAt) - Number(a.createdAt < b.createdAt);

/** The active accounts of a kind that no record owns, the oldest first. */
const ownAccounts = (
  api: Pick<TreasuryApi, "listAccounts">,
  kind: AccountKind
): Account[] =>
  api
    .listAccounts({ kind })
    .filter(({ ownerType }) => ownerType === null)
    .sort(byAge);

const KIND_OF: Readonly<Record<AccountMethod, "cash" | "pos" | "bank">> = {
  cash: "cash",
  card: "pos",
  wire_transfer: "bank",
};

/** The account `accountFor` gives money to when none is picked; null while there is none. */
const createDefaultAccount =
  (api: Pick<TreasuryApi, "listAccounts">) =>
  ({
    method,
    currency = BASE_CURRENCY,
  }: Omit<AccountForInput, "accountId">): Account | null =>
    ownAccounts(api, KIND_OF[method]).find(
      (each) => each.currency === currency
    ) ?? null;

/**
 * The account money goes to or comes out of by how it is paid: cash is the till's, always in its
 * open day (one is opened at what the till holds when none is: cash moved while it was closed
 * would be counted again as a difference); a card is the POS's and a transfer the bank's. Without
 * a picked account it is the oldest active one of the kind and currency that no record owns; one
 * is made only when there is none. The program does not know what that bank holds (it sees only
 * the transfers it books), so it may go below zero.
 */
const createAccountFor =
  (
    context: Context,
    api: Pick<
      TreasuryApi,
      | "listAccounts"
      | "createAccount"
      | "updateAccount"
      | "currentSession"
      | "openSession"
    >
  ) =>
  ({ method, accountId, currency = BASE_CURRENCY }: AccountForInput): Account =>
    context.tx(() => {
      const kind: AccountKind = KIND_OF[method];
      const { texts } = context;
      let account: Account;
      if (accountId != null) {
        account = context.activeAccount(accountId);
        if (account.kind !== kind)
          context.fail(
            "ACCOUNT_KIND_NOT_ALLOWED",
            { kinds: texts.accountKinds[kind] },
            { accountId: texts.validation.required }
          );
      } else {
        account =
          createDefaultAccount(api)({ method, currency }) ??
          api.createAccount({
            kind,
            name: texts.defaultAccounts[kind],
            currency,
          });
        if (kind === "bank" && !account.allowNegative)
          account = api.updateAccount(account.id, account.version, {
            allowNegative: true,
          });
      }
      if (kind === "cash" && api.currentSession(account.id) === null)
        api.openSession({ accountId: account.id, date: context.today() });
      return account;
    });

/** Every till a day end counts: the lira's, or the asked currency's, before the others. */
const tillsOf = (
  api: Pick<TreasuryApi, "listAccounts">,
  currency: string | undefined
): { first: string; own: Account[]; others: Account[] } => {
  const first = currency ?? BASE_CURRENCY;
  const tills = ownAccounts(api, "cash");
  return {
    first,
    own: tills.filter((each) => each.currency === first),
    others:
      currency === undefined
        ? tills.filter((each) => each.currency !== first)
        : [],
  };
};

/** The tills of `dayTills` in its order, read without opening a day or adding a till. */
const createTillsToCount =
  (
    api: Pick<TreasuryApi, "listAccounts" | "currentSession" | "sessionSummary">
  ) =>
  ({ currency }: Pick<DayTillsInput, "currency"> = {}): TillToCount[] => {
    const { own, others } = tillsOf(api, currency);
    return [...own, ...others].map((account) => {
      const session = api.currentSession(account.id);
      return {
        accountId: account.id,
        account,
        summary: session === null ? null : api.sessionSummary(session.id),
      };
    });
  };

/**
 * The tills a day end counts: every active one that no record owns, each with its day open (at
 * what it holds when it was not), so none is left out of the count. The first is the one
 * `accountFor` gives cash to; then its currency's others, then the other currencies', each the
 * oldest first. A file without a till of the currency gets one.
 */
const createDayTills =
  (
    context: Context,
    api: Pick<
      TreasuryApi,
      "listAccounts" | "createAccount" | "currentSession" | "openSession"
    >
  ) =>
  ({ date, currency }: DayTillsInput = {}): DayTill[] =>
    context.tx(() => {
      const { first, own, others } = tillsOf(api, currency);
      if (own.length === 0)
        own.push(
          api.createAccount({
            kind: "cash",
            name: context.texts.defaultAccounts.cash,
            currency: first,
          })
        );
      return [...own, ...others].map((account) => ({
        account,
        session:
          api.currentSession(account.id) ??
          api.openSession({
            accountId: account.id,
            date: date ?? context.today(),
          }),
      }));
    });

export {
  createAccountFor,
  createDayTills,
  createDefaultAccount,
  createTillsToCount,
};
export type {
  AccountForInput,
  AccountMethod,
  DayTill,
  DayTillsInput,
  TillToCount,
};
