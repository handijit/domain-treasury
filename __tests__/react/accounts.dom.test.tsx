import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";

import { TREASURY_TEXTS } from "../../lib/index";
import type { PartyFieldProps } from "../../lib/react";
import {
  AccountForm,
  AccountsScreen,
  MovementDialog,
  PosSettlementDialog,
  TransferDialog,
} from "../../lib/react";
import { violationsInBothThemes } from "../support/dom";
import {
  choose,
  click,
  clickOnceRead,
  mount,
  screenWorld,
  type,
} from "../support/screens";
import { tl } from "../support/treasury";

const s = TREASURY_TEXTS.screens;

describe("the accounts screen", () => {
  test("lists the accounts with their balances, filters by kind and totals in lira", async () => {
    const world = screenWorld();
    const onOpenAccount = vi.fn();
    mount(<AccountsScreen onOpenAccount={onOpenAccount} />, {
      client: world.client,
    });
    expect(await screen.findByText("Ziraat")).toBeTruthy();
    expect(screen.getByText(/Toplam \(TL karşılığı\): 6\.000,00/)).toBeTruthy();
    expect(screen.getByText(/\+ 100,00 USD/)).toBeTruthy();
    fireEvent.click(
      screen.getByRole("radio", { name: TREASURY_TEXTS.accountKinds.bank })
    );
    await waitFor(() => {
      expect(screen.queryByText("Merkez kasa")).toBeNull();
    });
    fireEvent.doubleClick(screen.getByText("Ziraat"));
    expect(onOpenAccount).toHaveBeenCalledWith(world.bank.id);
    expect(await violationsInBothThemes()).toEqual([]);
  });

  test("opens each of the day's actions and closes them", async () => {
    const world = screenWorld();
    mount(<AccountsScreen />, { client: world.client });
    await screen.findByText("Ziraat");
    for (const [action, title] of [
      [s.accounts.settle, s.pos.title],
      [s.accounts.transfer, s.transfer.title],
      [s.accounts.payment, s.movement.titles.payment],
      [s.accounts.receipt, s.movement.titles.collection],
      [s.accounts.newAccount, s.accountForm.createTitle],
    ] as const) {
      click(action);
      const dialog = await screen.findByRole("dialog");
      expect(within(dialog).getByRole("heading", { name: title })).toBeTruthy();
      fireEvent.click(
        within(dialog).getAllByRole("button", { name: /Vazgeç/ })[0]!
      );
      await waitFor(() => {
        expect(screen.queryByRole("dialog")).toBeNull();
      });
    }
  });

  test("a receipt saved with print asks the host to print it", async () => {
    const world = screenWorld();
    const onPrintReceipt = vi.fn();
    mount(<AccountsScreen onPrintReceipt={onPrintReceipt} />, {
      client: world.client,
    });
    await screen.findByText("Ziraat");
    click(s.accounts.receipt);
    await choose(/^Hesap/, "Merkez kasa (TL)");
    type(/^Tutar/, "250,00");
    type(/^Cari/, "Ayşe");
    click(s.movement.saveAndPrint);
    await waitFor(() => {
      expect(onPrintReceipt).toHaveBeenCalledTimes(1);
    });
    expect(
      world.service.getMovement(onPrintReceipt.mock.calls[0]![0])
    ).toMatchObject({
      kind: "collection",
      amount: tl(250),
      partyName: "Ayşe",
    });
    expect(await screen.findByText(/6\.250,00/)).toBeTruthy();
  });

  test("a failed load offers a retry", async () => {
    const world = screenWorld();
    const failing = {
      ...world.client,
      balances: vi
        .fn()
        .mockRejectedValueOnce(new Error("x"))
        .mockImplementation(world.client.balances),
    };
    mount(<AccountsScreen />, { client: failing });
    expect(await screen.findByText(/İşlem tamamlanamadı/)).toBeTruthy();
    click(/^Yeniden dene/);
    expect(await screen.findByText("Ziraat")).toBeTruthy();
  });
});

describe("the account form", () => {
  test("a new dollar POS takes its commission, payout days, limit and opening at its rate", async () => {
    const world = screenWorld();
    const onSaved = vi.fn();
    const onClose = vi.fn();
    mount(
      <AccountForm isOpen kind="pos" onClose={onClose} onSaved={onSaved} />,
      { client: world.client }
    );
    type(/^Hesap adı/, "Garanti POS");
    type(/^Kısa kod/, "GP");
    type(/^Para birimi/, "usd");
    type(/^Banka/, "Garanti");
    type(/^Şube/, "Merkez");
    type(/^Komisyon oranı/, "1,89");
    type(/^Hakediş günü/, "1");
    type(/^Limit/, "1.000,00");
    type(/^Açılış bakiyesi/, "10,00");
    type(/^Açılış kuru/, "41,5");
    fireEvent.click(
      screen.getByRole("checkbox", { name: s.accountForm.allowNegative })
    );
    type(/^Not/, "kart");
    click(s.accountForm.save);
    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledTimes(1);
    });
    expect(onSaved.mock.calls[0]![0]).toMatchObject({
      kind: "pos",
      name: "Garanti POS",
      code: "GP",
      currency: "USD",
      commissionPpm: 18_900,
      settlementDays: 1,
      creditLimit: tl(1_000),
      allowNegative: true,
      balance: tl(10),
      note: "kart",
    });
    expect(onClose).toHaveBeenCalled();
  });

  test("a bank shows its IBAN; wrong figures are refused before the call, the service's refusals after", async () => {
    const world = screenWorld();
    mount(<AccountForm isOpen onClose={() => undefined} />, {
      client: world.client,
    });
    fireEvent.click(
      screen.getByRole("radio", { name: TREASURY_TEXTS.accountKinds.bank })
    );
    type(/^Para birimi/, "EUR");
    type(/^IBAN/, "TR00");
    type(/^Hesap numarası/, "123");
    type(/^Açılış bakiyesi/, "x");
    type(/^Açılış kuru/, "y");
    click(s.accountForm.save);
    expect(
      await screen.findByText(TREASURY_TEXTS.validation.invalidIban)
    ).toBeTruthy();
    expect(screen.getByText(TREASURY_TEXTS.errors.INVALID_INPUT)).toBeTruthy();
    // Settlement days and a limit that cannot be read.
    fireEvent.click(
      screen.getByRole("radio", { name: TREASURY_TEXTS.accountKinds.pos })
    );
    type(/^Hakediş günü/, "x");
    type(/^Limit/, "?");
    type(/^Komisyon oranı/, "?");
    click(s.accountForm.save);
    expect(
      await screen.findByText(TREASURY_TEXTS.validation.invalidDays)
    ).toBeTruthy();
    // What was typed for a POS is left behind with its kind: it blocks nothing now.
    world.service.updateAccount(world.till.id, world.till.version, {
      code: "K1",
    });
    fireEvent.click(
      screen.getByRole("radio", { name: TREASURY_TEXTS.accountKinds.cash })
    );
    type(/^Para birimi/, "TRY");
    type(/^Açılış bakiyesi/, "");
    type(/^Hesap adı/, "Yeni");
    type(/^Kısa kod/, "k1");
    click(s.accountForm.save);
    expect(
      await screen.findAllByText(/kodu başka bir hesapta kullanılıyor/)
    ).not.toHaveLength(0);
  });

  test("a figure typed for one kind and left behind when the kind changes blocks nothing", async () => {
    const world = screenWorld();
    const onSaved = vi.fn();
    mount(
      <AccountForm
        isOpen
        kind="pos"
        onClose={() => undefined}
        onSaved={onSaved}
      />,
      { client: world.client }
    );
    type(/^Komisyon oranı/, "yüzde iki");
    type(/^Hakediş günü/, "bir");
    type(/^Banka/, "Garanti");
    fireEvent.click(
      screen.getByRole("radio", { name: TREASURY_TEXTS.accountKinds.cash })
    );
    type(/^Hesap adı/, "Şube kasası");
    click(s.accountForm.save);
    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledTimes(1);
    });
    expect(onSaved.mock.calls[0]![0]).toMatchObject({
      kind: "cash",
      commissionPpm: null,
      settlementDays: null,
      bankName: null,
    });
  });

  test("an edit changes what it is given under the account's version", async () => {
    const world = screenWorld();
    const onSaved = vi.fn();
    const account = world.service.updateAccount(
      world.bank.id,
      world.bank.version,
      { creditLimit: tl(50), settlementDays: 2 }
    );
    mount(
      <AccountForm
        isOpen
        account={account}
        onClose={() => undefined}
        onSaved={onSaved}
      />,
      { client: world.client }
    );
    expect(
      screen.getByRole("heading", { name: s.accountForm.editTitle })
    ).toBeTruthy();
    expect(screen.queryByLabelText(/^Para birimi/)).toBeNull();
    type(/^Hesap adı/, "Ziraat TL");
    click(s.accountForm.save);
    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledTimes(1);
    });
    expect(world.service.getAccount(world.bank.id)).toMatchObject({
      name: "Ziraat TL",
      creditLimit: tl(50),
      version: 3,
    });
  });
});

describe("the movement dialog", () => {
  test("an expense on a dollar till needs its rate", async () => {
    const world = screenWorld();
    const onSaved = vi.fn();
    mount(
      <MovementDialog
        isOpen
        kind="expense"
        accountId={world.usd.id}
        onClose={() => undefined}
        onSaved={onSaved}
      />,
      {
        client: world.client,
      }
    );
    await screen.findByText("Döviz kasa (USD)");
    // A choice shows its name above it, as the fields beside it do.
    const names = [...document.querySelectorAll("label")];
    expect(names.length).toBeGreaterThan(3);
    expect(names.filter(({ className }) => /hidden/iu.test(className))).toEqual(
      []
    );
    type(/^Tutar/, "5");
    click(s.movement.save);
    expect(
      await screen.findByText(TREASURY_TEXTS.validation.invalidRate)
    ).toBeTruthy();
    type(/^Kur/, "41");
    await choose(/^Ödeme şekli/, TREASURY_TEXTS.methods.cash);
    type(/^Kategori/, "Kira");
    type(/^Belge no/, "F-1");
    type(/^Açıklama/, "Ofis");
    click(s.movement.save);
    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledTimes(1);
    });
    expect(onSaved.mock.calls[0]).toMatchObject([
      {
        kind: "expense",
        amount: tl(-5),
        amountBase: tl(-205),
        method: "cash",
        category: "Kira",
        documentRef: "F-1",
      },
      false,
    ]);
  });

  test("a receipt from a dollar party at a lira till asks the party's rate, through the program's picker", async () => {
    const world = screenWorld();
    const john = world.account("John", "customer", "USD");
    const onSaved = vi.fn();
    const renderParty = ({ id, label, onChange, error }: PartyFieldProps) => (
      <button
        type="button"
        id={id}
        onClick={() => {
          onChange({ id: john, name: "John", currency: "USD" });
        }}
      >
        {label}
        {error}
      </button>
    );
    mount(
      <MovementDialog
        isOpen
        kind="collection"
        onClose={() => undefined}
        onSaved={onSaved}
      />,
      {
        client: world.client,
        renderParty,
      }
    );
    await clickOnceRead(s.movement.save);
    expect(
      await screen.findByText(TREASURY_TEXTS.validation.required)
    ).toBeTruthy();
    await choose(/^Hesap/, "Merkez kasa (TL)");
    type(/^Tutar/, "410");
    click(/^Cari$/);
    click(s.movement.save);
    expect(
      await screen.findByText(TREASURY_TEXTS.validation.invalidRate)
    ).toBeTruthy();
    type(/^Cari hesabın kuru \(USD\)/, "41");
    click(s.movement.save);
    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledTimes(1);
    });
    expect(world.balanceOf(john)).toBe(-tl(10));
  });

  test("a till that would go below zero is asked; 'Düzelt' goes back to the amount, 'Evet' writes it", async () => {
    const world = screenWorld();
    const onClose = vi.fn();
    const before = world.service.movements().total;
    mount(
      <MovementDialog
        isOpen
        kind="payment"
        accountId={world.till.id}
        onClose={onClose}
      />,
      { client: world.client }
    );
    await screen.findByText("Merkez kasa (TL)");
    type(/^Tutar/, "5.000");
    click(s.movement.save);
    expect(await screen.findByText(/5\.000.*Yine de/)).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Düzelt" }));
    await waitFor(() => {
      expect(document.activeElement).toBe(
        screen.getByTestId("movement-amount")
      );
    });
    expect(screen.queryByText(/Yine de/)).toBeNull();
    // Another amount is another question.
    type(/^Tutar/, "6.000");
    click(s.movement.save);
    expect(await screen.findByText(/6\.000/)).toBeTruthy();
    expect(world.service.movements().total).toBe(before);
    fireEvent.click(
      await screen.findByRole("button", { name: "Evet, yine de" })
    );
    await waitFor(() => {
      expect(onClose).toHaveBeenCalled();
    });
    expect(world.service.getAccount(world.till.id).balance).toBeLessThan(0);
  });

  test("a refusal of the service is shown on the form; no account at all is said", async () => {
    const world = screenWorld();
    mount(
      <MovementDialog
        isOpen
        kind="payment"
        accountId={world.till.id}
        onClose={() => undefined}
      />,
      { client: world.client }
    );
    await screen.findByText("Merkez kasa (TL)");
    type(/^Tutar/, "5.000");
    click(s.movement.save);
    expect(
      await screen.findByText(/” içinde .+ çıkıyor; eksiye düşer/)
    ).toBeTruthy();
    const empty = screenWorld();
    const none = { ...empty.client, listAccounts: () => Promise.resolve([]) };
    mount(<MovementDialog isOpen kind="income" onClose={() => undefined} />, {
      client: none,
    });
    expect(await screen.findByText(s.movement.noAccount)).toBeTruthy();
  });
});

describe("the transfer dialog", () => {
  test("between two lira accounts", async () => {
    const world = screenWorld();
    const onClose = vi.fn();
    mount(
      <TransferDialog isOpen fromAccountId={world.till.id} onClose={onClose} />,
      { client: world.client }
    );
    await screen.findAllByText("Merkez kasa (TL)");
    click(s.transfer.save);
    expect(
      await screen.findAllByText(TREASURY_TEXTS.validation.required)
    ).not.toHaveLength(0);
    await choose(/^Alan hesap/, "Ziraat (TL)");
    type(/^Tutar/, "100");
    type(/^Açıklama/, "Bankaya");
    click(s.transfer.save);
    await waitFor(() => {
      expect(onClose).toHaveBeenCalled();
    });
    expect(world.service.getAccount(world.bank.id).balance).toBe(tl(5_100));
  });

  test("across currencies it takes the amount that arrives, and the rates when neither is lira", async () => {
    const world = screenWorld();
    const eur = world.service.createAccount({
      kind: "bank",
      name: "Euro",
      currency: "EUR",
    });
    const onClose = vi.fn();
    mount(<TransferDialog isOpen onClose={onClose} />, {
      client: world.client,
    });
    await choose(/^Gönderen hesap/, "Döviz kasa (USD)");
    await choose(/^Alan hesap/, "Euro (EUR)");
    type(/^Tutar\*/, "10");
    click(s.transfer.save);
    expect(
      await screen.findAllByText(TREASURY_TEXTS.validation.invalidRate)
    ).toHaveLength(2);
    expect(
      screen.getByText(TREASURY_TEXTS.validation.amountPositive)
    ).toBeTruthy();
    type(/^Alan hesaba geçen tutar/, "9");
    type(/^Gönderen kur/, "41");
    type(/^Alan kur/, "45");
    click(s.transfer.save);
    await waitFor(() => {
      expect(onClose).toHaveBeenCalled();
    });
    expect(world.service.getAccount(eur.id).balance).toBe(tl(9));
  });
});

describe("the POS payout dialog", () => {
  test("pays out the chosen card receipts net of the commission into the bank", async () => {
    const world = screenWorld();
    const second = world.service.createAccount({
      kind: "pos",
      name: "POS 2",
      settlementAccountId: world.bank.id,
    });
    const a = world.service.recordMovement({
      accountId: world.pos.id,
      kind: "income",
      amount: tl(100),
      date: "2026-11-12",
      method: "card",
      description: "Satış",
    });
    world.service.recordMovement({
      accountId: world.pos.id,
      kind: "income",
      amount: tl(50),
      date: "2026-11-12",
      method: "card",
    });
    const onClose = vi.fn();
    mount(
      <PosSettlementDialog
        isOpen
        posAccountId={world.pos.id}
        onClose={onClose}
      />,
      { client: world.client }
    );
    const boxes = await screen.findAllByRole("checkbox");
    expect(boxes).toHaveLength(2);
    expect((screen.getByLabelText(/^Komisyon/) as HTMLInputElement).value).toBe(
      "2,69"
    );
    fireEvent.click(boxes[1]!);
    expect((screen.getByLabelText(/^Komisyon/) as HTMLInputElement).value).toBe(
      "1,79"
    );
    fireEvent.click(boxes[1]!);
    fireEvent.click(boxes[1]!);
    type(/^Komisyon/, "x");
    click(s.pos.save);
    expect(
      await screen.findByText(TREASURY_TEXTS.validation.amountPositive)
    ).toBeTruthy();
    type(/^Komisyon/, "2,00");
    expect((screen.getByLabelText(/^Net/) as HTMLInputElement).value).toBe(
      "98,00"
    );
    await choose(/^Hakedişin yattığı hesap/, "Ziraat");
    click(s.pos.save);
    await waitFor(() => {
      expect(onClose).toHaveBeenCalled();
    });
    expect(
      world.service.posPending(world.pos.id).map((item) => item.movementId)
    ).not.toContain(a.id);
    expect(world.service.getAccount(world.bank.id).balance).toBe(tl(5_098));
    // Another POS has nothing waiting.
    mount(<PosSettlementDialog isOpen onClose={() => undefined} />, {
      client: world.client,
    });
    await choose(/^POS hesabı/, "POS 2");
    expect(await screen.findByText(s.pos.none)).toBeTruthy();
    expect(second.id).toBeTruthy();
  });

  test("the service's refusal is shown", async () => {
    const world = screenWorld();
    world.service.recordMovement({
      accountId: world.pos.id,
      kind: "income",
      amount: tl(100),
      date: "2026-11-12",
      method: "card",
    });
    mount(<PosSettlementDialog isOpen onClose={() => undefined} />, {
      client: world.client,
    });
    await screen.findAllByRole("checkbox");
    type(/^Komisyon/, "200");
    click(s.pos.save);
    expect(
      await screen.findByText(TREASURY_TEXTS.errors.INVALID_INPUT)
    ).toBeTruthy();
  });

  test("a payout above what the POS holds is asked, and the yes writes it", async () => {
    const world = screenWorld();
    const { service, pos } = world;
    for (const kind of ["income", "expense"] as const)
      service.recordMovement({
        accountId: pos.id,
        kind,
        amount: tl(kind === "income" ? 100 : 40),
        date: "2026-11-12",
        method: "card",
      });
    const onClose = vi.fn();
    mount(
      <PosSettlementDialog isOpen posAccountId={pos.id} onClose={onClose} />,
      {
        client: world.client,
      }
    );
    await screen.findAllByRole("checkbox");
    await choose(/^Hakedişin yattığı hesap/, "Ziraat");
    click(s.pos.save);
    await screen.findByText(/Yine de/);
    fireEvent.click(await screen.findByRole("button", { name: "Düzelt" }));
    await waitFor(() => {
      expect(screen.queryByText(/Yine de/)).toBeNull();
    });
    expect(onClose).not.toHaveBeenCalled();
    click(s.pos.save);
    await screen.findByText(/Yine de/);
    fireEvent.click(
      await screen.findByRole("button", { name: "Evet, yine de" })
    );
    await waitFor(() => {
      expect(onClose).toHaveBeenCalled();
    });
    expect(service.posPending(pos.id)).toEqual([]);
  });
});
