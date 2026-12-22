#!/bin/sh
# The gate measures the source; this measures the tarball a consumer installs. It packs the built
# package, installs the tarball into an empty project with its peers, loads every entry by its
# published name as an ES module and as CommonJS, and runs real work through each: a migrated
# file with domain-party's ledger, a receipt posted to a party and printed through doc-template, a
# day closed and its receipt taken back, the local client, and the day end (loading) and the
# accounts screen drawn on the server. Run it after `npm run build`. Network access is needed for the peers.
set -e

ROOT="$(pwd)"
TARBALL="$ROOT/$(npm pack --silent | tail -n 1)"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"; rm -f "$TARBALL"' EXIT
cd "$WORK"
npm init -y >/dev/null
npx --prefix "$ROOT" handijit-smoke-install "$ROOT" --tarball "$TARBALL" @handijitcom/app-kit \
  @handijitcom/data @handijitcom/date @handijitcom/decimal @handijitcom/tr @handijitcom/tr-codes \
  @handijitcom/domain-party @handijitcom/doc-template @handijitcom/document-theme @handijitcom/report @handijitcom/ui \
  react react-dom react-bootstrap-icons

test -f node_modules/@handijitcom/domain-treasury/build/styles.css

cat > esm.mjs <<'JS'
import { DatabaseSync } from "node:sqlite";

import { createDataContext, migrateDataTables } from "@handijitcom/data/sqlite";
import { renderDocument } from "@handijitcom/doc-template";
import { createPartyStore, migratePartySchema } from "@handijitcom/domain-party/sqlite";
import { isTreasuryError, receiptPrintData, treasuryTemplates } from "@handijitcom/domain-treasury";
import { createTreasuryService, migrateTreasurySchema } from "@handijitcom/domain-treasury/sqlite";
import { asTreasuryClient } from "@handijitcom/domain-treasury/testing";

const db = new DatabaseSync(":memory:");
migrateDataTables(db);
migratePartySchema(db);
migrateTreasurySchema(db);
const data = createDataContext(db);
const link = {};
const treasury = createTreasuryService(data, { ledger: () => link.ledger });
const party = createPartyStore(data, { cash: treasury.cashBridge });
link.ledger = party.ledger;
const ali = party.accounts.ensure(party.contacts.save({ kind: "customer", name: "Ali Veli" }).id).id;
const till = treasury.createAccount({ kind: "cash", name: "Merkez kasa", openingBalance: 100_000 });
const session = treasury.openSession({ accountId: till.id, date: "2026-11-12" });
const receipt = treasury.recordReceipt({ accountId: till.id, amount: 50_000, date: "2026-11-12", partyAccountId: ali, method: "cash" });
if (receipt.number !== "TH-2026-000001" || party.ledger.balance(ali).balance !== -50_000)
  throw new Error("ESM: the sqlite entry is broken");
const page = renderDocument(treasuryTemplates().receipt.source,
  receiptPrintData(treasury.receiptData(receipt.id), { company: { name: "Han Ticaret" } }), { title: "Makbuz", stylesheet: "" });
if (!page.html.includes("TAHSİLAT MAKBUZU") || !page.html.includes("beş yüz Türk lirası"))
  throw new Error("ESM: the printed receipt is broken");
try {
  treasury.closeSession({ sessionId: session.id, date: "2026-11-12", counted: 140_000 });
  throw new Error("ESM: a difference without a note was closed");
} catch (error) {
  if (!isTreasuryError(error) || error.details.reason !== "NOTE_REQUIRED") throw error;
}
treasury.closeSession({ sessionId: session.id, date: "2026-11-12", counted: 150_000 });
const [refund] = treasury.takeBack(receipt.id, { reason: "Vazgeçti" });
if (refund?.kind !== "refund" || party.ledger.balance(ali).balance !== 0)
  throw new Error("ESM: a receipt of a closed day was not taken back");
const client = asTreasuryClient(treasury);
if ((await client.getAccount(till.id)).balance !== 100_000) throw new Error("ESM: the testing entry is broken");
console.log("@handijitcom/domain-treasury, /sqlite, /testing: ESM OK");
JS

cat > cjs.cjs <<'JS'
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { AppKitProvider } = require("@handijitcom/app-kit/react");
const { TREASURY_TEXTS, validateAccountInput } = require("@handijitcom/domain-treasury");
const { TREASURY_SCHEMA_VERSION } = require("@handijitcom/domain-treasury/sqlite");
const { AccountsScreen, CashCloseWizard, TreasuryProvider } = require("@handijitcom/domain-treasury/react");
const { asTreasuryClient } = require("@handijitcom/domain-treasury/testing");

if (validateAccountInput({ kind: "cash", name: "" }, TREASURY_TEXTS).name !== TREASURY_TEXTS.validation.required)
  throw new Error("CJS: the pure entry is broken");
if (TREASURY_SCHEMA_VERSION !== 3 || typeof asTreasuryClient !== "function")
  throw new Error("CJS: the sqlite or testing entry is broken");
const html = renderToStaticMarkup(createElement(AppKitProvider, null,
  createElement(TreasuryProvider, { client: {} }, createElement(AccountsScreen))));
if (!html.includes(TREASURY_TEXTS.screens.accounts.title)) throw new Error("CJS: the react entry is broken");
const dayEnd = renderToStaticMarkup(createElement(AppKitProvider, null,
  createElement(CashCloseWizard, { port: {}, onDone: () => undefined })));
if (!dayEnd.includes('aria-busy="true"')) throw new Error("CJS: the day end is broken");
console.log("@handijitcom/domain-treasury, /sqlite, /react, /testing: CJS OK");
JS

node esm.mjs
node cjs.cjs
