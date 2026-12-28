import { mergeTexts } from "@handijitcom/app-kit";
import { renderDocument } from "@handijitcom/doc-template";
import { describe, expect, test } from "vitest";

import {
  receiptLiveData,
  receiptPrintData,
  sessionPrintData,
  TREASURY_TEMPLATE_KEYS,
  TREASURY_TEXTS,
  treasuryTemplates,
} from "../../lib/index";
import type {
  ReceiptData,
  ReceiptPrintOptions,
  SessionSummary,
} from "../../lib/index";
import { renderClosing, renderReceipt } from "../support/print";

const company = {
  name: "Örnek Ltd.",
  taxOffice: "Kadıköy",
  taxNumber: "1000031676",
};

const receipt: ReceiptData = {
  kind: "collection",
  number: "TH-2026-000001",
  date: "2026-11-12",
  amount: 123_456 as never,
  currency: "TRY",
  rate: 1_000_000 as never,
  amountBase: 123_456 as never,
  method: "cheque",
  accountName: "Merkez kasa",
  partyName: "Ali <Veli>",
  description: "Kasım\ntaksidi",
  documentRef: "FTR-1",
  cheques: [
    {
      kind: "cheque",
      serialNo: "1001",
      bankName: null,
      dueDate: "2026-12-01",
      amount: 123_456 as never,
      currency: "TRY",
    },
  ],
  createdBy: "ayse",
};

const summary = {
  session: {
    id: "0193a3c4-7e21-7a3b-9c4d-000000000001",
    openingDate: "2026-11-12",
    openedAt: "2026-11-12T06:00:00.000Z",
    closingDate: "2026-11-12",
    closedAt: "2026-11-12T15:00:00.000Z",
    openingCount: 10_000,
    counted: 15_000,
    difference: -500,
    breakdown: [
      { value: 10_000, count: 1 },
      { value: 5_000, count: 1 },
    ],
    comparisons: [{ label: "Z raporu", expected: 5_500, reported: 5_000 }],
    note: "eksik",
    closedBy: "ayse",
  },
  account: { name: "Araç 34 ABC 12 kasası", currency: "TRY" },
  expected: 15_500,
  totalIn: 6_000,
  totalOut: 500,
  byKind: [
    { kind: "collection", in: 5_500, out: 0 },
    { kind: "dues", in: 500, out: 0 },
    { kind: "odd", in: 0, out: 500 },
  ],
  byMethod: [],
  movementCount: 3,
} as unknown as SessionSummary;

describe("printed through @handijitcom/doc-template", () => {
  test("the four layouts are installed under their keys on their papers", () => {
    const templates = treasuryTemplates();
    expect(
      Object.values(templates).map((each) => [each.key, each.paper, each.kind])
    ).toEqual([
      [TREASURY_TEMPLATE_KEYS.receipt, "A5-landscape", "receipt"],
      [TREASURY_TEMPLATE_KEYS.receiptRoll, "receipt-80", "receipt"],
      [TREASURY_TEMPLATE_KEYS.closing, "A4", "report"],
      [TREASURY_TEMPLATE_KEYS.closingRoll, "receipt-80", "report"],
    ]);
    // A program's words reach the headings, written as text.
    const renamed = treasuryTemplates(
      mergeTexts(TREASURY_TEXTS, { print: { amount: "Bedel <{{x}}>" } })
    );
    expect(renamed.receipt.source).toContain("Bedel &lt;\\{{x}}&gt;");
  });

  test("a lira receipt prints its words, its cheques and the payer's signature first", () => {
    const html = renderReceipt(receipt, company);
    expect(html).toContain("TAHSİLAT MAKBUZU");
    expect(html).toContain("Ali &lt;Veli&gt;");
    expect(html).toContain(TREASURY_TEXTS.print.receivedFrom);
    expect(html).not.toContain("{{");
    expect(html).toContain("1.234,56");
    expect(html).toContain("Türk lirası");
    expect(html).toContain("1001");
    expect(html).toContain("FTR-1");
    expect(html.indexOf("Teslim eden")).toBeLessThan(
      html.indexOf("Teslim alan")
    );
    const roll = renderReceipt(receipt, company, "receiptRoll");
    expect(roll).toContain("01.12.2026");
    // The roll names what was paid, like the sheet.
    expect(roll).toContain("FTR-1");
    expect(roll).toContain(TREASURY_TEXTS.print.documentRef);
    expect(roll).toContain("Kasım");
  });

  test("a long title goes on to the next line, on the roll and the sheet; an amount never does", () => {
    const partyName =
      "Karadeniz Uluslararası Otomotiv Yedek Parça İnşaat Turizm Gıda Sanayi ve Dış Ticaret Limited Şirketi A.Ş.";
    expect(partyName.length).toBeGreaterThanOrEqual(104);
    for (const layout of ["receiptRoll", "receipt"] as const) {
      const html = renderReceipt({ ...receipt, partyName }, company, layout);
      expect(html).toContain(partyName);
      // `num` keeps its cell on one line: nothing but amounts may have it.
      const oneLine = [...html.matchAll(/<td class="num">([^<]*)<\/td>/g)];
      expect(oneLine.length).toBeGreaterThan(0);
      for (const [, value] of oneLine) expect(value).toMatch(/^[\d.,]+\s\S+$/);
    }
  });

  // Guard: a receipt did not say what the money was for, nor how to reach who paid it.
  test.each(["receipt", "receiptRoll"] as const)(
    "says what it is for and whose it is on the %s, and nothing the program does not give",
    (layout) => {
      const page = (options: Partial<ReceiptPrintOptions>): string =>
        renderDocument(
          treasuryTemplates()[layout].source,
          receiptPrintData(receipt, { company, ...options }),
          { title: "Makbuz", stylesheet: "" }
        ).html;
      const full = page({
        purpose: "Ocak aidatı · Papatya B 12",
        partyPhone: "0532 111 22 33",
        about: [
          { label: "Plaka", value: "34 ABC 123" },
          { label: "Araç", value: " " },
        ],
      });
      for (const said of [
        "Ne için",
        "Ocak aidatı · Papatya B 12",
        "Telefon",
        "0532 111 22 33",
        "Plaka",
        "34 ABC 123",
      ])
        expect(full).toContain(said);
      expect(full).not.toContain("Araç");
      const bare = page({ purpose: " ", partyPhone: null });
      for (const label of ["Ne için", "Telefon", "Plaka"])
        expect(bare).not.toContain(label);
      expect(page({})).toBe(bare);
      // The card keeps "+90532…"; a paper is read by a person. A foreign number stays as it was typed.
      const stored = page({ partyPhone: "+905321112233" });
      expect(stored).toContain("0532 111 22 33");
      expect(stored).not.toContain("+905321112233");
      expect(page({ partyPhone: "+4917612345678" })).toContain(
        "+4917612345678"
      );
    }
  );

  test("a foreign payment prints its rate and lira value, in figures only", () => {
    const data = receiptPrintData(
      {
        ...receipt,
        kind: "payment",
        currency: "USD",
        rate: 41_000_000 as never,
        amountBase: 5_061_696 as never,
        method: null,
        partyName: null,
        description: null,
        documentRef: null,
        cheques: [],
      },
      { company }
    );
    expect(data).toMatchObject({
      isLira: false,
      partyLabel: TREASURY_TEXTS.print.paidTo,
      method: TREASURY_TEXTS.print.noMethod,
      firstSign: TREASURY_TEXTS.print.receiver,
      party: "",
      printed: "",
    });
    const html = renderReceipt(
      {
        ...receipt,
        kind: "payment",
        currency: "USD",
        rate: 41_000_000 as never,
        cheques: [],
        partyName: null,
      },
      company
    );
    expect(html).toContain("TEDİYE MAKBUZU");
    expect(html).toContain("41,0000");
    expect(html).toContain(TREASURY_TEXTS.print.paidTo);
    expect(html).not.toContain("Türk lirası");
    expect(
      renderReceipt(
        { ...receipt, currency: "USD", cheques: [] },
        company,
        "receiptRoll"
      )
    ).toContain(TREASURY_TEXTS.print.baseAmount);
  });

  test("a closing report prints the shift by kind, the count, the comparisons and the cashier", () => {
    const data = sessionPrintData(summary, {
      company,
      kinds: [
        {
          id: "dues",
          label: "Aidat",
          sign: "in",
          manual: true,
          internal: false,
        },
      ],
    });
    expect(data.byKind.map((row) => row.label)).toEqual([
      "Tahsilat",
      "Aidat",
      "odd",
    ]);
    expect(data.breakdown).toEqual([
      { value: 10_000, count: 1, total: 10_000 },
      { value: 5_000, count: 1, total: 5_000 },
    ]);
    expect(data.comparisons[0]?.difference).toBe(-500);
    const html = renderClosing(summary, company, "closing", [
      { id: "dues", label: "Aidat", sign: "in", manual: true, internal: false },
    ]);
    expect(html).toContain("GÜN SONU TUTANAĞI");
    // The till is named once, in its box, and the last row of the movements says what it is.
    expect(html.split(summary.account.name)).toHaveLength(2);
    expect(html).not.toContain("hd-letterhead__subtitle");
    expect(html).toContain("<tr><td>Toplam</td>");
    expect(html).not.toContain("<td></td>");
    expect(html).toContain("Aidat");
    expect(html).toContain("Z raporu");
    expect(html).toContain("eksik");
    // A shortage is said as one, never as negative money: the till's and the comparison's.
    expect(html.match(/Eksik 5,00 TL/g)).toHaveLength(2);
    expect(html).not.toMatch(/[-−]\s?5,00/);
    // A closing kept before its data had the words prints its amounts.
    const old = renderDocument(
      treasuryTemplates().closing.source,
      {
        ...data,
        differenceText: undefined,
        comparisons: data.comparisons.map(({ label, expected, reported }) => ({
          label,
          expected,
          reported,
          difference: reported - expected,
        })),
      },
      { title: "Kapanış", stylesheet: "" }
    ).html;
    expect(old).toContain("-5,00 TL");
    expect(html).toContain("ayse");
    // The shift by its opening day, never a piece of its id.
    expect(data.session).toBe("12.11.2026");
    const roll = renderClosing(summary, company, "closingRoll");
    expect(roll).toContain("12.11.2026");
    expect(roll).not.toContain("#0193a3c4");
    // An open shift: nothing counted yet, so the count is what is expected.
    const open = sessionPrintData(
      {
        ...summary,
        session: {
          ...summary.session,
          closedAt: null,
          closingDate: null,
          counted: null,
          difference: null,
          breakdown: [],
          comparisons: [],
          note: null,
          closedBy: null,
        },
      },
      { company }
    );
    expect(open).toMatchObject({
      counted: 15_500,
      difference: 0,
      differenceText: "Fark yok",
      note: "",
      cashier: "",
      closedAt: null,
    });
    const html2 = renderClosing(
      {
        ...summary,
        session: {
          ...summary.session,
          closedAt: null,
          breakdown: [],
          comparisons: [],
          note: null,
          closedBy: null,
        },
      },
      company
    );
    expect(html2).not.toContain("Z raporu");
  });
});

describe("a receipt taken back", () => {
  test("is stamped, on the sheet and the roll, beside its number too", () => {
    const refunded: ReceiptData = {
      ...receipt,
      takenBack: {
        how: "refund",
        date: "2026-11-13",
        number: "TD-2026-000001",
      },
    };
    expect(receiptLiveData(refunded)).toEqual({
      document: {
        subtitle: "TH-2026-000001 · İADE EDİLDİ · TD-2026-000001 · 13.11.2026",
      },
      stamp: "İADE EDİLDİ · TD-2026-000001 · 13.11.2026",
    });
    for (const layout of ["receipt", "receiptRoll"] as const)
      expect(renderReceipt(refunded, company, layout)).toContain(
        "<strong>İADE EDİLDİ · TD-2026-000001 · 13.11.2026</strong>"
      );
    expect(renderReceipt(receipt, company)).not.toContain("<strong>İADE");
    const reversed: ReceiptData = {
      ...receipt,
      takenBack: { how: "reversal", date: "2026-11-12", number: null },
    };
    expect(renderReceipt(reversed, company)).toContain("İPTAL EDİLDİ");
    expect(
      receiptLiveData(reversed, {
        texts: mergeTexts(TREASURY_TEXTS, { print: { reversed: "GEÇERSİZ" } }),
      }).stamp
    ).toBe("GEÇERSİZ");
  });
});

test("the day end report prints the host's own lines", () => {
  const { html } = renderDocument(
    treasuryTemplates().closing.source,
    sessionPrintData(summary, {
      company,
      lines: [
        { label: "Kart toplamı", amount: 12_300 },
        { label: "Dağıtılan bahşiş", amount: 0 },
      ],
    }),
    { title: "Gün sonu", stylesheet: "" }
  );
  expect(html).toContain(TREASURY_TEXTS.print.extraLines);
  expect(html).toContain("Kart toplamı");
  expect(html).toContain("123,00");
  // Guard: what the day had nothing of read "0,00".
  expect(html).not.toContain("Dağıtılan bahşiş");
  expect(html).not.toContain(">0,00<");
  expect(renderClosing(summary, company)).not.toContain(
    TREASURY_TEXTS.print.extraLines
  );
});
