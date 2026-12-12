import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";

import { TREASURY_TEXTS } from "../../lib/index";
import type { Statement, TreasuryClient } from "../../lib/index";
import {
  AccountForm,
  AccountsScreen,
  CashCountScreen,
  CashFlowScreen,
  ChequeEntryDialog,
  ChequesScreen,
  StatementScreen,
  TransferDialog,
  TreasuryProvider,
  useTreasury,
} from "../../lib/react";
import { choose, click, mount, screenWorld, type } from "../support/screens";
import { rate, tl } from "../support/treasury";

const s = TREASURY_TEXTS.screens;

describe("the provider", () => {
  test("a screen outside the provider is a programmer's mistake; without a clock today is the computer's", () => {
    const Probe = () => <span>{useTreasury().today()}</span>;
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(() => render(<Probe />)).toThrow(/TreasuryProvider/);
    const world = screenWorld();
    render(
      <TreasuryProvider client={world.client}>
        <Probe />
      </TreasuryProvider>
    );
    expect(screen.getByText(/^\d{4}-\d\d-\d\d$/)).toBeTruthy();
  });
});

describe("the accounts screen's corners", () => {
  test("a coded account, a negative balance, a receipt saved without printing", async () => {
    const world = screenWorld();
    world.service.updateAccount(world.bank.id, world.bank.version, {
      code: "ZB",
    });
    world.service.createAccount({
      kind: "credit_card",
      name: "Kart",
      openingBalance: tl(-50),
    });
    const onPrintReceipt = vi.fn();
    mount(<AccountsScreen onPrintReceipt={onPrintReceipt} />, {
      client: world.client,
    });
    expect(await screen.findByText("· ZB")).toBeTruthy();
    expect(screen.getByText("-50,00 TL").className).toContain("negative");
    click(s.accounts.receipt);
    await choose(/^Hesap/, "Merkez kasa (TRY)");
    type(/^Tutar/, "1");
    click(s.movement.save);
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(onPrintReceipt).not.toHaveBeenCalled();
  });

  test("an unknown currency is read as lira; a foreign opening without its rate is the service's to refuse", async () => {
    const world = screenWorld();
    mount(<AccountForm isOpen onClose={() => undefined} />, {
      client: world.client,
    });
    type(/^Hesap adı/, "Döviz");
    type(/^Para birimi/, "US");
    type(/^Açılış bakiyesi/, "1,00");
    click(s.accountForm.save);
    expect(
      await screen.findByText(TREASURY_TEXTS.validation.invalidCurrency)
    ).toBeTruthy();
    type(/^Para birimi/, "USD");
    click(s.accountForm.save);
    expect(await screen.findAllByText(/kur girin/)).not.toHaveLength(0);
  });
});

describe("the dialogs' corners", () => {
  test("a transfer with nothing chosen; one the service refuses", async () => {
    const world = screenWorld();
    mount(<TransferDialog isOpen onClose={() => undefined} />, {
      client: world.client,
    });
    click(s.transfer.save);
    expect(
      await screen.findAllByText(TREASURY_TEXTS.validation.required)
    ).toHaveLength(2);
    await choose(/^Gönderen hesap/, "Merkez kasa (TRY)");
    await choose(/^Alan hesap/, "Merkez kasa (TRY)");
    type(/^Tutar\*/, "1");
    click(s.transfer.save);
    expect(
      await screen.findAllByText(/aynı hesap|Gönderen ve alan/i)
    ).not.toHaveLength(0);
  });

  test("a cheque row whose amount cannot be read", async () => {
    const world = screenWorld();
    mount(
      <ChequeEntryDialog
        isOpen
        direction="received"
        onClose={() => undefined}
      />,
      { client: world.client }
    );
    type(/^Evrak no/, "1");
    type(/^Vade/, "2026-12-01");
    type(/^Tutar/, "on lira");
    type(/^Para birimi/, "XX");
    click(s.chequeEntry.save);
    expect(
      await screen.findByText(TREASURY_TEXTS.validation.amountPositive)
    ).toBeTruthy();
  });

  test("a failure that is not a refusal shows the general sentence", async () => {
    const world = screenWorld();
    const broken: TreasuryClient = {
      ...world.client,
      transfer: () => Promise.reject(new Error("pipe")),
    };
    mount(
      <TransferDialog
        isOpen
        fromAccountId={world.till.id}
        onClose={() => undefined}
      />,
      { client: broken }
    );
    await choose(/^Alan hesap/, "Ziraat (TRY)");
    type(/^Tutar\*/, "1");
    click(s.transfer.save);
    expect(await screen.findByText(s.common.failed)).toBeTruthy();
  });
});

describe("the statement's corners", () => {
  test("money out, a sector kind reversed, the next page on scrolling and a stale answer ignored", async () => {
    const world = screenWorld({
      extraMovementKinds: [
        { id: "dues", sign: "in", manual: true, internal: false },
      ],
    });
    world.service.recordMovement({
      accountId: world.till.id,
      kind: "expense",
      amount: tl(7),
      date: "2026-11-12",
    });
    world.service.recordMovement({
      accountId: world.till.id,
      kind: "dues",
      amount: tl(3),
      date: "2026-11-12",
    });
    let release: (() => void) | null = null;
    const statement = vi.fn(
      async (
        query: Parameters<TreasuryClient["statement"]>[0]
      ): Promise<Statement> => {
        if (query.search === "stale") {
          await new Promise<void>((resolve) => {
            release = resolve;
          });
          throw new Error("late");
        }
        return { ...(await world.client.statement(query)), total: 999 };
      }
    );
    mount(<StatementScreen accountId={world.till.id} />, {
      client: { ...world.client, statement },
    });
    expect(await screen.findAllByText("7,00 TL")).not.toHaveLength(0);
    fireEvent.scroll(
      screen.getByRole("grid", { name: s.statement.tableLabel })
    );
    await waitFor(() => {
      expect(statement).toHaveBeenLastCalledWith(
        expect.objectContaining({ limit: 1_000 })
      );
    });
    // A sector kind without a label of the texts is shown by its id.
    fireEvent.click(
      screen.getAllByRole("button", { name: s.statement.reverse }).at(-1)!
    );
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/dues/)).toBeTruthy();
    fireEvent.click(
      within(dialog).getByRole("button", { name: s.statement.cancel })
    );
    fireEvent.change(screen.getByLabelText(s.statement.search), {
      target: { value: "stale" },
    });
    await waitFor(() => {
      expect(release).not.toBeNull();
    });
    fireEvent.change(screen.getByLabelText(s.statement.search), {
      target: { value: "" },
    });
    (release as unknown as () => void)();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(screen.queryByText(/İşlem tamamlanamadı/)).toBeNull();
  });
});

describe("the cash count's corners", () => {
  test("a surplus with its kinds listed, a comparison left blank, no printing, a shift opened elsewhere meanwhile", async () => {
    const world = screenWorld();
    world.service.openSession({ accountId: world.till.id, date: "2026-11-12" });
    world.service.recordMovement({
      accountId: world.till.id,
      kind: "income",
      amount: tl(1),
      date: "2026-11-12",
    });
    mount(
      <CashCountScreen
        accountId={world.till.id}
        loadComparisons={() =>
          Promise.resolve([{ label: "Kart", expected: tl(1) }])
        }
      />,
      { client: world.client }
    );
    expect(
      await screen.findByRole("table", { name: s.cashCount.byKind })
    ).toBeTruthy();
    type(/^200,00 TL/, "6");
    expect(await screen.findByText(s.cashCount.surplus)).toBeTruthy();
    type(/^Fark açıklaması/, "fazla");
    click(s.cashCount.close);
    expect(
      await screen.findByText(new RegExp(s.cashCount.closed))
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: s.cashCount.print })
    ).toBeNull();
    expect(world.service.listSessions().rows[0]?.comparisons).toEqual([
      { label: "Kart", expected: tl(1), reported: 0 },
    ]);
    // The next shift: someone opened it on another computer meanwhile.
    expect(await screen.findByText(s.cashCount.noSession)).toBeTruthy();
    world.service.openSession({ accountId: world.till.id, date: "2026-11-12" });
    click(s.cashCount.open);
    expect(await screen.findByText(/açık bir vardiya var/)).toBeTruthy();
  });

  test("a total counted for a register without denominations", async () => {
    const world = screenWorld();
    const chf = world.service.createAccount({
      kind: "cash",
      name: "Frank",
      currency: "CHF",
      openingBalance: tl(5),
      openingRate: rate(45),
    });
    world.service.openSession({ accountId: chf.id, date: "2026-11-12" });
    mount(<CashCountScreen accountId={chf.id} />, { client: world.client });
    type(
      await screen.findByLabelText(/^Sayım tutarı/).then(() => /^Sayım tutarı/),
      "5,00"
    );
    click(s.cashCount.close);
    expect(
      await screen.findByText(new RegExp(s.cashCount.closed))
    ).toBeTruthy();
  });
});

describe("the cheques' corners", () => {
  test("bounced and endorsed cheques, one without a party, the next page and a history with notes", async () => {
    const world = screenWorld();
    const { cheques } = world.service.enterCheques({
      direction: "received",
      date: "2026-11-01",
      items: [
        {
          kind: "cheque",
          serialNo: "K1",
          dueDate: "2026-12-30",
          amount: tl(10),
        },
        {
          kind: "cheque",
          serialNo: "K2",
          dueDate: "2026-12-30",
          amount: tl(10),
        },
      ],
    });
    world.service.transitionCheques({
      chequeIds: [cheques[0]!.id],
      to: "returned",
      date: "2026-11-02",
      note: "geri",
    });
    world.service.transitionCheques({
      chequeIds: [cheques[1]!.id],
      to: "endorsed",
      date: "2026-11-02",
      partyName: "Nakliyeci",
    });
    const listCheques = vi.fn(
      async (query: Parameters<TreasuryClient["listCheques"]>[0]) => ({
        ...(await world.client.listCheques(query)),
        total: 999,
      })
    );
    const failing: TreasuryClient = {
      ...world.client,
      listCheques,
      getCheque: () => Promise.reject(new Error("x")),
    };
    mount(<ChequesScreen />, { client: failing });
    expect(
      await screen.findByText(TREASURY_TEXTS.chequeStatuses.endorsed)
    ).toBeTruthy();
    fireEvent.scroll(screen.getByRole("grid", { name: s.cheques.tableLabel }));
    await waitFor(() => {
      expect(listCheques).toHaveBeenLastCalledWith(
        expect.objectContaining({ limit: 1_000 })
      );
    });
    fireEvent.doubleClick(screen.getByText("K1"));
    expect(await screen.findByRole("alert")).toBeTruthy();
  });

  test("a bounced cheque's history", async () => {
    const world = screenWorld();
    const { cheques } = world.service.enterCheques({
      direction: "received",
      date: "2026-11-01",
      items: [
        {
          kind: "cheque",
          serialNo: "B1",
          dueDate: "2026-11-30",
          amount: tl(10),
        },
      ],
    });
    world.service.transitionCheques({
      chequeIds: [cheques[0]!.id],
      to: "sent_for_collection",
      date: "2026-11-02",
      accountId: world.bank.id,
    });
    world.service.transitionCheques({
      chequeIds: [cheques[0]!.id],
      to: "bounced",
      date: "2026-11-30",
      note: "karşılıksız",
    });
    mount(<ChequesScreen />, { client: world.client });
    fireEvent.doubleClick(await screen.findByText("B1"));
    expect(await screen.findByText(/karşılıksız$/)).toBeTruthy();
  });
});

describe("the cash flow's corners", () => {
  test("a period that ends below nought", async () => {
    const world = screenWorld();
    world.service.createAccount({
      kind: "bank",
      name: "Eksi",
      openingBalance: tl(-20_000),
      openingDate: "2026-01-01",
      allowNegative: true,
    });
    mount(<CashFlowScreen />, { client: world.client });
    expect(await screen.findAllByText(/-10\.000,00 TL/)).not.toHaveLength(0);
  });
});
