import { DEFAULT_TIME_ZONE, todayIso } from "@handijitcom/app-kit";
import { createTextsContext } from "@handijitcom/app-kit/react";
import type { TextsProviderProps } from "@handijitcom/app-kit/react";
import { isServiceError } from "@handijitcom/data";
import { BASE_CURRENCY } from "@handijitcom/decimal";
import type {
  PartyAccountId,
  TreasuryClient,
  TreasuryTexts,
  MovementKindDefinition,
} from "@handijitcom/domain-treasury";
import { TREASURY_TEXTS } from "@handijitcom/domain-treasury";
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
} from "react";
import type { ReactElement, ReactNode } from "react";

// The one text pattern of every package (app-kit's `createTextsContext`): a provider lays a
// program's words over the provider above it, and the screens read them with `useTreasuryTexts`.
const { TextsProvider, useTexts } = createTextsContext(TREASURY_TEXTS, {
  name: "TreasuryTexts",
});

/** Props of `TreasuryTextsProvider`: the words to replace (`texts`) and the screens below it. */
type TreasuryTextsProviderProps = TextsProviderProps<TreasuryTexts>;

/** Gives every screen below it the program's texts, over those of a provider above. */
const TreasuryTextsProvider = TextsProvider;

/** The texts of the nearest `TreasuryTextsProvider`, or the defaults. */
const useTreasuryTexts = (): TreasuryTexts => useTexts();

/**
 * A party as the forms hold it: its party account (null for a name typed in), its name, and the
 * account's currency when the picker knows it (a form then asks for the account's rate when it
 * is neither TRY nor the cash account's currency).
 */
type PartyValue = {
  id: PartyAccountId | null;
  name: string;
  currency?: string;
};

/** What a program's party picker receives. */
type PartyFieldProps = {
  /** The input's id, for the label. */
  id: string;
  label: string;
  value: PartyValue;
  onChange: (value: PartyValue) => void;
  /** The field's error, when the last save refused it. */
  error?: string;
};

/** What every screen of the module reads from its provider. */
type Treasury = {
  client: TreasuryClient;
  texts: TreasuryTexts;
  /** The party module's account picker; null when the program has none (a name is typed instead). */
  renderParty: ((props: PartyFieldProps) => ReactNode) | null;
  /** Grows after every write, so the screens on view load again. */
  version: number;
  /** Tells the screens (and the host) that something was written. */
  changed: () => void;
  /** The text the user reads for a failure: a refusal's own sentence, or the general one. */
  messageOf: (error: unknown) => string;
  /** The base currency: TRY, always (data contract §4.1). */
  base: string;
  /** Today in the company's time zone. */
  today: () => string;
  /** The company's time zone, where moments are shown. */
  timeZone: string;
  /** The name of a movement kind: the texts', a sector kind's label, or its id. */
  kindLabel: (kind: string) => string;
};

type TreasuryProviderProps = {
  /** The service, as the host routes it (`createTreasuryClient`). */
  client: TreasuryClient;
  /** The party module's account picker. Without it the forms ask for a name only. */
  renderParty?: (props: PartyFieldProps) => ReactNode;
  /** Called after every write the screens make (the host refreshes its other screens). */
  onChange?: () => void;
  /** The company's time zone, where "today" is taken. Default `Europe/Istanbul`. */
  timeZone?: string;
  /** The movement kinds a sector package added to the service, for their labels. */
  kinds?: readonly MovementKindDefinition[];
  /** The clock (epoch milliseconds), for the forms' default day. */
  now?: () => number;
  children: ReactNode;
};

type TreasuryState = Omit<Treasury, "texts" | "messageOf" | "kindLabel"> & {
  kinds: readonly MovementKindDefinition[];
};

const TreasuryContext = createContext<TreasuryState | null>(null);

/** No sector kinds: one list for every render, so the context value stays the same. */
const NO_KINDS: readonly MovementKindDefinition[] = [];

/**
 * The client and the party picker every screen of the module uses. The words come from the
 * nearest `TreasuryTextsProvider` (place it above this provider, or anywhere above the screens).
 */
const TreasuryProvider = ({
  client,
  renderParty,
  onChange,
  timeZone,
  kinds = NO_KINDS,
  now,
  children,
}: TreasuryProviderProps): ReactElement => {
  const [version, setVersion] = useState(0);
  const changed = useCallback(() => {
    setVersion((current) => current + 1);
    onChange?.();
  }, [onChange]);
  const value = useMemo<TreasuryState>(
    () => ({
      client,
      renderParty: renderParty ?? null,
      version,
      changed,
      base: BASE_CURRENCY,
      today: () => todayIso(now?.() ?? Date.now(), timeZone),
      timeZone: timeZone ?? DEFAULT_TIME_ZONE,
      kinds,
    }),
    [client, renderParty, version, changed, timeZone, kinds, now]
  );
  return (
    <TreasuryContext.Provider value={value}>
      {children}
    </TreasuryContext.Provider>
  );
};

/**
 * The nearest `TreasuryProvider`'s client and its texts. Throws outside one: a screen needs its
 * client.
 */
const useTreasury = (): Treasury => {
  const state = useContext(TreasuryContext);
  const texts = useTreasuryTexts();
  const messageOf = useCallback(
    (error: unknown) =>
      isServiceError(error) ? error.message : texts.screens.common.failed,
    [texts]
  );
  if (state === null) {
    throw new Error(
      "useTreasury: render the screens of @handijitcom/domain-treasury inside a TreasuryProvider"
    );
  }
  const { kinds, ...rest } = state;
  return {
    ...rest,
    texts,
    messageOf,
    kindLabel: (kind) =>
      (texts.movementKinds as Readonly<Record<string, string>>)[kind] ??
      kinds.find((each) => each.id === kind)?.label ??
      kind,
  };
};

export {
  TreasuryProvider,
  TreasuryTextsProvider,
  useTreasury,
  useTreasuryTexts,
};
export type {
  PartyFieldProps,
  PartyValue,
  Treasury,
  TreasuryProviderProps,
  TreasuryTextsProviderProps,
};
