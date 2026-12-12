import { DatabaseSync } from "node:sqlite";

import { createDataContext, migrateDataTables } from "@handijitcom/data/sqlite";
import { migratePartySchema } from "@handijitcom/domain-party/sqlite";
import { describe, expect, test } from "vitest";

import type { ChequeId, TreasuryAccountId } from "../../lib/index";
import { createTreasuryService, migrateTreasurySchema } from "../../lib/sqlite";
import { k, ppm, setup, tl } from "../support/treasury";

describe("the edges of the service", () => {
  test("without options it reads the file's clock, writes no user and takes today in Istanbul", () => {
    const db = new DatabaseSync(":memory:");
    migrateDataTables(db);
    migratePartySchema(db);
    migrateTreasurySchema(db);
    // 23:30 UTC on 11 November is already 12 November in Istanbul.
    const data = createDataContext(db, {
      now: () => Date.parse("2026-11-11T23:30:00.000Z"),
    });
    const service = createTreasuryService(data);
    const treasury = service.createAccount({
      kind: "cash",
      name: "Treasury",
      openingBalance: tl(1),
    });
    expect(treasury.createdAt.startsWith("2026-11-11T23:30:00")).toBe(true);
    const [opening] = service.statement({ accountId: treasury.id }).rows;
    expect(opening).toMatchObject({ date: "2026-11-12", createdBy: null });
    expect(
      service.cashFlow({
        from: "2026-01-01",
        to: "2026-01-31",
        accountKinds: ["loan"],
      }).opening
    ).toBe(0);
    // A time zone of the company's own moves "today" with it.
    const london = createTreasuryService(data, { timeZone: "Europe/London" });
    const other = london.createAccount({
      kind: "cash",
      name: "Londra",
      openingBalance: tl(1),
    });
    expect(london.statement({ accountId: other.id }).rows[0]?.date).toBe(
      "2026-11-11"
    );
  });

  test("an edit naming a field with no value clears it", () => {
    const { service } = setup();
    const pos = service.createAccount({
      kind: "pos",
      name: "POS",
      commissionPpm: ppm(0.001),
      settlementDays: 2,
    });
    expect(
      service.updateAccount(pos.id, pos.version, {
        commissionPpm: undefined,
        settlementDays: undefined,
        note: undefined,
      })
    ).toMatchObject({ commissionPpm: null, settlementDays: null, note: null });
  });

  test("a movement of an open shift may be reversed", () => {
    const { service } = setup();
    const treasury = service.createAccount({ kind: "cash", name: "Treasury" });
    service.openSession({ accountId: treasury.id, date: "2026-11-12" });
    const receipt = service.recordReceipt({
      accountId: treasury.id,
      amount: k(5),
      date: "2026-11-12",
    });
    expect(service.reverseMovement(receipt.id)[0]?.sessionId).toBe(
      receipt.sessionId
    );
  });

  test("a POS without a rate settles without commission", () => {
    const { service } = setup();
    const bank = service.createAccount({ kind: "bank", name: "Banka" });
    const pos = service.createAccount({
      kind: "pos",
      name: "POS",
      settlementAccountId: bank.id,
    });
    const card = service.recordReceipt({
      accountId: pos.id,
      amount: tl(10),
      date: "2026-11-12",
    });
    expect(
      service.settlePos({
        posAccountId: pos.id,
        movementIds: [card.id],
        date: "2026-11-13",
      })
    ).toMatchObject({ commission: k(0), net: tl(10) });
  });

  test("a card receipt due past the holiday calendar's years still rolls past the weekend", () => {
    const { service } = setup();
    const pos = service.createAccount({
      kind: "pos",
      name: "POS",
      settlementDays: 1,
    });
    expect(
      service.recordReceipt({
        accountId: pos.id,
        amount: k(5),
        date: "2040-01-06",
      }).valueDate
    ).toBe("2040-01-09");
  });

  test("a bounced cheque without a cari account is collected without a posting", () => {
    const { service, db } = setup();
    const treasury = service.createAccount({ kind: "cash", name: "Treasury" });
    const bank = service.createAccount({ kind: "bank", name: "Banka" });
    const { cheques } = service.enterCheques({
      direction: "received",
      date: "2026-11-12",
      partyName: "Elden",
      items: [
        { kind: "cheque", serialNo: "1", dueDate: "2026-12-01", amount: k(5) },
      ],
    });
    const id = cheques[0]?.id as ChequeId;
    service.transitionCheques({
      chequeIds: [id],
      to: "sent_for_collection",
      date: "2026-11-12",
      accountId: bank.id,
    });
    service.transitionCheques({
      chequeIds: [id],
      to: "bounced",
      date: "2026-12-01",
    });
    const result = service.transitionCheques({
      chequeIds: [id],
      to: "collected",
      date: "2026-12-05",
      accountId: treasury.id,
    });
    expect(result.cheques[0]?.status).toBe("collected");
    expect(service.getCheque(id).events.at(-1)?.partyMovementIds).toEqual([]);
    expect(
      db.prepare("SELECT COUNT(*) AS total FROM party_movement").get()
    ).toEqual({ total: 0 });
  });

  test("a bordro over cheques at two banks names no single account", () => {
    const { service } = setup();
    const one = service.createAccount({ kind: "bank", name: "Bir" });
    const two = service.createAccount({ kind: "bank", name: "İki" });
    const { cheques } = service.enterCheques({
      direction: "received",
      date: "2026-11-12",
      items: [
        { kind: "cheque", serialNo: "1", dueDate: "2026-12-01", amount: k(5) },
        { kind: "cheque", serialNo: "2", dueDate: "2026-12-01", amount: k(7) },
      ],
    });
    const [a, b] = cheques.map((cheque) => cheque.id) as [ChequeId, ChequeId];
    service.transitionCheques({
      chequeIds: [a],
      to: "sent_for_collection",
      date: "2026-11-12",
      accountId: one.id,
    });
    service.transitionCheques({
      chequeIds: [b],
      to: "sent_for_collection",
      date: "2026-11-12",
      accountId: two.id,
    });
    const collected = service.transitionCheques({
      chequeIds: [a, b],
      to: "collected",
      date: "2026-12-01",
    });
    expect(collected.batch.accountId).toBeNull();
    expect([
      service.getAccount(one.id).balance,
      service.getAccount(two.id).balance,
    ]).toEqual([5, 7]);
    void ({} as TreasuryAccountId);
  });
});
