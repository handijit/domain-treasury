import { describe, expect, test } from "vitest";

import { fieldErrorsOf, TREASURY_TEXTS } from "../../lib/index";
import type { SessionId, TreasuryError } from "../../lib/index";
import { MISSING, setup, tl } from "../support/treasury";

const errorOf = (work: () => unknown): TreasuryError => {
  try {
    work();
  } catch (error) {
    return error as TreasuryError;
  }
  throw new Error("expected a refusal");
};

const v = TREASURY_TEXTS.validation;

describe("cash sessions", () => {
  test("a shift opens on the counted cash, sums its money by kind and method, and closes with its difference", () => {
    const { service, ali, events } = setup();
    const till = service.createAccount({
      kind: "cash",
      name: "Kasa",
      openingBalance: tl(100),
    });
    // The count finds 90: the gap is written before the shift starts.
    const session = service.openSession({
      accountId: till.id,
      date: "2026-11-12",
      openingCount: tl(90),
      note: " bozuk para eksik ",
    });
    expect(session).toMatchObject({
      status: "open",
      openingCount: tl(90),
      openedBy: "ayse",
    });
    expect(service.statement({ accountId: till.id }).rows.at(-1)).toMatchObject(
      {
        kind: "count_difference",
        amount: tl(-10),
        description: "bozuk para eksik",
      }
    );
    expect(service.currentSession(till.id)?.id).toBe(session.id);
    expect(events.at(-1)).toMatchObject({ type: "treasury.session_opened" });
    service.recordReceipt({
      accountId: till.id,
      amount: tl(50),
      date: "2026-11-12",
      partyAccountId: ali,
      method: "cash",
    });
    service.recordReceipt({
      accountId: till.id,
      amount: tl(20),
      date: "2026-11-12",
      partyAccountId: ali,
      method: "card",
    });
    service.recordMovement({
      accountId: till.id,
      kind: "expense",
      amount: tl(5),
      date: "2026-11-12",
    });
    const summary = service.sessionSummary(session.id);
    expect(summary).toMatchObject({
      expected: tl(155),
      totalIn: tl(70),
      totalOut: tl(5),
      movementCount: 3,
    });
    expect(summary.byKind.map((row) => row.kind)).toEqual([
      "collection",
      "expense",
    ]);
    expect(summary.byMethod.map((row) => row.method)).toEqual([
      null,
      "cash",
      "card",
    ]);
    expect(
      errorOf(() =>
        service.openSession({ accountId: till.id, date: "2026-11-12" })
      ).details["reason"]
    ).toBe("SESSION_OPEN");
    // Counted against what the till held before the last entry: nothing is closed.
    expect(
      errorOf(() =>
        service.closeSession({
          sessionId: session.id,
          date: "2026-11-12",
          counted: tl(160),
          expected: tl(160),
        })
      )
    ).toMatchObject({
      code: "CONFLICT",
      details: { reason: "SESSION_CHANGED" },
    });
    // A count by denomination: 150 TL against 155 expected.
    const closed = service.closeSession({
      sessionId: session.id,
      date: "2026-11-12",
      expected: tl(155),
      breakdown: [
        { value: tl(100), count: 1 },
        { value: tl(50), count: 1 },
        { value: tl(1), count: 0 },
      ],
      comparisons: [{ label: "Z raporu", expected: tl(70), reported: tl(70) }],
      note: " eksik ",
    });
    expect(closed).toMatchObject({
      status: "closed",
      expected: tl(155),
      counted: tl(150),
      difference: tl(-5),
      note: "eksik",
      closedBy: "ayse",
      breakdown: [
        { value: tl(100), count: 1 },
        { value: tl(50), count: 1 },
      ],
    });
    expect(service.getMovement(closed.differenceMovementId!)).toMatchObject({
      kind: "count_difference",
      amount: tl(-5),
    });
    expect(service.currentSession(till.id)).toBeNull();
    expect(
      errorOf(() =>
        service.closeSession({
          sessionId: session.id,
          date: "2026-11-12",
          counted: 0 as never,
        })
      ).details["reason"]
    ).toBe("SESSION_NOT_OPEN");
    // The day is closed: nothing is written before it any more.
    expect(
      errorOf(() =>
        service.recordMovement({
          accountId: till.id,
          kind: "income",
          amount: tl(1),
          date: "2026-11-11",
        })
      )
    ).toMatchObject({
      code: "PERIOD_LOCKED",
      details: { reason: "DAY_CLOSED" },
    });
  });

  test("a shift is opened only on a live cash register, on a day, with a whole count", () => {
    const { service } = setup();
    const bank = service.createAccount({ kind: "bank", name: "Banka" });
    const till = service.createAccount({ kind: "cash", name: "Kasa" });
    expect(
      errorOf(() =>
        service.openSession({ accountId: bank.id, date: "2026-11-12" })
      ).details["reason"]
    ).toBe("NOT_CASH_ACCOUNT");
    expect(
      fieldErrorsOf(
        errorOf(() => service.openSession({ accountId: till.id, date: "x" }))
          .fields
      )
    ).toEqual({
      date: v.invalidDate,
    });
    expect(
      fieldErrorsOf(
        errorOf(() =>
          service.openSession({
            accountId: till.id,
            date: "2026-11-12",
            openingCount: -1 as never,
          })
        ).fields
      )
    ).toEqual({ openingCount: v.invalidCount });
    expect(
      errorOf(() => service.sessionSummary(MISSING as SessionId)).details[
        "reason"
      ]
    ).toBe("SESSION_NOT_FOUND");
  });

  test("a close is checked: its day, its count, its handover and a note for a difference", () => {
    const { service } = setup();
    const till = service.createAccount({
      kind: "cash",
      name: "Kasa",
      openingBalance: tl(100),
    });
    const office = service.createAccount({ kind: "cash", name: "Merkez" });
    const dollars = service.createAccount({
      kind: "cash",
      name: "Döviz",
      currency: "USD",
    });
    const session = service.openSession({
      accountId: till.id,
      date: "2026-11-12",
    });
    const close = (input: object) =>
      errorOf(() =>
        service.closeSession({
          sessionId: session.id,
          date: "2026-11-12",
          ...input,
        })
      );
    expect(
      fieldErrorsOf(close({ date: "2026-11-11", counted: tl(100) }).fields)
    ).toEqual({ date: v.invalidDate });
    expect(fieldErrorsOf(close({}).fields)).toEqual({
      counted: v.invalidCount,
    });
    expect(
      fieldErrorsOf(close({ breakdown: [{ value: 0, count: 1 }] }).fields)
    ).toEqual({ breakdown: v.invalidCount });
    expect(
      fieldErrorsOf(close({ breakdown: [{ value: tl(1), count: -1 }] }).fields)
    ).toEqual({ breakdown: v.invalidCount });
    expect(
      fieldErrorsOf(
        close({
          counted: tl(100),
          handover: { accountId: office.id, amount: 0 },
        }).fields
      )
    ).toEqual({ "handover.amount": v.amountPositive });
    expect(
      fieldErrorsOf(
        close({
          counted: tl(100),
          handover: { accountId: office.id, amount: tl(101) },
        }).fields
      )
    ).toEqual({ "handover.amount": v.handoverTooLarge });
    expect(
      close({ counted: tl(100), handover: { accountId: till.id } }).details[
        "reason"
      ]
    ).toBe("SAME_ACCOUNT");
    expect(close({ counted: tl(90) })).toMatchObject({
      details: { reason: "NOTE_REQUIRED" },
      fields: [{ field: "note" }],
    });
    expect(
      close({ counted: tl(100), handover: { accountId: dollars.id } }).details[
        "reason"
      ]
    ).toBe("CURRENCY_MISMATCH");
    // A difference left off the books, and a part handed over with its own words.
    const closed = service.closeSession({
      sessionId: session.id,
      date: "2026-11-13",
      counted: tl(110),
      note: "fazla",
      postDifference: false,
      handover: {
        accountId: office.id,
        amount: tl(60),
        description: "Akşam teslimi",
      },
    });
    expect(closed).toMatchObject({
      difference: tl(10),
      differenceMovementId: null,
      handoverAmount: tl(60),
    });
    expect(service.getAccount(till.id).balance).toBe(tl(40));
    expect(service.statement({ accountId: office.id }).rows[0]).toMatchObject({
      description: "Akşam teslimi",
    });
    // Nothing counted, nothing handed over.
    const empty = service.openSession({
      accountId: office.id,
      date: "2026-11-13",
    });
    const none = service.closeSession({
      sessionId: empty.id,
      date: "2026-11-13",
      counted: tl(60),
      breakdown: undefined,
    });
    expect(none.handoverAccountId).toBeNull();
  });

  test("the shifts are listed newest first, by register, in pages", () => {
    const { service } = setup();
    const a = service.createAccount({ kind: "cash", name: "A" });
    const b = service.createAccount({ kind: "cash", name: "B" });
    const first = service.openSession({ accountId: a.id, date: "2026-11-10" });
    service.closeSession({
      sessionId: first.id,
      date: "2026-11-10",
      counted: 0 as never,
    });
    const second = service.openSession({ accountId: a.id, date: "2026-11-11" });
    const third = service.openSession({ accountId: b.id, date: "2026-11-11" });
    expect(service.listSessions().rows.map((row) => row.id)).toEqual([
      third.id,
      second.id,
      first.id,
    ]);
    expect(service.listSessions({ accountId: a.id })).toMatchObject({
      total: 2,
      rows: [{ id: second.id }, { id: first.id }],
    });
    expect(
      service.listSessions({ offset: 1, limit: 1 }).rows.map((row) => row.id)
    ).toEqual([second.id]);
    expect(service.listSessions({ offset: -5, limit: 0 }).rows).toHaveLength(1);
  });
});
