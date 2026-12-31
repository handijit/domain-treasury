import { readFileSync } from "node:fs";

import { ProgramRefusalError } from "@handijitcom/app-kit";
import { AppKitProvider, ReadOnlyProvider } from "@handijitcom/app-kit/react";
import { toast } from "@handijitcom/ui";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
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
import type {
  CashCloseCount,
  CashClosePort,
  CashCloseTill,
} from "../../lib/react";
import { violationsInBothThemes } from "../support/dom";
import { choose, click, screenWorld, type } from "../support/screens";
import { rate, tl } from "../support/treasury";

const t = TREASURY_TEXTS.screens;
const DAY = "2026-11-12";
const COUNTED = /^Sayılan tutar/;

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
        return session === null
          ? {
              ...till,
              accountId: id,
              summary: null,
              account: await client.getAccount(id),
            }
          : {
              ...till,
              accountId: id,
              summary: await client.sessionSummary(session.id),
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

/** The box of a till or of a till's notes, by its name. */
const group = (name: string) => within(screen.getByRole("group", { name }));
const gapOf = (id: string) => screen.getByTestId(`difference-${id}`);

let success: MockInstance<typeof toast.success>;

beforeEach(() => {
  success = vi.spyOn(toast, "success");
});

describe("the day end on one screen", () => {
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

  test("one till: nothing is written on opening, the difference is seen at once, its reason is asked for, one press closes", async () => {
    const world = screenWorld();
    const print = vi.fn();
    const onDone = vi.fn();
    const base = portOf(world, [{ id: world.till.id }], { print });
    const close = vi.fn(base.close);
    show(
      <CashCloseWizard
        port={{ ...base, close }}
        onDone={onDone}
        timeZone="Europe/Istanbul"
      />
    );
    await screen.findByLabelText(/^Sayılan tutar \(TL\)/);
    expect(screen.getByRole("group", { name: "Merkez kasa" })).toBeTruthy();
    expect(screen.getByText("1.000,00 TL")).toBeTruthy();
    expect(world.service.listSessions().total).toBe(0);
    expect(gapOf(world.till.id).textContent).toBe("Fark–");
    click(t.cashClose.close);
    expect(
      await screen.findAllByText(t.cashClose.countMissing)
    ).not.toHaveLength(0);
    type(COUNTED, "1000,00");
    expect(gapOf(world.till.id).textContent).toContain(
      t.cashClose.noDifference
    );
    expect(screen.queryByLabelText(/^Fark nedeni/)).toBeNull();
    type(COUNTED, "990,00");
    expect(gapOf(world.till.id).textContent).toContain("Eksik 10,00 TL");
    expect(await violationsInBothThemes()).toEqual([]);
    click(t.cashClose.close);
    expect(
      await screen.findAllByText(t.cashClose.noteMissing)
    ).not.toHaveLength(0);
    expect(world.service.listSessions().total).toBe(0);
    type(/^Fark nedeni/, " para üstü ");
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
    // Pressed again before the program has moved on: no second day, no second record.
    await waitFor(() => {
      expect(
        screen
          .getByRole("button", { name: t.cashClose.close })
          .getAttribute("aria-busy")
      ).not.toBe("true");
    });
    click(t.cashClose.close);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(close).toHaveBeenCalledTimes(1);
    expect(world.service.listSessions().total).toBe(1);
  });

  test("two presses at once write one close", async () => {
    const world = screenWorld();
    const base = portOf(world, [{ id: world.till.id }]);
    const close = vi.fn(base.close);
    const onDone = vi.fn();
    show(<CashCloseWizard port={{ ...base, close }} onDone={onDone} />);
    await screen.findByLabelText(COUNTED);
    type(COUNTED, "1000");
    click(t.cashClose.close);
    click(/Kasayı kapat/);
    await waitFor(() => {
      expect(onDone).toHaveBeenCalled();
    });
    expect(close).toHaveBeenCalledTimes(1);
    expect(world.service.listSessions().total).toBe(1);
  });

  test("notes and coins when wanted, the Z report and the cards against the program, the host's lines, the cash handed over", async () => {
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
    // The expenses are a share of what went out: said right under it, set in.
    const share = await screen.findByText("Bunun masrafı");
    expect(share.className).toBe("hd-treasury-share");
    const rows = [...document.querySelectorAll("dl")]
      .map((list) => list.textContent)
      .join("");
    expect(rows).toMatch(/Çıkan50,00 TLBunun masrafı50,00 TL/);
    expect(screen.getByText(/^1\.000,00 TL · /)).toBeTruthy();
    expect(screen.getByText("Dağıtılan bahşiş")).toBeTruthy();
    expect(screen.queryByText(t.cashClose.sales)).toBeNull();
    expect(screen.queryByLabelText("1 TL")).toBeNull();
    click(t.cashClose.denominations);
    for (const coin of ["1 TL", "50 kuruş", "1 kuruş"])
      expect(screen.getByLabelText(coin)).toBeTruthy();
    // The pieces make the total; a total typed over them takes their place.
    const counted = screen.getByLabelText<HTMLInputElement>(COUNTED);
    type(/^200 TL/, "4");
    type(/^100 TL/, "2");
    expect(counted.value).toBe("1.000,00");
    type(COUNTED, "900");
    expect(screen.getByLabelText<HTMLInputElement>(/^200 TL/).value).toBe("");
    type(/^200 TL/, "4");
    type(/^200 TL/, "");
    expect(counted.value).toBe("");
    type(/^200 TL/, "4");
    type(/^100 TL/, "2");
    expect(gapOf(world.till.id).textContent).toContain("Fazla 50,00 TL");
    expect(screen.getByText("Programda 300,00 TL")).toBeTruthy();
    type(/^Z raporu/, "310,00");
    expect(
      screen.getByText("Programda 300,00 TL · Z raporu farkı: Fazla 10,00 TL")
    ).toBeTruthy();
    expect(screen.getByText("Programda 200,00 TL")).toBeTruthy();
    type(/^Fark nedeni/, "bozuk");
    await choose(/^Sayılan parayı teslim et/, t.cashClose.keepInTill);
    await choose(/^Sayılan parayı teslim et/, "Ofis");
    expect(await violationsInBothThemes()).toEqual([]);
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

  test("a large difference is asked: 'Düzelt' goes back to the count, 'Evet' closes", async () => {
    const world = screenWorld({ ask: { largeDifference: tl(500) } });
    const base = portOf(world, [{ id: world.till.id }]);
    const close = vi.fn(
      (counts: CashCloseCount[], yes?: { accept?: string[] }) =>
        world.client.closeSessions(
          counts.map(({ sessionId, counted, note }) => ({
            sessionId,
            counted,
            note,
            date: DAY,
            ...yes,
          }))
        )
    );
    show(<CashCloseWizard port={{ ...base, close }} onDone={vi.fn()} />);
    await screen.findByLabelText(COUNTED);
    type(COUNTED, "100");
    type(/^Fark nedeni/, "bankaya yattı");
    click(t.cashClose.close);
    await screen.findByText(/Yine de kapatılsın mı/);
    fireEvent.click(await screen.findByRole("button", { name: "Düzelt" }));
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByLabelText(COUNTED));
    });
    expect(world.service.currentSession(world.till.id)).not.toBeNull();
    click(t.cashClose.close);
    await screen.findByText(/Yine de kapatılsın mı/);
    fireEvent.click(
      await screen.findByRole("button", { name: "Evet, yine de" })
    );
    await waitFor(() => {
      expect(world.service.currentSession(world.till.id)).toBeNull();
    });
    expect(close).toHaveBeenLastCalledWith(expect.anything(), {
      accept: ["large_difference"],
    });
  });

  // An engine's page passes its own call, which throws app-kit's class, not data's.
  test("a question a program's own call throws is asked too, and a till it does not name is the first one", async () => {
    const world = screenWorld();
    const base = portOf(world, [{ id: world.till.id }]);
    const sentence = "Sayım 900 TL eksik. Yine de kapatılsın mı?";
    const close = vi.fn(
      (_counts: CashCloseCount[], yes?: { accept?: string[] }) =>
        yes?.accept?.includes("large_difference") === true
          ? Promise.resolve([])
          : Promise.reject(
              new ProgramRefusalError({
                ok: false,
                code: "BLOCKED",
                message: sentence,
                details: { accept: "large_difference" },
              })
            )
    );
    const onDone = vi.fn();
    show(<CashCloseWizard port={{ ...base, close }} onDone={onDone} />);
    await screen.findByLabelText(COUNTED);
    type(COUNTED, "100");
    type(/^Fark nedeni/, "bankaya yattı");
    click(t.cashClose.close);
    await screen.findByText(sentence);
    expect(onDone).not.toHaveBeenCalled();
    fireEvent.click(
      await screen.findByRole("button", { name: "Evet, yine de" })
    );
    await waitFor(() => {
      expect(onDone).toHaveBeenCalledTimes(1);
    });
    expect(close).toHaveBeenCalledTimes(2);
    expect(close).toHaveBeenLastCalledWith(expect.anything(), {
      accept: ["large_difference"],
    });
  });

  test("a device's difference may be explained; a reason typed for a count put right is not written", async () => {
    const world = screenWorld();
    const base = portOf(world, [
      {
        id: world.till.id,
        comparisons: [{ label: "Kart", expected: tl(200) }],
      },
    ]);
    const close = vi.fn(() => Promise.reject(new Error("Kapanmadı.")));
    show(<CashCloseWizard port={{ ...base, close }} onDone={vi.fn()} />);
    await screen.findByLabelText(COUNTED);
    type(COUNTED, "900");
    type(/^Fark nedeni/, "yanlış sayım");
    type(COUNTED, "1000");
    expect(screen.queryByLabelText(/^Fark nedeni/)).toBeNull();
    click(t.cashClose.close);
    expect(await screen.findByText(/Kapanmadı/)).toBeTruthy();
    expect(close).toHaveBeenLastCalledWith([
      expect.objectContaining({ note: null, expected: tl(1_000) }),
    ]);
    type(/^Kart/, "190");
    type(/^Fark nedeni/, "");
    click(t.cashClose.close);
    await waitFor(() => {
      expect(close).toHaveBeenCalledTimes(2);
    });
    expect(close).toHaveBeenLastCalledWith([
      expect.objectContaining({ note: null }),
    ]);
  });

  test("how the sales were paid adds up to them; a till called Kasa is not named twice", async () => {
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
    await screen.findByRole("group", { name: "Nakit (TL)" });
    click("Günün hareketi · Nakit (TL)");
    click("Adetler · Döviz kasa");
    expect(screen.getByText(t.cashClose.salesTotal)).toBeTruthy();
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
    expect(screen.getByRole("heading", { name: "Nakit (TL)" })).toBeTruthy();
    expect(screen.queryByText(t.cashClose.till)).toBeNull();
    expect(group("Döviz kasa").getByLabelText("100 USD")).toBeTruthy();
    expect(group("Döviz kasa").getByLabelText("25 sent")).toBeTruthy();
  });

  test("lira, dollars and gold one under another, the program's own section before the reasons, one close", async () => {
    const world = screenWorld();
    const gold = world.service.createAccount({
      kind: "cash",
      name: "Has kasası",
      currency: "HAS-G",
      openingBalance: 12_345 as never,
      openingRate: rate(4_000),
    });
    const onDone = vi.fn();
    let problem: string | null = "Sarrafiyeyi sayın.";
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
            id: "gold",
            label: "Sarrafiye ve hurda",
            description: "Vitrindekiler de sayılır.",
            validate: () => problem,
            render: () => <p>14 ayar: 12 adet</p>,
          },
          { id: "other", label: "Diğer", render: () => null },
        ]}
        onDone={onDone}
      />
    );
    await screen.findByLabelText(/^Sayılan tutar \(TL\) · Merkez kasa/);
    expect(screen.queryByText(t.cashClose.denominations)).toBeNull();
    // The day's money is asked for: a till that was never opened has only what it should hold.
    click("Günün hareketi · Merkez kasa");
    expect(
      group("Merkez kasa").getAllByText(t.cashClose.expected)
    ).toHaveLength(2);
    expect(screen.queryByText(t.cashClose.opening)).toBeNull();
    click("Günün hareketi · Merkez kasa");
    expect(
      group("Merkez kasa").getAllByText(t.cashClose.expected)
    ).toHaveLength(1);
    type(/^Sayılan tutar \(TL\) · Merkez kasa/, "1000");
    type(/^Sayılan tutar \(USD\) · Döviz kasa/, "100");
    type(/^Sayılan altın \(g has\) · Has kasası/, "12,340");
    expect(gapOf(gold.id).textContent).toMatch(/Eksik 0,005/);
    expect(screen.getAllByText(t.cashClose.noDifference)).toHaveLength(2);
    const section = screen.getByRole("region", { name: "Sarrafiye ve hurda" });
    expect(section.textContent).toContain("Vitrindekiler de sayılır.");
    const reason = screen.getByLabelText(/^Fark nedeni · Has kasası/);
    const follows = (one: Element, other: Element) =>
      one.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING;
    expect(follows(gapOf(gold.id), section)).toBeTruthy();
    expect(follows(section, reason)).toBeTruthy();
    expect(await violationsInBothThemes()).toEqual([]);
    click(t.cashClose.close);
    expect(await screen.findByText("Sarrafiyeyi sayın.")).toBeTruthy();
    expect(world.service.listSessions().total).toBe(0);
    problem = null;
    type(/^Fark nedeni · Has kasası/, "tartı");
    click(t.cashClose.close);
    await waitFor(() => {
      expect(onDone).toHaveBeenCalled();
    });
    expect(world.service.listSessions().total).toBe(3);
    expect(world.service.getAccount(gold.id).balance).toBe(12_340);
  });

  test("a till of gold never speaks of money, a till of dollars does", async () => {
    const world = screenWorld();
    const gold = world.service.createAccount({
      kind: "cash",
      name: "Has kasası",
      currency: "HAS-G",
      openingBalance: 12_345 as never,
      openingRate: rate(4_000),
    });
    const more = {
      count: "denominations",
      handoverTo: [{ id: "office", name: "Ofis" }],
    } as const;
    const said = () => document.querySelector("main")?.textContent ?? "";
    const alone = show(
      <CashCloseWizard
        port={portOf(world, [{ id: gold.id, ...more }])}
        onDone={vi.fn()}
      />
    );
    await screen.findByLabelText(/^Sayılan altın \(g has\)/);
    click(t.cashClose.close);
    // Under the box and above the button.
    expect(
      await screen.findAllByText(t.cashClose.gold.countMissing)
    ).toHaveLength(2);
    // Nothing on the whole screen, whatever is added to it: not a word, a unit or an example of money.
    const money = /para(?!t)|tutar|adet|küpür|kuruş|\bTL\b|1\.250,00/iu;
    expect(said()).not.toMatch(money);
    type(/^Sayılan altın \(/, "12,000");
    expect(gapOf(gold.id).textContent).toContain("Eksik 0,345 g has");
    expect(
      screen.getByRole("combobox", { name: /^Sayılan altını teslim et/ })
    ).toBeTruthy();
    expect(screen.getByLabelText(/^Fark nedeni/)).toBeTruthy();
    expect(said()).not.toMatch(money);
    expect(t.cashClose.changed).not.toMatch(money);
    alone.unmount();

    show(
      <CashCloseWizard
        port={portOf(world, [{ id: world.usd.id }, { id: gold.id }])}
        onDone={vi.fn()}
      />
    );
    await screen.findByRole("group", { name: "Döviz kasa" });
    click(t.cashClose.close);
    // Each box says its own; above the button stands the first till left uncounted.
    expect(await screen.findAllByText(t.cashClose.countMissing)).toHaveLength(
      2
    );
    expect(
      group("Has kasası").getByText(t.cashClose.gold.countMissing)
    ).toBeTruthy();
    type(/^Sayılan tutar \(USD\)/, "100");
    click(t.cashClose.close);
    await waitFor(() => {
      expect(screen.getAllByText(t.cashClose.gold.countMissing)).toHaveLength(
        2
      );
    });
    expect(screen.queryByText(t.cashClose.countMissing)).toBeNull();
  });

  test("two tills of one currency: each its own notes, difference and reason", async () => {
    const world = screenWorld();
    const second = world.service.createAccount({
      kind: "cash",
      name: "Şube kasası",
      openingBalance: tl(500),
    });
    const onDone = vi.fn();
    show(
      <CashCloseWizard
        port={portOf(world, [
          { id: world.till.id, count: "denominations" },
          { id: second.id, count: "denominations" },
        ])}
        onDone={onDone}
      />
    );
    await screen.findByRole("group", { name: "Şube kasası" });
    click("Adetler · Merkez kasa");
    click("Adetler · Şube kasası");
    fireEvent.change(group("Adetler · Merkez kasa").getByLabelText("200 TL"), {
      target: { value: "4" },
    });
    fireEvent.change(group("Adetler · Şube kasası").getByLabelText("200 TL"), {
      target: { value: "3" },
    });
    expect(gapOf(world.till.id).textContent).toContain("Eksik 200,00 TL");
    expect(gapOf(second.id).textContent).toContain("Fazla 100,00 TL");
    expect(screen.queryByText(t.cashClose.noDifference)).toBeNull();
    type(/^Fark nedeni · Merkez kasa/, "eksik");
    click(t.cashClose.close);
    expect(
      await screen.findAllByText(t.cashClose.noteMissing)
    ).not.toHaveLength(0);
    type(/^Fark nedeni · Şube kasası/, "fazla");
    click(t.cashClose.close);
    await waitFor(() => {
      expect(onDone).toHaveBeenCalled();
    });
    expect(
      world.service
        .listSessions()
        .rows.map(({ note, difference }) => [note, difference])
        .sort()
    ).toEqual([
      ["eksik", tl(-200)],
      ["fazla", tl(100)],
    ]);
  });

  test("what stands in the way is shown with its button and asked again before the close", async () => {
    const world = screenWorld();
    const onOpen = vi.fn();
    const onDone = vi.fn();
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
        onDone={onDone}
      />
    );
    expect(await screen.findByText(t.cashClose.blockers)).toBeTruthy();
    click("Adisyonları aç");
    expect(onOpen).toHaveBeenCalledTimes(1);
    type(COUNTED, "1000");
    click(t.cashClose.close);
    await waitFor(() => {
      expect(screen.getAllByText("2 açık adisyon var.")).toHaveLength(2);
    });
    expect(world.service.listSessions().total).toBe(0);
    blockers = [];
    click(t.cashClose.close);
    await waitFor(() => {
      expect(onDone).toHaveBeenCalled();
    });
  });

  test("money that moved during the count stops the close and shows the new figure", async () => {
    const world = screenWorld();
    const { id } = world.till;
    const { id: first } = world.service.openSession({
      accountId: id,
      date: DAY,
    });
    const income = (amount: number) =>
      world.service.recordMovement({
        accountId: id,
        kind: "income",
        amount: tl(amount),
        date: DAY,
      });
    const onDone = vi.fn();
    show(<CashCloseWizard port={portOf(world, [{ id }])} onDone={onDone} />);
    await screen.findByLabelText(COUNTED);
    type(COUNTED, "1000");
    income(5);
    click(t.cashClose.close);
    expect(await screen.findByText(t.cashClose.changed)).toBeTruthy();
    expect(gapOf(id).textContent).toContain("Eksik 5,00 TL");
    expect(world.service.listSessions().rows[0]?.status).toBe("open");
    // Another screen closes the day: what was counted for it is not taken for the next one.
    world.service.closeSession({
      sessionId: first,
      date: DAY,
      counted: tl(1_005),
    });
    type(COUNTED, "1005");
    click(t.cashClose.close);
    await waitFor(() => {
      expect(screen.getByLabelText<HTMLInputElement>(COUNTED).value).toBe("");
    });
    expect(screen.getByText(t.cashClose.changed)).toBeTruthy();
    expect(world.service.listSessions().total).toBe(1);
    expect(onDone).not.toHaveBeenCalled();
  });

  test("money that moves while the day is opened or closed is not closed over", async () => {
    const world = screenWorld();
    const { id } = world.till;
    const base = portOf(world, [{ id }]);
    const income = () =>
      world.service.recordMovement({
        accountId: id,
        kind: "income",
        amount: tl(5),
        date: DAY,
      });
    const open = vi.fn(async (ids: string[]) => {
      await base.open(ids);
      income();
    });
    const close = vi.fn(async (counts: CashCloseCount[]) => {
      if (close.mock.calls.length === 1) income();
      await base.close(counts);
    });
    let isBroken = false;
    const read = () =>
      isBroken ? Promise.reject(new Error("fetch failed")) : base.read();
    const onDone = vi.fn();
    show(<CashCloseWizard port={{ read, open, close }} onDone={onDone} />);
    await screen.findByLabelText(COUNTED);
    type(COUNTED, "1000");
    click(t.cashClose.close);
    expect(await screen.findByText(t.cashClose.changed)).toBeTruthy();
    expect(close).not.toHaveBeenCalled();
    type(COUNTED, "1005");
    click(t.cashClose.close);
    // Refused by the service itself, in the transaction that closes.
    expect(
      await screen.findByText(/kasada 1\.010,00 TL olması gerekiyor/)
    ).toBeTruthy();
    expect(gapOf(id).textContent).toContain("Eksik 5,00 TL");
    // Even when the day cannot be read again, the refusal is what is said.
    type(COUNTED, "1010");
    close.mockImplementationOnce(() => {
      isBroken = true;
      return Promise.reject(new Error("Kapanmadı."));
    });
    click(t.cashClose.close);
    expect(await screen.findByText(/Kapanmadı/)).toBeTruthy();
    expect(onDone).not.toHaveBeenCalled();
  });

  test("a program that does not give a closed till's account has its day opened with the screen", async () => {
    const world = screenWorld();
    const base = portOf(world, [{ id: world.till.id }]);
    const read = async () => {
      const { tills } = await base.read();
      return { tills: tills.map((till) => ({ ...till, account: undefined })) };
    };
    const { unmount } = show(
      <CashCloseWizard
        port={{ ...base, read, open: () => Promise.resolve() }}
        onDone={vi.fn()}
      />
    );
    expect(await screen.findByText(t.cashClose.notOpened)).toBeTruthy();
    unmount();
    show(<CashCloseWizard port={{ ...base, read }} onDone={vi.fn()} />);
    expect(await screen.findByLabelText(COUNTED)).toBeTruthy();
    expect(world.service.listSessions().total).toBe(1);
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
    expect(await screen.findByLabelText(COUNTED)).toBeTruthy();
    unmount();
    const none = show(
      <CashCloseWizard port={portOf(world, [])} onDone={vi.fn()} />
    );
    expect(await screen.findByText(t.cashClose.noTill)).toBeTruthy();
    none.unmount();
    show(
      <CashCloseWizard
        port={{ ...base, open: () => Promise.resolve() }}
        onDone={vi.fn()}
      />
    );
    await screen.findByLabelText(COUNTED);
    type(COUNTED, "1000");
    click(t.cashClose.close);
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
