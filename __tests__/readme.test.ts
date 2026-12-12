import { DatabaseSync } from "node:sqlite";

import { createDataContext, migrateDataTables } from "@handijitcom/data/sqlite";
import { asKurus } from "@handijitcom/decimal";
import { renderDocument } from "@handijitcom/doc-template";
import type { LedgerService } from "@handijitcom/domain-party";
import {
  createPartyStore,
  migratePartySchema,
} from "@handijitcom/domain-party/sqlite";
import { describe, expect, test } from "vitest";

import { receiptPrintData, treasuryTemplates } from "../lib/index";
import { createTreasuryService, migrateTreasurySchema } from "../lib/sqlite";

// The README's examples, as written there, against an in-memory database.

const quickStart = () => {
  const db = new DatabaseSync(":memory:");
  migrateDataTables(db);
  migratePartySchema(db);
  migrateTreasurySchema(db);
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
  const kapora = treasury.recordMovement({
    accountId: till.id,
    kind: "down_payment",
    amount: asKurus(50_000),
    date: "2026-11-12",
    method: "cash",
    partyAccountId: ali,
  });
  return { treasury, party, ali, till, kapora };
};

describe("README", () => {
  test("quick start: a down payment numbered and posted to the party", () => {
    const { party, ali, kapora, treasury, till } = quickStart();
    expect(kapora.number).toBe("TH-2026-000001");
    expect(party.ledger.balance(ali).balance).toBe(-50_000);
    expect(treasury.getAccount(till.id).balance).toBe(150_000);
  });

  test("printing", () => {
    const { treasury, kapora } = quickStart();
    const templates = treasuryTemplates();
    const page = renderDocument(
      templates.receipt.source,
      receiptPrintData(treasury.receiptData(kapora.id), {
        company: { name: "Han Ticaret" },
      }),
      { title: "Makbuz", stylesheet: "" }
    );
    expect(page.html).toContain("KAPORA MAKBUZU");
    expect(page.html).toContain("Han Ticaret");
    expect(page.html).toContain("beş yüz Türk lirası");
  });
});
