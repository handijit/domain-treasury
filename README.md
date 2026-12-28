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
chain and due tracking; **cash days** opened on a count and closed as one total or by denomination,
several tills together, with the difference line and a handover (Gün sonu); receipts **taken
back** after their day closed; pre-printed receipt books; statements, balances, cash flow, the
income and expense table, the day summary and the day's money for `@handijitcom/report`. Receipts and the closing report are
`@handijitcom/doc-template` templates with their data. React screens on `@handijitcom/ui` 4 come
with it.

- **On the data contract.** Every table is declared with its class (`defineTable`), keyed by
  UUIDv7, with `version` (the optimistic lock), ISO 8601 times and soft deletes, written through
  data's record store and journal; movements, cheque steps and deposit steps are only added, a
  mistake is reversed. The balance is a derived table that rebuilds. Amounts are
  `@handijitcom/decimal`'s scaled integers; a foreign amount carries its rate, its rate's day and
  its lira value. Tables `treasury_`.
- **The party ledger through its owner.** A receipt, a payment, a cheque step or a deposit posts
  to `@handijitcom/domain-party` through its `LedgerService` (`ledger` option), and the ledger's
  own collections write their cash side here through `cashBridge`. Neither writes the other's
  tables.
- **No integration inside.** No bank, POS or payment provider is called: a card or a payment link
  is only the payment method of a movement (ORTAK §13).
- **Four entries by environment**: `@handijitcom/domain-treasury` (rules, texts, refusals,
  validation, printed layouts, the IPC bridge), `/sqlite` (tables, migration, the service),
  `/react` (screens and dialogs) and `/testing` (the local client).
- **Tested**: 240 tests, 100 % statements, branches, functions and lines, on real in-memory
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
- Peers: `@handijitcom/app-kit` 7.1, `data` 2.1, `date`, `decimal`, `domain-party` 1, `tr`,
  `tr-codes`; the printed layouts' types come from `@handijitcom/doc-template` and
  `@handijitcom/document-theme`, the report's from `@handijitcom/report` (optional peers); the
  react entry adds React 19, `@handijitcom/ui` 4.14 and `react-bootstrap-icons`.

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
- **A session** (kasa günü) opens on a count (a gap needs a note, is written as a
  `count_difference` line first and journaled as `treasury.opening_difference`), sums its movements by kind and method, and closes on a count by denomination: the
  difference needs a note and becomes a `count_difference` line; the counted cash may be handed
  over to another account (`handover`) by a transfer after the close. No movement is written
  before a closed day. `closeSessions` closes several tills in one transaction: every count first,
  then the handovers. Given the `expected` the person counting was shown, a close is refused
  (`SESSION_CHANGED`) when the till no longer holds it. A foreign or gold till's difference is valued at its last movement's rate, or
  at the `rate` given.
- **Taking back** (`takeBack`): a movement of an open day by its counter-lines; a receipt or a down
  payment of a closed day (or a card receipt already paid out to the bank) by a numbered refund
  today, income, expense and a payment by an adjustment, each linked to what it takes back. An
  account's balance never stops it, and what `takeBack` wrote is final. `movements` says of each row
  which of these applies (`undo`).
- **A closed day opened again** (`reopenSession`): an account's last one; its difference and handover are
  taken back, what was written since is that day's, and a day opened after it goes.
- **Money given back to a party** (`refundParty`): never more than it is owed, out of the accounts its
  receipts came into, the newest first (a card receipt from the device, or from the bank once paid out).
- **A question** is a refusal with `details.accept`: its `message` asks, and the same input with that word in
  `accept` is the yes. An account going below zero (`INSUFFICIENT_BALANCE`) always asks; with `ask`,
  a receipt above the debt (`overDebt`) and a large difference at the day end (`largeDifference`) ask too, and a
  day that has not come is refused (`futureDate`). The dialogs ask it with app-kit's question ("Düzelt", "Evet, yine
  de"); `useAccept` (`/react`) does the same in a program's own dialog, for a `ServiceError` and for
  app-kit's `ProgramRefusalError`.
- **A bank statement's line** (`setStatementLine`): a movement written before the statement came,
  or through the party's ledger, is said to be that line; `null` parts them.
- **Cheques and notes** move by `CHEQUE_TRANSITIONS`; each step is a batch (bordro) with its
  number (`BR-…`), its party postings, its account movement and charge.
  `takeBackChequeStep(id)` takes the last standing step back: its money and charge by counter-lines
  (an adjustment today when the till's day is closed), its party postings, and the cheque to where
  it was; an entry taken back removes the cheque. A dishonour keeps the bank's note and what the
  bank answers for (`bankNote`, `bankLiability`) on its step.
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
`receiptLiveData`, `sessionPrintData`), the day's money for
`@handijitcom/report` (`cashDayReport`: receipts, money paid out and the net, whose `kinds` adds a program's own movements to the receipts; `collectedTodayTile`), the lines a report
counts (`countedMovementSql`, `takesBackSql`), the account record's fields
(`ACCOUNT_FIELDS`) and the IPC bridge (`createTreasuryClient`, `createTreasuryDispatcher`,
`TREASURY_API_METHODS`, `TREASURY_WRITE_METHODS`).

Every total follows one rule, and a report over `treasury_movement` takes it as SQL: money taken back on a
later day came in on its own day and went out on the day it was taken back; a pair of the same day and
account falls. An account's counted lines add up to its balance at the end of every day.

```ts
const source = `SELECT m.date, m.amount FROM treasury_movement m
  WHERE m.deleted_at IS NULL AND ${countedMovementSql("m")}`;
```

### Service (`@handijitcom/domain-treasury/sqlite`)

`createTreasuryService(data, options)` gives the `TreasuryApi`, `cashBridge`, `accountFor`,
`defaultAccount` (the same account, nothing made or opened), `dayTills`, `movePartyAccount` and `removePartyMoney`; `accountRecord(treasury, options)` serves the accounts to the engine. Options:
`ledger` (domain-party's `LedgerService`, or a function giving it), `timeZone`,
`extraMovementKinds`, `texts` (the program's words), `requireReversalReason`, `depositPartyKind`, `ask`, `onEvent` (called inside the
transaction; a throw undoes the write). `migrateTreasurySchema(db)`, `TREASURY_MODULE`,
`TREASURY_TABLES`, `TREASURY_SCHEMA_SQL`.

The account by how it is paid, a receipt taken back the next day, and what stands:

```ts
const today = todayIso(); // of @handijitcom/app-kit, in the company's time zone
// The oldest till, POS or bank of the currency; made only when there is none. A till is opened.
const register = treasury.accountFor({ method: "cash" });
const receipt = treasury.recordReceipt({
  accountId: register.id,
  amount: asKurus(20_000),
  date: today,
  method: "cash",
  partyAccountId: ali,
});

treasury.closeSessions([
  {
    sessionId: treasury.currentSession(register.id)!.id,
    date: today,
    counted: treasury.getAccount(register.id).balance,
  },
]);
treasury.movements({ kinds: ["collection"] }).rows[0]?.undo; // "refund": its day is closed
treasury.takeBack(receipt.id, { reason: "İş iptal edildi" }); // TD-…, dated today
treasury.downPayments({ partyAccountId: ali }); // the kapora still standing, with its `open`
```

`accountRecord` is the shape of `@handijitcom/engine-kit`'s `RecordService`; a save writes only the
fields it gives, and a removal makes the account passive. An
import's undo takes an unused account away with its opening balance (`takeBackAccount`):

```ts
serviceRecordOps(CASH_ACCOUNTS, accountRecord(treasury, { kinds: ["cash"] }));
```

`movePartyAccount(fromId, toId, reason?)` moves every line, cheque (its place too), cheque step,
batch and deposit of a party account to another. Given to `@handijitcom/domain-party` 1.6 it runs
inside the merge of two cards, and a receipt or down payment of the card that went can still be
cancelled and refunded:

```ts
const party = createPartyStore(data, {
  cash: treasury.cashBridge,
  onAccountMerge: treasury.movePartyAccount,
});
```

`removePartyMoney({ lines, partyAccountIds?, reason? })` takes a removed customer's or vehicle's money
out of the tills, in the transaction that removes the rest and before the party's movements go. A line
goes whole or, when it paid for something that stays too, keeps that part (`Movement.removedAmount`); its
receipt still prints what was given. A closed shift keeps its count and prints its report as it did;
`SessionSummary.removed` says on the screen what left its lines since. The open shift expects less
(`removedBefore`). No undo takes it back, and a cheque that left the portfolio is refused.

### Screens (`@handijitcom/domain-treasury/react`)

`TreasuryProvider` (client, the program's party picker `renderParty`, sector kinds),
`TreasuryTextsProvider`, `AccountsScreen`, `AccountForm`, `MovementDialog`, `TransferDialog`,
`PosSettlementDialog`, `StatementScreen`,
`CashFlowScreen`, `ChequesScreen`, `ChequeEntryDialog`, `ChequeMoveDialog`. Import
`@handijitcom/domain-treasury/styles.css` after ui's and app-kit's.

`formatCashDifference(difference, { currency?, texts? })` says a count's difference as the day end does ("Fark yok",
"Eksik 5,00 TL", "Fazla 5,00 TL"), for a list of closed days.

`CashCloseWizard` (Gün sonu), `ReverseMovementDialog`, `ExpenseDialog` and, when given one, `TransferDialog` take a narrow `port`
instead of the client, so a program answers them from its own routes:

```tsx
<CashCloseWizard
  port={{
    // `tillsToCount()`, and for each till how it is counted ("total", or "denominations" beside
    // it), what the devices should report (Z raporu, cards), where its cash may be handed over to.
    read: () => api.dayEnd(),
    open: (accountIds) => api.openDays(accountIds), // `openSession` for each, on the button's press
    // `closeSessions`, with today's date and `expected`; `yes` (`{ accept }`) goes into every input.
    close: (counts, yes) =>
      api.closeDays(counts.map((count) => ({ ...count, ...yes }))),
    print: (sessionIds) => api.printDays(sessionIds),
  }}
  extraSteps={[tablesStep]} // the program's own sections after the counts, before the reasons
  onDone={close}
/>
```

It is one screen: the tills one under another, each count with its difference as it is typed, the
program's sections, a reason only where something differs, and one button. Opening it writes nothing.
The button reads the day again: a figure that moved meanwhile is shown and the close waits for a
second look; `blockers` (an open ticket, a courier's cash) hold it until they are done.

The tills come from `treasury.tillsToCount()`: every active till that no record owns, the one
`accountFor` gives cash to first, with its `account` and its open day's `summary` (null while the day
is not open); `currency` keeps to one currency's. `treasury.dayTills()` gives the same tills with
their days opened, on the business day `date`.

Each till is a group named by its `label`, or else its account's name. With more than one till the
name follows every field's own: "Sayılan tutar (TL) · Merkez kasa", "Fark nedeni · Merkez kasa", the
button and the group of the notes "Adetler · Merkez kasa".

Money is taken with app-kit's own `CollectDialog` and `PaymentLines`; the service finds the account
of the way they answer:

```ts
const account = treasury.accountFor({
  method: method === "transfer" ? "wire_transfer" : method,
  accountId: bank as TreasuryAccountId | undefined, // the bank picked, for a transfer
});
```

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
    purpose: "34 TIB 45 · IE000002", // "Ne için"; not given, not printed
    partyPhone: "0532 111 22 33",
  }),
  { title: "Makbuz", stylesheet: "" }
);
```

`about: [{ label, value }]` prints the records the receipt is about as boxes of their own instead of `purpose`.

A receipt is kept as first printed; `receiptLiveData` is what is born afterwards, the stamp that it
was cancelled or refunded, laid over it by `createOutputs` of `@handijitcom/doc-template` 1.5:

```ts
outputs.register({
  code: "receipt",
  layouts: { "A5-landscape": templates.receipt },
  data: (id, company) =>
    receiptPrintData(treasury.receiptData(id), { company }),
  frozen: () => true,
  live: (id) => receiptLiveData(treasury.receiptData(id)),
});
```

`sessionPrintData` takes `lines` of the program's own (open tickets, the cards' total); a closed
day's report is `frozen` and has no live part. `closing` and `closingRoll` print a session's closing report from `sessionPrintData`. The look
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
- No migration from the old program.

## Bundle size

Gzip, unminified ESM: about 24.1 kB pure, 58.9 kB `sqlite`, 23.6 kB `react`, 0.5 kB `testing`,
0.7 kB stylesheet (`npm run size` holds each to a budget).

## Contributing

`npm run verify` runs lint (with Prettier), the architecture check, the type check, the tests with
coverage, the build, the build check, the size budgets, publint, attw and the smoke test.

## License

MIT © Han Dijit
