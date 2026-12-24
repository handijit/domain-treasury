import { readFileSync } from "node:fs";

import { AppKitProvider, ReadOnlyProvider } from "@handijitcom/app-kit/react";
import { toast } from "@handijitcom/ui";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactElement } from "react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import type { MockInstance } from "vitest";

import { TREASURY_TEXTS } from "../../lib/index";
import type {
  CloseSessionInput,
  Movement,
  TreasuryAccountId,
} from "../../lib/index";
import {
  CashCloseWizard,
  ExpenseDialog,
  ReverseMovementDialog,
  TransferDialog,
  TreasuryTextsProvider,
} from "../../lib/react";
import type { CashClosePort, CashCloseTill } from "../../lib/react";
import { violationsInBothThemes } from "../support/dom";
import { choose, click, screenWorld, type } from "../support/screens";
import { rate, tl } from "../support/treasury";

const t = TREASURY_TEXTS.screens;
const DAY = "2026-11-12";
const NEXT = /^İleri/;

/** Drawn without a `TreasuryProvider`: these talk to their port alone. */
const show = (ui: ReactElement) =>
  render(
    <AppKitProvider>
      <main>{ui}</main>
    </AppKitProvider>
  );

type World = ReturnType<typeof screenWorld>;

/** The port an engine writes over the service. */
const portOf = (
  { client }: World,
  tills: readonly (Omit<CashCloseTill, "accountId" | "summary"> & {
    id: TreasuryAccountId;
  })[],
  extra: Partial<CashClosePort> = {}
): CashClosePort => ({
  read: async () => ({
    tills: await Promise.all(
      tills.map(async ({ id, ...till }) => {
        const session = await client.currentSession(id);
        return {
          ...till,
          accountId: id,
          summary:
            session === null ? null : await client.sessionSummary(session.id),
        };
      })
    ),
  }),
  open: (ids) =>
    Promise.all(
      ids.map((id) =>
        client.openSession({ accountId: id as TreasuryAccountId, date: DAY })
      )
    ),
  close: (counts) =>
    client.closeSessions(
      counts.map(
        ({ handoverAccountId, breakdown, ...count }): CloseSessionInput => ({
          ...count,
          date: DAY,
          ...(breakdown === undefined ? {} : { breakdown }),
          handover:
            handoverAccountId === null
              ? null
              : { accountId: handoverAccountId as TreasuryAccountId },
        })
      )
    ),
  ...extra,
});

let success: MockInstance<typeof toast.success>;

beforeEach(() => {
  success = vi.spyOn(toast, "success");
});

describe("the day end wizard", () => {
  test.each([
    ["closed", undefined],
    ["refused", new Error("Kasa az önce kapatıldı.")],
  ])(
    "whoever leaves while the day is being %s stays where they went",
    async (_, refusal) => {
      const world = screenWorld();
      const failure = vi.spyOn(toast, "error");
      let settle = (): void => undefined;
      const close = vi.fn(
        () =>
          new Promise<void>((resolve, reject) => {
            settle = () => {
              if (refusal === undefined) resolve();
              else reject(refusal);
            };
          })
      );
      const onDone = vi.fn();
      const { unmount } = show(
        <CashCloseWizard
          port={portOf(world, [{ id: world.till.id }], { close })}
          onDone={onDone}
        />
      );
      fireEvent.change(await screen.findByLabelText(/^Sayılan tutar \(TL\)/), {
        target: { value: "1000,00" },
      });
      click(NEXT);
      await screen.findByText(t.cashClose.note);
      click(t.cashClose.close);
      await waitFor(() => {
        expect(close).toHaveBeenCalled();
      });
      unmount();
      settle();
      const said = refusal === undefined ? success : failure;
      await waitFor(() => {
        expect(said).toHaveBeenCalledTimes(1);
      });
      expect(said.mock.calls[0]?.[0]).toBe(
        refusal === undefined
          ? t.cashClose.closed
          : `Gün sonu: ${refusal.message}`
      );
      expect(onDone).not.toHaveBeenCalled();
    }
  );

  test("money that left with a removed customer is named, and not expected", async () => {
    const world = screenWorld();
    const [line] = world.service.statement({ accountId: world.till.id }).rows;
    world.service.openSession({ accountId: world.till.id, date: DAY });
    world.service.removePartyMoney({
      lines: [{ id: line!.id, amount: tl(200) }],
    });
    show(
      <CashCloseWizard
        port={portOf(world, [{ id: world.till.id }])}
        onDone={vi.fn()}
      />
    );
    expect(await screen.findByText(t.cashClose.removed)).toBeTruthy();
    expect(screen.getByText("200,00 TL")).toBeTruthy();
    expect(screen.getByText("800,00 TL")).toBeTruthy();
  });

  test("one till, one total: opened first, the count and the reason asked for, closed, its report offered", async () => {
    const world = screenWorld();
    const print = vi.fn();
    const onDone = vi.fn();
    show(
      <CashCloseWizard
        port={portOf(world, [{ id: world.till.id }], { print })}
        onDone={onDone}
        timeZone="Europe/Istanbul"
      />
    );
    const counted = await screen.findByLabelText(/^Sayılan tutar \(TL\)/);
    expect(screen.getByText("Merkez kasa")).toBeTruthy();
    expect(screen.getByText(/^1\.000,00 TL · /)).toBeTruthy();
    expect(screen.queryByText(t.cashClose.expenses)).toBeNull();
    click(NEXT);
    expect(
      await screen.findAllByText(t.cashClose.countMissing)
    ).not.toHaveLength(0);
    fireEvent.change(counted, { target: { value: "990,00" } });
    expect(await violationsInBothThemes()).toEqual([]);
    click(NEXT);
    expect(await screen.findByText("Eksik 10,00 TL")).toBeTruthy();
    click(t.cashClose.close);
    expect(
      await screen.findAllByText(t.cashClose.noteMissing)
    ).not.toHaveLength(0);
    type(/^Fark nedeni/, " para üstü ");
    expect(await violationsInBothThemes()).toEqual([]);
    click(t.cashClose.close);
    await waitFor(() => {
      expect(onDone).toHaveBeenCalledTimes(1);
    });
    const [session] = world.service.listSessions().rows;
    expect(session).toMatchObject({
      status: "closed",
      counted: tl(990),
      difference: tl(-10),
      note: "para üstü",
      breakdown: [],
    });
    const [message, options] = success.mock.calls[0]!;
    expect(message).toBe(t.cashClose.closed);
    options?.action?.onClick();
    expect(print).toHaveBeenCalledWith([session!.id]);
  });

  test("notes and coins, the Z report and the cards against the program, the host's lines, the cash handed over", async () => {
    const world = screenWorld();
    const office = world.service.createAccount({ kind: "cash", name: "Ofis" });
    world.service.openSession({ accountId: world.till.id, date: DAY });
    world.service.recordMovement({
      accountId: world.till.id,
      kind: "expense",
      amount: tl(50),
      date: DAY,
    });
    const onDone = vi.fn();
    show(
      <CashCloseWizard
        port={portOf(world, [
          {
            id: world.till.id,
            count: "denominations",
            comparisons: [
              { label: "Z raporu", expected: tl(300) },
              { label: "Kart toplamı", expected: tl(200) },
            ],
            lines: [{ label: "Dağıtılan bahşiş", amount: tl(15) }],
            handoverTo: [{ id: office.id, name: "Ofis" }],
          },
        ])}
        onDone={onDone}
      />
    );
    expect(await screen.findByText(t.cashClose.expenses)).toBeTruthy();
    expect(screen.getByText("Dağıtılan bahşiş")).toBeTruthy();
    expect(screen.queryByText(t.cashClose.sales)).toBeNull();
    expect(
      screen.getByRole("heading", { name: t.cashClose.denominations })
    ).toBeTruthy();
    for (const coin of ["1 TL", "50 kuruş", "1 kuruş"])
      expect(screen.getByLabelText(coin)).toBeTruthy();
    click(NEXT);
    expect(await screen.findByText(t.cashClose.countMissing)).toBeTruthy();
    type(/^200 TL/, "4");
    type(/^100 TL/, "2");
    expect(screen.getByText("1.000,00 TL")).toBeTruthy();
    type(/^Z raporu/, "310,00");
    click(NEXT);
    // The difference of the count, then the Z report's; the card total was left blank.
    expect(await screen.findByText("Fazla 50,00 TL")).toBeTruthy();
    expect(screen.getByText("Z raporu farkı")).toBeTruthy();
    expect(screen.getByText("Fazla 10,00 TL")).toBeTruthy();
    expect(screen.queryByText("Kart toplamı farkı")).toBeNull();
    type(/^Fark nedeni/, "bozuk");
    await choose(/^Sayılan parayı teslim et/, t.cashClose.keepInTill);
    await choose(/^Sayılan parayı teslim et/, "Ofis");
    click(t.cashClose.close);
    await waitFor(() => {
      expect(onDone).toHaveBeenCalled();
    });
    expect(world.service.listSessions().rows[0]).toMatchObject({
      breakdown: [
        { value: tl(200), count: 4 },
        { value: tl(100), count: 2 },
      ],
      comparisons: [
        { label: "Z raporu", expected: tl(300), reported: tl(310) },
      ],
      handoverAmount: tl(1_000),
    });
    // No printing in this program: the notice offers none.
    expect(success.mock.calls[0]?.[1]).toBeUndefined();
  });

  test("how the sales were paid adds up to them; a step says what is counted, a till called Kasa is not named twice", async () => {
    const world = screenWorld();
    const till = world.service.createAccount({
      kind: "cash",
      name: t.cashClose.till,
    });
    show(
      <CashCloseWizard
        port={portOf(world, [
          {
            id: till.id,
            label: "Nakit (TL)",
            sales: [
              { label: "Nakit", amount: tl(200) },
              { label: "Kurum payı", amount: tl(205) },
            ],
          },
          { id: world.usd.id, count: "denominations" },
        ])}
        onDone={vi.fn()}
      />
    );
    expect(await screen.findByText(t.cashClose.salesTotal)).toBeTruthy();
    expect(screen.getByText("405,00 TL")).toBeTruthy();
    // The day's money and how it was paid are blocks of one column, a whole rhythm apart: the
    // column gives the gap, the heading under it none of its own.
    const sheet = document.createElement("style");
    sheet.textContent = readFileSync("lib/react/styles.css", "utf8");
    document.head.append(sheet);
    const heading = screen.getByText(t.cashClose.sales);
    const paid = heading.parentElement as HTMLElement;
    const column = paid.parentElement as HTMLElement;
    expect([...column.children].indexOf(paid)).toBe(1);
    expect(column.className).toBe("hd-treasury-step");
    expect(sheet.textContent).toMatch(
      /\.hd-treasury-step \{[^}]*gap: var\(--hd-space-4\);/
    );
    expect(getComputedStyle(heading).marginTop).toBe("0px");
    sheet.remove();
    expect(screen.getAllByText("Nakit (TL)").length).toBeGreaterThan(0);
    expect(screen.queryByText(t.cashClose.till)).toBeNull();
    type(/^Sayılan tutar \(TL\)/, "0");
    click(NEXT);
    expect(await screen.findByLabelText("100 USD")).toBeTruthy();
    expect(screen.getByLabelText("25 sent")).toBeTruthy();
    // The step is called by the account's own name.
    expect(screen.queryByText(t.cashClose.till)).toBeNull();
  });

  test("lira, dollars and gold: a step each in its own unit, the program's own step, one close", async () => {
    const world = screenWorld();
    const gold = world.service.createAccount({
      kind: "cash",
      name: "Has kasası",
      currency: "HAS-G",
      openingBalance: 12_345 as never,
      openingRate: rate(4_000),
    });
    const onDone = vi.fn();
    show(
      <CashCloseWizard
        port={portOf(world, [
          { id: world.till.id },
          { id: world.usd.id },
          // Gold has no notes to count: asked by them, it is still one total.
          { id: gold.id, count: "denominations" },
        ])}
        extraSteps={[
          {
            id: "stock",
            label: "Ürün sayımı",
            render: () => <p>14 ayar: 12 adet</p>,
          },
        ]}
        onDone={onDone}
      />
    );
    const steps = [
      [/^Sayılan tutar \(TL\)/, "1000"],
      [/^Sayılan tutar \(USD\)/, "100"],
      [/^Sayılan tutar \(g has\)/, "12,340"],
    ] as const;
    for (const [label, value] of steps) {
      await screen.findByLabelText(label);
      type(label, value);
      click(NEXT);
    }
    expect(await screen.findByText("14 ayar: 12 adet")).toBeTruthy();
    click(NEXT);
    expect(await screen.findByText(/^Eksik 0,005/)).toBeTruthy();
    expect(screen.getAllByText(t.cashClose.noDifference)).toHaveLength(2);
    type(/^Fark nedeni · Has kasası/, "tartı");
    click(t.cashClose.close);
    await waitFor(() => {
      expect(onDone).toHaveBeenCalled();
    });
    expect(world.service.listSessions().total).toBe(3);
    expect(world.service.getAccount(gold.id).balance).toBe(12_340);
  });

  test("what stands in the way is shown with its button and asked again before the count passes", async () => {
    const world = screenWorld();
    const onOpen = vi.fn();
    const base = portOf(world, [{ id: world.till.id }]);
    let blockers = [
      {
        text: "2 açık adisyon var.",
        action: { label: "Adisyonları aç", onClick: onOpen },
      },
      { text: "Kurye hesabı kapanmadı." },
    ];
    show(
      <CashCloseWizard
        port={{
          ...base,
          read: async () => ({ ...(await base.read()), blockers }),
        }}
        onDone={vi.fn()}
      />
    );
    expect(await screen.findByText(t.cashClose.blockers)).toBeTruthy();
    click("Adisyonları aç");
    expect(onOpen).toHaveBeenCalledTimes(1);
    type(/^Sayılan tutar/, "1000");
    click(NEXT);
    await waitFor(() => {
      expect(screen.getAllByText("2 açık adisyon var.")).toHaveLength(2);
    });
    blockers = [];
    click(NEXT);
    expect(await screen.findByText(t.cashClose.noDifference)).toBeTruthy();
  });

  test("a refused close says why and shows the day as it is now", async () => {
    const world = screenWorld();
    const base = portOf(world, [{ id: world.till.id }]);
    let isBroken = false;
    const read = vi.fn(() =>
      isBroken ? Promise.reject(new Error("fetch failed")) : base.read()
    );
    show(<CashCloseWizard port={{ ...base, read }} onDone={vi.fn()} />);
    type(
      await screen
        .findByLabelText(/^Sayılan tutar/)
        .then(() => /^Sayılan tutar/),
      "1000"
    );
    click(NEXT);
    expect(await screen.findByText(t.cashClose.noDifference)).toBeTruthy();
    // Money comes in on another screen meanwhile.
    world.service.recordMovement({
      accountId: world.till.id,
      kind: "income",
      amount: tl(5),
      date: DAY,
    });
    click(t.cashClose.close);
    expect(await screen.findByText(/beklenenden 5,00 TL farklı/)).toBeTruthy();
    expect(await screen.findByText("Eksik 5,00 TL")).toBeTruthy();
    // Even when the day cannot be read again, the refusal is what is said.
    isBroken = true;
    type(/^Fark nedeni/, "x");
    world.service.closeSession({
      sessionId: world.service.currentSession(world.till.id)!.id,
      date: DAY,
      counted: tl(1_005),
    });
    click(t.cashClose.close);
    expect(await screen.findByText(/zaten yapılmış/)).toBeTruthy();
  });

  test("a day that cannot be read is tried again; no till, or one that stays closed, is said", async () => {
    const world = screenWorld();
    const base = portOf(world, [{ id: world.till.id }]);
    const read = vi
      .fn(base.read)
      .mockRejectedValueOnce(new Error("fetch failed"));
    const { unmount } = show(
      <CashCloseWizard port={{ ...base, read }} onDone={vi.fn()} />
    );
    expect(await screen.findByText(t.common.failed)).toBeTruthy();
    click(/^(Yeniden|Tekrar) dene/);
    expect(await screen.findByLabelText(/^Sayılan tutar/)).toBeTruthy();
    unmount();
    const none = show(
      <CashCloseWizard port={portOf(world, [])} onDone={vi.fn()} />
    );
    expect(await screen.findByText(t.cashClose.noTill)).toBeTruthy();
    none.unmount();
    show(
      <CashCloseWizard
        port={portOf(world, [{ id: world.usd.id }], {
          open: () => Promise.resolve(),
        })}
        onDone={vi.fn()}
      />
    );
    expect(await screen.findByText(t.cashClose.notOpened)).toBeTruthy();
  });
});

describe("taking a movement back", () => {
  const movementOf = (world: World, id: Movement["id"]) => {
    const row = world.service.movements().rows.find((each) => each.id === id)!;
    return { ...row, undo: row.undo! };
  };
  const pay = (world: World) =>
    world.service.recordReceipt({
      accountId: world.till.id,
      amount: tl(100),
      date: DAY,
      partyAccountId: world.ali,
    });
  const portFor = (world: World) => ({
    takeBack: vi.fn(
      (
        id: Movement["id"],
        input: { reason: string | null; accountId: string | null }
      ) =>
        world.client.takeBack(id, {
          reason: input.reason,
          accountId: input.accountId as TreasuryAccountId | null,
        })
    ),
  });

  test("the same day: a counter-line, with its reason", async () => {
    const world = screenWorld();
    const receipt = pay(world);
    const onDone = vi.fn();
    show(
      <ReverseMovementDialog
        movement={movementOf(world, receipt.id)}
        port={portFor(world)}
        accounts={[{ id: world.bank.id, name: "Ziraat" }]}
        onClose={vi.fn()}
        onDone={onDone}
      />
    );
    expect(
      screen.getByText(/12\.11\.2026 · Tahsilat · Merkez kasa/)
    ).toBeTruthy();
    expect(screen.queryByRole("combobox")).toBeNull();
    click(t.takeBack.submitReversal);
    expect(
      await screen.findByText(TREASURY_TEXTS.validation.reasonRequired)
    ).toBeTruthy();
    type(/^Neden/, "yanlış tutar");
    expect(await violationsInBothThemes()).toEqual([]);
    click(t.takeBack.submitReversal);
    await waitFor(() => {
      expect(onDone).toHaveBeenCalled();
    });
    expect(world.service.getMovement(receipt.id).reversedBy).not.toBeNull();
  });

  test("greys its save with the reason while the program is read-only", () => {
    const world = screenWorld();
    const receipt = pay(world);
    show(
      <ReadOnlyProvider
        notice={{ message: "Lisans iptal.", tooltip: "Lisans gerekli" }}
      >
        <ReverseMovementDialog
          movement={movementOf(world, receipt.id)}
          port={portFor(world)}
          onClose={vi.fn()}
          onDone={vi.fn()}
        />
      </ReadOnlyProvider>
    );
    expect(
      screen
        .getByRole("button", { name: t.takeBack.submitReversal })
        .getAttribute("aria-disabled")
    ).toBe("true");
  });

  test("a closed day: a refund, from the account picked; a refusal stays on the form", async () => {
    const world = screenWorld();
    const session = world.service.openSession({
      accountId: world.till.id,
      date: DAY,
    });
    const receipt = pay(world);
    world.service.closeSession({
      sessionId: session.id,
      date: DAY,
      counted: tl(1_100),
    });
    const port = portFor(world);
    const onDone = vi.fn();
    show(
      <ReverseMovementDialog
        movement={movementOf(world, receipt.id)}
        port={port}
        accounts={[
          { id: world.usd.id, name: "Döviz kasa" },
          { id: world.bank.id, name: "Ziraat" },
        ]}
        isReasonRequired={false}
        onClose={vi.fn()}
        onDone={onDone}
      />
    );
    expect(
      screen.getByText(new RegExp("Tahsilatın günü kapandı"))
    ).toBeTruthy();
    await choose(/^İadenin ödeneceği hesap/, "Döviz kasa");
    click(t.takeBack.submitRefund);
    expect(await screen.findByText(/Para birimleri uyuşmuyor/)).toBeTruthy();
    expect(onDone).not.toHaveBeenCalled();
    await choose(/^İadenin ödeneceği hesap/, "Ziraat");
    click(t.takeBack.submitRefund);
    await waitFor(() => {
      expect(onDone).toHaveBeenCalled();
    });
    expect(port.takeBack).toHaveBeenLastCalledWith(receipt.id, {
      reason: null,
      accountId: world.bank.id,
    });
    expect(world.service.getAccount(world.bank.id).balance).toBe(tl(4_900));
  });

  test("an expense of a closed day: an adjustment; a sector's kind by its id, the program's words", () => {
    const world = screenWorld();
    show(
      <TreasuryTextsProvider
        texts={{ screens: { takeBack: { title: "Kaydı geri al" } } }}
      >
        <ReverseMovementDialog
          movement={{
            id: pay(world).id,
            date: DAY,
            kind: "dues",
            amount: tl(-5),
            currency: "TRY",
            accountName: "Kasa",
            undo: "adjustment",
          }}
          port={portFor(world)}
          accounts={[{ id: world.bank.id, name: "Ziraat" }]}
          onClose={vi.fn()}
          onDone={vi.fn()}
        />
      </TreasuryTextsProvider>
    );
    expect(screen.getByText("Kaydı geri al")).toBeTruthy();
    expect(screen.getByText(/dues/)).toBeTruthy();
    expect(
      screen.getByRole("combobox", { name: /^Paranın döneceği hesap/ })
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: t.takeBack.submitAdjustment })
    ).toBeTruthy();
  });
});

describe("the expense dialog", () => {
  test("asks for what is missing, then saves what was typed", async () => {
    const save = vi.fn(() => Promise.resolve());
    const onSaved = vi.fn();
    show(
      <ExpenseDialog
        port={{ save }}
        accounts={[
          { id: "till", name: "Merkez kasa" },
          { id: "usd", name: "Dolar kasası", currency: "USD" },
          { id: "gold", name: "Altın kasası", currency: "HAS-G" },
        ]}
        categories={[
          { id: "fuel", name: "Yakıt" },
          { id: "rent", name: "Kira" },
        ]}
        today={DAY}
        onClose={vi.fn()}
        onSaved={onSaved}
      />
    );
    click(t.expense.save);
    expect(
      await screen.findByText(TREASURY_TEXTS.validation.amountPositive)
    ).toBeTruthy();
    expect(screen.getByText(TREASURY_TEXTS.validation.required)).toBeTruthy();
    // Gold is written as people read it, never by its code.
    await choose(/^Ödendiği hesap/, "Altın kasası");
    expect(screen.getByLabelText(/^Tutar \(g has\)/)).toBeTruthy();
    expect(screen.getByLabelText(/^Kur \(1 g has kaç TL/)).toBeTruthy();
    await choose(/^Ödendiği hesap/, "Dolar kasası");
    type(/^Tutar \(USD\)/, "12,50");
    click(t.expense.save);
    expect(
      await screen.findByText(TREASURY_TEXTS.validation.invalidRate)
    ).toBeTruthy();
    type(/^Kur \(1 USD/, "41,5");
    await choose(/^Masraf türü/, "Yakıt");
    type(/^Tarih/, "2026-11-11");
    type(/^Belge no/, " F-1 ");
    type(/^Açıklama/, "mazot");
    expect(await violationsInBothThemes()).toEqual([]);
    click(t.expense.save);
    await waitFor(() => {
      expect(onSaved).toHaveBeenCalled();
    });
    expect(save).toHaveBeenCalledWith({
      accountId: "usd",
      amount: 1_250,
      date: "2026-11-11",
      categoryId: "fuel",
      description: "mazot",
      documentRef: "F-1",
      rate: rate(41.5),
    });
  });

  test("writes income with the VAT rate picked, or with none", async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    const onSaved = vi.fn();
    show(
      <ExpenseDialog
        kind="income"
        port={{ save }}
        accounts={[{ id: "bank", name: "Ziraat" }]}
        vatRates={[1_000, 2_000] as never}
        today={DAY}
        onClose={vi.fn()}
        onSaved={onSaved}
      />
    );
    expect(screen.getByRole("heading", { name: t.income.title })).toBeTruthy();
    type(/^Tutar/, "120");
    click(t.income.save);
    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledTimes(1);
    });
    await choose(/^KDV oranı/, /20/);
    click(t.income.save);
    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledTimes(2);
    });
    expect(save.mock.calls.map(([input]) => input.vatRate)).toEqual([
      null,
      2_000,
    ]);
  });

  test("without categories none is asked; no account, a zero and the program's refusal are said", async () => {
    const save = vi.fn(() => Promise.reject(new Error("Kasada para yok.")));
    const onSaved = vi.fn();
    const { rerender } = show(
      <ExpenseDialog
        port={{ save }}
        accounts={[]}
        today={DAY}
        onClose={vi.fn()}
        onSaved={onSaved}
      />
    );
    type(/^Tutar/, "0");
    click(t.expense.save);
    expect(
      await screen.findByText(TREASURY_TEXTS.validation.amountPositive)
    ).toBeTruthy();
    expect(screen.getByText(TREASURY_TEXTS.validation.required)).toBeTruthy();
    expect(screen.queryByRole("combobox", { name: /^Masraf türü/ })).toBeNull();
    rerender(
      <AppKitProvider>
        <main key="again">
          <ExpenseDialog
            port={{ save }}
            accounts={[{ id: "till", name: "Kasa" }]}
            today={DAY}
            onClose={vi.fn()}
            onSaved={onSaved}
          />
        </main>
      </AppKitProvider>
    );
    type(/^Tutar/, "5");
    click(t.expense.save);
    expect(await screen.findByText("Kasada para yok.")).toBeTruthy();
    expect(save).toHaveBeenCalledWith({
      accountId: "till",
      amount: 500,
      date: DAY,
      categoryId: null,
      description: null,
      documentRef: null,
    });
    expect(onSaved).not.toHaveBeenCalled();
  });
});

describe("the transfer over a program's own operations", () => {
  test("lists its accounts, writes through its port and says its refusal", async () => {
    const transfer = vi
      .fn()
      .mockRejectedValueOnce(new Error("Kasada para yok."))
      .mockResolvedValue(undefined);
    const onClose = vi.fn();
    show(
      <TransferDialog
        isOpen
        port={{ transfer }}
        accounts={
          [
            { id: "till", name: "Merkez kasa", currency: "TRY" },
            { id: "bank", name: "Ziraat", currency: "TRY" },
          ] as never
        }
        today={DAY}
        onClose={onClose}
      />
    );
    await choose(/^Gönderen hesap/, "Merkez kasa (TL)");
    await choose(/^Alan hesap/, "Ziraat (TL)");
    type(/^Tutar/, "100");
    click(t.transfer.save);
    expect(await screen.findByText("Kasada para yok.")).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    click(t.transfer.save);
    await waitFor(() => {
      expect(onClose).toHaveBeenCalled();
    });
    expect(transfer).toHaveBeenLastCalledWith({
      fromAccountId: "till",
      toAccountId: "bank",
      amount: tl(100),
      date: DAY,
      description: "",
    });
  });
});
