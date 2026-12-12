import { renderDocument } from "@handijitcom/doc-template";
import type { DocumentCompany } from "@handijitcom/document-theme";

import {
  receiptPrintData,
  sessionPrintData,
  treasuryTemplates,
} from "../../lib/index";
import type {
  MovementKindDefinition,
  ReceiptData,
  SessionSummary,
  TreasuryTexts,
} from "../../lib/index";

/** A receipt rendered through doc-template with its installed layout: the page's HTML. */
const renderReceipt = (
  data: ReceiptData,
  company: DocumentCompany,
  layout: "receipt" | "receiptRoll" = "receipt",
  texts?: TreasuryTexts
): string =>
  renderDocument(
    treasuryTemplates(texts)[layout].source,
    receiptPrintData(data, {
      company,
      ...(texts === undefined ? {} : { texts }),
    }),
    { title: "Makbuz", stylesheet: "" }
  ).html;

/** A closing report rendered through doc-template: the page's HTML. */
const renderClosing = (
  summary: SessionSummary,
  company: DocumentCompany,
  layout: "closing" | "closingRoll" = "closing",
  kinds?: readonly MovementKindDefinition[]
): string =>
  renderDocument(
    treasuryTemplates()[layout].source,
    sessionPrintData(summary, {
      company,
      ...(kinds === undefined ? {} : { kinds }),
    }),
    { title: "Kapanış", stylesheet: "" }
  ).html;

export { renderClosing, renderReceipt };
