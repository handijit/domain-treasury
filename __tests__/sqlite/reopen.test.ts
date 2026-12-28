import { describe, expect, test } from "vitest";

import { sessionPrintData } from "../../lib/index";
import type { SessionId, TreasuryAccountId } from "../../lib/index";
import { reasonOf } from "../support/refusals";
import { setup, tl } from "../support/treasury";

const DAY = "2026-11-12";
const NEXT = Date.parse("2026-11-13T07:00:00.000Z");

const withTill = () => {
  const world = setup();
  const { service } = world;
  const till = service.createAccount({
    kind: "cash",
    name: "Kasa",
    openingBalance: tl(1_000),
  });
  const safe = service.createAccount({ kind: "cash", name: "Çelik kasa" });
  service.openSession({ accountId: till.id, date: DAY });
  const income = (amount: number, accountId = till.id) =>
    service.recordMovement({
      accountId,
      kind: "income",
      amount: tl(amount),
      date: DAY,
      category: "Hurda",
    });
  const balance = (id: TreasuryAccountId) => service.getAccount(id).balance;
  const expected = (id: SessionId) => service.sessionSummary(id).expected;
  return { ...world, till, safe, income, balance, expected };
};

describe("opening the last closed day again", () => {
  test("takes the difference and the handover back; the day goes on and closes right", () => {
    const { service, till, safe, income, balance, expected, events, setNow } =
      withTill();
    income(200);
    const closed = service.closeSession({
      sessionId: service.currentSession(till.id)!.id,
      date: DAY,
      counted: tl(1_100),
      note: "Yanlış saydım",
      handover: { accountId: safe.id, amount: tl(1_000) },
    });
    expect(balance(till.id)).toBe(tl(100));
    setNow(NEXT);
    const open = service.reopenSession(closed.id, { reason: "yanlış sayım" });
    expect(open).toMatchObject({
      id: closed.id,
      status: "open",
      closingDate: null,
      counted: null,
      difference: null,
      handoverAccountId: null,
      note: null,
    });
    expect(balance(till.id)).toBe(tl(1_200));
    expect(balance(safe.id)).toBe(0);
    expect(expected(closed.id)).toBe(tl(1_200));
    expect(events.at(-1)?.type).toBe("treasury.session_reopened");
    // The lines that undo it are of the day they are written on.
    expect(
      service
        .movements()
        .rows.filter(({ description }) => description === "yanlış sayım")
        .map(({ date }) => date)
    ).toEqual(["2026-11-13", "2026-11-13", "2026-11-13"]);
    const again = service.closeSession({
      sessionId: closed.id,
      date: DAY,
      counted: tl(1_200),
    });
    expect(again.difference).toBe(0);
    expect(service.listSessions({ accountId: till.id }).total).toBe(1);
  });

  test("what was written since is that day's, and a day opened after it goes", () => {
    const { service, till, income, expected } = withTill();
    const first = service.closeSession({
      sessionId: service.currentSession(till.id)!.id,
      date: DAY,
      counted: tl(1_000),
    });
    // Between the days, then in the next one.
    income(10);
    const later = service.openSession({ accountId: till.id, date: DAY });
    income(20);
    service.reopenSession(first.id);
    expect(service.currentSession(till.id)?.id).toBe(first.id);
    expect(service.listSessions({ accountId: till.id }).total).toBe(1);
    expect(expected(first.id)).toBe(tl(1_030));
    expect(later.id).not.toBe(first.id);
  });

  test("money removed for good since the close is not missed", () => {
    const { service, till, ali, expected, balance } = withTill();
    const receipt = service.recordReceipt({
      accountId: till.id,
      amount: tl(300),
      date: DAY,
      partyAccountId: ali,
    });
    const closed = service.closeSession({
      sessionId: service.currentSession(till.id)!.id,
      date: DAY,
      counted: tl(1_300),
    });
    service.removePartyMoney({
      lines: [{ id: receipt.id, amount: tl(300) }],
    });
    service.reopenSession(closed.id);
    expect(expected(closed.id)).toBe(balance(till.id));
  });

  test("refuses an open day, an older one, and a handover counted since", () => {
    const { service, till, safe } = withTill();
    const first = service.currentSession(till.id)!;
    expect(reasonOf(() => service.reopenSession(first.id))).toBe(
      "SESSION_NOT_CLOSED"
    );
    const evening = service.openSession({ accountId: safe.id, date: DAY });
    service.closeSession({
      sessionId: first.id,
      date: DAY,
      counted: tl(1_000),
      handover: { accountId: safe.id },
    });
    service.closeSession({
      sessionId: evening.id,
      date: DAY,
      counted: tl(1_000),
    });
    expect(reasonOf(() => service.reopenSession(first.id))).toBe(
      "HANDOVER_COUNTED"
    );
    // The other till's day first, then this one.
    service.reopenSession(evening.id);
    service.reopenSession(first.id);
    service.closeSession({
      sessionId: first.id,
      date: DAY,
      counted: tl(1_000),
    });
    const second = service.openSession({ accountId: till.id, date: DAY });
    service.closeSession({
      sessionId: second.id,
      date: DAY,
      counted: tl(1_000),
    });
    expect(reasonOf(() => service.reopenSession(first.id))).toBe(
      "SESSION_NOT_LAST"
    );
  });
});

test("the report of a day is named by the day it was closed for", () => {
  const { service, till } = withTill();
  const { id } = service.currentSession(till.id)!;
  const closed = service.closeSession({
    sessionId: id,
    date: "2026-11-13",
    counted: tl(1_000),
  });
  expect(
    sessionPrintData(service.sessionSummary(closed.id), {
      company: { name: "Usta" },
    }).session
  ).toBe("13.11.2026");
});
