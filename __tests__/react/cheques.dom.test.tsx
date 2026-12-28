import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";

import { TREASURY_TEXTS } from "../../lib/index";
import type { PartyFieldProps } from "../../lib/react";
import {
  ChequeEntryDialog,
  ChequeMoveDialog,
  ChequesScreen,
} from "../../lib/react";
import { violationsInBothThemes } from "../support/dom";
import { choose, click, mount, screenWorld, type } from "../support/screens";
import { rate, tl } from "../support/treasury";

const s = TREASURY_TEXTS.screens;

const seed = (world: ReturnType<typeof screenWorld>) =>
  world.service.enterCheques({
    direction: "received",
    date: "2026-11-01",
    partyAccountId: world.ali,
    items: [
      {
        kind: "cheque",
        serialNo: "A1",
        dueDate: "2026-11-10",
        amount: tl(100),
        bankName: "Akbank",
        drawerName: "Keşideci",
      },
      {
        kind: "cheque",
        serialNo: "A2",
        dueDate: "2026-11-12",
        amount: tl(200),
      },
      {
        kind: "cheque",
        serialNo: "A3",
        dueDate: "2026-11-15",
        amount: tl(300),
      },
      {
        kind: "promissory_note",
        serialNo: "S1",
        dueDate: "2027-01-15",
        amount: tl(400),
      },
    ],
  }).cheques;

describe("the cheques screen", () => {
  test("lists the portfolio with due days, filters, opens a cheque's history and moves a selection", async () => {
    const world = screenWorld();
    const [a1, , a3] = seed(world);
    world.service.transitionCheques({
      chequeIds: [a3!.id],
      to: "endorsed",
      date: "2026-11-02",
      partyAccountId: world.supplier,
      partyTaxId: "1000031676",
    });
    mount(<ChequesScreen />, { client: world.client });
    expect(await screen.findByText(/10\.11\.2026 · 2 gün geçti/)).toBeTruthy();
    expect(screen.getByText(/12\.11\.2026 · Bugün/)).toBeTruthy();
    expect(screen.getByText(/15\.01\.2027 · 64 gün kaldı/)).toBeTruthy();
    expect(screen.getByText("15.11.2026")).toBeTruthy();
    expect(
      screen.getByText(/Toplam 1\.000,00 TL · ortalama vade/)
    ).toBeTruthy();
    // The history and the endorsement chain of a cheque.
    fireEvent.doubleClick(screen.getByText("A3"));
    const detail = await screen.findByRole("dialog");
    expect(
      await within(detail).findByText(/Tedarikçi AŞ · 1000031676/)
    ).toBeTruthy();
    fireEvent.click(
      within(detail).getByRole("button", { name: s.common.close })
    );
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    // Filters.
    await choose(/^Durum/, TREASURY_TEXTS.chequeStatuses.endorsed);
    await waitFor(() => {
      expect(screen.queryByText("A1")).toBeNull();
    });
    await choose(/^Durum/, s.cheques.allStatuses);
    fireEvent.change(screen.getByLabelText(s.cheques.search), {
      target: { value: "keşideci" },
    });
    await waitFor(() => {
      expect(screen.queryByText("A2")).toBeNull();
    });
    fireEvent.change(screen.getByLabelText(s.cheques.search), {
      target: { value: "" },
    });
    await screen.findByText("A2");
    // Two cheques in the portfolio go to the bank together.
    const select = (serial: string) => {
      const row = screen.getByText(serial).closest("[role=row]") as HTMLElement;
      fireEvent.click(within(row).getByRole("checkbox"));
    };
    select("A1");
    select("A2");
    click(s.cheques.move);
    const move = await screen.findByRole("dialog");
    await choose(
      /^Yeni durum/,
      TREASURY_TEXTS.chequeStatuses.sent_for_collection
    );
    await choose(/^Hesap/, "Ziraat (TL)");
    fireEvent.click(
      within(move).getByRole("button", { name: s.chequeMove.save })
    );
    await waitFor(() => {
      expect(world.service.getCheque(a1!.id).cheque.status).toBe(
        "sent_for_collection"
      );
    });
    expect(await violationsInBothThemes()).toEqual([]);
  });

  test("the given side, its entry dialogs and an empty book", async () => {
    const world = screenWorld();
    const onBatchSaved = vi.fn();
    mount(<ChequesScreen onBatchSaved={onBatchSaved} />, {
      client: world.client,
    });
    expect(await screen.findByText(s.cheques.emptyTitle)).toBeTruthy();
    fireEvent.click(
      screen.getByRole("radio", {
        name: TREASURY_TEXTS.chequeDirections.issued,
      })
    );
    click(s.cheques.give);
    expect(
      await screen.findByRole("heading", { name: s.chequeEntry.giveTitle })
    ).toBeTruthy();
    click(s.chequeEntry.cancel);
    click(s.cheques.receive);
    const entry = await screen.findByRole("dialog");
    expect(
      within(entry).getByRole("heading", { name: s.chequeEntry.receiveTitle })
    ).toBeTruthy();
    const put = (label: RegExp, value: string) => {
      fireEvent.change(within(entry).getByLabelText(label), {
        target: { value },
      });
    };
    put(/^Evrak no/, "B1");
    put(/^Vade/, "2026-12-01");
    put(/^Tutar/, "50,00");
    put(/^Cari/, "Ayşe");
    fireEvent.click(
      within(entry).getByRole("button", { name: s.chequeEntry.save })
    );
    await waitFor(() => {
      expect(onBatchSaved).toHaveBeenCalledTimes(1);
    });
    fireEvent.click(
      screen.getByRole("radio", {
        name: TREASURY_TEXTS.chequeDirections.received,
      })
    );
    expect(await screen.findByText("B1")).toBeTruthy();
    const row = screen.getByText("B1").closest("[role=row]") as HTMLElement;
    fireEvent.click(within(row).getByRole("checkbox"));
    click(s.cheques.move);
    const move = await screen.findByRole("dialog");
    fireEvent.click(
      within(move).getByRole("button", { name: s.chequeMove.cancel })
    );
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });
});

describe("the cheque entry dialog", () => {
  test("several cheques and a note, in two currencies, for a dollar party with its rate", async () => {
    const world = screenWorld();
    const john = world.account("John", "customer", "USD");
    const onSaved = vi.fn();
    const renderParty = ({ id, label, onChange }: PartyFieldProps) => (
      <button
        type="button"
        id={id}
        onClick={() => onChange({ id: john, name: "John", currency: "USD" })}
      >
        {label}
      </button>
    );
    mount(
      <ChequeEntryDialog
        isOpen
        direction="received"
        onClose={() => undefined}
        onSaved={onSaved}
      />,
      {
        client: world.client,
        renderParty,
      }
    );
    click(s.chequeEntry.addRow);
    click(s.chequeEntry.addRow);
    const serials = screen.getAllByLabelText(/^Evrak no/);
    expect(serials).toHaveLength(3);
    // The third row goes again.
    fireEvent.click(
      screen.getAllByRole("button", { name: s.chequeEntry.removeRow }).at(-1)!
    );
    expect(screen.getAllByLabelText(/^Evrak no/)).toHaveLength(2);
    const set = (label: RegExp, index: number, value: string) => {
      fireEvent.change(screen.getAllByLabelText(label)[index]!, {
        target: { value },
      });
    };
    set(/^Evrak no/, 0, "C1");
    set(/^Vade/, 0, "2026-12-01");
    set(/^Tutar/, 0, "1.000,00");
    set(/^Banka/, 0, "Akbank");
    set(/^Şube/, 0, "Kadıköy");
    set(/^Hesap no/, 0, "123");
    set(/^Keşideci \/ borçlu/, 0, "Ali");
    set(/^Keşideci VKN/, 0, "123");
    set(/^Evrak no/, 1, "S1");
    set(/^Vade/, 1, "2026-12-15");
    set(/^Tutar/, 1, "10,00");
    set(/^Para birimi/, 1, "usd");
    fireEvent.click(
      screen.getAllByRole("radio", {
        name: TREASURY_TEXTS.chequeKinds.promissory_note,
      })[1]!
    );
    click(/^Cari$/);
    type(/^Not/, "Kasım");
    click(s.chequeEntry.save);
    expect(
      await screen.findByText(TREASURY_TEXTS.validation.invalidTaxId)
    ).toBeTruthy();
    expect(
      screen.getAllByText(TREASURY_TEXTS.validation.invalidRate).length
    ).toBeGreaterThan(0);
    expect(screen.getByText(/1\.000,00 TL \+ 10,00 USD/)).toBeTruthy();
    set(/^Keşideci VKN/, 0, "1000031676");
    set(/^Kur/, 0, "41");
    type(/^Cari hesabın kuru \(USD\)/, "41");
    click(s.chequeEntry.save);
    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledTimes(1);
    });
    expect(onSaved.mock.calls[0]![0]).toMatchObject({
      kind: "entry",
      count: 2,
      note: "Kasım",
    });
    expect(world.balanceOf(john)).toBeLessThan(0);
    expect(rate(41)).toBe(41_000_000);
  });

  test("a note row keeps no bank typed while it was a cheque", async () => {
    const world = screenWorld();
    const onSaved = vi.fn();
    mount(
      <ChequeEntryDialog
        isOpen
        direction="issued"
        onClose={() => undefined}
        onSaved={onSaved}
      />,
      { client: world.client }
    );
    type(/^Evrak no/, "N1");
    type(/^Vade/, "2026-12-01");
    type(/^Tutar/, "10,00");
    type(/^Banka/, "Akbank");
    fireEvent.click(
      screen.getByRole("radio", {
        name: TREASURY_TEXTS.chequeKinds.promissory_note,
      })
    );
    expect(screen.queryByLabelText(/^Banka/)).toBeNull();
    type(/^Cari/, "Tedarikçi");
    click(s.chequeEntry.save);
    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledTimes(1);
    });
    const [note] = world.service.listCheques().rows;
    expect(note).toMatchObject({ kind: "promissory_note", bankName: null });
  });

  test("the service's refusal is shown", async () => {
    const world = screenWorld();
    seed(world);
    mount(
      <ChequeEntryDialog
        isOpen
        direction="received"
        onClose={() => undefined}
      />,
      { client: world.client }
    );
    type(/^Evrak no/, "A1");
    type(/^Vade/, "2026-12-01");
    type(/^Tutar/, "10,00");
    type(/^Banka/, "Akbank");
    click(s.chequeEntry.save);
    expect(await screen.findByText(/A1/)).toBeTruthy();
  });
});

describe("the cheque move dialog", () => {
  test("endorses a cheque to a dollar party at its rate, with the tax number", async () => {
    const world = screenWorld();
    const [a1] = seed(world);
    const john = world.account("John", "supplier", "USD");
    const onSaved = vi.fn();
    const renderParty = ({ id, label, onChange }: PartyFieldProps) => (
      <button
        type="button"
        id={id}
        onClick={() => onChange({ id: john, name: "John", currency: "USD" })}
      >
        {label}
      </button>
    );
    mount(
      <ChequeMoveDialog
        isOpen
        cheques={[a1!]}
        onClose={() => undefined}
        onSaved={onSaved}
      />,
      {
        client: world.client,
        renderParty,
      }
    );
    await choose(/^Yeni durum/, TREASURY_TEXTS.chequeStatuses.endorsed);
    click(/^Ciro edilen cari$/);
    type(/^VKN\/TCKN/, "1000031676");
    click(s.chequeMove.save);
    expect(
      await screen.findByText(TREASURY_TEXTS.validation.invalidRate)
    ).toBeTruthy();
    type(/^Cari hesabın kuru \(USD\)/, "41");
    click(s.chequeMove.save);
    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledTimes(1);
    });
    expect(world.service.getCheque(a1!.id).cheque).toMatchObject({
      status: "endorsed",
      locationPartyName: "John",
    });
  });

  test("an own cheque paid out of a short account is asked, and the yes pays it", async () => {
    const world = screenWorld();
    const { cheques } = world.service.enterCheques({
      direction: "issued",
      date: "2026-11-01",
      partyAccountId: world.ali,
      items: [
        {
          kind: "cheque",
          serialNo: "K1",
          dueDate: "2026-11-10",
          amount: tl(90_000),
        },
      ],
    });
    const onSaved = vi.fn();
    mount(
      <ChequeMoveDialog
        isOpen
        cheques={cheques}
        onClose={() => undefined}
        onSaved={onSaved}
      />,
      { client: world.client }
    );
    await choose(/^Yeni durum/, TREASURY_TEXTS.chequeStatuses.paid);
    await choose(/^Hesap/, /^Ziraat/);
    click(s.chequeMove.save);
    await screen.findByText(/Yine de/);
    expect(onSaved).not.toHaveBeenCalled();
    fireEvent.click(
      await screen.findByRole("button", { name: "Evet, yine de" })
    );
    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledTimes(1);
    });
    expect(world.service.getCheque(cheques[0]!.id).cheque.status).toBe("paid");
  });

  test("collects a dollar cheque into a dollar till with the day's rate and the bank's charge", async () => {
    const world = screenWorld();
    const { cheques } = world.service.enterCheques({
      direction: "received",
      date: "2026-11-01",
      items: [
        {
          kind: "cheque",
          serialNo: "U1",
          dueDate: "2026-11-10",
          amount: tl(10),
          currency: "USD",
          rate: rate(40),
        },
      ],
    });
    const onClose = vi.fn();
    mount(<ChequeMoveDialog isOpen cheques={cheques} onClose={onClose} />, {
      client: world.client,
    });
    await choose(/^Yeni durum/, TREASURY_TEXTS.chequeStatuses.collected);
    await choose(/^Hesap/, "Döviz kasa (USD)");
    type(/^Banka masrafı/, "x");
    type(/^Kur/, "y");
    type(/^Not/, "Tahsil");
    click(s.chequeMove.save);
    expect(
      await screen.findAllByText(TREASURY_TEXTS.errors.INVALID_INPUT)
    ).not.toHaveLength(0);
    type(/^Banka masrafı/, "1,00");
    type(/^Kur/, "42");
    click(s.chequeMove.save);
    await waitFor(() => {
      expect(onClose).toHaveBeenCalled();
    });
    expect(world.service.getAccount(world.usd.id).balance).toBe(tl(109));
  });

  test("a rate typed for one step and left behind when another is chosen blocks nothing", async () => {
    const world = screenWorld();
    const { cheques } = world.service.enterCheques({
      direction: "received",
      date: "2026-11-01",
      items: [
        {
          kind: "cheque",
          serialNo: "U2",
          dueDate: "2026-11-10",
          amount: tl(10),
          currency: "USD",
          rate: rate(40),
        },
      ],
    });
    const onClose = vi.fn();
    mount(<ChequeMoveDialog isOpen cheques={cheques} onClose={onClose} />, {
      client: world.client,
    });
    await choose(/^Yeni durum/, TREASURY_TEXTS.chequeStatuses.collected);
    type(/^Kur/, "kırk");
    await choose(/^Yeni durum/, TREASURY_TEXTS.chequeStatuses.returned);
    click(s.chequeMove.save);
    await waitFor(() => {
      expect(onClose).toHaveBeenCalled();
    });
    expect(world.service.getCheque(cheques[0]!.id).cheque.status).toBe(
      "returned"
    );
  });

  test("cheques of different states share no step", async () => {
    const world = screenWorld();
    const [a1, a2] = seed(world);
    world.service.transitionCheques({
      chequeIds: [a2!.id],
      to: "returned",
      date: "2026-11-02",
    });
    const moved = world.service.getCheque(a2!.id).cheque;
    mount(
      <ChequeMoveDialog
        isOpen
        cheques={[a1!, moved]}
        onClose={() => undefined}
      />,
      { client: world.client }
    );
    expect(await screen.findByText(s.chequeMove.none)).toBeTruthy();
    expect(
      (
        screen.getByRole("button", {
          name: s.chequeMove.save,
        }) as HTMLButtonElement
      ).disabled
    ).toBe(true);
  });
});
