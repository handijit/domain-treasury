# @handijitcom/domain-treasury

> Formerly `@handijit/domain-treasury` 0.3.4 (unpublished); see [Migrating](#migrating-from-handijitdomain-treasury).

[![npm version](https://img.shields.io/npm/v/@handijitcom/domain-treasury.svg)](https://www.npmjs.com/package/@handijitcom/domain-treasury)
[![npm downloads](https://img.shields.io/npm/dm/@handijitcom/domain-treasury.svg)](https://www.npmjs.com/package/@handijitcom/domain-treasury)
[![license](https://img.shields.io/npm/l/@handijitcom/domain-treasury.svg)](./LICENSE)

The cash and bank module (kasa ve banka) of Han Dijit's desktop programs (the service engine's
`billing` module: collections, down payments, a vehicle's or a crew's till and the day's close),
in plain TypeScript on `@handijitcom/data`'s contract layer: **accounts** (cash register, bank,
POS, credit card, loan, term deposit, lease) in one currency each, optionally owned by a record
(`planning.resource`, a vehicle or a crew); **collections and payments** numbered on their own
series and posted to a party account of `@handijitcom/domain-party` in the same transaction;
**down payments** (kapora), refunds, income, expense and bank charges with categories, cost
centers and projects; **transfers** in one or two currencies; **POS payouts** with their
commission; payouts expected from **intermediaries**; **deposits and guarantees** held, refunded
and offset; a **cheque and promissory note portfolio** with its status flow, batches, endorsement
chain and due tracking; **cash sessions** opened on a count and closed by denomination with the
difference line and a handover; pre-printed receipt books; statements, balances, cash flow, the
income and expense table and the day summary. Receipts and the closing report are
`@handijitcom/doc-template` templates with their data. React screens on `@handijitcom/ui` 3 come
with it.

- **On the data contract.** Every table is declared with its class (`defineTable`), keyed by
  UUIDv7, with `version` (the optimistic lock), ISO 8601 times and soft deletes, written through
  data's record store and journal; movements, cheque steps and deposit steps are only added, a
  mistake is reversed. The balance is a derived table that rebuilds. Amounts are
  `@handijitcom/decimal`'s scaled integers; a foreign amount carries its rate, its rate's day and
  its lira value. One schema step; tables `treasury_`.
- **The party ledger through its owner.** A receipt, a payment, a cheque step or a deposit posts
  to `@handijitcom/domain-party` through its `LedgerService` (`ledger` option), and the ledger's
  own collections write their cash side here through `cashBridge`. Neither writes the other's
  tables.
- **No integration inside.** No bank, POS or payment provider is called: a card or a payment link
  is only the payment method of a movement (ORTAK §13).
- **Four entries by environment**: `@handijitcom/domain-treasury` (rules, texts, refusals,
  validation, printed layouts, the IPC bridge), `/sqlite` (tables, migration, the service),
  `/react` (screens and dialogs) and `/testing` (the local client).
- **Tested**: 203 tests, 100 % statements, branches, functions and lines, on real in-memory
  SQLite; screens driven through the local client and scanned by axe in both themes; the packed
  tarball installed and run as ES module and CommonJS.

## Table of contents

- [Requirements](#requirements)
- [Installation](#installation)
- [Quick start](#quick-start)
- [Concepts](#concepts)
- [API reference](#api-reference)
- [Printing](#printing)
- [Tables](#tables)
- [Errors](#errors)
- [Migrating from @handijit/domain-treasury](#migrating-from-handijitdomain-treasury)
- [Bundle size](#bundle-size)
- [Contributing](#contributing)
- [License](#license)

## Requirements

- Node.js 24 or newer (`node:sqlite`), or Electron's utility process.
- Peers: `@handijitcom/app-kit` 1, `data` 2.1, `date`, `decimal`, `domain-party` 1, `tr`,
  `tr-codes`; the printed layouts' types come from `@handijitcom/doc-template` and
  `@handijitcom/document-theme` (optional peers); the react entry adds React 19,
  `@handijitcom/ui` 3 and `react-bootstrap-icons`.

## Installation

```sh
npm install @handijitcom/domain-treasury
```

## Quick start

```ts
import { DatabaseSync } from "node:sqlite";

import { createDataContext, migrateDataTables } from "@handijitcom/data/sqlite";
import { asKurus } from "@handijitcom/decimal";
import type { LedgerService } from "@handijitcom/domain-party";
import {
  createPartyStore,
  migratePartySchema,
} from "@handijitcom/domain-party/sqlite";
import {
  createTreasuryService,
  migrateTreasurySchema,
} from "@handijitcom/domain-treasury/sqlite";

const db = new DatabaseSync(":memory:"); // the company's data file
migrateDataTables(db);
migratePartySchema(db);
migrateTreasurySchema(db); // after the party tables: cash rows refer to party accounts
const data = createDataContext(db, { actor: () => "ayse" });

const link: { ledger?: LedgerService } = {};
const treasury = createTreasuryService(data, {
  ledger: () => link.ledger as LedgerService,
});
const party = createPartyStore(data, { cash: treasury.cashBridge });
link.ledger = party.ledger;

const ali = party.accounts.ensure(
  party.contacts.save({ kind: "customer", name: "Ali Veli" }).id
).id;
const till = treasury.createAccount({
  kind: "cash",
  name: "Merkez kasa",
  openingBalance: asKurus(100_000),
});

// A down payment of 500,00 TL in cash: the line, its number and the party posting in one go.
const kapora = treasury.recordMovement({
  accountId: till.id,
  kind: "down_payment",
  amount: asKurus(50_000),
  date: "2026-11-12",
  method: "cash",
  partyAccountId: ali,
});
kapora.number; // "TH-2026-000001"
party.ledger.balance(ali).balance; // -50000: the customer has 500,00 TL with us
```

## Concepts

- **Accounts** hold money in one currency. A `cash` account may be owned by a record
  (`ownerType`/`ownerId`, one live account per record and currency): a vehicle's or a crew's till.
- **Movements** are signed lines of an account (`kind` from `MOVEMENT_KINDS` plus a sector's
  `extraMovementKinds`). `collection`, `payment`, `down_payment`, `refund`, `deposit` and
  `guarantee` (and their refunds) get a receipt number (`NUMBERED_KINDS`: `TH` in, `TD` out).
  Only a collection, a payment, a down payment or a refund posts to a party account.
- **A down payment** (E3) is a collection posted to the party as `collection`; the ledger's
  allocation (`allocate`, `autoAllocate`) offsets it against the invoice. A deposit may instead be
  held on the party as a kind of its own (`depositPartyKind`) and offset or refunded later.
- **A session** (vardiya) opens on a count (the gap is written as a `count_difference` line
  first), sums its movements by kind and method, and closes on a count by denomination: the
  difference needs a note and becomes a `count_difference` line; the counted cash may be handed
  over to another account (`handover`) by a transfer after the close. No movement is written
  before a closed day.
- **Cheques and notes** move by `CHEQUE_TRANSITIONS`; each step is a batch (bordro) with its
  number (`BR-…`), its party postings, its account movement and charge.
- **An endorser** is a row of its cheque: `addEndorsement(chequeId, version, input)` takes the
  cheque's version and moves it, so two people never add to the chain at once.

## API reference

### Pure entry (`@handijitcom/domain-treasury`)

Constants (`ACCOUNT_KINDS`, `MOVEMENT_KINDS`, `PAYMENT_METHODS`, `CHEQUE_STATUSES`,
`CHEQUE_TRANSITIONS`, `NUMBERED_KINDS`, `TREASURY_RECORD_TYPES`, `DENOMINATIONS` …), the cheque
flow (`findTransition`, `nextStatuses`, `commonNextStatuses`), the cash count (`countTotal`,
`countDifference`, `denominationsOf`), validation (`validateAccountInput`, `validateMovementInput`
…), the refusals (`TreasuryError`, `treasuryError`, `isTreasuryError`, `TREASURY_REFUSAL_CODES`),
the texts (`TREASURY_TEXTS`), the printed layouts (`treasuryTemplates`, `receiptPrintData`,
`sessionPrintData`) and the IPC bridge (`createTreasuryClient`, `createTreasuryDispatcher`,
`TREASURY_API_METHODS`, `TREASURY_WRITE_METHODS`).

### Service (`@handijitcom/domain-treasury/sqlite`)

`createTreasuryService(data, options)` gives the `TreasuryApi` and `cashBridge`. Options:
`ledger` (domain-party's `LedgerService`, or a function giving it), `timeZone`,
`extraMovementKinds`, `texts` (the program's words), `requireReversalReason`, `depositPartyKind`, `onEvent` (called inside the
transaction; a throw undoes the write). `migrateTreasurySchema(db)`, `TREASURY_MODULE`,
`TREASURY_TABLES`, `TREASURY_SCHEMA_SQL`.

### Screens (`@handijitcom/domain-treasury/react`)

`TreasuryProvider` (client, the program's party picker `renderParty`, sector kinds),
`TreasuryTextsProvider`, `AccountsScreen`, `AccountForm`, `MovementDialog`, `TransferDialog`,
`PosSettlementDialog`, `StatementScreen`, `CashCountScreen` (open, count, close, hand over),
`CashFlowScreen`, `ChequesScreen`, `ChequeEntryDialog`, `ChequeMoveDialog`. Import
`@handijitcom/domain-treasury/styles.css` after ui's and app-kit's.

### Testing (`@handijitcom/domain-treasury/testing`)

`asTreasuryClient(service, { readOnly })`: the service through data's local client, a structured
clone per call, as over IPC.

## Printing

```ts
import { renderDocument } from "@handijitcom/doc-template";
import {
  receiptPrintData,
  treasuryTemplates,
} from "@handijitcom/domain-treasury";

const templates = treasuryTemplates(); // install with the program's other templates
const page = renderDocument(
  templates.receipt.source, // A5; `receiptRoll` for an 80 mm roll
  receiptPrintData(treasury.receiptData(kapora.id), {
    company: { name: "Han Ticaret" }, // the program's data_company
  }),
  { title: "Makbuz", stylesheet: "" }
);
```

`closing` and `closingRoll` print a session's closing report from `sessionPrintData`. The look
is `@handijitcom/document-theme`'s; the package has none of its own.

## Tables

`treasury_account`, `treasury_session`, `treasury_movement` (ledger), `treasury_balance`
(derived), `treasury_batch` (document), `treasury_cheque`, `treasury_cheque_event` (ledger),
`treasury_endorsement`, `treasury_category`, `treasury_cost_center`, `treasury_project`,
`treasury_credit_detail`, `treasury_intermediary_contract`, `treasury_expected_receipt`,
`treasury_receipt_book`, `treasury_deposit`, `treasury_deposit_event` (ledger). Record types
`treasury.<entity>`; party references are `party_account` and `party_movement`.

## Errors

A refusal is a `TreasuryError` (data's `ServiceError`) with an ORTAK §10 `code` (`INVALID`,
`NOT_FOUND`, `CONFLICT`, `WRONG_STATUS`, `BLOCKED`, `PERIOD_LOCKED`), the fields to correct and
`details.reason`, the sentence of `TREASURY_TEXTS.errors` (`INSUFFICIENT_BALANCE`,
`DAY_CLOSED`, `TRANSITION_NOT_ALLOWED` …). A stale `version` is data's `VERSION_CONFLICT`.

## Migrating from @handijit/domain-treasury

- Names in English: `Kasa*` → `Treasury*` (`createKasaService` → `createTreasuryService`,
  `KasaError` → `TreasuryError`), `cari*` → `party*` (`cariAccountId` → `partyAccountId`), bordro
  → batch; the option `cari` → `ledger`, `depositCariKind` → `depositPartyKind`.
- Values in English: account kinds (`kasa` → `cash`, `banka` → `bank` …), movement kinds
  (`tahsilat` → `collection`, `kapora` → `down_payment` …), methods (`nakit` → `cash`), cheque
  statuses (`portfoyde` → `in_portfolio` …), events (`tahsilat.kaydedildi` →
  `treasury.collection_recorded` …), tables `kasa_*` → `treasury_*`.
- A refusal's `code` is ORTAK §10's; the old code is `details.reason`.
- `addEndorsement` takes the cheque's version and returns the cheque's detail.
- The HTML pages and ESC/POS slips of `/print` are doc-template templates in the pure entry.
- Lists by kind and by method follow the declared order.
- One schema step; no migration from the old program.

## Bundle size

Gzip, unminified ESM: about 18.0 kB pure, 44.4 kB `sqlite`, 16.7 kB `react`, 0.5 kB `testing`,
0.8 kB stylesheet (`npm run size` holds each to a budget).

## Contributing

`npm run verify` runs lint (with Prettier), the architecture check, the type check, the tests with
coverage, the build, the build check, the size budgets, publint, attw and the smoke test.

## License

MIT © Han Dijit
