import { describe, expect, test } from "vitest";

import * as pure from "../lib/index";
import * as react from "../lib/react";
import * as sqlite from "../lib/sqlite";
import * as testing from "../lib/testing";

// The public surface of every entry, name for name (NPM_PACKAGE.md section 12): a name missing
// or added here is a breaking change or a new feature, never an accident.

const PURE_EXPORTS = [
  "ACCOUNT_FIELDS",
  "ACCOUNT_KINDS",
  "BATCH_PREFIX",
  "CATEGORY_KINDS",
  "CHEQUE_DIRECTIONS",
  "CHEQUE_KINDS",
  "CHEQUE_STATUSES",
  "CHEQUE_TRANSITIONS",
  "CREDIT_ACCOUNT_KINDS",
  "DENOMINATIONS",
  "DEPOSIT_KINDS",
  "ENTRY_STATUS",
  "INTERMEDIARY_KINDS",
  "MOVEMENT_KINDS",
  "NUMBERED_KINDS",
  "OPEN_RECEIVED",
  "PAYMENT_METHODS",
  "TREASURY_API_METHODS",
  "TREASURY_ERROR_REVIVERS",
  "TREASURY_RECORD_TYPES",
  "TREASURY_REFUSAL_CODES",
  "TREASURY_TEMPLATE_KEYS",
  "TREASURY_TEXTS",
  "TREASURY_WRITE_METHODS",
  "TreasuryError",
  "cashDayReport",
  "collectedTodayTile",
  "commonNextStatuses",
  "countDifference",
  "countTotal",
  "countedMovementSql",
  "createTreasuryClient",
  "createTreasuryDispatcher",
  "denominationsOf",
  "fieldErrorsOf",
  "findTransition",
  "hasErrors",
  "isTreasuryError",
  "nextStatuses",
  "receiptLiveData",
  "receiptPrintData",
  "sessionPrintData",
  "takesBackSql",
  "treasuryError",
  "treasuryTemplates",
  "validateAccountInput",
  "validateAccountPatch",
  "validateCategoryInput",
  "validateChequeInput",
  "validateCreditDetailInput",
  "validateDepositInput",
  "validateDimensionInput",
  "validateIntermediaryContractInput",
  "validateMovementInput",
  "validateReceiptBookInput",
  "validateTransferInput",
  "formatCashDifference",
];

const SQLITE_EXPORTS = [
  "TREASURY_MODULE",
  "TREASURY_SCHEMA_SQL",
  "TREASURY_SCHEMA_STEPS",
  "TREASURY_SCHEMA_VERSION",
  "TREASURY_TABLES",
  "accountRecord",
  "createTreasuryService",
  "migrateTreasurySchema",
  "treasurySchemaVersion",
];

const REACT_EXPORTS = [
  "AccountForm",
  "AccountsScreen",
  "CashCloseWizard",
  "CashFlowScreen",
  "ChequeEntryDialog",
  "ChequeMoveDialog",
  "ChequesScreen",
  "ExpenseDialog",
  "MovementDialog",
  "PosSettlementDialog",
  "ReverseMovementDialog",
  "StatementScreen",
  "TransferDialog",
  "TreasuryProvider",
  "TreasuryTextsProvider",
  "formatCashDifference",
  "useAccept",
  "useTreasury",
  "useTreasuryTexts",
];

const TESTING_EXPORTS = ["asTreasuryClient"];

describe("the public surface", () => {
  test.each([
    ["@handijitcom/domain-treasury", pure, PURE_EXPORTS],
    ["@handijitcom/domain-treasury/sqlite", sqlite, SQLITE_EXPORTS],
    ["@handijitcom/domain-treasury/react", react, REACT_EXPORTS],
    ["@handijitcom/domain-treasury/testing", testing, TESTING_EXPORTS],
  ])("%s exports exactly its list", (_entry, entry, expected) => {
    expect(Object.keys(entry).sort()).toEqual([...expected].sort());
  });

  test("the record types other modules name, and the tables, all `treasury_`", () => {
    expect(pure.TREASURY_RECORD_TYPES).toMatchObject({
      account: "treasury.account",
      movement: "treasury.movement",
      batch: "treasury.batch",
    });
    expect(Object.isFrozen(pure.TREASURY_REFUSAL_CODES)).toBe(true);
    expect(
      Object.values(sqlite.TREASURY_TABLES).every((table) =>
        table.name.startsWith("treasury_")
      )
    ).toBe(true);
    expect(sqlite.TREASURY_MODULE).toMatchObject({
      name: "treasury",
      layer: "domain",
      after: ["party"],
    });
    expect(sqlite.TREASURY_SCHEMA_STEPS).toHaveLength(5);
    expect(sqlite.TREASURY_SCHEMA_STEPS[0]).toBe(sqlite.TREASURY_SCHEMA_SQL);
  });
});
