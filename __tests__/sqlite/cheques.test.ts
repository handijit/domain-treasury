import { DataError } from "@handijitcom/data";
import { describe, expect, test } from "vitest";

import { fieldErrorsOf, TREASURY_TEXTS } from "../../lib/index";
import type { BatchId, ChequeId, TreasuryError } from "../../lib/index";
import { MISSING, rate, setup, tl } from "../support/treasury";

const errorOf = (work: () => unknown): TreasuryError => {
  try {
    work();
  } catch (error) {
    return error as TreasuryError;
  }
  throw new Error("expected a refusal");
};

const v = TREASURY_TEXTS.validation;

const world = () => {
  const context = setup();
  const { service } = context;
  const till = service.createAccount({
    kind: "cash",
    name: "Kasa",
    openingBalance: tl(1_000),
  });
  const bank = service.createAccount({
    kind: "bank",
    name: "Akbank",
    openingBalance: tl(5_000),
  });
  const usdBank = service.createAccount({
    kind: "bank",
    name: "Dolar",
    currency: "USD",
  });
  const enter = (
    serialNo: string,
    amount = tl(1_000),
    dueDate = "2026-12-15"
  ) =>
    service.enterCheques({
      direction: "received",
      date: "2026-11-12",
      partyAccountId: context.ali,
      items: [
        { kind: "cheque", serialNo, dueDate, amount, bankName: "Akbank" },
      ],
    }).cheques[0]!;
  return { ...context, till, bank, usdBank, enter };
};

describe("entering cheques", () => {
  test("a received batch posts each cheque to the party and opens with an entry batch", () => {
    const { service, ali, balanceOf, events } = world();
    const result = service.enterCheques({
      direction: "received",
      date: "2026-11-12",
      partyAccountId: ali,
      note: "Kasım tahsilatı",
      items: [
        {
          kind: "cheque",
          serialNo: "1001",
          dueDate: "2026-12-01",
          amount: tl(1_000),
          bankName: "Akbank",
          endorsements: [{ name: "Veli Ltd." }, { name: " " }],
        },
        {
          kind: "promissory_note",
          serialNo: "S-1",
          dueDate: "2027-01-01",
          amount: tl(3_000),
        },
      ],
    });
    expect(result.batch).toMatchObject({
      kind: "entry",
      number: "BR-2026-000001",
      count: 2,
      totalBase: tl(4_000),
      partyName: "Ali Veli",
      note: "Kasım tahsilatı",
    });
    expect(
      result.cheques.map((cheque) => [cheque.status, cheque.location])
    ).toEqual([
      ["in_portfolio", "portfolio"],
      ["in_portfolio", "portfolio"],
    ]);
    expect(balanceOf(ali)).toBe(-tl(4_000));
    const detail = service.getCheque(result.cheques[0]!.id);
    expect(detail.endorsements.map((each) => [each.seq, each.name])).toEqual([
      [1, "Veli Ltd."],
    ]);
    expect(detail.events).toHaveLength(1);
    expect(detail.next).toContain("sent_for_collection");
    expect(
      events.filter((event) => event.type === "treasury.cheque_status_changed")
    ).toHaveLength(2);
    // The entry batch prints as a receipt of every cheque in it.
    const receipt = service.batchReceiptData(result.batch.id);
    expect(receipt).toMatchObject({
      kind: "collection",
      number: "BR-2026-000001",
      amount: tl(4_000),
      currency: "TRY",
      method: "cheque",
      accountName: TREASURY_TEXTS.batchKinds.entry,
      partyName: "Ali Veli",
    });
    expect(receipt.cheques.map((cheque) => cheque.serialNo)).toEqual([
      "1001",
      "S-1",
    ]);
  });

  test("an issued note without a party account names the party; a lone note batch prints as a note", () => {
    const { service } = world();
    const result = service.enterCheques({
      direction: "issued",
      date: "2026-11-12",
      partyName: " Tedarikçi ",
      items: [
        {
          kind: "promissory_note",
          serialNo: "N1",
          dueDate: "2026-12-01",
          amount: tl(500),
        },
      ],
    });
    expect(result.cheques[0]).toMatchObject({
      status: "issued",
      location: "party",
      partyName: "Tedarikçi",
      locationPartyName: "Tedarikçi",
      locationPartyAccountId: null,
    });
    expect(service.batchReceiptData(result.batch.id)).toMatchObject({
      kind: "payment",
      method: "promissory_note",
    });
  });

  test("a batch of two currencies prints in lira; a foreign one in its own currency", () => {
    const { service } = world();
    const mixed = service.enterCheques({
      direction: "received",
      date: "2026-11-12",
      items: [
        {
          kind: "cheque",
          serialNo: "A",
          dueDate: "2026-12-01",
          amount: tl(100),
        },
        {
          kind: "cheque",
          serialNo: "B",
          dueDate: "2026-12-01",
          amount: tl(10),
          currency: "USD",
          rate: rate(40),
        },
      ],
    });
    expect(service.batchReceiptData(mixed.batch.id)).toMatchObject({
      amount: tl(500),
      currency: "TRY",
      rate: rate(1),
      amountBase: tl(500),
    });
    const foreign = service.enterCheques({
      direction: "received",
      date: "2026-11-12",
      items: [
        {
          kind: "cheque",
          serialNo: "C",
          dueDate: "2026-12-01",
          amount: tl(10),
          currency: "USD",
          rate: rate(41),
          rateDate: "2026-11-11",
        },
      ],
    });
    expect(service.batchReceiptData(foreign.batch.id)).toMatchObject({
      amount: tl(10),
      currency: "USD",
      rate: rate(41),
      amountBase: tl(410),
    });
  });

  test("a wrong batch is refused before anything is written", () => {
    const { service } = world();
    const refused = errorOf(() =>
      service.enterCheques({
        direction: "x" as never,
        date: "2026-02-30",
        items: [],
      })
    );
    expect(fieldErrorsOf(refused.fields)).toEqual({
      direction: v.required,
      date: v.invalidDate,
      items: v.required,
    });
    const items = errorOf(() =>
      service.enterCheques({
        direction: "received",
        date: "2026-11-12",
        items: [
          {
            kind: "cheque",
            serialNo: "7",
            dueDate: "2026-12-01",
            amount: tl(1),
          },
          {
            kind: "cheque",
            serialNo: " 7 ",
            dueDate: "2026-12-01",
            amount: tl(1),
          },
          { kind: "cheque", serialNo: "", dueDate: "x", amount: tl(0) },
        ],
      })
    );
    expect(fieldErrorsOf(items.fields)).toMatchObject({
      "items.1.serialNo": v.duplicateInBatch,
      "items.2.serialNo": v.required,
    });
    expect(service.listCheques().total).toBe(0);
    service.enterCheques({
      direction: "received",
      date: "2026-11-12",
      items: [
        { kind: "cheque", serialNo: "7", dueDate: "2026-12-01", amount: tl(1) },
      ],
    });
    expect(
      errorOf(() =>
        service.enterCheques({
          direction: "received",
          date: "2026-11-12",
          items: [
            {
              kind: "cheque",
              serialNo: "7",
              dueDate: "2026-12-01",
              amount: tl(1),
            },
          ],
        })
      ).details["reason"]
    ).toBe("DUPLICATE_SERIAL");
  });
});

describe("moving cheques", () => {
  test("to the bank for collection, then collected with the bank's charge", () => {
    const { service, bank, ali, balanceOf, enter } = world();
    const cheque = enter("1");
    service.transitionCheques({
      chequeIds: [cheque.id, cheque.id],
      to: "sent_for_collection",
      date: "2026-11-13",
      accountId: bank.id,
    });
    const collected = service.transitionCheques({
      chequeIds: [cheque.id],
      to: "collected",
      date: "2026-12-15",
      fee: tl(5),
      note: "Tahsil",
    });
    expect(collected.cheques[0]).toMatchObject({
      status: "collected",
      location: "closed",
      locationAccountId: bank.id,
    });
    const rows = service.statement({ accountId: bank.id }).rows;
    expect(
      rows.slice(-2).map((row) => [row.kind, row.amount, row.method])
    ).toEqual([
      ["cheque_collection", tl(1_000), "cheque"],
      ["bank_charge", tl(-5), null],
    ]);
    expect(service.getAccount(bank.id).balance).toBe(tl(5_995));
    // Collecting a cheque moves no party money: the entry already did.
    expect(balanceOf(ali)).toBe(-tl(1_000));
  });

  test("a step that needs an account or a party is refused without one, or with the wrong kind", () => {
    const { service, till, enter } = world();
    const cheque = enter("1");
    expect(
      fieldErrorsOf(
        errorOf(() =>
          service.transitionCheques({
            chequeIds: [cheque.id],
            to: "sent_for_collection",
            date: "2026-11-13",
          })
        ).fields
      )
    ).toEqual({ accountId: v.required });
    expect(
      errorOf(() =>
        service.transitionCheques({
          chequeIds: [cheque.id],
          to: "sent_for_collection",
          date: "2026-11-13",
          accountId: till.id,
        })
      ).details["reason"]
    ).toBe("ACCOUNT_KIND_NOT_ALLOWED");
    expect(
      errorOf(() =>
        service.transitionCheques({
          chequeIds: [cheque.id],
          to: "endorsed",
          date: "2026-11-13",
        })
      ).details["reason"]
    ).toBe("PARTY_REQUIRED");
    expect(
      errorOf(() =>
        service.transitionCheques({
          chequeIds: [cheque.id],
          to: "issued",
          date: "2026-11-13",
        })
      ).details["reason"]
    ).toBe("TRANSITION_NOT_ALLOWED");
    const fields = errorOf(() =>
      service.transitionCheques({
        chequeIds: [],
        to: "collected",
        date: "x",
        fee: -1 as never,
        rate: 0 as never,
      })
    );
    expect(fieldErrorsOf(fields.fields)).toEqual({
      chequeIds: v.required,
      date: v.invalidDate,
      fee: v.amountPositive,
      rate: v.invalidRate,
    });
    expect(
      errorOf(() =>
        service.transitionCheques({
          chequeIds: [MISSING as ChequeId],
          to: "collected",
          date: "2026-11-13",
        })
      ).details["reason"]
    ).toBe("CHEQUE_NOT_FOUND");
  });

  test("a dollar cheque is collected only into a dollar account", () => {
    const { service, bank, usdBank } = world();
    const { cheques } = service.enterCheques({
      direction: "received",
      date: "2026-11-12",
      items: [
        {
          kind: "cheque",
          serialNo: "U1",
          dueDate: "2026-12-01",
          amount: tl(10),
          currency: "USD",
          rate: rate(40),
        },
      ],
    });
    expect(
      errorOf(() =>
        service.transitionCheques({
          chequeIds: [cheques[0]!.id],
          to: "collected",
          date: "2026-12-01",
          accountId: bank.id,
        })
      ).details["reason"]
    ).toBe("CURRENCY_MISMATCH");
    const done = service.transitionCheques({
      chequeIds: [cheques[0]!.id],
      to: "collected",
      date: "2026-12-01",
      accountId: usdBank.id,
      rate: rate(42),
      rateDate: "2026-12-01",
    });
    expect(done.cheques[0]?.status).toBe("collected");
    expect(service.statement({ accountId: usdBank.id }).rows[0]).toMatchObject({
      amount: tl(10),
      rate: rate(42),
      amountBase: tl(420),
    });
  });

  test("endorsed to a supplier, returned from the endorsement, bounced and collected after all", () => {
    const { service, till, ali, supplier, balanceOf, enter } = world();
    const cheque = enter("E1");
    const endorsed = service.transitionCheques({
      chequeIds: [cheque.id],
      to: "endorsed",
      date: "2026-11-14",
      partyAccountId: supplier,
      partyTaxId: "1000031676",
    });
    expect(endorsed.cheques[0]).toMatchObject({
      status: "endorsed",
      location: "party",
      locationPartyAccountId: supplier,
      locationPartyName: "Tedarikçi AŞ",
    });
    expect(balanceOf(supplier)).toBe(tl(1_000));
    expect(service.getCheque(cheque.id).endorsements.at(-1)).toMatchObject({
      name: "Tedarikçi AŞ",
      taxId: "1000031676",
    });
    service.transitionCheques({
      chequeIds: [cheque.id],
      to: "endorsement_returned",
      date: "2026-11-20",
    });
    expect(balanceOf(supplier)).toBe(0);
    service.transitionCheques({
      chequeIds: [cheque.id],
      to: "bounced",
      date: "2026-12-16",
      note: "Karşılıksız",
    });
    // The customer owes the cheque's money again.
    expect(balanceOf(ali)).toBe(0);
    service.transitionCheques({
      chequeIds: [cheque.id],
      to: "in_follow_up",
      date: "2026-12-20",
    });
    expect(service.getCheque(cheque.id).cheque.location).toBe("lawyer");
    service.transitionCheques({
      chequeIds: [cheque.id],
      to: "collected",
      date: "2027-01-10",
      accountId: till.id,
    });
    expect(balanceOf(ali)).toBe(-tl(1_000));
    expect(service.getAccount(till.id).balance).toBe(tl(2_000));
    expect(
      service.getCheque(cheque.id).events.map((event) => event.toStatus)
    ).toEqual([
      "in_portfolio",
      "endorsed",
      "endorsement_returned",
      "bounced",
      "in_follow_up",
      "collected",
    ]);
  });

  test("endorsed by name only, then bounced back from the endorsement", () => {
    const { service, ali, balanceOf, enter } = world();
    const cheque = enter("E2");
    service.transitionCheques({
      chequeIds: [cheque.id],
      to: "endorsed",
      date: "2026-11-14",
      partyName: "Nakliyeci",
    });
    expect(service.getCheque(cheque.id).cheque).toMatchObject({
      locationPartyAccountId: null,
      locationPartyName: "Nakliyeci",
    });
    service.transitionCheques({
      chequeIds: [cheque.id],
      to: "bounced",
      date: "2026-12-16",
    });
    expect(balanceOf(ali)).toBe(0);
  });

  test("an issued cheque is paid from the bank, bounced and paid after all, or taken back", () => {
    const { service, bank, supplier, balanceOf } = world();
    const { cheques } = service.enterCheques({
      direction: "issued",
      date: "2026-11-12",
      partyAccountId: supplier,
      items: [
        {
          kind: "cheque",
          serialNo: "V1",
          dueDate: "2026-12-01",
          amount: tl(300),
        },
        {
          kind: "cheque",
          serialNo: "V2",
          dueDate: "2026-12-01",
          amount: tl(200),
        },
      ],
    });
    expect(balanceOf(supplier)).toBe(tl(500));
    const [first, second] = cheques as [
      (typeof cheques)[0],
      (typeof cheques)[0],
    ];
    service.transitionCheques({
      chequeIds: [first.id],
      to: "bounced",
      date: "2026-12-02",
    });
    expect(service.getCheque(first.id).cheque.location).toBe("party");
    expect(balanceOf(supplier)).toBe(tl(200));
    service.transitionCheques({
      chequeIds: [first.id],
      to: "paid",
      date: "2026-12-03",
      accountId: bank.id,
    });
    expect(balanceOf(supplier)).toBe(tl(500));
    expect(service.getAccount(bank.id).balance).toBe(tl(4_700));
    service.transitionCheques({
      chequeIds: [second.id],
      to: "taken_back",
      date: "2026-12-03",
    });
    expect(balanceOf(supplier)).toBe(tl(300));
  });

  test("a charge on a bounced cheque is taken from the bank that held it", () => {
    const { service, bank, enter } = world();
    const cheque = enter("F1");
    service.transitionCheques({
      chequeIds: [cheque.id],
      to: "pledged",
      date: "2026-11-13",
      accountId: bank.id,
    });
    const bounced = service.transitionCheques({
      chequeIds: [cheque.id],
      to: "bounced",
      date: "2026-12-16",
      fee: tl(25),
    });
    expect(bounced.cheques[0]?.location).toBe("portfolio");
    expect(service.statement({ accountId: bank.id }).rows.at(-1)).toMatchObject(
      {
        kind: "bank_charge",
        amount: tl(-25),
        description: TREASURY_TEXTS.chequeStatuses.bounced,
      }
    );
  });
});

describe("reading the portfolio", () => {
  test("the list filters, sorts and pages with the totals and the average due day of the whole filter", () => {
    const { service, ali, supplier, enter } = world();
    enter("L1", tl(100), "2026-12-01");
    enter("L2", tl(300), "2026-12-31");
    const third = enter("L3", tl(200), "2027-01-31");
    service.transitionCheques({
      chequeIds: [third.id],
      to: "endorsed",
      date: "2026-11-14",
      partyAccountId: supplier,
    });
    service.enterCheques({
      direction: "issued",
      date: "2026-11-12",
      items: [
        {
          kind: "promissory_note",
          serialNo: "N",
          dueDate: "2026-12-10",
          amount: tl(50),
          drawerName: "Kendimiz",
        },
      ],
    });
    const all = service.listCheques();
    expect(all.total).toBe(4);
    expect(all.rows.map((row) => row.serialNo)).toEqual([
      "L1",
      "N",
      "L2",
      "L3",
    ]);
    expect(all.totalBase).toBe(tl(650));
    expect(
      service
        .listCheques({ sort: "amount", limit: 2 })
        .rows.map((row) => row.serialNo)
    ).toEqual(["L2", "L3"]);
    expect(
      service
        .listCheques({ sort: "created", offset: 3 })
        .rows.map((row) => row.serialNo)
    ).toEqual(["L1"]);
    expect(
      service
        .listCheques({
          direction: "received",
          kind: "cheque",
          statuses: ["in_portfolio"],
        })
        .rows.map((row) => row.serialNo)
    ).toEqual(["L1", "L2"]);
    expect(
      service
        .listCheques({ partyAccountId: supplier })
        .rows.map((row) => row.serialNo)
    ).toEqual(["L3"]);
    expect(service.listCheques({ partyAccountId: ali }).total).toBe(3);
    expect(
      service
        .listCheques({ dueFrom: "2026-12-05", dueTo: "2026-12-31" })
        .rows.map((row) => row.serialNo)
    ).toEqual(["N", "L2"]);
    expect(
      service.listCheques({ search: "kendi" }).rows.map((row) => row.serialNo)
    ).toEqual(["N"]);
    const page = service.listCheques({ statuses: ["in_portfolio"] });
    // 1 December plus 300 × 30 / 400 = 22,5 days, rounded up: 24 December.
    expect(page.averageDueDate).toBe("2026-12-24");
    expect(service.listCheques({ search: "yok" })).toEqual({
      rows: [],
      total: 0,
      totalBase: 0,
      averageDueDate: null,
    });
    expect(service.chequeRisk(ali)).toEqual({
      partyAccountId: ali,
      portfolio: tl(400),
      endorsed: tl(200),
      bounced: 0,
      total: tl(600),
    });
  });

  test("an endorser is added under the cheque's lock; a stale version is refused", () => {
    const { service, enter } = world();
    const cheque = enter("K1");
    const detail = service.addEndorsement(cheque.id, cheque.version, {
      name: " Ayşe ",
      taxId: "12345678901",
      date: "2026-11-01",
      contact: "0532",
    });
    expect(detail.endorsements).toMatchObject([
      {
        seq: 1,
        name: "Ayşe",
        taxId: "12345678901",
        date: "2026-11-01",
        contact: "0532",
      },
    ]);
    expect(detail.cheque.version).toBe(cheque.version + 1);
    // The second person still holding the old version takes no place in the chain.
    expect(() =>
      service.addEndorsement(cheque.id, cheque.version, { name: "Mehmet" })
    ).toThrow(DataError);
    expect(service.getCheque(cheque.id).endorsements).toHaveLength(1);
    expect(
      fieldErrorsOf(
        errorOf(() =>
          service.addEndorsement(cheque.id, detail.cheque.version, {
            name: " ",
          })
        ).fields
      )
    ).toEqual({ name: v.required });
    expect(
      errorOf(() =>
        service.addEndorsement(MISSING as ChequeId, 1, { name: "x" })
      ).details["reason"]
    ).toBe("CHEQUE_NOT_FOUND");
    const next = service.addEndorsement(cheque.id, detail.cheque.version, {
      name: "Mehmet",
    });
    expect(next.endorsements.map((each) => each.seq)).toEqual([1, 2]);
  });

  test("only an entry or exit batch prints; a missing one is told", () => {
    const { service, bank, enter } = world();
    const cheque = enter("P1");
    const moved = service.transitionCheques({
      chequeIds: [cheque.id],
      to: "sent_for_collection",
      date: "2026-11-13",
      accountId: bank.id,
    });
    expect(
      errorOf(() => service.batchReceiptData(moved.batch.id)).details["reason"]
    ).toBe("NO_RECEIPT");
    expect(
      errorOf(() => service.batchReceiptData(MISSING as BatchId)).details[
        "reason"
      ]
    ).toBe("BATCH_NOT_FOUND");
  });
});
