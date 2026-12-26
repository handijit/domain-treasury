import type { DatabaseSync } from "node:sqlite";

import type { ServiceClient } from "@handijitcom/data";
import type { SqlConnection } from "@handijitcom/data/sqlite";
import type { Kurus, Rate6 } from "@handijitcom/decimal";
import type {
  AccountId,
  CashBridge,
  MovementId as LedgerMovementId,
} from "@handijitcom/domain-party";
import type { TemplateDefinition } from "@handijitcom/doc-template";
import type { RecordService } from "@handijitcom/engine-kit";
import { describe, expectTypeOf, test } from "vitest";

import type {
  Account,
  PartyAccountId,
  PartyMovementId,
  ChequeStatus,
  TreasuryAccountId,
  TreasuryApi,
  TreasuryClient,
  TreasuryEvent,
  TreasuryEventType,
  TreasuryMethod,
  TreasuryTextOverrides,
  Movement,
  MovementId,
} from "../lib/index";
import { TREASURY_API_METHODS, treasuryTemplates } from "../lib/index";
import type { PartyFieldProps } from "../lib/react";
import type {
  AccountForInput,
  AccountRecord,
  DayTill,
  DayTillsInput,
  TillToCount,
  RemovePartyMoneyInput,
  TreasuryService,
} from "../lib/sqlite";

describe("type surface", () => {
  test("a node:sqlite connection fits data's connection, which the migration takes", () => {
    expectTypeOf<DatabaseSync>().toExtend<SqlConnection>();
  });

  test("the service is the API with domain-party's CashBridge, and the client data's promised form", () => {
    expectTypeOf<TreasuryService>().toEqualTypeOf<
      TreasuryApi & {
        cashBridge: CashBridge;
        accountFor: (input: AccountForInput) => Account;
        defaultAccount: (
          input: Omit<AccountForInput, "accountId">
        ) => Account | null;
        dayTills: (input?: DayTillsInput) => DayTill[];
        tillsToCount: (
          input?: Pick<DayTillsInput, "currency">
        ) => TillToCount[];
        movePartyAccount: (
          fromId: PartyAccountId,
          toId: PartyAccountId,
          reason?: string | null
        ) => Record<string, number>;
        removePartyMoney: (input: RemovePartyMoneyInput) => void;
      }
    >();
    expectTypeOf<TreasuryClient>().toEqualTypeOf<
      ServiceClient<TreasuryApi, TreasuryMethod>
    >();
    expectTypeOf<TreasuryClient["getAccount"]>().returns.toEqualTypeOf<
      Promise<Account>
    >();
    expectTypeOf<TreasuryClient["transfer"]>().returns.toEqualTypeOf<
      Promise<Movement[]>
    >();
    expectTypeOf(TREASURY_API_METHODS).toEqualTypeOf<
      readonly TreasuryMethod[]
    >();
  });

  test("ids are branded text, the party ones domain-party's; money and rates the decimal types", () => {
    expectTypeOf<PartyAccountId>().toEqualTypeOf<AccountId>();
    expectTypeOf<PartyMovementId>().toEqualTypeOf<LedgerMovementId>();
    expectTypeOf<TreasuryAccountId>().toExtend<string>();
    expectTypeOf<MovementId>().not.toEqualTypeOf<TreasuryAccountId>();
    expectTypeOf<Movement["amount"]>().toEqualTypeOf<Kurus>();
    expectTypeOf<Movement["rate"]>().toEqualTypeOf<Rate6>();
    expectTypeOf<Movement["createdAt"]>().toEqualTypeOf<string>();
  });

  test("the printed layouts are @handijitcom/doc-template's templates", () => {
    expectTypeOf(treasuryTemplates).returns.toEqualTypeOf<
      Readonly<
        Record<
          "receipt" | "receiptRoll" | "closing" | "closingRoll",
          TemplateDefinition
        >
      >
    >();
  });

  test("the account record is an engine-kit record service", () => {
    expectTypeOf<AccountRecord>().toExtend<RecordService>();
  });

  test("events, statuses and overrides are closed unions", () => {
    expectTypeOf<TreasuryEventType>().toEqualTypeOf<TreasuryEvent["type"]>();
    expectTypeOf<"in_portfolio">().toExtend<ChequeStatus>();
    expectTypeOf<{
      accountKinds: { cash: string };
    }>().toExtend<TreasuryTextOverrides>();
    expectTypeOf<PartyFieldProps["value"]>().toEqualTypeOf<{
      id: PartyAccountId | null;
      name: string;
      currency?: string;
    }>();
  });
});
