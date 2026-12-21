import { DatabaseSync } from "node:sqlite";

import { createDataContext, migrateDataTables } from "@handijitcom/data/sqlite";
import type { DataContext } from "@handijitcom/data/sqlite";
import { asKurus, asPpm, asRate6 } from "@handijitcom/decimal";
import type { Kurus, Ppm, Rate6 } from "@handijitcom/decimal";
import type { AccountId, LedgerService } from "@handijitcom/domain-party";
import {
  createPartyStore,
  migratePartySchema,
} from "@handijitcom/domain-party/sqlite";

import type { TreasuryEvent } from "../../lib/index";
import type { TreasuryServiceOptions } from "../../lib/sqlite";
import { createTreasuryService, migrateTreasurySchema } from "../../lib/sqlite";

/** 12 November 2026, 10:00 in Istanbul. */
const NOW = Date.parse("2026-11-12T07:00:00.000Z");

/** A fresh in-memory database with data's tables, the cari module's and this module's. */
const openDb = (): DatabaseSync => {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  migrateDataTables(db);
  migratePartySchema(db);
  migrateTreasurySchema(db);
  return db;
};

/**
 * The service over a fresh database, wired to `@handijitcom/domain-party`'s real store both ways
 * (this service posts through its `LedgerService`, its collections write the cash side through
 * this service's `cashBridge`), a clock at `NOW` (each write 1 ms later), signed in as `ayse`.
 * Two cari accounts are there: `ali` (a TRY customer) and `supplier` (a TRY supplier).
 */
const setup = (
  options: TreasuryServiceOptions = {},
  {
    withParty = true,
    partyKinds = [],
    movesMoney = true,
  }: {
    withParty?: boolean;
    partyKinds?: readonly string[];
    /** Whether a merge of two party accounts moves this module's rows too. */
    movesMoney?: boolean;
  } = {}
) => {
  const db = openDb();
  let now = NOW;
  const data: DataContext = createDataContext(db, {
    now: () => now,
    actor: () => "ayse",
  });
  const events: TreasuryEvent[] = [];
  const holder: { ledger?: LedgerService } = {};
  const service = createTreasuryService(data, {
    ...(withParty ? { ledger: () => holder.ledger as LedgerService } : {}),
    onEvent: (event) => events.push(event),
    ...options,
  });
  const party = createPartyStore(data, {
    cash: service.cashBridge,
    kinds: partyKinds,
    onAccountMerge: movesMoney ? service.movePartyAccount : () => undefined,
  });
  holder.ledger = party.ledger;
  const account = (
    name: string,
    kind: "customer" | "supplier",
    currency = "TRY"
  ): AccountId => {
    const contact = party.contacts.save({ kind, name });
    return currency === "TRY"
      ? party.accounts.ensure(contact.id).id
      : party.accounts.save({ contactId: contact.id, currency, name }).id;
  };
  const ali = account("Ali Veli", "customer");
  const supplier = account("Tedarikçi AŞ", "supplier");
  /** A cari account's balance in its own currency: above zero, it owes us. */
  const balanceOf = (id: AccountId): number => party.ledger.balance(id).balance;
  return {
    db,
    data,
    service,
    party,
    events,
    ali,
    supplier,
    account,
    balanceOf,
    setNow: (time: number) => {
      now = time;
    },
  };
};

/** Lira (or any two-decimal currency) as its minor unit: 1.234,56 → 123456. */
const tl = (lira: number): Kurus => asKurus(Math.round(lira * 100));

/** A rate as six-decimal units: 40 → 40 000 000. */
const rate = (value: number): Rate6 => asRate6(Math.round(value * 1_000_000));

/** A percentage as parts per million: 1,89 → 18 900. */
const ppm = (percent: number): Ppm => asPpm(Math.round(percent * 10_000));

/** Shorthand for a raw minor-unit amount. */
const k = asKurus;

/** A UUIDv7 that names no record (fixed, readable in failures). */
const MISSING = "0193a3c4-7e21-7a3b-9c4d-000000000000";

export { k, MISSING, NOW, openDb, ppm, rate, setup, tl };
