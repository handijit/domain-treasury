// The data process's entry: the module's tables, its one schema step and the service over
// `@handijitcom/data`'s context. This file holds no logic.
export { accountRecord } from "./sqlite/account-record";
export type {
  AccountRecord,
  AccountRecordOptions,
} from "./sqlite/account-record";
export type {
  AccountForInput,
  AccountMethod,
  DayTill,
  DayTillsInput,
  TillToCount,
} from "./sqlite/account-for";
export type { TreasuryAsks, TreasuryServiceOptions } from "./sqlite/context";
export {
  migrateTreasurySchema,
  TREASURY_MODULE,
  TREASURY_SCHEMA_SQL,
  TREASURY_SCHEMA_STEPS,
  TREASURY_SCHEMA_VERSION,
  treasurySchemaVersion,
} from "./sqlite/schema";
export type { MigrateTreasuryOptions } from "./sqlite/schema";
export { createTreasuryService } from "./sqlite/service";
export type { RemovePartyMoneyInput } from "./sqlite/removal";
export type { TreasuryService } from "./sqlite/service";
export { TREASURY_TABLES } from "./sqlite/tables";
