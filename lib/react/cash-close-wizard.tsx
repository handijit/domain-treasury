import {
  fillText,
  formatDateTime,
  formatMoney,
  messageOf,
} from "@handijitcom/app-kit";
import { Wizard } from "@handijitcom/app-kit/react";
import type { FormRead, WizardStep } from "@handijitcom/app-kit/react";
import { asKurus, sum } from "@handijitcom/decimal";
import type { Kurus } from "@handijitcom/decimal";
import type {
  Account,
  ClosingComparison,
  DenominationCount,
  SessionId,
  SessionSummary,
  TreasuryTexts,
} from "@handijitcom/domain-treasury";
import {
  countDifference,
  countTotal,
  denominationsOf,
  formatCashDifference,
} from "@handijitcom/domain-treasury";
import { isServiceError, ServiceError } from "@handijitcom/data";
import { currencyLabelOf, minorUnitOf } from "@handijitcom/tr-codes";
import {
  Alert,
  Button,
  Field,
  FormGrid,
  FormGridItem,
  MoneyInput,
  ReadOnlyValue,
  ScaledInput,
  toast,
  TotalsList,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactElement } from "react";

import { Choice, TextInput } from "./fields";
import { useTreasuryTexts } from "./provider";

/** How long the notice of a closed day offers its printout; its report prints it afterwards. */
const PRINT_OFFER_MS = 10_000;

/** The unit of a till that holds fine gold, counted by the gram. */
const GOLD = "HAS-G";

/** A till to close, as the program gives it. */
type CashCloseTill = {
  /** The till's account. */
  accountId: string;
  /** What is counted, when the account's name does not say it ("Nakit (TL)"). */
  label?: string;
  /** Its open day (`sessionSummary`); null when its day is not open. */
  summary: SessionSummary | null;
  /**
   * The account (`getAccount`), given with a null `summary`: its balance is what the till should
   * hold, and its day is opened by the button that closes it. Without it the day is opened as soon
   * as the screen is, for there is nothing to show otherwise.
   */
  account?: Account;
  /** `denominations` offers the notes and coins beside the total. Default `total`. */
  count?: "total" | "denominations";
  /** What is compared with the program's figure: the device's Z report, the cards' total. */
  comparisons?: readonly { label: string; expected: Kurus }[];
  /** The program's own lines under the day's money (tips paid out, open tickets). */
  lines?: readonly { label: string; amount: Kurus }[];
  /** How the day's sales were paid, summed under the day's money: what never reached the till too. */
  sales?: readonly { label: string; amount: Kurus }[];
  /** Where the counted cash may be handed over (the office's till, a bank). */
  handoverTo?: readonly { id: string; name: string }[];
};

/** Something that must be done before the day is closed (an open ticket, a courier's cash). */
type CashCloseBlocker = {
  text: string;
  action?: { label: string; onClick: () => void };
};

/** The day end as the program reads it. */
type CashCloseDay = {
  /** One in most programs; lira, dollars and gold in a jeweller's. */
  tills: readonly CashCloseTill[];
  blockers?: readonly CashCloseBlocker[];
};

/** One till's count, as `closeSessions` takes it; the program adds the day. */
type CashCloseCount = {
  sessionId: SessionId;
  /** The total counted; with `breakdown` it is that count's total. */
  counted: Kurus;
  /** The notes and coins, when they were entered. */
  breakdown?: DenominationCount[];
  /** What the screen said the till should hold; `closeSessions` refuses the close when it no longer does. */
  expected: Kurus;
  /** The figures typed in; one left blank is not compared. */
  comparisons: ClosingComparison[];
  note: string | null;
  /** The account the cash is handed over to, or null. */
  handoverAccountId: string | null;
};

/** What the screen asks of the program. */
type CashClosePort = {
  read: () => Promise<CashCloseDay>;
  /** Opens the days of these tills at what they hold (`openSession` without a count), just before the close. */
  open: (accountIds: string[]) => Promise<unknown>;
  /**
   * Closes every till in one transaction (`closeSessions`). `yes` is spread into every
   * input: its `accept` holds the questions the user said yes to (a large difference).
   */
  close: (
    counts: CashCloseCount[],
    yes?: { accept?: string[] }
  ) => Promise<unknown>;
  /** Prints the closed days' reports; left out, printing is not offered. */
  print?: (sessionIds: SessionId[]) => unknown;
};

type CashCloseWizardProps = {
  port: CashClosePort;
  /** Closed or given up; not called for a close that ends after the user left the page. */
  onDone: () => void;
  /**
   * The program's own sections between the counts and the reasons (gold counted by kind): the label
   * is the heading, `validate` runs when the day is closed.
   */
  extraSteps?: readonly WizardStep[];
  /** The company's time zone, where the opening is shown. Default `Europe/Istanbul`. */
  timeZone?: string;
};

/** A till on the screen: open, or closed with its account known. */
type ShownTill = CashCloseTill & { account: Account; expected: Kurus };
type ShownDay = {
  tills: readonly ShownTill[];
  blockers: readonly CashCloseBlocker[];
};

type Words = TreasuryTexts["screens"]["cashClose"];

const NOT_READ: ShownDay = { tills: [], blockers: [] };

/** What the user has entered for a till. */
type Entry = {
  /** The count; the pieces' total once any are entered. */
  total: number | null;
  /** The pieces of each denomination. */
  pieces: Readonly<Record<number, number | null>>;
  /** What the devices report, by the comparison's label. */
  reported: Readonly<Record<string, number | null>>;
  note: string;
  handoverAccountId: string | null;
};

const EMPTY: Entry = {
  total: null,
  pieces: {},
  reported: {},
  note: "",
  handoverAccountId: null,
};

const nameOf = ({ label, account }: ShownTill): string => label ?? account.name;

/** The words of a till by what it holds: gold is weighed, everything else is money. */
const wordsOf = (words: Words, { account }: ShownTill): Words =>
  account.currency === GOLD ? { ...words, ...words.gold } : words;

/** A note or a coin as people say it: "200 TL", "50 kuruş". */
const denominationText = (
  value: number,
  currency: string,
  minorUnits: Words["minorUnits"]
): string => {
  const whole = 10 ** minorUnitOf(currency);
  return value % whole === 0
    ? `${String(value / whole)} ${currencyLabelOf(currency)}`
    : `${String(value)} ${minorUnits[currency] as string}`;
};

const breakdownOf = (
  pieces: Entry["pieces"],
  currency: string
): DenominationCount[] =>
  denominationsOf(currency).flatMap((value) => {
    const count = pieces[value] ?? null;
    return count === null ? [] : [{ value: asKurus(value), count }];
  });

/** The difference of a till; null until it is counted (an empty till is counted as 0). */
const differenceOf = (till: ShownTill, { total }: Entry): Kurus | null =>
  total === null ? null : countDifference(till.expected, asKurus(total));

/** Only the comparisons a figure was typed in for. */
const comparisonsOf = (till: ShownTill, entry: Entry): ClosingComparison[] =>
  (till.comparisons ?? []).flatMap(({ label, expected }) => {
    const reported = entry.reported[label] ?? null;
    return reported === null
      ? []
      : [{ label, expected, reported: asKurus(reported) }];
  });

/** The day as it is shown; a till neither open nor with its account is opened first. */
const readDay = async (
  port: CashClosePort,
  words: Words
): Promise<ShownDay> => {
  let day = await port.read();
  const unknown = day.tills.filter(
    ({ account, summary }) => summary === null && account === undefined
  );
  if (unknown.length > 0) {
    await port.open(unknown.map(({ accountId }) => accountId));
    day = await port.read();
  }
  if (day.tills.length === 0) throw new Error(words.noTill);
  return {
    tills: day.tills.map((till) => {
      const account = till.summary?.account ?? till.account;
      if (account === undefined) throw new Error(words.notOpened);
      return {
        ...till,
        account,
        expected: till.summary?.expected ?? account.balance,
      };
    }),
    blockers: day.blockers ?? [],
  };
};

/** Every figure a count is checked against: the same text, the same day. */
const figuresOf = ({ tills }: ShownDay): string =>
  JSON.stringify(
    tills.map(({ accountId, comparisons = [], expected }) => [
      accountId,
      expected,
      comparisons.map((each) => [each.label, each.expected]),
    ])
  );

/** The tills whose shown day is no longer the open one: another screen closed it. */
const replaced = (
  { tills: shown }: ShownDay,
  { tills: fresh }: ShownDay
): readonly string[] =>
  shown
    .filter(
      ({ accountId, summary }) =>
        summary !== null &&
        fresh.find((till) => till.accountId === accountId)?.summary?.session
          .id !== summary.session.id
    )
    .map(({ accountId }) => accountId);

/** What must be done before the close, each with the button that opens it. */
const Blockers = ({
  blockers,
}: {
  blockers: readonly CashCloseBlocker[];
}): ReactElement | null => {
  const { blockers: title } = useTreasuryTexts().screens.cashClose;
  if (blockers.length === 0) return null;
  return (
    <Alert tone="warning" title={title}>
      <ul className="hd-treasury-checklist">
        {blockers.map(({ text, action }) => (
          <li key={text} className="hd-treasury-toolbar">
            <span>{text}</span>
            {action !== undefined && (
              <Button
                type="button"
                size={UISize.XSMALL}
                variant={UIVariant.SECONDARY}
                onClick={action.onClick}
              >
                {action.label}
              </Button>
            )}
          </li>
        ))}
      </ul>
    </Alert>
  );
};

/** A name only a screen reader needs: the eye reads it from the group's heading. */
const Hidden = ({ text }: { text: string }): ReactElement => (
  <span className="hd-visually-hidden">{text}</span>
);

/** Shows or hides a part of a till that most days do without. */
const Toggle = ({
  label,
  suffix,
  isOpen,
  onChange,
}: {
  label: string;
  suffix: string;
  isOpen: boolean;
  onChange: (isOpen: boolean) => void;
}): ReactElement => (
  <Button
    type="button"
    size={UISize.XSMALL}
    variant={UIVariant.SECONDARY}
    aria-label={`${label}${suffix}`}
    aria-expanded={isOpen}
    onClick={() => {
      onChange(!isOpen);
    }}
  >
    {label}
  </Button>
);

/** The day's money of a till and, under it, how the sales were paid. */
const TillMoney = ({
  till,
  isNamed,
  timeZone,
}: {
  till: ShownTill;
  /** Nothing above says the account's name: the day's money does. */
  isNamed: boolean;
  timeZone: string | undefined;
}): ReactElement => {
  const t = useTreasuryTexts().screens.cashClose;
  const { account, expected, summary } = till;
  const money = (amount: Kurus): string =>
    formatMoney(amount, account.currency);
  const sales = till.sales ?? [];
  const expenses = summary?.byKind.find((row) => row.kind === "expense");
  const spent = expenses === undefined ? 0 : expenses.out - expenses.in;
  const removed = summary?.removedBefore;
  return (
    <div className="hd-treasury-step">
      <TotalsList
        items={[
          // A till called just "Kasa" would read "Kasa: Kasa".
          ...(isNamed && account.name !== t.till
            ? [{ term: t.till, description: account.name }]
            : []),
          ...(summary === null
            ? []
            : [
                {
                  term: t.opening,
                  description: `${money(summary.session.openingCount)} · ${formatDateTime(
                    summary.session.openedAt,
                    timeZone === undefined ? {} : { timeZone }
                  )}`,
                },
                { term: t.in, description: money(summary.totalIn) },
                { term: t.out, description: money(summary.totalOut) },
              ]),
          // Part of what went out, not an amount of its own: it stands under it, set in.
          ...(spent === 0
            ? []
            : [
                {
                  term: <span className="hd-treasury-share">{t.expenses}</span>,
                  description: money(asKurus(spent)),
                },
              ]),
          // In the till when the day began, and no longer the program's: it is not expected.
          ...(removed === undefined
            ? []
            : [{ term: t.removed, description: money(removed) }]),
          ...(till.lines ?? []).map(({ label, amount }) => ({
            term: label,
            description: money(amount),
          })),
          { term: t.expected, description: money(expected), isTotal: true },
        ]}
      />
      {sales.length > 0 && (
        <div className="hd-treasury-detail">
          <h3>{t.sales}</h3>
          <TotalsList
            items={[
              ...sales.map(({ label, amount }) => ({
                term: label,
                description: money(amount),
              })),
              {
                term: t.salesTotal,
                description: money(sum(sales.map(({ amount }) => amount))),
                isTotal: true,
              },
            ]}
          />
        </div>
      )}
    </div>
  );
};

type TillProps = {
  till: ShownTill;
  entry: Entry;
  /** The day has one till: its fields need no name of their own. */
  isSingle: boolean;
  onChange: (part: Partial<Entry>) => void;
};

/** The name of a till's count, by which a question about it finds the box. */
const countName = (accountId: string): string => `counted-${accountId}`;

/** One till: what it should hold, the count and, as soon as it is typed, the difference. */
const TillCount = ({
  till,
  entry,
  isSingle,
  isMissing,
  timeZone,
  onChange,
}: TillProps & {
  isMissing: boolean;
  timeZone: string | undefined;
}): ReactElement => {
  const texts = useTreasuryTexts();
  const t = wordsOf(texts.screens.cashClose, till);
  const [isDetailed, setIsDetailed] = useState(false);
  const [isByPieces, setIsByPieces] = useState(false);
  const { account, expected } = till;
  const { currency } = account;
  const name = nameOf(till);
  const suffix = isSingle ? "" : ` · ${name}`;
  const difference = differenceOf(till, entry);
  const denominations =
    till.count === "denominations" ? denominationsOf(currency) : [];
  const count = (
    <Field
      label={
        <>
          {`${t.counted} (${currencyLabelOf(currency)})`}
          <Hidden text={suffix} />
        </>
      }
      error={isMissing && entry.total === null ? t.countMissing : undefined}
      isRequired
      requiredLabel={texts.screens.common.required}
    >
      {(props) => (
        <MoneyInput
          {...props}
          name={countName(till.accountId)}
          value={entry.total}
          minorDigits={minorUnitOf(currency)}
          onChange={(total) => {
            onChange({ total, pieces: {} });
          }}
        />
      )}
    </Field>
  );
  const gap = (
    <div aria-live="polite">
      <ReadOnlyValue
        label={
          <>
            {t.difference}
            <Hidden text={suffix} />
          </>
        }
        value={
          difference === null
            ? ""
            : formatCashDifference(difference, { currency, texts: t })
        }
        testId={`difference-${till.accountId}`}
      />
    </div>
  );
  const piecesToggle = denominations.length > 0 && (
    <Toggle
      label={t.denominations}
      suffix={suffix}
      isOpen={isByPieces}
      onChange={setIsByPieces}
    />
  );
  const pieces = isByPieces && (
    <div
      role="group"
      aria-label={`${t.denominations}${suffix}`}
      className="hd-treasury-count"
    >
      {denominations.map((value) => (
        <Field
          key={value}
          label={denominationText(value, currency, t.minorUnits)}
        >
          {(props) => (
            <ScaledInput
              {...props}
              value={entry.pieces[value] ?? null}
              scaleDigits={0}
              onChange={(piece) => {
                const entered = { ...entry.pieces, [value]: piece };
                const breakdown = breakdownOf(entered, currency);
                onChange({
                  pieces: entered,
                  total: breakdown.length === 0 ? null : countTotal(breakdown),
                });
              }}
            />
          )}
        </Field>
      ))}
    </div>
  );
  if (isSingle)
    return (
      <div role="group" aria-label={name}>
        <FormGrid>
          <FormGridItem span={6}>
            <TillMoney till={till} isNamed timeZone={timeZone} />
          </FormGridItem>
          <FormGridItem span={6}>
            <div className="hd-treasury-step">
              {count}
              {gap}
              {piecesToggle !== false && (
                <div className="hd-treasury-toolbar">{piecesToggle}</div>
              )}
              {pieces}
            </div>
          </FormGridItem>
        </FormGrid>
      </div>
    );
  return (
    <div role="group" aria-label={name} className="hd-treasury-till">
      <div className="hd-treasury-till__row">
        <div className="hd-treasury-till__name">
          <h3>{name}</h3>
          <div className="hd-treasury-toolbar">
            <Toggle
              label={t.details}
              suffix={suffix}
              isOpen={isDetailed}
              onChange={setIsDetailed}
            />
            {piecesToggle}
          </div>
        </div>
        <ReadOnlyValue
          label={t.expected}
          value={formatMoney(expected, currency)}
        />
        {count}
        {gap}
      </div>
      {isDetailed && (
        <TillMoney
          till={till}
          isNamed={till.label !== undefined}
          timeZone={timeZone}
        />
      )}
      {pieces}
    </div>
  );
};

/** A till's end of the day: the devices' figures, the reason of a difference, the hand-over. */
const TillFinish = ({
  till,
  entry,
  isSingle,
  isMissing,
  onChange,
}: TillProps & { isMissing: boolean }): ReactElement => {
  const t = wordsOf(useTreasuryTexts().screens.cashClose, till);
  const { currency } = till.account;
  const suffix = isSingle ? "" : ` · ${nameOf(till)}`;
  const comparisons = till.comparisons ?? [];
  const handoverTo = till.handoverTo ?? [];
  const isAsked = isExplained(till, entry);
  return (
    <>
      {comparisons.map(({ label, expected }) => {
        const reported = entry.reported[label] ?? null;
        const programs = fillText(t.comparisonHint, {
          amount: formatMoney(expected, currency),
        });
        return (
          <FormGridItem key={label} span={4}>
            <Field
              label={
                <>
                  {`${label} (${currencyLabelOf(currency)})`}
                  <Hidden text={suffix} />
                </>
              }
              hint={
                reported === null
                  ? programs
                  : `${programs} · ${fillText(t.comparisonDifference, { label })}: ${formatCashDifference(
                      countDifference(expected, asKurus(reported)),
                      { currency, texts: t }
                    )}`
              }
            >
              {(props) => (
                <MoneyInput
                  {...props}
                  value={reported}
                  minorDigits={minorUnitOf(currency)}
                  onChange={(figure) => {
                    onChange({
                      reported: { ...entry.reported, [label]: figure },
                    });
                  }}
                />
              )}
            </Field>
          </FormGridItem>
        );
      })}
      {isAsked && (
        <FormGridItem span={isSingle && handoverTo.length === 0 ? 12 : 6}>
          <TextInput
            label={`${t.note}${suffix}`}
            value={entry.note}
            isRequired={needsNote(till, entry)}
            error={
              isMissing && lacksNote(till, entry) ? t.noteMissing : undefined
            }
            onChange={(note) => {
              onChange({ note });
            }}
          />
        </FormGridItem>
      )}
      {handoverTo.length > 0 && (
        <FormGridItem span={6}>
          <Choice
            label={`${t.handoverAccount}${suffix}`}
            options={[
              { value: "", label: t.keepInTill },
              ...handoverTo.map(({ id, name }) => ({ value: id, label: name })),
            ]}
            value={entry.handoverAccountId ?? ""}
            onChange={(id) => {
              onChange({ handoverAccountId: id || null });
            }}
          />
        </FormGridItem>
      )}
    </>
  );
};

/** The questions the user said yes to. */
type Yes = { readonly accept?: string[] };

/** The day is not closed without a reason for money short or over. */
const needsNote = (till: ShownTill, entry: Entry): boolean =>
  (differenceOf(till, entry) ?? 0) !== 0;
const lacksNote = (till: ShownTill, entry: Entry): boolean =>
  needsNote(till, entry) && entry.note.trim() === "";
/** A reason is asked for only when something differs; a device's difference may go without one. */
const isExplained = (till: ShownTill, entry: Entry): boolean =>
  needsNote(till, entry) ||
  comparisonsOf(till, entry).some(
    ({ expected, reported }) => expected !== reported
  );

const hasFinish = (till: ShownTill, entry: Entry): boolean =>
  (till.comparisons ?? []).length > 0 ||
  (till.handoverTo ?? []).length > 0 ||
  isExplained(till, entry);

/**
 * The day end (gün sonu) on one screen: what is in the way, the tills one under another with their
 * counts and differences, the program's own sections, the reasons and one button. A till counted as
 * one total or by its notes and coins, in any currency (gold by the gram). Opening the screen
 * writes nothing; the button reads the day again and closes it only when the figures on the screen
 * still hold. Everything goes through `port`; the closed days' reports can be printed from the
 * notice that stays.
 */
const CashCloseWizard = ({
  port,
  onDone,
  extraSteps = [],
  timeZone,
}: CashCloseWizardProps): ReactElement => {
  const texts = useTreasuryTexts();
  const t = texts.screens.cashClose;
  const { failed } = texts.screens.common;
  const [day, setDay] = useState<ShownDay | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [entries, setEntries] = useState<Readonly<Record<string, Entry>>>({});
  const [isChecked, setIsChecked] = useState(false);
  /** The tills read just before the close, every one of them open. */
  const checked = useRef<readonly ShownTill[]>([]);
  /** The close was written: a second press neither reads nor writes. */
  const isClosed = useRef(false);
  // Whoever left while the close was being written stays where they went.
  const isOnScreen = useRef(false);
  useEffect(() => {
    isOnScreen.current = true;
    return () => {
      isOnScreen.current = false;
    };
  }, []);

  const load = useCallback(() => {
    readDay(port, t).then(setDay, (cause: unknown) => {
      setError(messageOf(cause, failed));
    });
  }, [port, t, failed]);
  // The day is read once; a program that gives a new port object every render is not read again.
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const read: FormRead = {
    isLoading: day === null && error === null,
    error,
    reload: () => {
      setError(null);
      load();
    },
  };
  const shown = day ?? NOT_READ;
  const { tills, blockers } = shown;
  const isSingle = tills.length === 1;
  const entryOf = ({ accountId }: ShownTill): Entry =>
    entries[accountId] ?? EMPTY;
  const change = ({ accountId }: ShownTill, part: Partial<Entry>): void => {
    setEntries((current) => ({
      ...current,
      [accountId]: { ...(current[accountId] ?? EMPTY), ...part },
    }));
  };
  /** The day as it is now, on screen too; what was counted for a day closed elsewhere is dropped. */
  const readAgain = async (): Promise<ShownDay> => {
    const fresh = await readDay(port, t);
    const gone = replaced(shown, fresh);
    setDay(fresh);
    if (gone.length > 0)
      setEntries((current) =>
        Object.fromEntries(
          Object.entries(current).filter(([id]) => !gone.includes(id))
        )
      );
    return fresh;
  };
  /** What the user has left undone, in the order of the screen. */
  const missing = async (): Promise<string | null> => {
    const uncounted = tills.find((till) => entryOf(till).total === null);
    if (uncounted !== undefined) return wordsOf(t, uncounted).countMissing;
    for (const { validate } of extraSteps) {
      const problem = (await validate?.()) ?? null;
      if (problem !== null) return problem;
    }
    return tills.some((till) => lacksNote(till, entryOf(till)))
      ? t.noteMissing
      : null;
  };

  /** Nothing is written unless the figures the user counted against are still the till's. */
  const validate = async (): Promise<string | null> => {
    if (isClosed.current) return null;
    setIsChecked(true);
    const problem = await missing();
    if (problem !== null) return problem;
    const isMoved = (fresh: ShownDay): boolean =>
      replaced(shown, fresh).length > 0 ||
      figuresOf(fresh) !== figuresOf(shown);
    let fresh = await readAgain();
    const [blocker] = fresh.blockers;
    if (blocker !== undefined) return blocker.text;
    if (isMoved(fresh)) return t.changed;
    const closed = fresh.tills.filter(({ summary }) => summary === null);
    if (closed.length > 0) {
      await port.open(closed.map(({ accountId }) => accountId));
      fresh = await readAgain();
      if (isMoved(fresh)) return t.changed;
      if (fresh.tills.some(({ summary }) => summary === null))
        return t.notOpened;
    }
    checked.current = fresh.tills;
    return null;
  };

  /** The service's question for the wizard to ask, about the count of the till it names. */
  const questionOf = (cause: unknown, yes: Yes): Error | null => {
    if (!isServiceError(cause)) return null;
    const { accept, accountId } = cause.details;
    if (typeof accept !== "string" || yes.accept?.includes(accept) === true)
      return null;
    const about = [
      accountId,
      ...checked.current.map((till) => till.accountId),
    ].find((id) => typeof id === "string");
    return new ServiceError(cause.message, cause.code, {
      details: { ...cause.details, field: countName(about as string) },
      cause,
    });
  };

  const finish = async (yes: Yes): Promise<void> => {
    if (isClosed.current) return;
    const counts = checked.current.map((till): CashCloseCount => {
      const entry = entryOf(till);
      const breakdown = breakdownOf(entry.pieces, till.account.currency);
      return {
        sessionId: (till.summary as SessionSummary).session.id,
        counted: asKurus(entry.total as number),
        ...(breakdown.length === 0 ? {} : { breakdown }),
        expected: till.expected,
        comparisons: comparisonsOf(till, entry),
        // A reason typed before the count was put right explains nothing.
        note: isExplained(till, entry) ? entry.note.trim() || null : null,
        handoverAccountId: entry.handoverAccountId,
      };
    });
    try {
      await (yes.accept === undefined
        ? port.close(counts)
        : port.close(counts, yes));
    } catch (cause) {
      const question = questionOf(cause, yes);
      if (question !== null) throw question;
      const refusal = messageOf(cause, failed);
      // Money may have moved since the day was read: the figures shown are the ones refused.
      await readAgain().catch(() => undefined);
      // The wizard says it, in a notice when it is gone with its page.
      throw new Error(refusal, { cause });
    }
    isClosed.current = true;
    const { print } = port;
    toast.success(
      t.closed,
      print === undefined
        ? undefined
        : {
            duration: PRINT_OFFER_MS,
            action: {
              label: t.print,
              onClick: () => {
                print(counts.map((count) => count.sessionId));
              },
            },
          }
    );
    if (isOnScreen.current) onDone();
  };

  const part = (till: ShownTill) => ({
    till,
    entry: entryOf(till),
    isSingle,
    isMissing: isChecked,
    onChange: (typed: Partial<Entry>) => {
      change(till, typed);
    },
  });
  const screen: WizardStep = {
    id: "day",
    label: t.title,
    validate,
    render: () => (
      <div className="hd-treasury-step">
        <Blockers blockers={blockers} />
        {tills.map((till) => (
          <TillCount key={till.accountId} {...part(till)} timeZone={timeZone} />
        ))}
        {extraSteps.map(({ id, label, description, render }) => (
          <section key={id} aria-label={label} className="hd-treasury-till">
            <h3>{label}</h3>
            {description !== undefined && <p>{description}</p>}
            {render()}
          </section>
        ))}
        {tills.some((till) => hasFinish(till, entryOf(till))) && (
          <FormGrid>
            {tills.map((till) => (
              <TillFinish key={till.accountId} {...part(till)} />
            ))}
          </FormGrid>
        )}
      </div>
    ),
  };

  return (
    <Wizard
      title={t.title}
      finishLabel={t.close}
      steps={[screen]}
      isLoading={read.isLoading}
      error={read.error}
      onRetry={read.reload}
      reads={[read]}
      isDirty={Object.keys(entries).length > 0}
      onCancel={onDone}
      hasQuestions
      onFinish={finish}
      testId="cash-close"
    />
  );
};

export { CashCloseWizard };
export type {
  CashCloseBlocker,
  CashCloseCount,
  CashCloseDay,
  CashClosePort,
  CashCloseTill,
  CashCloseWizardProps,
};
