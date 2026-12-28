import type { TemplateDefinition } from "@handijitcom/doc-template";
import type { DocumentCompany } from "@handijitcom/document-theme";
import { fillText } from "@handijitcom/app-kit";

import type { ReceiptData, SessionSummary } from "../types/api";
import { formatCashDifference } from "./cash-difference";
import type { MovementKindDefinition } from "./constants";
import { TREASURY_TEXTS } from "./texts";
import type { TreasuryTexts } from "./texts";

/** The printed layouts: a receipt and a cash closing report, each on a sheet and on a roll. */
type TreasuryLayout = "receipt" | "receiptRoll" | "closing" | "closingRoll";

/** The key each layout is installed under in the program's template store. */
const TREASURY_TEMPLATE_KEYS: Readonly<Record<TreasuryLayout, string>> =
  Object.freeze({
    receipt: "treasury.receipt",
    receiptRoll: "treasury.receipt-80",
    closing: "treasury.closing",
    closingRoll: "treasury.closing-80",
  });

/** The business printed at the head of every document: `@handijitcom/document-theme`'s. */
type PrintCompany = DocumentCompany;

/** A record a receipt is about as a box names it: `{ label: "Plaka", value: "34 ABC 123" }`. */
type PrintAbout = {
  readonly label: string;
  /** Empty when the record does not say: it is not printed. */
  readonly value: string;
};

/** What a receipt's templates read (`receiptPrintData`). */
type ReceiptPrintData = {
  company: PrintCompany;
  /**
   * The letterhead's title (the receipt's own: kapora, iade, depozito…) and its number, with the
   * stamp beside it once the receipt was taken back.
   */
  document: { title: string; subtitle: string };
  /** "İPTAL EDİLDİ", or "İADE EDİLDİ" with the refund's number and day; empty while it stands. */
  stamp: string;
  number: string;
  /** The pre-printed receipt's series and number, or empty. */
  printed: string;
  date: string;
  /** "Ödeyen" on a receipt, "Alan" on a payment. */
  partyLabel: string;
  party: string;
  /** The party's telephone, or empty. */
  partyPhone: string;
  /** What the money is for, in the program's words ("Ocak aidatı · Papatya B 12"), or empty. */
  purpose: string;
  /** The records it is about, those with a value only. */
  about: PrintAbout[];
  amount: number;
  currency: string;
  /** True for a lira amount: only then is it written in words. */
  isLira: boolean;
  rate: number;
  amountBase: number;
  method: string;
  account: string;
  description: string;
  documentRef: string;
  cheques: {
    kind: string;
    serialNo: string;
    bankName: string;
    dueDate: string;
    amount: number;
    currency: string;
  }[];
  /** The two signature boxes: the payer's first. */
  firstSign: string;
  secondSign: string;
};

/** What a closing report's templates read (`sessionPrintData`). */
type SessionPrintData = {
  company: PrintCompany;
  document: { title: string };
  account: string;
  currency: string;
  session: string;
  openingDate: string;
  openedAt: string;
  closingDate: string | null;
  closedAt: string | null;
  openingCount: number;
  byKind: { label: string; in: number; out: number }[];
  totalIn: number;
  totalOut: number;
  /** What removed records took out of the money the shift began with; absent when nothing. */
  removedBefore?: number;
  expected: number;
  counted: number;
  difference: number;
  /** The difference as it is printed: "Fark yok", "Eksik 5,00 TL", "Fazla 5,00 TL". */
  differenceText: string;
  breakdown: { value: number; count: number; total: number }[];
  comparisons: {
    label: string;
    expected: number;
    reported: number;
    difference: number;
    differenceText: string;
  }[];
  /** The host's own lines (open tickets, the cards' total), or empty. */
  lines: { label: string; amount: number }[];
  note: string;
  cashier: string;
};

/** The part of a receipt that changes after it was given (`live` of doc-template's outputs). */
type ReceiptLiveData = {
  document: Pick<ReceiptPrintData["document"], "subtitle">;
  stamp: string;
};

/** Options of the print data. */
type PrintDataOptions = {
  /** The program's own company (`data_company`), for the letterhead and the footer. */
  company: PrintCompany;
  /** Default `TREASURY_TEXTS`. */
  texts?: TreasuryTexts;
};

/** Options of a receipt's print data: what the ledger does not know and the program says. */
type ReceiptPrintOptions = PrintDataOptions & {
  /** The telephone of who paid or was paid; none prints nothing. */
  partyPhone?: string | null;
  /** One line of what the money is for ("34 TIB 45 · IE000002"); none prints nothing. */
  purpose?: string;
  /** The records it is about, a box each, in this order; one without a value is left out. */
  about?: readonly PrintAbout[];
};

/** A calendar day as it is printed ("12.11.2026"). */
const dayText = (day: string): string => day.split("-").reverse().join(".");

/** The receipt's title: its movement kind's own (kapora, iade…), else tahsilat or tediye. */
const titleOf = (data: ReceiptData, texts: TreasuryTexts): string =>
  (data.movementKind == null
    ? undefined
    : texts.print.receiptTitles[data.movementKind]) ??
  (data.kind === "collection"
    ? texts.print.collectionTitle
    : texts.print.paymentTitle);

/**
 * What is born after a receipt was given: that it was taken back, as a stamp and beside the
 * number in the letterhead. The `live` of an output whose receipts are kept as first printed
 * (`@handijitcom/doc-template`'s `createOutputs`, `frozen: () => true`), so an old receipt
 * printed again says it no longer counts; nothing of the receipt's own content.
 */
const receiptLiveData = (
  data: Pick<ReceiptData, "number" | "takenBack">,
  { texts = TREASURY_TEXTS }: Pick<PrintDataOptions, "texts"> = {}
): ReceiptLiveData => {
  const { takenBack, number } = data;
  const stamp =
    takenBack === undefined
      ? ""
      : takenBack.how === "reversal"
        ? texts.print.reversed
        : fillText(texts.print.refunded, {
            number: takenBack.number as string,
            date: dayText(takenBack.date),
          });
  return {
    document: { subtitle: stamp === "" ? number : `${number} · ${stamp}` },
    stamp,
  };
};

/**
 * A receipt (`receiptData`'s answer) as the data its templates read: the title by its kind, who
 * paid or was paid, the method and the cheques in words. Render it with `@handijitcom/doc-template`
 * under `TREASURY_TEMPLATE_KEYS.receipt` (A5) or `.receiptRoll` (80 mm roll).
 */
const receiptPrintData = (
  data: ReceiptData,
  {
    company,
    texts = TREASURY_TEXTS,
    partyPhone = null,
    purpose = "",
    about = [],
  }: ReceiptPrintOptions
): ReceiptPrintData => {
  const p = texts.print;
  const isCollection = data.kind === "collection";
  const live = receiptLiveData(data, { texts });
  return {
    company,
    document: { title: titleOf(data, texts), ...live.document },
    stamp: live.stamp,
    number: data.number,
    printed:
      data.printedSeries == null || data.printedNo == null
        ? ""
        : `${data.printedSeries} ${String(data.printedNo)}`,
    date: data.date,
    partyLabel: isCollection ? p.receivedFrom : p.paidTo,
    party: data.partyName ?? "",
    partyPhone: partyPhone?.trim() ?? "",
    purpose: purpose.trim(),
    about: about.filter(({ value }) => value.trim() !== ""),
    amount: data.amount,
    currency: data.currency,
    isLira: data.currency === "TRY",
    rate: data.rate,
    amountBase: data.amountBase,
    method: data.method === null ? p.noMethod : texts.methods[data.method],
    account: data.accountName,
    description: data.description ?? "",
    documentRef: data.documentRef ?? "",
    cheques: data.cheques.map((cheque) => ({
      kind: texts.chequeKinds[cheque.kind],
      serialNo: cheque.serialNo,
      bankName: cheque.bankName ?? "",
      dueDate: cheque.dueDate,
      amount: cheque.amount,
      currency: cheque.currency,
    })),
    firstSign: isCollection ? p.payer : p.receiver,
    secondSign: isCollection ? p.receiver : p.payer,
  };
};

/**
 * A day's closing (`sessionSummary`'s answer) as the data its templates read (gün sonu
 * tutanağı): the register, the opening and closing, the movements by kind, expected against
 * counted, the count by denomination, the host's comparisons and the note. Render it under
 * `TREASURY_TEMPLATE_KEYS.closing` (A4) or `.closingRoll` (80 mm roll).
 */
const sessionPrintData = (
  summary: SessionSummary,
  {
    company,
    texts = TREASURY_TEXTS,
    kinds = [],
    lines = [],
  }: PrintDataOptions & {
    /** Lines of the host's own, printed after the count (open tickets, the cards' total). */
    lines?: readonly { label: string; amount: number }[];
    /** The movement kinds a sector package added (`extraMovementKinds`), for their labels. */
    kinds?: readonly MovementKindDefinition[];
  }
): SessionPrintData => {
  const { session, account, asClosed: printed = summary } = summary;
  const counted = session.counted ?? summary.expected;
  const difference = session.difference ?? counted - summary.expected;
  const inWords = (amount: number): string =>
    formatCashDifference(amount, {
      currency: account.currency,
      texts: texts.screens.cashClose,
    });
  const kindLabel = (kind: string): string =>
    texts.movementKinds[kind] ??
    kinds.find((each) => each.id === kind)?.label ??
    kind;
  return {
    company,
    document: {
      // No subtitle: the till and its day stand in the boxes below.
      title: texts.print.closingTitle,
    },
    account: account.name,
    currency: account.currency,
    // The shift as people name it: the day it was closed for ("12.11.2026"), never a piece of its id.
    session: dayText(session.closingDate ?? session.openingDate),
    openingDate: session.openingDate,
    openedAt: session.openedAt,
    closingDate: session.closingDate,
    closedAt: session.closedAt,
    openingCount: session.openingCount,
    // The report is what it was at the close, whatever was removed since.
    byKind: printed.byKind.map((row) => ({
      label: kindLabel(row.kind),
      in: row.in,
      out: row.out,
    })),
    totalIn: printed.totalIn,
    totalOut: printed.totalOut,
    ...(summary.removedBefore === undefined
      ? {}
      : { removedBefore: summary.removedBefore }),
    expected: summary.expected,
    counted,
    difference,
    differenceText: inWords(difference),
    breakdown: session.breakdown.map((line) => ({
      value: line.value,
      count: line.count,
      total: line.value * line.count,
    })),
    comparisons: session.comparisons.map((line) => ({
      label: line.label,
      expected: line.expected,
      reported: line.reported,
      difference: line.reported - line.expected,
      differenceText: inWords(line.reported - line.expected),
    })),
    // A line the day had nothing of says nothing.
    lines: lines
      .filter(({ amount }) => amount !== 0)
      .map(({ label, amount }) => ({ label, amount })),
    note: session.note ?? "",
    cashier: session.closedBy ?? "",
  };
};

// A label goes into the template's text: written as HTML, and never read as a tag of the
// template language.
const text = (value: string): string =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\{\{/g, "\\{{");

/**
 * The receipts and the cash closing report for `@handijitcom/doc-template` (the theme's
 * letterhead, field boxes, tables, totals, signature boxes and footer; no look of their own),
 * on an A5 sheet or an A4 page and on an 80 mm roll: install them in the program's
 * template store and render `receiptPrintData` or `sessionPrintData` with them. Their headings
 * are the texts' (`TREASURY_TEXTS.print` by default); a user may change an installed template
 * like any other.
 */
const treasuryTemplates = (
  texts: TreasuryTexts = TREASURY_TEXTS
): Readonly<Record<TreasuryLayout, TemplateDefinition>> => {
  const p = texts.print;
  // A box with a label in the template language (`{{partyLabel}}`) or a heading of the texts.
  const box = (label: string, value: string, span = ""): string =>
    `<div class="hd-field${span}"><span class="hd-field__label">${label}</span><span class="hd-field__value">${value}</span></div>`;
  const field = (label: string, value: string, span = ""): string =>
    box(text(label), value, span);
  const row = (label: string, amount: string): string =>
    `<tr><td>${label}</td><td class="num">${amount}</td></tr>`;
  // A name goes on to the next line: only an amount (`num`) keeps to one, and a company's full
  // title would run off the roll.
  const said = (label: string, words: string): string =>
    `<tr><td>${label}</td><td style="overflow-wrap: anywhere">${words}</td></tr>`;
  const words = `{{#if isLira}}<p class="hd-note">${text(p.amountInWords)}: {{amount | words}}</p>{{/if}}`;
  const signs = `<div class="hd-signs"><div><span class="hd-sign__title">{{firstSign}}</span></div><div><span class="hd-sign__title">{{secondSign}}</span></div></div>`;
  const stamp = `{{#if stamp}}<p class="hd-note"><strong>{{stamp}}</strong></p>{{/if}}`;
  const receipt = `{{> letterhead}}
${stamp}
<div class="hd-boxes">
${field(p.number, "{{number}}", " hd-field--key")}
${field(p.date, "{{date | day}}")}
{{#if printed}}${field(p.printedReceipt, "{{printed}}")}{{/if}}
${box("{{partyLabel}}", '<span class="hd-text">{{party | default:"–"}}</span>', " hd-field--2")}
{{#if partyPhone}}${field(p.partyPhone, "{{partyPhone | phone}}")}{{/if}}
{{#if purpose}}${field(p.purpose, '<span class="hd-text">{{purpose}}</span>', " hd-field--2")}{{/if}}
{{#each about as record}}${box("{{record.label}}", '<span class="hd-text">{{record.value}}</span>')}{{/each}}
${field(p.amount, "{{amount | money:currency}}", " hd-field--accent")}
{{#unless isLira}}${field(p.rate, "{{rate | rate}}")}${field(p.baseAmount, "{{amountBase | money}}")}{{/unless}}
${field(p.method, "{{method}}")}
${field(p.account, "{{account}}")}
{{#if documentRef}}${field(p.documentRef, "{{documentRef}}")}{{/if}}
{{#if description}}${field(p.description, '<span class="hd-text">{{description}}</span>', " hd-field--2")}{{/if}}
</div>
${words}
{{#if cheques}}
<table class="hd-table">
<thead><tr><th>${text(p.cheques)}</th><th>${text(p.chequeSerial)}</th><th>${text(p.chequeBank)}</th><th>${text(p.chequeDue)}</th><th class="num">${text(p.amount)}</th></tr></thead>
<tbody>
{{#each cheques as cheque}}<tr><td>{{cheque.kind}}</td><td>{{cheque.serialNo}}</td><td>{{cheque.bankName | default:"–"}}</td><td>{{cheque.dueDate | day}}</td><td class="num">{{cheque.amount | money:cheque.currency}}</td></tr>{{/each}}
</tbody>
</table>
{{/if}}
${signs}
{{> footer}}`;
  const receiptRoll = `{{> letterhead}}
${stamp}
<table class="hd-table">
<tbody>
${said(text(p.number), "{{number}}")}
{{#if printed}}${said(text(p.printedReceipt), "{{printed}}")}{{/if}}
${said(text(p.date), "{{date | day}}")}
${said("{{partyLabel}}", '{{party | default:"–"}}')}
{{#if partyPhone}}${said(text(p.partyPhone), "{{partyPhone | phone}}")}{{/if}}
{{#if purpose}}${said(text(p.purpose), "{{purpose}}")}{{/if}}
{{#each about as record}}${said("{{record.label}}", "{{record.value}}")}{{/each}}
${said(text(p.method), "{{method}}")}
{{#if documentRef}}${said(text(p.documentRef), "{{documentRef}}")}{{/if}}
{{#each cheques as cheque}}${row("{{cheque.serialNo}} {{cheque.dueDate | day}}", "{{cheque.amount | money:cheque.currency}}")}{{/each}}
</tbody>
</table>
<table class="hd-totals">
<tr><td>${text(p.amount)}</td><td>{{amount | money:currency}}</td></tr>
{{#unless isLira}}<tr><td>${text(p.baseAmount)}</td><td>{{amountBase | money}}</td></tr>{{/unless}}
</table>
${words}
{{#if description}}<p class="hd-note hd-text">{{description}}</p>{{/if}}
${signs}
{{> footer}}`;
  const closingHead = `{{> letterhead}}
<div class="hd-boxes">
${field(p.account, "{{account}}", " hd-field--2")}
${field(p.session, "{{session}}")}
${field(p.openedAt, "{{openedAt | datetime}}")}
{{#if closedAt}}${field(p.closedAt, "{{closedAt | datetime}}")}{{/if}}
${field(p.openingCount, "{{openingCount | money:currency}}")}
</div>`;
  const byKind = `<table class="hd-table">
<thead><tr><th>${text(p.movements)}</th><th class="num">${text(p.in)}</th><th class="num">${text(p.out)}</th></tr></thead>
<tbody>
{{#each byKind as line}}<tr><td>{{line.label}}</td><td class="num">{{#if line.in}}{{line.in | amount:currency}}{{/if}}</td><td class="num">{{#if line.out}}{{line.out | amount:currency}}{{/if}}</td></tr>{{/each}}
<tr><td>${text(p.total)}</td><td class="num">{{totalIn | amount:currency}}</td><td class="num">{{totalOut | amount:currency}}</td></tr>
</tbody>
</table>`;
  // A closing kept before its data said the difference in words prints the amount as it did.
  const result = `<table class="hd-totals">
{{#if removedBefore}}<tr><td>${text(p.removed)}</td><td>{{removedBefore | money:currency}}</td></tr>{{/if}}
<tr><td>${text(p.expected)}</td><td>{{expected | money:currency}}</td></tr>
<tr><td>${text(p.counted)}</td><td>{{counted | money:currency}}</td></tr>
<tr><td>${text(p.difference)}</td><td>{{#if differenceText}}{{differenceText}}{{else}}{{difference | money:currency}}{{/if}}</td></tr>
</table>`;
  const breakdown = `{{#if breakdown}}
<table class="hd-table">
<thead><tr><th>${text(p.denomination)}</th><th class="num">${text(p.count)}</th><th class="num">${text(p.lineTotal)}</th></tr></thead>
<tbody>
{{#each breakdown as line}}<tr><td>{{line.value | money:currency}}</td><td class="num">{{line.count | number}}</td><td class="num">{{line.total | amount:currency}}</td></tr>{{/each}}
</tbody>
</table>
{{/if}}`;
  const comparisons = `{{#if comparisons}}
<table class="hd-table">
<thead><tr><th>${text(p.comparisons)}</th><th class="num">${text(p.comparisonExpected)}</th><th class="num">${text(p.comparisonReported)}</th><th class="num">${text(p.difference)}</th></tr></thead>
<tbody>
{{#each comparisons as line}}<tr><td>{{line.label}}</td><td class="num">{{line.expected | amount:currency}}</td><td class="num">{{line.reported | amount:currency}}</td><td class="num">{{#if line.differenceText}}{{line.differenceText}}{{else}}{{line.difference | amount:currency}}{{/if}}</td></tr>{{/each}}
</tbody>
</table>
{{/if}}`;
  const lines = `{{#if lines}}
<table class="hd-table">
<thead><tr><th>${text(p.extraLines)}</th><th class="num">${text(p.lineTotal)}</th></tr></thead>
<tbody>
{{#each lines as line}}<tr><td>{{line.label}}</td><td class="num">{{line.amount | amount:currency}}</td></tr>{{/each}}
</tbody>
</table>
{{/if}}`;
  const note = `{{#if note}}<p class="hd-note hd-text">${text(p.note)}: {{note}}</p>{{/if}}`;
  const closingSigns = `<div class="hd-signs"><div><span class="hd-sign__title">${text(p.cashier)}</span>{{#if cashier}}<span class="hd-sign__caption">{{cashier}}</span>{{/if}}</div><div><span class="hd-sign__title">${text(p.manager)}</span></div></div>`;
  const closing = `${closingHead}
${byKind}
${result}
${breakdown}
${comparisons}
${lines}
${note}
${closingSigns}
{{> footer}}`;
  const definition = (
    layout: TreasuryLayout,
    name: string,
    kind: string,
    source: string,
    paper: TemplateDefinition["paper"]
  ): TemplateDefinition => ({
    key: TREASURY_TEMPLATE_KEYS[layout],
    name,
    kind,
    source,
    paper,
  });
  return Object.freeze({
    receipt: definition(
      "receipt",
      p.receiptName,
      "receipt",
      receipt,
      "A5-landscape"
    ),
    receiptRoll: definition(
      "receiptRoll",
      p.receiptRollName,
      "receipt",
      receiptRoll,
      "receipt-80"
    ),
    closing: definition("closing", p.closingName, "report", closing, "A4"),
    closingRoll: definition(
      "closingRoll",
      p.closingRollName,
      "report",
      closing,
      "receipt-80"
    ),
  });
};

export type {
  PrintAbout,
  PrintCompany,
  ReceiptLiveData,
  ReceiptPrintData,
  ReceiptPrintOptions,
  SessionPrintData,
  TreasuryLayout,
};
export {
  receiptLiveData,
  receiptPrintData,
  sessionPrintData,
  TREASURY_TEMPLATE_KEYS,
  treasuryTemplates,
};
