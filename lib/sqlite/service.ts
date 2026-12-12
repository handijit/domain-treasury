import type { CashBridge } from "@handijitcom/domain-party";
import type { TreasuryApi } from "@handijitcom/domain-treasury";
import type { DataContext } from "@handijitcom/data/sqlite";

import { createAccounts } from "./accounts";
import { createCashBridge } from "./cash-bridge";
import { createCheques } from "./cheques";
import type { TreasuryServiceOptions } from "./context";
import { createContext } from "./context";
import { createCredit } from "./credit";
import { createDeposits } from "./deposits";
import { createDimensions } from "./dimensions";
import { createIntermediary } from "./intermediary";
import { createMovements } from "./movements";
import { createReceiptBooks } from "./receipt-books";
import { createReports } from "./reports";
import { createSessions } from "./sessions";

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
  const undo = {
    reverseLegs: movements.reverseLegs,
    reasonOf: movements.reasonOf,
  };
  const api: TreasuryApi = {
    ...createAccounts(context),
    ...movements.api,
    ...createCheques(context),
    ...createSessions(context, movements.api.transfer),
    ...createReports(context, () =>
      dimensions.api.listCategories({ includeInactive: true })
    ),
    ...dimensions.api,
    ...books.api,
    ...createCredit(context),
    ...createIntermediary(context, undo),
    ...createDeposits(context, { ...undo, assertPrinted: books.assertPrinted }),
  };
  return { ...api, cashBridge: createCashBridge(context, api) };
};

export { createTreasuryService };
export type { TreasuryService };
