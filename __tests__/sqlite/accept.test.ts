import { describe, expect, test } from "vitest";

import { fieldErrorsOf } from "../../lib/index";
import { reasonOf, refusalOf } from "../support/refusals";
import { rate, setup, tl } from "../support/treasury";

const DAY = "2026-11-12";
const TOMORROW = "2026-11-13";

const withTill = (
  options: Parameters<typeof setup>[0] = {},
  opening = 1_000
) => {
  const world = setup(options);
  const till = world.service.createAccount({
    kind: "cash",
    name: "Kasa",
    openingBalance: tl(opening),
  });
  return { ...world, till };
};

describe("an account that would go below zero", () => {
  test("is a question: the same input with its word is written", () => {
    const { service, till, supplier } = withTill();
    const payment = {
      accountId: till.id,
      amount: tl(1_500),
      date: DAY,
      partyAccountId: supplier,
    };
    const refusal = refusalOf(() => service.recordPayment(payment));
    expect(refusal.details).toMatchObject({
      reason: "INSUFFICIENT_BALANCE",
      accept: "insufficient_balance",
      field: "amount",
      accountId: till.id,
      balance: tl(1_000),
      needed: tl(1_500),
    });
    expect(refusal.message).toMatch(/Yine de kaydedilsin mi\?$/);
    // A yes to another question is no answer to this one.
    expect(
      reasonOf(() =>
        service.recordPayment({ ...payment, accept: ["over_debt"] })
      )
    ).toBe("INSUFFICIENT_BALANCE");
    service.recordPayment({ ...payment, accept: ["insufficient_balance"] });
    expect(service.getAccount(till.id).balance).toBe(tl(-500));
  });

  test("a transfer asks the same", () => {
    const { service, till } = withTill();
    const bank = service.createAccount({ kind: "bank", name: "Ziraat" });
    const input = {
      fromAccountId: till.id,
      toAccountId: bank.id,
      amount: tl(1_200),
      date: DAY,
    };
    expect(reasonOf(() => service.transfer(input))).toBe(
      "INSUFFICIENT_BALANCE"
    );
    service.transfer({ ...input, accept: ["insufficient_balance"] });
    expect(service.getAccount(bank.id).balance).toBe(tl(1_200));
  });

  // Guard: a deposit's return, a cheque paid and a POS payout asked and had no way to take the yes.
  describe("every operation that asks takes the yes", () => {
    type World = ReturnType<typeof withTill>;
    type Yes = { accept?: readonly string[] };
    const spend = (
      { service }: World,
      accountId: World["till"]["id"],
      amount: number
    ) =>
      service.recordMovement({
        accountId,
        kind: "expense",
        amount: tl(amount),
        date: DAY,
        category: "Yakıt",
      });
    /** Each empties the account first, and gives the operation that asks. */
    const CASES: Readonly<
      Record<string, (world: World) => (yes: Yes) => unknown>
    > = {
      recordMovement: ({ service, till }) => {
        const input = {
          accountId: till.id,
          kind: "expense",
          amount: tl(1_500),
          date: DAY,
        };
        return (yes) => service.recordMovement({ ...input, ...yes });
      },
      transfer: ({ service, till }) => {
        const bank = service.createAccount({ kind: "bank", name: "Ziraat" });
        return (yes) =>
          service.transfer({
            fromAccountId: till.id,
            toAccountId: bank.id,
            amount: tl(1_500),
            date: DAY,
            ...yes,
          });
      },
      refundDeposit: (world) => {
        const { service, till, ali } = world;
        const { deposit } = service.receiveDeposit({
          kind: "deposit",
          accountId: till.id,
          amount: tl(500),
          date: DAY,
          partyAccountId: ali,
        });
        spend(world, till.id, 1_200);
        return (yes) =>
          service.refundDeposit(deposit.id, { date: DAY, ...yes });
      },
      transitionCheques: ({ service, till, supplier }) => {
        const { cheques } = service.enterCheques({
          direction: "issued",
          date: DAY,
          partyAccountId: supplier,
          items: [
            {
              kind: "promissory_note",
              serialNo: "S1",
              dueDate: DAY,
              amount: tl(1_500),
            },
          ],
        });
        return (yes) =>
          service.transitionCheques({
            chequeIds: cheques.map(({ id }) => id),
            to: "paid",
            date: DAY,
            accountId: till.id,
            ...yes,
          });
      },
      // Counted above what the books say, the difference not written, and all of it handed over.
      closeSession: ({ service, till }) => {
        const safe = service.createAccount({ kind: "cash", name: "Ana kasa" });
        const session = service.openSession({ accountId: till.id, date: DAY });
        return (yes) =>
          service.closeSession({
            sessionId: session.id,
            counted: tl(1_300),
            date: DAY,
            note: "Fazla",
            postDifference: false,
            handover: { accountId: safe.id },
            ...yes,
          });
      },
      settlePos: (world) => {
        const { service } = world;
        const bank = service.createAccount({ kind: "bank", name: "Ziraat" });
        const pos = service.createAccount({
          kind: "pos",
          name: "POS",
          settlementAccountId: bank.id,
        });
        const sale = service.recordMovement({
          accountId: pos.id,
          kind: "income",
          amount: tl(100),
          date: DAY,
          method: "card",
        });
        spend(world, pos.id, 40);
        return (yes) =>
          service.settlePos({
            posAccountId: pos.id,
            movementIds: [sale.id],
            date: DAY,
            ...yes,
          });
      },
    };

    test.each(Object.entries(CASES))("%s", (_, prepare) => {
      const run = prepare(withTill());
      expect(refusalOf(() => run({})).details).toMatchObject({
        reason: "INSUFFICIENT_BALANCE",
        accept: "insufficient_balance",
      });
      expect(() => run({ accept: ["insufficient_balance"] })).not.toThrow();
    });
  });

  test("never stops a mistake from being taken back", () => {
    const { service, till, ali, balanceOf } = withTill({}, 0);
    const receipt = service.recordReceipt({
      accountId: till.id,
      amount: tl(100),
      date: DAY,
      partyAccountId: ali,
    });
    service.recordMovement({
      accountId: till.id,
      kind: "expense",
      amount: tl(80),
      date: DAY,
      category: "Yakıt",
    });
    service.takeBack(receipt.id);
    expect(service.getAccount(till.id).balance).toBe(tl(-80));
    expect(balanceOf(ali)).toBe(0);
  });

  test("a till below zero starts its day without a count, and the day adds up", () => {
    const { service, till } = withTill({}, 0);
    service.recordMovement({
      accountId: till.id,
      kind: "expense",
      amount: tl(80),
      date: DAY,
      category: "Yakıt",
      accept: ["insufficient_balance"],
    });
    const session = service.openSession({ accountId: till.id, date: DAY });
    expect(session.openingCount).toBe(0);
    expect(service.sessionSummary(session.id).expected).toBe(tl(-80));
    service.recordMovement({
      accountId: till.id,
      kind: "income",
      amount: tl(100),
      date: DAY,
      category: "Hurda",
    });
    expect(service.sessionSummary(session.id).expected).toBe(tl(20));
  });
});

describe("a day that has not come", () => {
  test("is refused when the program wants it, and not otherwise", () => {
    const { service, till, ali, party } = withTill({
      ask: { futureDate: true },
    });
    const bank = service.createAccount({ kind: "bank", name: "Ziraat" });
    const receipt = { accountId: till.id, amount: tl(10), date: TOMORROW };
    const refusal = refusalOf(() =>
      service.recordReceipt({ ...receipt, partyAccountId: ali })
    );
    expect(refusal.details["reason"]).toBe("FUTURE_DATE");
    expect(fieldErrorsOf(refusal.fields)).toHaveProperty("date");
    expect(
      reasonOf(() =>
        service.transfer({
          fromAccountId: till.id,
          toAccountId: bank.id,
          amount: tl(1),
          date: TOMORROW,
        })
      )
    ).toBe("FUTURE_DATE");
    expect(
      reasonOf(() =>
        party.ledger.collect({
          accountId: ali,
          amount: tl(10),
          date: TOMORROW,
          method: "cash",
          cashAccountId: till.id,
        })
      )
    ).toBe("FUTURE_DATE");
    expect(
      reasonOf(() =>
        service.openSession({ accountId: till.id, date: TOMORROW })
      )
    ).toBe("FUTURE_DATE");
    const session = service.openSession({ accountId: till.id, date: DAY });
    expect(
      reasonOf(() =>
        service.closeSession({
          sessionId: session.id,
          date: TOMORROW,
          counted: tl(1_000),
        })
      )
    ).toBe("FUTURE_DATE");
  });

  test("an old entry dated ahead is taken back on its own day", () => {
    const { service, till, ali } = withTill();
    const ahead = (amount: number) =>
      service.recordReceipt({
        accountId: till.id,
        amount: tl(amount),
        date: "2026-11-20",
        partyAccountId: ali,
      });
    expect(service.takeBack(ahead(10).id)[0]?.date).toBe("2026-11-20");
    expect(service.reverseMovement(ahead(20).id)[0]?.date).toBe("2026-11-20");
  });
});

describe("a receipt above the debt", () => {
  const owing = () => {
    const world = withTill({ ask: { overDebt: true } });
    world.party.ledger.post({
      accountId: world.ali,
      kind: "invoice",
      side: "debit",
      amount: tl(300),
      date: DAY,
    });
    return world;
  };

  test("is asked for its difference; within the debt and a down payment are not", () => {
    const { service, till, ali, balanceOf } = owing();
    const receipt = { accountId: till.id, date: DAY, partyAccountId: ali };
    const refusal = refusalOf(() =>
      service.recordReceipt({ ...receipt, amount: tl(500) })
    );
    expect(refusal.details).toMatchObject({
      reason: "OVER_DEBT",
      accept: "over_debt",
      field: "amount",
      debt: tl(300),
      over: tl(200),
    });
    service.recordReceipt({ ...receipt, amount: tl(300) });
    service.recordMovement({
      ...receipt,
      kind: "down_payment",
      amount: tl(50),
    });
    // Nothing is owed: the whole of it is above.
    expect(
      refusalOf(() => service.recordReceipt({ ...receipt, amount: tl(10) }))
        .details["over"]
    ).toBe(tl(10));
    service.recordReceipt({
      ...receipt,
      amount: tl(10),
      accept: ["over_debt"],
    });
    expect(balanceOf(ali)).toBe(tl(-60));
  });

  test("is asked by the party's own collection too", () => {
    const { party, till, ali } = owing();
    expect(
      reasonOf(() =>
        party.ledger.collect({
          accountId: ali,
          amount: tl(301),
          date: DAY,
          method: "cash",
          cashAccountId: till.id,
        })
      )
    ).toBe("OVER_DEBT");
  });
});

describe("a large difference at the day end", () => {
  test("is asked at the limit and above", () => {
    const { service, till } = withTill({ ask: { largeDifference: tl(500) } });
    const session = service.openSession({ accountId: till.id, date: DAY });
    const close = {
      sessionId: session.id,
      date: DAY,
      note: "Eksik çıktı",
    };
    const refusal = refusalOf(() =>
      service.closeSession({ ...close, counted: tl(500) })
    );
    expect(refusal.details).toMatchObject({
      reason: "LARGE_DIFFERENCE",
      accept: "large_difference",
      field: "counted",
      accountId: till.id,
      difference: tl(-500),
    });
    expect(
      service.closeSession({
        ...close,
        counted: tl(500),
        accept: ["large_difference"],
      }).difference
    ).toBe(tl(-500));
    const next = service.openSession({ accountId: till.id, date: DAY });
    expect(
      service.closeSession({
        sessionId: next.id,
        date: DAY,
        note: "Bozuk para",
        counted: tl(501),
      }).difference
    ).toBe(tl(1));
  });
});

describe("a foreign till", () => {
  test("says its own money in the question", () => {
    const { service } = setup();
    const usd = service.createAccount({
      kind: "cash",
      name: "Dolar",
      currency: "USD",
      openingBalance: tl(10),
      openingRate: rate(40),
    });
    expect(
      refusalOf(() =>
        service.recordMovement({
          accountId: usd.id,
          kind: "expense",
          amount: tl(20),
          date: DAY,
          rate: rate(40),
          category: "Yol",
        })
      ).details["needed"]
    ).toBe(tl(20));
  });
});
