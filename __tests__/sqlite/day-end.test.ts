import { describe, expect, test } from "vitest";

import { fieldErrorsOf } from "../../lib/index";
import { reasonOf, refusalOf } from "../support/refusals";
import { rate, setup, tl } from "../support/treasury";

const TODAY = "2026-11-12";

describe("accountFor", () => {
  test("makes the till, the POS and the bank once, under their names, and opens the till's day", () => {
    const { service } = setup();
    const till = service.accountFor({ method: "cash" });
    expect(till).toMatchObject({ kind: "cash", name: "Kasa", currency: "TRY" });
    expect(service.currentSession(till.id)).toMatchObject({
      openingDate: TODAY,
      openingCount: 0,
    });
    const pos = service.accountFor({ method: "card" });
    expect(pos).toMatchObject({ kind: "pos", name: "POS" });
    const bank = service.accountFor({ method: "wire_transfer" });
    expect(bank).toMatchObject({
      kind: "bank",
      name: "Banka",
      allowNegative: true,
    });
    // Asked again: the same accounts, the same open day.
    expect(service.accountFor({ method: "cash" }).id).toBe(till.id);
    expect(service.accountFor({ method: "card" }).id).toBe(pos.id);
    expect(service.accountFor({ method: "wire_transfer" }).id).toBe(bank.id);
    expect(service.listAccounts({ includeInactive: true })).toHaveLength(3);
    expect(service.listSessions().total).toBe(1);
  });

  test("a file with accounts keeps them: no second one, its bank may go below zero, a vehicle's till is not the default", () => {
    const { service } = setup();
    service.createAccount({
      kind: "cash",
      name: "Araç kasası",
      ownerType: "planning.resource",
      ownerId: "0193a3c4-7e21-7a3b-9c4d-000000000001",
    });
    const till = service.createAccount({
      kind: "cash",
      name: "Merkez",
      openingBalance: tl(40),
    });
    const bank = service.createAccount({ kind: "bank", name: "Ziraat" });
    expect(service.accountFor({ method: "cash" }).id).toBe(till.id);
    expect(service.currentSession(till.id)?.openingCount).toBe(tl(40));
    expect(service.accountFor({ method: "wire_transfer" })).toMatchObject({
      id: bank.id,
      allowNegative: true,
    });
    // Another currency has a till of its own.
    expect(
      service.accountFor({ method: "cash", currency: "USD" })
    ).toMatchObject({ name: "Kasa", currency: "USD" });
  });

  test("a picked account must fit the method; the program's words name a new one", () => {
    const { service } = setup({
      texts: { defaultAccounts: { cash: "Çekmece" } },
    });
    const bank = service.createAccount({ kind: "bank", name: "Ziraat" });
    expect(
      service.accountFor({ method: "wire_transfer", accountId: bank.id })
    ).toMatchObject({ id: bank.id, allowNegative: false });
    const refusal = refusalOf(() =>
      service.accountFor({ method: "cash", accountId: bank.id })
    );
    expect(refusal.details["reason"]).toBe("ACCOUNT_KIND_NOT_ALLOWED");
    expect(fieldErrorsOf(refusal.fields)).toHaveProperty("accountId");
    const passive = service.createAccount({ kind: "cash", name: "Eski" });
    service.setAccountActive(passive.id, passive.version, false);
    expect(
      reasonOf(() =>
        service.accountFor({ method: "cash", accountId: passive.id })
      )
    ).toBe("ACCOUNT_INACTIVE");
    expect(service.accountFor({ method: "cash" }).name).toBe("Çekmece");
  });
});

describe("a second till of one currency", () => {
  test("never takes the first one's money, whatever it is called; the same for a POS and a bank", () => {
    const { service } = setup();
    for (const [method, kind] of [
      ["cash", "cash"],
      ["card", "pos"],
      ["wire_transfer", "bank"],
    ] as const) {
      const first = service.accountFor({ method });
      const second = service.createAccount({ kind, name: "Arka" });
      expect(service.listAccounts({ kind })[0]?.id).toBe(second.id);
      expect(service.accountFor({ method }).id).toBe(first.id);
      // Out of use, the first leaves its place to the next oldest.
      if (kind === "cash") continue;
      const { id, version } = service.getAccount(first.id);
      service.setAccountActive(id, version, false);
      expect(service.accountFor({ method }).id).toBe(second.id);
    }
  });

  test("accounts made in the same instant are told apart by their ids", () => {
    const { db, service } = setup();
    const ids = ["Üç", "İki", "Bir"].map(
      (name) => service.createAccount({ kind: "cash", name }).id
    );
    db.exec(
      "UPDATE treasury_account SET created_at = '2026-11-12T07:00:00.000Z'"
    );
    expect(service.dayTills().map(({ account }) => account.id)).toEqual(
      [...ids].sort()
    );
  });
});

describe("defaultAccount", () => {
  test("names the account money goes to, and neither makes one nor opens its day", () => {
    const { service } = setup();
    expect(service.defaultAccount({ method: "cash" })).toBeNull();
    expect(service.listAccounts()).toEqual([]);
    const till = service.createAccount({ kind: "cash", name: "Kasa" });
    service.createAccount({ kind: "cash", name: "Arka" });
    expect(service.defaultAccount({ method: "cash" })?.id).toBe(till.id);
    expect(service.currentSession(till.id)).toBeNull();
    expect(
      service.defaultAccount({ method: "cash", currency: "USD" })
    ).toBeNull();
  });
});

describe("dayTills", () => {
  test("gives every till its open day, the one cash goes to first, and leaves out a courier's and one out of use", () => {
    const { service } = setup();
    const dollar = service.createAccount({
      kind: "cash",
      name: "Dolar",
      currency: "USD",
    });
    const front = service.createAccount({
      kind: "cash",
      name: "Ön kasa",
      openingBalance: tl(100),
    });
    const back = service.createAccount({
      kind: "cash",
      name: "Arka kasa",
      openingBalance: tl(40),
    });
    service.createAccount({
      kind: "cash",
      name: "Araç",
      ownerType: "planning.resource",
      ownerId: "0193a3c4-7e21-7a3b-9c4d-000000000001",
    });
    const old = service.createAccount({ kind: "cash", name: "Eski" });
    service.setAccountActive(old.id, old.version, false);
    expect(service.accountFor({ method: "cash" }).id).toBe(front.id);
    const running = service.currentSession(front.id);

    // The screen's reading: the same tills in the same order, and no day opened by it.
    const read = service.tillsToCount();
    expect(
      read.map(({ accountId, summary }) => [accountId, summary?.session.id])
    ).toEqual([
      [front.id, running?.id],
      [back.id, undefined],
      [dollar.id, undefined],
    ]);
    expect(read[1]).toMatchObject({
      account: { balance: tl(40) },
      summary: null,
    });
    expect(service.listSessions().total).toBe(1);

    const tills = service.dayTills();
    expect(tills.map(({ account }) => account.id)).toEqual([
      front.id,
      back.id,
      dollar.id,
    ]);
    // A day that runs goes on; another opens at what its till holds.
    expect(tills[0]?.session.id).toBe(running?.id);
    expect(tills[1]?.session).toMatchObject({
      openingDate: TODAY,
      openingCount: tl(40),
    });
    expect(service.dayTills()).toEqual(tills);

    const closed = service.closeSessions(
      tills.map(({ account, session }) => ({
        sessionId: session.id,
        date: TODAY,
        counted: account.balance,
      }))
    );
    expect(closed.map(({ difference }) => difference)).toEqual([0, 0, 0]);
  });

  test("keeps to one currency and opens on the business day it is told; a file without a till gets one", () => {
    const { service } = setup();
    service.createAccount({ kind: "cash", name: "Dolar", currency: "USD" });
    expect(service.tillsToCount({ currency: "TRY" })).toEqual([]);
    const tills = service.dayTills({ currency: "TRY", date: "2026-11-11" });
    expect(tills).toHaveLength(1);
    expect(tills[0]).toMatchObject({
      account: { name: "Kasa", currency: "TRY" },
      session: { openingDate: "2026-11-11" },
    });
    expect(service.listSessions().total).toBe(1);
  });
});

describe("opening a day on another count", () => {
  test("needs the reason, which the difference line and the journal keep", () => {
    const { db, service } = setup();
    const till = service.createAccount({
      kind: "cash",
      name: "Kasa",
      openingBalance: tl(100),
    });
    const refusal = refusalOf(() =>
      service.openSession({
        accountId: till.id,
        date: TODAY,
        openingCount: tl(90),
        note: "  ",
      })
    );
    expect(refusal.details["reason"]).toBe("OPENING_NOTE_REQUIRED");
    expect(refusal.message).toContain("100,00 TL");
    expect(fieldErrorsOf(refusal.fields)["note"]).toContain("90,00 TL");
    expect(service.getAccount(till.id).balance).toBe(tl(100));
    const session = service.openSession({
      accountId: till.id,
      date: TODAY,
      openingCount: tl(90),
      note: "bozuk para verildi",
    });
    const entry = db
      .prepare(
        "SELECT row_id, reason FROM data_journal WHERE op = 'event' AND row_id = ?"
      )
      .get(session.id);
    expect(entry).toMatchObject({ reason: "bozuk para verildi" });
  });
});

describe("closing several tills at once", () => {
  test("every count first, then the handovers; one refusal leaves every till open", () => {
    const { service } = setup();
    const desk = service.createAccount({
      kind: "cash",
      name: "Banko",
      openingBalance: tl(50),
    });
    const safe = service.createAccount({
      kind: "cash",
      name: "Çelik kasa",
      openingBalance: tl(500),
    });
    const usd = service.createAccount({
      kind: "cash",
      name: "Dolar",
      currency: "USD",
      openingBalance: tl(10),
      openingRate: rate(40),
    });
    const [a, b, c] = [desk, safe, usd].map((till) =>
      service.openSession({ accountId: till.id, date: TODAY })
    );
    const counts = [
      {
        sessionId: a!.id,
        date: TODAY,
        counted: tl(50),
        handover: { accountId: safe.id },
      },
      { sessionId: b!.id, date: TODAY, counted: tl(500) },
    ];
    expect(
      reasonOf(() =>
        service.closeSessions([
          ...counts,
          { sessionId: c!.id, date: TODAY, counted: tl(9) },
        ])
      )
    ).toBe("NOTE_REQUIRED");
    expect(service.currentSession(desk.id)?.id).toBe(a!.id);
    const closed = service.closeSessions([
      ...counts,
      {
        sessionId: c!.id,
        date: TODAY,
        counted: tl(9),
        note: "sahte banknot",
      },
    ]);
    // The safe's own count is not disturbed by what the desk handed over after it.
    expect(closed.map((session) => session.difference)).toEqual([0, 0, tl(-1)]);
    expect(closed[0]?.handoverAmount).toBe(tl(50));
    expect(service.getAccount(safe.id).balance).toBe(tl(550));
    expect(service.getAccount(usd.id).balance).toBe(tl(9));
  });
});

describe("a dollar or gold till", () => {
  test("is counted without a rate: a difference and a handover take the till's last one, or the one given", () => {
    const { service } = setup();
    const till = (name: string, openingBalance = 0) =>
      service.createAccount({
        kind: "cash",
        name,
        currency: "HAS-G",
        ...(openingBalance === 0
          ? {}
          : {
              openingBalance: openingBalance as never,
              openingRate: rate(4_000),
            }),
      });
    const desk = till("Vitrin", 10_000);
    const safe = till("Çelik kasa");
    const first = service.openSession({
      accountId: desk.id,
      date: TODAY,
      openingCount: 9_000 as never,
      note: "eksik gram",
    });
    service.closeSession({
      sessionId: first.id,
      date: TODAY,
      counted: 8_000 as never,
      note: "tartı farkı",
      handover: { accountId: safe.id, amount: 5_000 as never },
    });
    const second = service.openSession({ accountId: desk.id, date: TODAY });
    service.closeSession({
      sessionId: second.id,
      date: TODAY,
      counted: 2_000 as never,
      note: "tartı farkı",
      rate: rate(4_100),
    });
    const third = service.openSession({ accountId: desk.id, date: TODAY });
    service.closeSession({
      sessionId: third.id,
      date: TODAY,
      counted: 1_000 as never,
      note: "tartı farkı",
      rate: rate(4_200),
      rateDate: TODAY,
    });
    expect(
      service
        .statement({ accountId: desk.id })
        .rows.map((row) => [row.kind, row.amount, row.rate, row.rateDate])
    ).toEqual([
      ["opening", 10_000, rate(4_000), null],
      ["count_difference", -1_000, rate(4_000), null],
      ["count_difference", -1_000, rate(4_000), null],
      ["transfer", -5_000, rate(4_000), null],
      ["count_difference", -1_000, rate(4_100), null],
      ["count_difference", -1_000, rate(4_200), TODAY],
    ]);
    expect(service.getAccount(safe.id).balance).toBe(5_000);
  });
});
