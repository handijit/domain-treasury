import { AppKitProvider } from "@handijitcom/app-kit/react";
import { render, screen, waitFor } from "@testing-library/react";
import type { ReactElement } from "react";
import { describe, expect, test, vi } from "vitest";

import { TREASURY_TEXTS } from "../../lib/index";
import type { TreasuryClient } from "../../lib/index";
import {
  CashCloseWizard,
  ChequeMoveDialog,
  MovementDialog,
  PosSettlementDialog,
  TransferDialog,
} from "../../lib/react";
import {
  choose,
  click,
  isClosed,
  mount,
  screenWorld,
} from "../support/screens";
import { tl } from "../support/treasury";

const s = TREASURY_TEXTS.screens;
const READING = "Bilgiler okunuyor.";
const close = (): void => undefined;

/** An answer the test gives when it wants to. */
const later = <Value,>() => {
  let give: (value: Value) => void = () => undefined;
  let fail: (reason: Error) => void = () => undefined;
  const promise = new Promise<Value>((resolve, reject) => {
    give = resolve;
    fail = reject;
  });
  return { promise, give, fail };
};

const cheque = (world: ReturnType<typeof screenWorld>) =>
  world.service.enterCheques({
    direction: "received",
    date: "2026-11-01",
    partyAccountId: world.ali,
    items: [
      {
        kind: "cheque",
        serialNo: "A1",
        dueDate: "2026-12-10",
        amount: tl(100),
        bankName: "Akbank",
        drawerName: "Keşideci",
      },
    ],
  }).cheques;

const DIALOGS: readonly [
  string,
  readonly string[],
  (world: ReturnType<typeof screenWorld>) => ReactElement,
][] = [
  [
    "a receipt",
    [s.movement.save, s.movement.saveAndPrint],
    () => <MovementDialog isOpen kind="collection" onClose={close} />,
  ],
  [
    "a transfer",
    [s.transfer.save],
    () => <TransferDialog isOpen onClose={close} />,
  ],
  [
    "a cheque's step",
    [s.chequeMove.save],
    (world) => (
      <ChequeMoveDialog isOpen cheques={cheque(world)} onClose={close} />
    ),
  ],
];

describe("nothing is saved before what the dialog reads has arrived", () => {
  test.each(DIALOGS)(
    "%s waits for the accounts; a failed read says so and is read again",
    async (_, saves, dialog) => {
      const world = screenWorld();
      const first = later<never>();
      const listAccounts = vi
        .fn(world.client.listAccounts)
        .mockReturnValueOnce(first.promise);
      const client: TreasuryClient = { ...world.client, listAccounts };
      mount(dialog(world), { client });
      for (const save of saves) expect(isClosed(save)).toBe(true);
      expect(document.body.textContent).toContain(READING);
      first.fail(new Error("fetch failed"));
      // In the dialog, and as the reason of each closed button.
      expect(await screen.findAllByText(s.common.failed)).not.toHaveLength(0);
      for (const save of saves) expect(isClosed(save)).toBe(true);
      click(s.common.retry);
      await waitFor(() => {
        for (const save of saves) expect(isClosed(save)).toBe(false);
      });
      expect(screen.queryByText(s.common.failed)).toBeNull();
      expect(listAccounts).toHaveBeenCalledTimes(2);
    }
  );

  test("a payout is not made of another POS account's receipts, and none are said to wait only once known", async () => {
    const world = screenWorld();
    world.service.createAccount({
      kind: "pos",
      name: "POS 2",
      settlementAccountId: world.bank.id,
    });
    world.service.recordMovement({
      accountId: world.pos.id,
      kind: "income",
      amount: tl(100),
      date: "2026-11-12",
      method: "card",
    });
    const second = later<never[]>();
    const posPending = vi.fn((id: typeof world.pos.id) =>
      id === world.pos.id ? world.client.posPending(id) : second.promise
    );
    const accounts = later<void>();
    mount(<PosSettlementDialog isOpen onClose={close} />, {
      client: {
        ...world.client,
        listAccounts: async (filter) => {
          await accounts.promise;
          return world.client.listAccounts(filter);
        },
        posPending,
      },
    });
    expect(screen.queryByText(s.pos.none)).toBeNull();
    expect(isClosed(s.pos.save)).toBe(true);
    accounts.give();
    await screen.findAllByRole("checkbox");
    await waitFor(() => {
      expect(isClosed(s.pos.save)).toBe(false);
    });
    await choose(/^POS hesabı/, "POS 2");
    expect(isClosed(s.pos.save)).toBe(true);
    second.give([]);
    expect(await screen.findByText(s.pos.none)).toBeTruthy();
  });

  test("the day end offers no close until the day is read", async () => {
    const day = later<never>();
    render(
      <AppKitProvider>
        <CashCloseWizard
          port={{ read: () => day.promise, open: vi.fn(), close: vi.fn() }}
          onDone={close}
        />
      </AppKitProvider>
    );
    expect(
      screen.queryByRole("button", { name: s.cashClose.close })
    ).toBeNull();
    day.fail(new Error("fetch failed"));
    expect(await screen.findByText(s.common.failed)).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: s.cashClose.close })
    ).toBeNull();
  });
});
