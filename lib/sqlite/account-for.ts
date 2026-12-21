import { BASE_CURRENCY } from "@handijitcom/decimal";
import type {
  Account,
  AccountKind,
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

const KIND_OF: Readonly<Record<AccountMethod, "cash" | "pos" | "bank">> = {
  cash: "cash",
  card: "pos",
  wire_transfer: "bank",
};

/**
 * The account money goes to or comes out of by how it is paid: cash is the till's, always in its
 * open day (one is opened at what the till holds when none is: cash moved while it was closed
 * would be counted again as a difference); a card is the POS's and a transfer the bank's. Without
 * a picked account it is the first active one of the kind and currency that no record owns; one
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
          api
            .listAccounts({ kind })
            .find(
              (each) => each.currency === currency && each.ownerType === null
            ) ??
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

export { createAccountFor };
export type { AccountForInput, AccountMethod };
