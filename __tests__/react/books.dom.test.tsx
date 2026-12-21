import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";

import { TREASURY_TEXTS } from "../../lib/index";
import { CashFlowScreen, StatementScreen } from "../../lib/react";
import { violationsInBothThemes } from "../support/dom";
import { click, mount, screenWorld } from "../support/screens";
import { tl } from "../support/treasury";

const s = TREASURY_TEXTS.screens;

describe("the statement screen", () => {
  test("shows the month's lines with the running balance, searches, prints and reverses", async () => {
    const world = screenWorld({
      extraMovementKinds: [
        {
          id: "dues",
          label: "Aidat",
          sign: "in",
          manual: true,
          internal: false,
        },
      ],
    });
    const receipt = world.service.recordReceipt({
      accountId: world.till.id,
      amount: tl(50),
      date: "2026-11-12",
      partyAccountId: world.ali,
      description: "Kasım",
    });
    world.service.recordMovement({
      accountId: world.till.id,
      kind: "dues",
      amount: tl(5),
      date: "2026-11-12",
    });
    const onPrintReceipt = vi.fn();
    mount(
      <StatementScreen
        accountId={world.till.id}
        onPrintReceipt={onPrintReceipt}
      />,
      {
        client: world.client,
        kinds: [
          {
            id: "dues",
            label: "Aidat",
            sign: "in",
            manual: true,
            internal: false,
          },
        ],
      }
    );
    expect(await screen.findByText("Ali Veli · Kasım")).toBeTruthy();
    expect(screen.getByText("Aidat")).toBeTruthy();
    expect(
      screen.getByRole("heading", {
        name: `${s.statement.title} · Merkez kasa`,
      })
    ).toBeTruthy();
    expect(screen.getAllByText("1.055,00 TL").length).toBeGreaterThan(0);
    click(s.statement.print);
    expect(onPrintReceipt).toHaveBeenCalledWith(receipt.id);
    fireEvent.change(screen.getByLabelText(s.statement.search), {
      target: { value: "kasım" },
    });
    await waitFor(() => {
      expect(screen.queryByText("Aidat")).toBeNull();
    });
    click(s.statement.reverse);
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/^Neden/), {
      target: { value: "Yanlış hesap" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: s.statement.reverseConfirm })
    );
    expect(
      await screen.findByText(`Ali Veli · Kasım (${s.statement.reversed})`)
    ).toBeTruthy();
    expect(world.service.getMovement(receipt.id).reversedBy).not.toBeNull();
    expect(await violationsInBothThemes()).toEqual([]);
  });

  test("a reversal the service refuses is shown; it can be dismissed", async () => {
    const world = screenWorld({ requireReversalReason: true });
    world.service.recordMovement({
      accountId: world.till.id,
      kind: "income",
      amount: tl(5),
      date: "2026-11-12",
    });
    mount(<StatementScreen accountId={world.till.id} />, {
      client: world.client,
    });
    await screen.findByText(TREASURY_TEXTS.movementKinds.income as string);
    expect(
      screen.queryByRole("button", { name: s.statement.print })
    ).toBeNull();
    fireEvent.click(
      screen.getAllByRole("button", { name: s.statement.reverse }).at(-1)!
    );
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(
      within(dialog).getByRole("button", { name: s.statement.reverseConfirm })
    );
    expect(
      await within(dialog).findByText(TREASURY_TEXTS.errors.INVALID_INPUT)
    ).toBeTruthy();
    fireEvent.click(
      within(dialog).getByRole("button", { name: s.statement.cancel })
    );
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });

  test("an open range asks for every line", async () => {
    const world = screenWorld();
    const statement = vi.spyOn(world.client, "statement");
    mount(<StatementScreen accountId={world.bank.id} />, {
      client: world.client,
    });
    await screen.findByText(TREASURY_TEXTS.movementKinds.opening as string);
    fireEvent.change(screen.getByLabelText(s.statement.from), {
      target: { value: "" },
    });
    fireEvent.change(screen.getByLabelText(s.statement.to), {
      target: { value: "" },
    });
    await waitFor(() => {
      expect(statement).toHaveBeenLastCalledWith(
        expect.objectContaining({ from: null, to: null })
      );
    });
  });
});

describe("the cash flow screen", () => {
  test("shows the quarter by week with what falls due, by month and without the cheques", async () => {
    const world = screenWorld();
    world.service.enterCheques({
      direction: "received",
      date: "2026-11-12",
      items: [
        {
          kind: "cheque",
          serialNo: "1",
          dueDate: "2026-12-15",
          amount: tl(300),
        },
      ],
    });
    const cashFlow = vi.spyOn(world.client, "cashFlow");
    mount(<CashFlowScreen />, { client: world.client });
    expect(await screen.findAllByText("300,00 TL")).not.toHaveLength(0);
    expect(cashFlow).toHaveBeenLastCalledWith({
      from: "2026-11-01",
      to: "2027-01-31",
      granularity: "week",
      includeProjected: true,
    });
    fireEvent.click(screen.getByRole("radio", { name: s.cashFlow.month }));
    fireEvent.click(
      screen.getByRole("checkbox", { name: s.cashFlow.projected })
    );
    await waitFor(() => {
      expect(cashFlow).toHaveBeenLastCalledWith(
        expect.objectContaining({
          granularity: "month",
          includeProjected: false,
        })
      );
    });
    // A range that ends before it starts asks for nothing.
    fireEvent.change(screen.getByLabelText(s.cashFlow.to), {
      target: { value: "2026-10-01" },
    });
    await waitFor(() => {
      expect(screen.getByText(s.cashFlow.emptyTitle)).toBeTruthy();
    });
    expect(await violationsInBothThemes()).toEqual([]);
  });

  test("a December quarter ends in February of the next year", async () => {
    const world = screenWorld();
    const cashFlow = vi.spyOn(world.client, "cashFlow");
    world.setNow(Date.parse("2026-12-20T07:00:00.000Z"));
    const { unmount } = mount(<CashFlowScreen />, { client: world.client });
    await waitFor(() => {
      expect(cashFlow).toHaveBeenCalled();
    });
    unmount();
    expect(cashFlow.mock.calls[0]?.[0]).toMatchObject({ from: "2026-11-01" });
  });
});
