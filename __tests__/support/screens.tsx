import { AppKitProvider } from "@handijitcom/app-kit/react";
import {
  fireEvent,
  render as renderBare,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";

import type { MovementKindDefinition, TreasuryClient } from "../../lib/index";
import { TreasuryProvider } from "../../lib/react";
import type { PartyFieldProps } from "../../lib/react";
import type { TreasuryServiceOptions } from "../../lib/sqlite";
import { asTreasuryClient } from "../../lib/testing";
import { NOW, rate, setup, tl } from "./treasury";

/**
 * A world for the screens: the real service over an in-memory file, reached through the local
 * client (a structured clone per call, as over IPC), with a till, a bank, a POS, a dollar till
 * and two party accounts.
 */
const screenWorld = (options: TreasuryServiceOptions = {}) => {
  const world = setup(options);
  const { service } = world;
  const till = service.createAccount({
    kind: "cash",
    name: "Merkez kasa",
    openingBalance: tl(1_000),
  });
  const bank = service.createAccount({
    kind: "bank",
    name: "Ziraat",
    openingBalance: tl(5_000),
    iban: "TR330006100519786457841326",
  });
  const pos = service.createAccount({
    kind: "pos",
    name: "POS",
    settlementAccountId: bank.id,
    commissionPpm: 17_900 as never,
    settlementDays: 1,
  });
  const usd = service.createAccount({
    kind: "cash",
    name: "Döviz kasa",
    currency: "USD",
    openingBalance: tl(100),
    openingRate: rate(40),
  });
  const client: TreasuryClient = asTreasuryClient(service);
  return { ...world, till, bank, pos, usd, client };
};

type MountOptions = {
  client: TreasuryClient;
  renderParty?: (props: PartyFieldProps) => ReactNode;
  kinds?: readonly MovementKindDefinition[];
  onChange?: () => void;
};

/** A screen inside the program's providers, in its main landmark. */
const mount = (
  ui: ReactElement,
  { client, renderParty, kinds, onChange }: MountOptions
) =>
  renderBare(
    <AppKitProvider>
      <TreasuryProvider
        client={client}
        now={() => NOW}
        {...(renderParty === undefined ? {} : { renderParty })}
        {...(kinds === undefined ? {} : { kinds })}
        {...(onChange === undefined ? {} : { onChange })}
      >
        <main>{ui}</main>
      </TreasuryProvider>
    </AppKitProvider>
  );

/** Picks an option of a ui `Select` by its name. */
const choose = async (name: RegExp | string, option: RegExp | string) => {
  await waitFor(() => {
    const box = screen.getByRole("combobox", { name });
    if (box.getAttribute("aria-expanded") !== "true") fireEvent.click(box);
    screen.getByRole("option", { name: option });
  });
  fireEvent.click(screen.getByRole("option", { name: option }));
};

/** Types into the input labelled `label`. */
const type = (label: RegExp | string, value: string) => {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
};

const click = (name: RegExp | string) => {
  fireEvent.click(screen.getByRole("button", { name }));
};

/** Presses `name` once what its dialog reads has arrived. */
const clickOnceRead = async (name: string) => {
  await waitFor(() => {
    if (isClosed(name)) throw new Error(`"${name}" is still closed`);
  });
  click(name);
};

/** Whether a press of `name` can do nothing. */
const isClosed = (name: string): boolean => {
  const button = screen.getByRole<HTMLButtonElement>("button", { name });
  return button.disabled || button.getAttribute("aria-disabled") === "true";
};

export { choose, click, clickOnceRead, isClosed, mount, screenWorld, type };
