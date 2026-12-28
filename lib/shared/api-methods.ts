import {
  createServiceClient,
  createServiceDispatcher,
} from "@handijitcom/data";
import type { ServiceDispatcher, ServiceInvoke } from "@handijitcom/data";

import type { TreasuryApi, TreasuryClient, TreasuryMethod } from "../types/api";
import { reviveTreasuryError } from "./errors";

/**
 * Every method of `TreasuryApi`, for the data process's bridge (`@handijitcom/data`'s service client
 * and dispatcher). Reads first, then writes; `TREASURY_WRITE_METHODS` names the writes, which a
 * read-only (expired) program refuses.
 */
const TREASURY_API_METHODS: readonly TreasuryMethod[] = [
  "getAccount",
  "listAccounts",
  "getMovement",
  "movements",
  "downPayments",
  "statement",
  "receiptData",
  "batchReceiptData",
  "posPending",
  "getCheque",
  "listCheques",
  "chequeRisk",
  "currentSession",
  "sessionSummary",
  "listSessions",
  "balances",
  "cashFlow",
  "listCategories",
  "listCostCenters",
  "listProjects",
  "getCreditDetail",
  "creditSummary",
  "listIntermediaryContracts",
  "expectations",
  "listReceiptBooks",
  "checkPrintedReceipt",
  "getDeposit",
  "listDeposits",
  "incomeExpense",
  "daySummary",
  "createAccount",
  "updateAccount",
  "setAccountActive",
  "takeBackAccount",
  "recordMovement",
  "recordReceipt",
  "recordPayment",
  "transfer",
  "reverseMovement",
  "takeBack",
  "refundParty",
  "settlePos",
  "enterCheques",
  "transitionCheques",
  "takeBackChequeStep",
  "setStatementLine",
  "addEndorsement",
  "openSession",
  "closeSession",
  "closeSessions",
  "reopenSession",
  "rebuildBalances",
  "createCategory",
  "updateCategory",
  "createCostCenter",
  "updateCostCenter",
  "createProject",
  "updateProject",
  "saveCreditDetail",
  "createIntermediaryContract",
  "updateIntermediaryContract",
  "generateExpected",
  "cancelExpected",
  "settleExpected",
  "reverseExpectedSettlement",
  "createReceiptBook",
  "updateReceiptBook",
  "receiveDeposit",
  "refundDeposit",
  "offsetDeposit",
  "reverseDepositEvent",
];

/** The methods that write. */
const TREASURY_WRITE_METHODS: readonly TreasuryMethod[] =
  TREASURY_API_METHODS.slice(TREASURY_API_METHODS.indexOf("createAccount"));

/** The error revivers of the module's client: a `TreasuryError` comes back as a `TreasuryError`. */
const TREASURY_ERROR_REVIVERS = { TreasuryError: reviveTreasuryError } as const;

/**
 * The renderer's half of the bridge: `TreasuryClient` over the program's `invoke` (one IPC channel
 * that carries the method's name and arguments). A refusal comes back as a `TreasuryError` with
 * its code and fields; a stale version as data's `DataError` (`VERSION_CONFLICT`).
 */
const createTreasuryClient = (invoke: ServiceInvoke): TreasuryClient =>
  createServiceClient<TreasuryApi, TreasuryMethod>({
    methods: TREASURY_API_METHODS,
    invoke,
    errors: TREASURY_ERROR_REVIVERS,
  });

/**
 * The data process's half: answers a `TreasuryClient`'s calls with the service, refuses the
 * writes while `readOnly()` is true (the license is not in force), and sends every
 * refusal as plain data so its code and fields cross the process.
 */
const createTreasuryDispatcher = (
  service: TreasuryApi,
  { readOnly }: { readOnly?: () => boolean } = {}
): ServiceDispatcher =>
  createServiceDispatcher<TreasuryApi, TreasuryMethod, undefined>({
    methods: TREASURY_API_METHODS,
    service,
    writes: TREASURY_WRITE_METHODS,
    ...(readOnly === undefined ? {} : { readOnly }),
  });

export {
  createTreasuryClient,
  createTreasuryDispatcher,
  TREASURY_API_METHODS,
  TREASURY_ERROR_REVIVERS,
  TREASURY_WRITE_METHODS,
};
