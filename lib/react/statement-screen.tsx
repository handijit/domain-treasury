import { formatDay, formatMoney } from "@handijitcom/app-kit";
import type { Column } from "@handijitcom/app-kit/react";
import { Page, VirtualTable, WriteButton } from "@handijitcom/app-kit/react";
import { asKurus } from "@handijitcom/decimal";
import type { Kurus } from "@handijitcom/decimal";
import type {
  TreasuryAccountId,
  MovementId,
  Statement,
  StatementRow,
} from "@handijitcom/domain-treasury";

import {
  Button,
  DateRange,
  Input,
  Modal,
  Stat,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import { useState } from "react";
import type { ReactElement } from "react";

import { DateInput, FormError, NoteInput, useSubmit } from "./fields";
import { useTreasury } from "./provider";
import { useLoad } from "./use-load";

type StatementScreenProps = {
  accountId: TreasuryAccountId;
  /** Prints a numbered movement's receipt (the host renders `receiptPrintData` with doc-template). */
  onPrintReceipt?: (movementId: MovementId) => void;
};

const PAGE = 500;

/** An account's statement: the balance brought forward, every line with the running balance. */
const StatementScreen = ({
  accountId,
  onPrintReceipt,
}: StatementScreenProps): ReactElement => {
  const { client, texts, changed, today, kindLabel } = useTreasury();
  const t = texts.screens.statement;
  const [range, setRange] = useState({
    start: `${today().slice(0, 7)}-01`,
    end: today(),
  });
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [reversing, setReversing] = useState<StatementRow | null>(null);
  const statement = useLoad<Statement>(
    () =>
      client.statement({
        accountId,
        from: range.start === "" ? null : range.start,
        to: range.end === "" ? null : range.end,
        search,
        limit,
      }),
    JSON.stringify([accountId, range, search, limit])
  );
  const data = statement.data;
  const currency = data?.account.currency ?? "TRY";
  const money = (amount: Kurus): string => formatMoney(amount, currency);
  const columns: Column<StatementRow>[] = [
    {
      key: "date",
      label: t.date,
      width: "100px",
      render: (row) => formatDay(row.date),
    },
    {
      key: "number",
      label: t.number,
      width: "140px",
      drop: 2,
      render: (row) => row.number ?? "",
    },
    {
      key: "kind",
      label: t.kind,
      width: "140px",
      render: (row) => kindLabel(row.kind),
    },
    {
      key: "description",
      label: t.description,
      width: "minmax(180px, 2fr)",
      render: (row) => (
        <span
          className={
            row.reversedBy !== null || row.reversalOf !== null
              ? "hd-treasury-muted"
              : undefined
          }
        >
          {[row.partyName, row.description]
            .filter((part) => part !== null)
            .join(" · ")}
          {row.reversedBy !== null && ` (${t.reversed})`}
        </span>
      ),
    },
    {
      key: "in",
      label: t.in,
      width: "130px",
      align: "end",
      render: (row) => (row.amount > 0 ? money(row.amount) : ""),
    },
    {
      key: "out",
      label: t.out,
      width: "130px",
      align: "end",
      render: (row) => (row.amount < 0 ? money(asKurus(-row.amount)) : ""),
    },
    {
      key: "balance",
      label: t.balance,
      width: "140px",
      align: "end",
      render: (row) => money(row.balance),
    },
    {
      key: "actions",
      label: t.actions,
      width: "170px",
      render: (row) => (
        <span className="hd-treasury-actions">
          {row.number !== null && onPrintReceipt !== undefined && (
            <Button
              type="button"
              size={UISize.XSMALL}
              variant={UIVariant.GHOST}
              onClick={() => {
                onPrintReceipt(row.id);
              }}
            >
              {t.print}
            </Button>
          )}
          {row.reversedBy === null && row.reversalOf === null && (
            <WriteButton
              type="button"
              size={UISize.XSMALL}
              variant={UIVariant.GHOST}
              onClick={() => {
                setReversing(row);
              }}
            >
              {t.reverse}
            </WriteButton>
          )}
        </span>
      ),
    },
  ];
  return (
    <Page
      title={data === null ? t.title : `${t.title} · ${data.account.name}`}
      testId="treasury-statement"
      toolbar={
        <div className="hd-treasury-toolbar">
          <DateRange
            value={range}
            onChange={(next) => {
              setRange(next);
              setLimit(PAGE);
            }}
            startLabel={t.from}
            endLabel={t.to}
            size="sm"
          />
          <Input
            size="sm"
            value={search}
            placeholder={t.search}
            aria-label={t.search}
            onChange={(event) => {
              setSearch(event.target.value);
              setLimit(PAGE);
            }}
          />
        </div>
      }
    >
      {data !== null && (
        <div className="hd-treasury-stats">
          <Stat
            variant="inline"
            size="sm"
            label={t.opening}
            value={money(data.opening)}
          />
          <Stat
            variant="inline"
            size="sm"
            label={t.totalIn}
            value={money(data.totalIn)}
          />
          <Stat
            variant="inline"
            size="sm"
            label={t.totalOut}
            value={money(data.totalOut)}
          />
          <Stat
            variant="inline"
            size="sm"
            label={t.closing}
            value={money(data.closing)}
          />
        </div>
      )}
      <VirtualTable<StatementRow>
        label={t.tableLabel}
        columns={columns}
        rows={data?.rows ?? []}
        rowKey={(row) => row.id}
        total={data?.total}
        isLoading={statement.isLoading && data === null}
        error={statement.error}
        onRetry={statement.reload}
        onEndReached={() => {
          setLimit((current) => current + PAGE);
        }}
        rowTone={(row) =>
          row.reversedBy !== null || row.reversalOf !== null ? "muted" : null
        }
        empty={{ title: t.emptyTitle, description: t.emptyDescription }}
        testId="treasury-statement-table"
      />
      {reversing !== null && (
        <ReverseDialog
          row={reversing}
          onClose={() => {
            setReversing(null);
          }}
          onDone={() => {
            setReversing(null);
            changed();
          }}
        />
      )}
    </Page>
  );
};

/** Asks for the day and the reason of a reversal, then writes it. */
const ReverseDialog = ({
  row,
  onClose,
  onDone,
}: {
  row: StatementRow;
  onClose: () => void;
  onDone: () => void;
}): ReactElement => {
  const { client, texts, today } = useTreasury();
  const t = texts.screens.statement;
  const submit = useSubmit();
  const [date, setDate] = useState(today);
  const [reason, setReason] = useState("");
  return (
    <Modal
      isOpen
      closeLabel={texts.screens.common.close}
      onClose={onClose}
      title={t.reverseTitle}
      tone="warning"
      description={`${formatDay(row.date)} · ${texts.movementKinds[row.kind] ?? row.kind} · ${formatMoney(row.amount, row.currency)}`}
      footer={
        <>
          <Button type="button" variant={UIVariant.SECONDARY} onClick={onClose}>
            {t.cancel}
          </Button>
          <Button
            type="button"
            variant={UIVariant.DANGER}
            isLoading={submit.isSaving}
            onClick={() => {
              void submit
                .run(() => client.reverseMovement(row.id, { date, reason }))
                .then((result) => {
                  if (result !== undefined) onDone();
                });
            }}
          >
            {t.reverseConfirm}
          </Button>
        </>
      }
    >
      <div className="hd-treasury-form">
        <FormError message={submit.error} />
        <DateInput
          label={t.date}
          value={date}
          onChange={setDate}
          error={submit.fields.date}
        />
        <NoteInput
          label={t.reverseReason}
          value={reason}
          onChange={setReason}
        />
      </div>
    </Modal>
  );
};

export { StatementScreen };
export type { StatementScreenProps };
