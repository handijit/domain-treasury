import {
  formatDateTime,
  formatKurus,
  formatMoney,
  parseKurus,
} from "@handijitcom/app-kit";
import { Page, WriteButton } from "@handijitcom/app-kit/react";
import { asKurus } from "@handijitcom/decimal";
import type { Kurus } from "@handijitcom/decimal";
import type {
  Account,
  CashSession,
  ClosingComparison,
  DenominationCount,
  TreasuryAccountId,
  SessionId,
  SessionSummary,
} from "@handijitcom/domain-treasury";
import { countTotal, denominationsOf } from "@handijitcom/domain-treasury";
import { Alert, Button, Stat, UIVariant } from "@handijitcom/ui";
import { useState } from "react";
import type { ReactElement } from "react";

import { Choice, FormError, NoteInput, TextInput, useSubmit } from "./fields";
import { useTreasury } from "./provider";
import { useLoad } from "./use-load";

/** A line the host wants compared at closing, with what the program expects. */
type ComparisonLine = { label: string; expected: Kurus };

type CashCountScreenProps = {
  /** The register shown first; default the first cash register. */
  accountId?: TreasuryAccountId | null;
  /** The lines to compare at closing (card total, a device's Z report), from the host. */
  loadComparisons?: (session: CashSession) => Promise<ComparisonLine[]>;
  /** Prints a shift's closing report (the host renders `sessionPrintData` with doc-template). */
  onPrintClosing?: (sessionId: SessionId) => void;
};

/** Opening and closing a cash register's shift: the count, the difference and its reason. */
const CashCountScreen = ({
  accountId = null,
  loadComparisons,
  onPrintClosing,
}: CashCountScreenProps): ReactElement => {
  const { client, texts } = useTreasury();
  const t = texts.screens.cashCount;
  const accounts = useLoad<Account[]>(
    () => client.listAccounts({ kind: "cash" }),
    "cash-accounts"
  );
  const [chosen, setChosen] = useState<TreasuryAccountId | null>(accountId);
  const [closed, setClosed] = useState<CashSession | null>(null);
  const list = accounts.data ?? [];
  const account = list.find((item) => item.id === chosen) ?? list[0] ?? null;
  const session = useLoad<CashSession | null>(
    () =>
      account === null
        ? Promise.resolve(null)
        : client.currentSession(account.id),
    `session:${String(account?.id ?? "")}`
  );
  return (
    <Page
      title={t.title}
      subtitle={t.subtitle}
      layout="scroll"
      testId="treasury-cash-count"
    >
      <div className="hd-treasury-form">
        {accounts.data !== null && list.length === 0 && (
          <Alert tone="info">{t.noCashAccount}</Alert>
        )}
        {list.length > 1 && (
          <Choice
            label={t.account}
            options={list.map((item) => ({
              value: item.id,
              label: item.name,
            }))}
            value={(account as Account).id}
            onChange={(value) => {
              setChosen(value as TreasuryAccountId);
              setClosed(null);
            }}
          />
        )}
        {closed !== null && (
          <Alert
            tone="success"
            action={
              onPrintClosing === undefined ? undefined : (
                <Button
                  variant={UIVariant.SECONDARY}
                  onClick={() => {
                    onPrintClosing(closed.id);
                  }}
                >
                  {t.print}
                </Button>
              )
            }
          >
            {t.closed} {t.difference}:{" "}
            {formatMoney(
              closed.difference as Kurus,
              (account as Account).currency
            )}
          </Alert>
        )}
        {account !== null && session.data === null && !session.isLoading && (
          <OpenSession
            account={account}
            onOpened={() => {
              setClosed(null);
            }}
          />
        )}
        {account !== null && session.data !== null && (
          <CloseSession
            key={session.data.id}
            account={account}
            session={session.data}
            loadComparisons={loadComparisons}
            onClosed={setClosed}
          />
        )}
      </div>
    </Page>
  );
};

/** The opening count of a new shift. */
const OpenSession = ({
  account,
  onOpened,
}: {
  account: Account;
  onOpened: () => void;
}): ReactElement => {
  const { client, texts, changed, today } = useTreasury();
  const t = texts.screens.cashCount;
  const submit = useSubmit();
  const [count, setCount] = useState(() =>
    formatKurus(account.balance, account.currency)
  );
  return (
    <section className="hd-treasury-panel" aria-label={t.openTitle}>
      <p className="hd-treasury-muted">{t.noSession}</p>
      <FormError message={submit.error} />
      <div className="hd-treasury-form__row">
        <TextInput
          label={t.openingCount}
          value={count}
          onChange={setCount}
          error={submit.fields.openingCount}
          isNumeric
          suffix={account.currency}
          testId="opening-count"
        />
      </div>
      <WriteButton
        variant={UIVariant.PRIMARY}
        isLoading={submit.isSaving}
        onClick={() => {
          const openingCount = parseKurus(count, account.currency);
          if (openingCount === null || openingCount < 0) {
            submit.refuse({ openingCount: texts.validation.invalidCount });
            return;
          }
          void submit
            .run(() =>
              client.openSession({
                accountId: account.id,
                date: today(),
                openingCount,
              })
            )
            .then((opened) => {
              if (opened === undefined) return;
              changed();
              onOpened();
            });
        }}
      >
        {t.open}
      </WriteButton>
    </section>
  );
};

/** The closing count of an open shift: by denomination, against what is expected. */
const CloseSession = ({
  account,
  session,
  loadComparisons,
  onClosed,
}: {
  account: Account;
  session: CashSession;
  loadComparisons: CashCountScreenProps["loadComparisons"];
  onClosed: (session: CashSession) => void;
}): ReactElement => {
  const { client, texts, changed, today, timeZone, kindLabel } = useTreasury();
  const t = texts.screens.cashCount;
  const submit = useSubmit();
  const summary = useLoad<SessionSummary>(
    () => client.sessionSummary(session.id),
    `summary:${String(session.id)}`
  );
  const lines = useLoad<ComparisonLine[]>(
    () => loadComparisons?.(session) ?? Promise.resolve([]),
    `comparisons:${String(session.id)}`
  );
  const comparisonLines = lines.data ?? [];
  // A vehicle's or a crew's till is handed over at its close (E3): to the office's till or a
  // bank account of its currency, with the difference line written before the handover.
  const accounts = useLoad<Account[]>(
    () => client.listAccounts({}),
    "accounts"
  );
  const handoverOptions = (accounts.data ?? [])
    .filter(
      (item) =>
        item.id !== account.id &&
        item.currency === account.currency &&
        (item.kind === "cash" || item.kind === "bank")
    )
    .map((item) => ({ value: item.id, label: item.name }));
  const [handoverId, setHandoverId] = useState<TreasuryAccountId | null>(null);
  const denominations = denominationsOf(account.currency);
  const [counts, setCounts] = useState<Record<number, string>>({});
  const [total, setTotal] = useState("");
  const [reported, setReported] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");
  const breakdown: DenominationCount[] = denominations.map((value) => ({
    value: asKurus(value),
    count: Number((counts[value] ?? "").trim() === "" ? 0 : counts[value]),
  }));
  const isBroken = breakdown.some(
    (line) => !Number.isSafeInteger(line.count) || line.count < 0
  );
  const counted =
    denominations.length > 0
      ? isBroken
        ? null
        : countTotal(breakdown)
      : parseKurus(total, account.currency);
  const expected = summary.data?.expected ?? null;
  const difference =
    counted === null || expected === null ? null : asKurus(counted - expected);
  const money = (amount: Kurus): string =>
    formatMoney(amount, account.currency);

  const close = async (): Promise<void> => {
    if (counted === null) {
      submit.refuse(
        denominations.length > 0
          ? { breakdown: texts.validation.invalidCount }
          : { counted: texts.validation.invalidCount }
      );
      return;
    }
    const comparisons: ClosingComparison[] = comparisonLines.map((line) => ({
      label: line.label,
      expected: line.expected,
      reported:
        parseKurus(reported[line.label] ?? "", account.currency) ?? asKurus(0),
    }));
    const result = await submit.run(() =>
      client.closeSession({
        sessionId: session.id,
        date: today(),
        ...(denominations.length > 0 ? { breakdown } : { counted }),
        comparisons,
        note,
        ...(handoverId === null ? {} : { handover: { accountId: handoverId } }),
      })
    );
    if (result === undefined) return;
    changed();
    onClosed(result);
  };

  return (
    <section className="hd-treasury-panel" aria-label={t.title}>
      <div className="hd-treasury-stats">
        <Stat
          variant="inline"
          size="sm"
          label={t.openedAt}
          value={formatDateTime(session.openedAt, { timeZone })}
        />
        <Stat
          variant="inline"
          size="sm"
          label={t.openingCount}
          value={money(session.openingCount)}
        />
        <Stat
          variant="inline"
          size="sm"
          label={t.expected}
          value={expected === null ? "–" : money(expected)}
        />
        <Stat
          variant="inline"
          size="sm"
          label={t.counted}
          value={counted === null ? "–" : money(counted)}
        />
        <Stat
          variant="inline"
          size="sm"
          label={
            difference === null || difference === 0
              ? t.difference
              : difference > 0
                ? t.surplus
                : t.shortage
          }
          value={difference === null ? "–" : money(difference)}
          testId="cash-difference"
        />
      </div>
      {summary.data !== null && summary.data.byKind.length > 0 && (
        <table className="hd-treasury-table">
          <caption>{t.byKind}</caption>
          <thead>
            <tr>
              <th scope="col">{texts.screens.statement.kind}</th>
              <th scope="col">{t.in}</th>
              <th scope="col">{t.out}</th>
            </tr>
          </thead>
          <tbody>
            {summary.data.byKind.map((row) => (
              <tr key={row.kind}>
                <td>{kindLabel(row.kind)}</td>
                <td className="hd-treasury-numeric">{money(row.in)}</td>
                <td className="hd-treasury-numeric">{money(row.out)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <FormError message={submit.error} />
      {denominations.length > 0 ? (
        <div
          className="hd-treasury-count"
          role="group"
          aria-label={t.denomination}
        >
          {denominations.map((value) => (
            <TextInput
              key={value}
              label={money(asKurus(value))}
              value={counts[value] ?? ""}
              isNumeric
              onChange={(text) => {
                setCounts((current) => ({ ...current, [value]: text }));
              }}
              testId={`count-${String(value)}`}
            />
          ))}
        </div>
      ) : (
        <TextInput
          label={t.total}
          value={total}
          onChange={setTotal}
          error={submit.fields.counted}
          isNumeric
          suffix={account.currency}
          testId="count-total"
        />
      )}
      {submit.fields.breakdown !== undefined && (
        <p role="alert">{submit.fields.breakdown}</p>
      )}
      {comparisonLines.length > 0 && (
        <div
          className="hd-treasury-form__row"
          role="group"
          aria-label={t.comparisons}
        >
          {comparisonLines.map((line) => (
            <TextInput
              key={line.label}
              label={line.label}
              hint={`${t.comparisonExpected}: ${money(line.expected)}`}
              value={reported[line.label] ?? ""}
              isNumeric
              onChange={(text) => {
                setReported((current) => ({ ...current, [line.label]: text }));
              }}
            />
          ))}
        </div>
      )}
      <NoteInput
        label={t.note}
        value={note}
        onChange={setNote}
        error={submit.fields.note}
      />
      {handoverOptions.length > 0 && (
        <Choice
          label={t.handoverAccount}
          options={handoverOptions}
          value={handoverId}
          placeholder={t.noHandover}
          onChange={(value) => {
            setHandoverId(value as TreasuryAccountId);
          }}
          error={submit.fields["handover.amount"]}
        />
      )}
      <WriteButton
        variant={UIVariant.PRIMARY}
        isLoading={submit.isSaving}
        onClick={() => {
          void close();
        }}
      >
        {t.close}
      </WriteButton>
    </section>
  );
};

export { CashCountScreen };
export type { CashCountScreenProps, ComparisonLine };
