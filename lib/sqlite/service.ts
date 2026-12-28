import type { CashBridge } from "@handijitcom/domain-party";
import type {
  Account,
  PartyAccountId,
  TreasuryApi,
} from "@handijitcom/domain-treasury";
import type { DataContext } from "@handijitcom/data/sqlite";

import type {
  AccountForInput,
  DayTill,
  DayTillsInput,
  TillToCount,
} from "./account-for";
import {
  createAccountFor,
  createDayTills,
  createTillsToCount,
  createDefaultAccount,
} from "./account-for";
import { createAccounts } from "./accounts";
import { createCashBridge } from "./cash-bridge";
import { createCheques } from "./cheques";
import type { TreasuryServiceOptions } from "./context";
import { createContext } from "./context";
import { createCredit } from "./credit";
import { createDeposits } from "./deposits";
import { createDimensions } from "./dimensions";
import { createIntermediary } from "./intermediary";
import { createMoneyBack } from "./money-back";
import { createMovementList } from "./movement-list";
import { createMovements } from "./movements";
import { createPartyMerge } from "./party-merge";
import { createPartyRefund } from "./party-refund";
import { createReceiptBooks } from "./receipt-books";
import type { RemovePartyMoneyInput } from "./removal";
import { createPartyMoneyRemoval } from "./removal";
import { createReports } from "./reports";
import { createSessions } from "./sessions";
import { createTakeBack, createTillOpener } from "./take-back";

/**
 * The module's service: every method of `TreasuryApi`, synchronous, over the host's data context,
 * and the cash side of `@handijitcom/domain-party`'s collections (`cashBridge`, its `CashBridge`).
 */
type TreasuryService = TreasuryApi & {
  /**
   * Pass it to `createCariStore`'s `cash` option: the ledger's collections write the cash side
   * here.
   */
  cashBridge: CashBridge;
  /**
   * The account a payment method's money goes to or comes out of, ready to be written on: the
   * till's day is open, and a file without an account of the kind gets one.
   */
  accountFor: (input: AccountForInput) => Account;
  /**
   * The account `accountFor` gives money to when none is picked, without making one or opening a
   * till's day; null while there is none.
   */
  defaultAccount: (input: Omit<AccountForInput, "accountId">) => Account | null;
  /**
   * The tills a day end counts, each with its day open: every active one that no record owns, the
   * one `accountFor` gives cash to first.
   */
  dayTills: (input?: DayTillsInput) => DayTill[];
  /**
   * The same tills for the day end's screen: nothing is opened or added, so a till whose day is not
   * open has no `summary`, and a file without a till has no row.
   */
  tillsToCount: (input?: Pick<DayTillsInput, "currency">) => TillToCount[];
  /**
   * Moves everything of one party account to another, for domain-party's `onAccountMerge`.
   * Answers how many rows moved per `table.column`.
   */
  movePartyAccount: (
    fromId: PartyAccountId,
    toId: PartyAccountId,
    reason?: string | null
  ) => Record<string, number>;
  /**
   * Takes a removed customer's or vehicle's money out of the tills, inside the transaction that
   * removes the rest: the lines (or the part of one that was paid for what goes), the deposits
   * and the cheques in the portfolio. Before the party's own movements go, which the lines name.
   */
  removePartyMoney: (input: RemovePartyMoneyInput) => void;
};

/**
 * The cash and bank service over the host's `@handijitcom/data` context (`createDataContext` in
 * the data process), after `migrateDataTables`, `migrateCariSchema` and `migrateTreasurySchema`
 * ran. Main records go through data's record store (common columns, the optimistic lock, the
 * folded `search` text, the journal), ledger rows are only added, numbers come from data's
 * series and the derived balances are kept in the same transaction. Every write runs in one
 * transaction with its party postings and its events, nested in the host's when it has one
 * open; a refused write throws a `TreasuryError` and leaves nothing behind, a stale `version`
 * throws data's `VERSION_CONFLICT`.
 */
const createTreasuryService = (
  data: DataContext,
  options: TreasuryServiceOptions = {}
): TreasuryService => {
  const context = createContext(data, options);
  const dimensions = createDimensions(context);
  const books = createReceiptBooks(context);
  const movements = createMovements(context, {
    assertMovementDimensions: dimensions.assertMovementDimensions,
    assertPrinted: books.assertPrinted,
    reasonRequired: options.requireReversalReason === true,
  });
  const sessions = createSessions(context, {
    transfer: movements.api.transfer,
    reverseLegs: movements.reverseLegs,
  });
  const undo = {
    reverseLegs: movements.reverseLegs,
    reasonOf: movements.reasonOf,
  };
  const openTill = createTillOpener(context, sessions.openSession);
  const moneyBack = createMoneyBack(context, {
    openTill,
    reverseLegs: movements.reverseLegs,
  });
  const takeBack = createTakeBack(context, {
    reverseMovement: movements.api.reverseMovement,
    openSession: sessions.openSession,
    legsOf: movements.legsOf,
    reasonOf: movements.reasonOf,
  });
  const api: TreasuryApi = {
    ...createAccounts(context, movements.api),
    ...movements.api,
    ...createMovementList(context),
    ...takeBack,
    ...createPartyRefund(context, {
      ...takeBack,
      recordMovement: movements.api.recordMovement,
      openTill,
    }),
    ...createCheques(context, { moneyBack, reasonOf: movements.reasonOf }),
    ...sessions,
    ...createReports(context, () =>
      dimensions.api.listCategories({ includeInactive: true })
    ),
    ...dimensions.api,
    ...books.api,
    ...createCredit(context),
    ...createIntermediary(context, undo),
    ...createDeposits(context, {
      moneyBack,
      reasonOf: movements.reasonOf,
      assertPrinted: books.assertPrinted,
    }),
  };
  return {
    ...api,
    cashBridge: createCashBridge(context, api),
    accountFor: createAccountFor(context, api),
    defaultAccount: createDefaultAccount(api),
    dayTills: createDayTills(context, api),
    tillsToCount: createTillsToCount(api),
    movePartyAccount: createPartyMerge(context),
    removePartyMoney: createPartyMoneyRemoval(context, api),
  };
};

export { createTreasuryService };
export type { TreasuryService };
