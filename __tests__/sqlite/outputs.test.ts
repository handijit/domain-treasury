import {
  createDocTemplateStore,
  createOutputs,
  migrateDocTemplateSchema,
} from "@handijitcom/doc-template/sqlite";
import { expect, test } from "vitest";

import {
  receiptLiveData,
  receiptPrintData,
  sessionPrintData,
  treasuryTemplates,
} from "../../lib/index";
import type { MovementId, SessionId } from "../../lib/index";
import { setup, tl } from "../support/treasury";

test("a receipt is kept as first printed and says it was refunded; a closed day's report never changes", () => {
  const { db, data, service, ali } = setup();
  migrateDocTemplateSchema(db);
  const outputs = createOutputs({
    data,
    store: createDocTemplateStore(data),
    company: () => ({ name: "Han Ticaret" }),
    stylesheet: "",
  });
  const templates = treasuryTemplates();
  let reference = "Randevu 14:00";
  outputs.register({
    code: "receipt",
    layouts: {
      "A5-landscape": templates.receipt,
      "receipt-80": templates.receiptRoll,
    },
    data: (id, company) => ({
      ...receiptPrintData(service.receiptData(id as MovementId), { company }),
      documentRef: reference,
    }),
    frozen: () => true,
    live: (id) => receiptLiveData(service.receiptData(id as MovementId)),
  });
  outputs.register({
    code: "cash-close",
    layouts: { A4: templates.closing },
    data: (id, company) =>
      sessionPrintData(service.sessionSummary(id as SessionId), { company }),
    frozen: (id) =>
      service.sessionSummary(id as SessionId).session.status === "closed",
  });
  outputs.install();
  const print = (output: string, record: string): string =>
    outputs.render({ output, record }).html;

  const till = service.accountFor({ method: "cash" });
  const receipt = service.recordReceipt({
    accountId: till.id,
    amount: tl(100),
    date: "2026-11-12",
    partyAccountId: ali,
    method: "cash",
  });
  expect(print("receipt", receipt.id)).toContain("Randevu 14:00");
  const session = service.currentSession(till.id)!;
  service.closeSession({
    sessionId: session.id,
    date: "2026-11-12",
    counted: tl(100),
  });
  const report = print("cash-close", session.id);
  expect(report).toContain("GÜN SONU TUTANAĞI");

  reference = "değişti";
  service.takeBack(receipt.id);
  const again = print("receipt", receipt.id);
  expect(again).toContain("Randevu 14:00");
  expect(again).toContain("İADE EDİLDİ · TD-2026-000001 · 12.11.2026");
  expect(print("cash-close", session.id)).toBe(report);
});
