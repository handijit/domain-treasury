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

test("a report kept by an earlier version is printed as it was, the subtitle and the empty cell included", () => {
  const { db, data, service, ali } = setup();
  migrateDocTemplateSchema(db);
  const store = createDocTemplateStore(data);
  const till = service.accountFor({ method: "cash" });
  service.recordReceipt({
    accountId: till.id,
    amount: tl(50),
    date: "2026-11-12",
    partyAccountId: ali,
    method: "cash",
  });
  const session = service.currentSession(till.id)!;
  service.closeSession({
    sessionId: session.id,
    date: "2026-11-12",
    counted: tl(50),
  });
  const { closing } = treasuryTemplates();
  // The program as it was (3.14.0), then the same file under this version.
  const print = (isOld: boolean): string => {
    const outputs = createOutputs({
      data,
      store,
      company: () => ({ name: "Han Ticaret" }),
      stylesheet: "",
    });
    outputs.register({
      code: "cash-close",
      layouts: {
        A4: isOld
          ? {
              ...closing,
              source: closing.source.replace("<td>Toplam</td>", "<td></td>"),
            }
          : closing,
      },
      data: (id, company) => {
        const paper = sessionPrintData(
          service.sessionSummary(id as SessionId),
          { company }
        );
        return isOld
          ? {
              ...paper,
              document: { ...paper.document, subtitle: paper.account },
            }
          : paper;
      },
      frozen: () => true,
    });
    outputs.install();
    return outputs.render({ output: "cash-close", record: session.id }).html;
  };
  const first = print(true);
  expect(first).toContain("<td></td>");
  expect(first).toContain("hd-letterhead__subtitle");
  expect(print(false)).toBe(first);
});
