import {
  fillText,
  formatDateTime,
  formatMoney,
  messageOf,
} from "@handijitcom/app-kit";
import { Wizard } from "@handijitcom/app-kit/react";
import type { WizardStep } from "@handijitcom/app-kit/react";
import { asKurus, sum } from "@handijitcom/decimal";
import type { Kurus } from "@handijitcom/decimal";
import type {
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

/** A till to close, as the program gives it. */
type CashCloseTill = {
  /** The till's account. */
  accountId: string;
  /** What its step counts, when the account's name does not say it ("Nakit (TL)"). */
  label?: string;
  /** Its open day (`sessionSummary`); null when it is closed: the wizard opens it first. */
  summary: SessionSummary | null;
  /** How it is counted; a currency without known notes is always one total. Default `total`. */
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
  /** The notes and coins, when the till is counted by them. */
  breakdown?: DenominationCount[];
  /** The figures typed in; one left blank is not compared. */
  comparisons: ClosingComparison[];
  note: string | null;
  /** The account the cash is handed over to, or null. */
  handoverAccountId: string | null;
};

/** What the wizard asks of the program. */
type CashClosePort = {
  read: () => Promise<CashCloseDay>;
  /** Opens the days of these tills at what they hold (`openSession` without a count). */
  open: (accountIds: string[]) => Promise<unknown>;
  /** Closes every till in one transaction (`closeSessions`). */
  close: (counts: CashCloseCount[]) => Promise<unknown>;
  /** Prints the closed days' reports; left out, printing is not offered. */
  print?: (sessionIds: SessionId[]) => unknown;
};

type CashCloseWizardProps = {
  port: CashClosePort;
  /** Closed or given up; not called for a close that ends after the user left the page. */
  onDone: () => void;
  /** The program's own steps between the counts and the finish (gold counted by kind). */
  extraSteps?: readonly WizardStep[];
  /** The company's time zone, where the opening is shown. Default `Europe/Istanbul`. */
  timeZone?: string;
};

type OpenTill = CashCloseTill & { summary: SessionSummary };

/** The day with every till open, ready to be counted. */
type OpenDay = {
  tills: readonly OpenTill[];
  blockers: readonly CashCloseBlocker[];
};

type Words = TreasuryTexts["screens"]["cashClose"];

const NOT_READ: OpenDay = { tills: [], blockers: [] };

/** What the user has entered for a till. */
type Entry = {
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

const denominationsFor = (till: OpenTill): readonly number[] =>
  till.count === "denominations"
    ? denominationsOf(till.summary.account.currency)
    : [];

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

const breakdownOf = (till: OpenTill, entry: Entry): DenominationCount[] =>
  denominationsFor(till).flatMap((value) => {
    const count = entry.pieces[value] ?? null;
    return count === null ? [] : [{ value: asKurus(value), count }];
  });

/** What was counted; null until something was entered (an empty till is counted as 0). */
const countedOf = (till: OpenTill, entry: Entry): Kurus | null => {
  if (denominationsFor(till).length === 0)
    return entry.total === null ? null : asKurus(entry.total);
  const breakdown = breakdownOf(till, entry);
  return breakdown.length === 0 ? null : countTotal(breakdown);
};

/** The difference of a counted till; asked only on the last step, after every count has passed. */
const differenceOf = (till: OpenTill, entry: Entry): Kurus =>
  countDifference(till.summary.expected, countedOf(till, entry) as Kurus);

/** Only the comparisons a figure was typed in for. */
const comparisonsOf = (till: OpenTill, entry: Entry): ClosingComparison[] =>
  (till.comparisons ?? []).flatMap(({ label, expected }) => {
    const reported = entry.reported[label] ?? null;
    return reported === null
      ? []
      : [{ label, expected, reported: asKurus(reported) }];
  });

/** Reads the day; a till whose day was never opened is opened first, at what it holds. */
const readOpen = async (
  port: CashClosePort,
  words: Words
): Promise<OpenDay> => {
  let day = await port.read();
  const closed = day.tills.filter((till) => till.summary === null);
  if (closed.length > 0) {
    await port.open(closed.map((till) => till.accountId));
    day = await port.read();
  }
  if (day.tills.length === 0) throw new Error(words.noTill);
  if (day.tills.some((till) => till.summary === null))
    throw new Error(words.notOpened);
  return {
    tills: day.tills as readonly OpenTill[],
    blockers: day.blockers ?? [],
  };
};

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

/** One till's step: the day's money at the left, the count and the comparisons at the right. */
const TillCount = ({
  till,
  entry,
  isMissing,
  isNamed,
  timeZone,
  onChange,
}: {
  till: OpenTill;
  /** The step does not carry the account's name: the day's money says it. */
  isNamed: boolean;
  entry: Entry;
  isMissing: boolean;
  timeZone: string | undefined;
  onChange: (part: Partial<Entry>) => void;
}): ReactElement => {
  const texts = useTreasuryTexts();
  const t = texts.screens.cashClose;
  const {
    account,
    session,
    totalIn,
    totalOut,
    expected,
    byKind,
    removedBefore,
  } = till.summary;
  const { currency } = account;
  const minorDigits = minorUnitOf(currency);
  const unit = currencyLabelOf(currency);
  const money = (amount: Kurus): string => formatMoney(amount, currency);
  const denominations = denominationsFor(till);
  const sales = till.sales ?? [];
  const expenses = byKind.find((row) => row.kind === "expense");
  const spent = expenses === undefined ? 0 : expenses.out - expenses.in;
  const openedAt = formatDateTime(
    session.openedAt,
    timeZone === undefined ? {} : { timeZone }
  );
  const counted = countedOf(till, entry);
  return (
    <FormGrid>
      <FormGridItem span={6}>
        <div className="hd-treasury-step">
          <TotalsList
            items={[
              // A till called just "Kasa" would read "Kasa: Kasa".
              ...(isNamed && account.name !== t.till
                ? [{ term: t.till, description: account.name }]
                : []),
              {
                term: t.opening,
                description: `${money(session.openingCount)} · ${openedAt}`,
              },
              { term: t.in, description: money(totalIn) },
              { term: t.out, description: money(totalOut) },
              // Part of what went out, named because it is what a count is checked against.
              ...(spent === 0
                ? []
                : [{ term: t.expenses, description: money(asKurus(spent)) }]),
              // In the till when the day began, and no longer the program's: it is not expected.
              ...(removedBefore === undefined
                ? []
                : [
                    {
                      term: t.removed,
                      description: money(removedBefore),
                    },
                  ]),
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
      </FormGridItem>
      <FormGridItem span={6}>
        {denominations.length === 0 ? (
          <Field
            label={`${t.counted} (${unit})`}
            error={isMissing ? t.countMissing : undefined}
            isRequired
            requiredLabel={texts.screens.common.required}
          >
            {(props) => (
              <MoneyInput
                {...props}
                value={entry.total}
                minorDigits={minorDigits}
                onChange={(total) => {
                  onChange({ total });
                }}
              />
            )}
          </Field>
        ) : (
          <div
            role="group"
            aria-label={t.denominations}
            className="hd-treasury-detail"
          >
            <h3>{t.denominations}</h3>
            <div className="hd-treasury-count">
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
                      aria-invalid={isMissing || undefined}
                      onChange={(count) => {
                        onChange({
                          pieces: { ...entry.pieces, [value]: count },
                        });
                      }}
                    />
                  )}
                </Field>
              ))}
            </div>
            <ReadOnlyValue
              label={t.counted}
              value={counted === null ? "" : money(counted)}
            />
          </div>
        )}
      </FormGridItem>
      {(till.comparisons ?? []).map(({ label, expected: programs }) => (
        <FormGridItem key={label} span={6}>
          <Field
            label={`${label} (${unit})`}
            hint={fillText(t.comparisonHint, { amount: money(programs) })}
          >
            {(props) => (
              <MoneyInput
                {...props}
                value={entry.reported[label] ?? null}
                minorDigits={minorDigits}
                onChange={(reported) => {
                  onChange({
                    reported: { ...entry.reported, [label]: reported },
                  });
                }}
              />
            )}
          </Field>
        </FormGridItem>
      ))}
    </FormGrid>
  );
};

/**
 * The day end (gün sonu): what is in the way, each till's money in and out and its count, then
 * the differences with their reasons, and the close. A till counted by notes and coins or as one
 * total, in any currency (gold by the gram); a till whose day was never opened is opened first at
 * what it holds. Everything goes through `port`; the closed days' reports can be printed from the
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
  const [day, setDay] = useState<OpenDay | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [entries, setEntries] = useState<Readonly<Record<string, Entry>>>({});
  const [isChecked, setIsChecked] = useState(false);
  // Whoever left while the close was being written stays where they went.
  const isOnScreen = useRef(false);
  useEffect(() => {
    isOnScreen.current = true;
    return () => {
      isOnScreen.current = false;
    };
  }, []);

  const load = useCallback(() => {
    readOpen(port, t).then(setDay, (cause: unknown) => {
      setError(messageOf(cause, failed));
    });
  }, [port, t, failed]);
  // The day is read once; a program that gives a new port object every render is not read again.
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  /** The day as it is now, on screen too. */
  const readAgain = async (): Promise<OpenDay> => {
    const fresh = await readOpen(port, t);
    setDay(fresh);
    return fresh;
  };

  const { tills, blockers } = day ?? NOT_READ;
  const isSingle = tills.length === 1;
  const entryOf = (till: OpenTill): Entry => entries[till.accountId] ?? EMPTY;
  const change = (till: OpenTill, part: Partial<Entry>): void => {
    setIsChecked(false);
    setEntries((current) => ({
      ...current,
      [till.accountId]: { ...(current[till.accountId] ?? EMPTY), ...part },
    }));
  };
  const needsNote = (till: OpenTill): boolean =>
    differenceOf(till, entryOf(till)) !== 0;

  const countStep = (till: OpenTill, index: number): WizardStep => ({
    id: `count-${till.accountId}`,
    label: till.label ?? (isSingle ? t.count : till.summary.account.name),
    validate: async () => {
      // What stood in the way may be done by now: asked again before the first count passes.
      if (index === 0 && blockers.length > 0) {
        const [blocker] = (await readAgain()).blockers;
        if (blocker !== undefined) return blocker.text;
      }
      if (countedOf(till, entryOf(till)) !== null) return null;
      setIsChecked(true);
      return t.countMissing;
    },
    render: () => (
      <div className="hd-treasury-step">
        {index === 0 && <Blockers blockers={blockers} />}
        <TillCount
          till={till}
          entry={entryOf(till)}
          isMissing={isChecked}
          isNamed={isSingle || till.label !== undefined}
          timeZone={timeZone}
          onChange={(part) => {
            change(till, part);
          }}
        />
      </div>
    ),
  });

  const finishStep: WizardStep = {
    id: "finish",
    label: t.finish,
    validate: () => {
      const isMissing = tills.some(
        (till) => needsNote(till) && entryOf(till).note.trim() === ""
      );
      setIsChecked(isMissing);
      return isMissing ? t.noteMissing : null;
    },
    render: () =>
      tills.map((till) => {
        const entry = entryOf(till);
        const { account } = till.summary;
        const inWords = (difference: Kurus): string =>
          formatCashDifference(difference, {
            currency: account.currency,
            texts: t,
          });
        const suffix = isSingle ? "" : ` · ${account.name}`;
        const handoverTo = till.handoverTo ?? [];
        return (
          <FormGrid key={till.accountId}>
            <FormGridItem span={6}>
              <ReadOnlyValue
                label={`${t.difference}${suffix}`}
                value={inWords(differenceOf(till, entry))}
                testId={`difference-${till.accountId}`}
              />
            </FormGridItem>
            {comparisonsOf(till, entry).map(({ label, expected, reported }) => (
              <FormGridItem key={label} span={6}>
                <ReadOnlyValue
                  label={fillText(t.comparisonDifference, { label })}
                  value={inWords(countDifference(expected, reported))}
                />
              </FormGridItem>
            ))}
            <FormGridItem span={12}>
              <TextInput
                label={`${t.note}${suffix}`}
                value={entry.note}
                isRequired={needsNote(till)}
                error={
                  isChecked && needsNote(till) && entry.note.trim() === ""
                    ? t.noteMissing
                    : undefined
                }
                onChange={(note) => {
                  change(till, { note });
                }}
              />
            </FormGridItem>
            {handoverTo.length > 0 && (
              <FormGridItem span={6}>
                <Choice
                  label={`${t.handoverAccount}${suffix}`}
                  options={[
                    { value: "", label: t.keepInTill },
                    ...handoverTo.map(({ id, name }) => ({
                      value: id,
                      label: name,
                    })),
                  ]}
                  value={entry.handoverAccountId ?? ""}
                  onChange={(id) => {
                    change(till, { handoverAccountId: id || null });
                  }}
                />
              </FormGridItem>
            )}
          </FormGrid>
        );
      }),
  };

  const finish = async (): Promise<void> => {
    const counts = tills.map((till): CashCloseCount => {
      const entry = entryOf(till);
      const breakdown = breakdownOf(till, entry);
      return {
        sessionId: till.summary.session.id,
        // Every count step has passed.
        counted: countedOf(till, entry) as Kurus,
        ...(breakdown.length === 0 ? {} : { breakdown }),
        comparisons: comparisonsOf(till, entry),
        note: entry.note.trim() || null,
        handoverAccountId: entry.handoverAccountId,
      };
    });
    try {
      await port.close(counts);
    } catch (cause) {
      const refusal = messageOf(cause, failed);
      // The wizard that would say it is gone with its page.
      if (!isOnScreen.current) toast.error(refusal);
      // Money may have moved since the day was read: the figures shown are the ones refused.
      await readAgain().catch(() => undefined);
      throw new Error(refusal, { cause });
    }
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

  return (
    <Wizard
      title={t.title}
      finishLabel={t.close}
      steps={[...tills.map(countStep), ...extraSteps, finishStep]}
      isLoading={day === null && error === null}
      error={error}
      onRetry={() => {
        setError(null);
        load();
      }}
      isDirty={Object.keys(entries).length > 0}
      onCancel={onDone}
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
