import {
  daysUntil,
  fillText,
  formatDay,
  formatMoney,
} from "@handijitcom/app-kit";
import type { Column, RowKey } from "@handijitcom/app-kit/react";
import { Page, VirtualTable, WriteButton } from "@handijitcom/app-kit/react";
import type {
  Batch,
  Cheque,
  ChequeDetail,
  ChequeDirection,
  ChequeId,
  ChequePage,
  ChequeStatus,
} from "@handijitcom/domain-treasury";
import {
  CHEQUE_DIRECTIONS,
  CHEQUE_STATUSES,
  OPEN_RECEIVED,
} from "@handijitcom/domain-treasury";
import {
  Badge,
  Input,
  Modal,
  SegmentedControl,
  Select,
  UIVariant,
} from "@handijitcom/ui";
import type { BadgeTone } from "@handijitcom/ui";
import { useState } from "react";
import type { ReactElement } from "react";

import { ChequeEntryDialog } from "./cheque-entry-dialog";
import { ChequeMoveDialog } from "./cheque-move-dialog";
import { useTreasury } from "./provider";
import { useLoad } from "./use-load";

type ChequesScreenProps = {
  /** A batch was entered (print its makbuz with `batchReceiptData`). */
  onBatchSaved?: (batch: Batch) => void;
};

const PAGE = 500;
const OPEN: readonly ChequeStatus[] = [...OPEN_RECEIVED, "issued"];
const BOUNCED: readonly ChequeStatus[] = ["bounced", "in_follow_up"];

const toneOf = (status: ChequeStatus): BadgeTone => {
  if (BOUNCED.includes(status)) return "danger";
  if (OPEN.includes(status)) return "info";
  if (status === "endorsed") return "warning";
  return "neutral";
};

/** The cheque and note portfolio: due tracking, filters, entry and status changes in bordros. */
const ChequesScreen = ({ onBatchSaved }: ChequesScreenProps): ReactElement => {
  const { client, texts, today, base } = useTreasury();
  const t = texts.screens.cheques;
  const [direction, setDirection] = useState<ChequeDirection>("received");
  const [status, setStatus] = useState<ChequeStatus | "all">("all");
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [selection, setSelection] = useState<ReadonlySet<RowKey>>(new Set());
  const [dialog, setDialog] = useState<"receive" | "give" | "move" | null>(
    null
  );
  const [detailId, setDetailId] = useState<ChequeId | null>(null);
  const page = useLoad<ChequePage>(
    () =>
      client.listCheques({
        direction,
        statuses: status === "all" ? null : [status],
        search,
        limit,
      }),
    JSON.stringify([direction, status, search, limit])
  );
  const day = today();
  const rows = page.data?.rows ?? [];
  const selected = rows.filter((row) => selection.has(row.id));
  const reset = (): void => {
    setSelection(new Set());
    setLimit(PAGE);
  };
  const dueText = (cheque: Cheque): string => {
    const days = daysUntil(cheque.dueDate, day);
    if (!OPEN.includes(cheque.status)) return formatDay(cheque.dueDate);
    if (days === 0) return `${formatDay(cheque.dueDate)} · ${t.dueToday}`;
    return `${formatDay(cheque.dueDate)} · ${fillText(days < 0 ? t.overdue : t.dueIn, { days: Math.abs(days) })}`;
  };
  const columns: Column<Cheque>[] = [
    {
      key: "serial",
      label: t.serial,
      width: "130px",
      render: (row) => row.serialNo,
    },
    {
      key: "kind",
      label: t.kind,
      width: "80px",
      drop: 3,
      render: (row) => texts.chequeKinds[row.kind],
    },
    {
      key: "party",
      label: t.party,
      width: "minmax(140px, 1.5fr)",
      render: (row) => row.partyName ?? "",
    },
    {
      key: "drawer",
      label: t.drawer,
      width: "minmax(140px, 1fr)",
      drop: 1,
      render: (row) => row.drawerName ?? "",
    },
    {
      key: "bank",
      label: t.bank,
      width: "minmax(110px, 1fr)",
      drop: 2,
      render: (row) => row.bankName ?? "",
    },
    { key: "due", label: t.due, width: "190px", render: dueText },
    {
      key: "amount",
      label: t.amount,
      width: "140px",
      align: "end",
      render: (row) => formatMoney(row.amount, row.currency),
    },
    {
      key: "status",
      label: t.status,
      width: "150px",
      render: (row) => (
        <Badge tone={toneOf(row.status)}>
          {texts.chequeStatuses[row.status]}
        </Badge>
      ),
    },
  ];
  return (
    <Page
      title={t.title}
      subtitle={t.subtitle}
      testId="treasury-cheques"
      actions={
        <>
          <WriteButton
            type="button"
            variant={UIVariant.SECONDARY}
            disabled={selected.length === 0}
            onClick={() => {
              setDialog("move");
            }}
          >
            {t.move}
          </WriteButton>
          <WriteButton
            type="button"
            variant={UIVariant.SECONDARY}
            onClick={() => {
              setDialog("give");
            }}
          >
            {t.give}
          </WriteButton>
          <WriteButton
            type="button"
            variant={UIVariant.PRIMARY}
            onClick={() => {
              setDialog("receive");
            }}
          >
            {t.receive}
          </WriteButton>
        </>
      }
      toolbar={
        <div className="hd-treasury-toolbar">
          <SegmentedControl<ChequeDirection>
            label={t.title}
            size="sm"
            value={direction}
            options={CHEQUE_DIRECTIONS.map((value) => ({
              value,
              label: texts.chequeDirections[value],
            }))}
            onChange={(value) => {
              setDirection(value);
              setStatus("all");
              reset();
            }}
          />
          <Select<ChequeStatus | "all">
            label={t.status}
            size="sm"
            placeholder={t.allStatuses}
            value={status}
            options={[
              { value: "all", label: t.allStatuses },
              ...CHEQUE_STATUSES[direction].map((value) => ({
                value,
                label: texts.chequeStatuses[value],
              })),
            ]}
            onChange={(value) => {
              setStatus(value);
              reset();
            }}
          />
          <Input
            size="sm"
            value={search}
            placeholder={t.search}
            aria-label={t.search}
            onChange={(event) => {
              setSearch(event.target.value);
              reset();
            }}
          />
        </div>
      }
    >
      <VirtualTable<Cheque>
        label={t.tableLabel}
        columns={columns}
        rows={rows}
        rowKey={(row) => row.id}
        total={page.data?.total}
        isLoading={page.isLoading && page.data === null}
        error={page.error}
        onRetry={page.reload}
        onEndReached={() => {
          setLimit((current) => current + PAGE);
        }}
        selection={selection}
        onSelectionChange={setSelection}
        onOpen={(row) => {
          setDetailId(row.id);
        }}
        rowTone={(row) => {
          if (BOUNCED.includes(row.status)) return "danger";
          if (!OPEN.includes(row.status)) return "muted";
          const days = daysUntil(row.dueDate, day);
          if (days < 0) return "danger";
          return days <= 7 ? "warning" : null;
        }}
        empty={{ title: t.emptyTitle, description: t.emptyDescription }}
        footer={
          page.data === null
            ? undefined
            : fillText(t.totalLabel, {
                total: formatMoney(page.data.totalBase, base),
                due:
                  page.data.averageDueDate === null
                    ? "–"
                    : formatDay(page.data.averageDueDate),
              })
        }
        testId="treasury-cheques-table"
      />
      {(dialog === "receive" || dialog === "give") && (
        <ChequeEntryDialog
          isOpen
          direction={dialog === "receive" ? "received" : "issued"}
          onClose={() => {
            setDialog(null);
          }}
          onSaved={onBatchSaved}
        />
      )}
      {dialog === "move" && (
        <ChequeMoveDialog
          isOpen
          cheques={selected}
          onClose={() => {
            setDialog(null);
          }}
          onSaved={() => {
            setSelection(new Set());
          }}
        />
      )}
      {detailId !== null && (
        <ChequeDetailDialog
          id={detailId}
          onClose={() => {
            setDetailId(null);
          }}
        />
      )}
    </Page>
  );
};

/** A cheque's facts, its history step by step and its endorsement chain. */
const ChequeDetailDialog = ({
  id,
  onClose,
}: {
  id: ChequeId;
  onClose: () => void;
}): ReactElement => {
  const { client, texts } = useTreasury();
  const t = texts.screens.cheques;
  const detail = useLoad<ChequeDetail>(
    () => client.getCheque(id),
    `cheque:${String(id)}`
  );
  const cheque = detail.data?.cheque;
  return (
    <Modal
      isOpen
      closeLabel={texts.screens.common.close}
      onClose={onClose}
      title={
        cheque === undefined
          ? t.detail
          : `${texts.chequeKinds[cheque.kind]} ${cheque.serialNo}`
      }
      description={
        cheque === undefined
          ? undefined
          : `${formatMoney(cheque.amount, cheque.currency)} · ${t.due} ${formatDay(cheque.dueDate)} · ${texts.chequeStatuses[cheque.status]} · ${texts.chequeLocations[cheque.location]}`
      }
      size="md"
    >
      {detail.error !== null && <p role="alert">{detail.error}</p>}
      {detail.data !== null && (
        <div className="hd-treasury-detail">
          <h3>{t.history}</h3>
          <ol className="hd-treasury-timeline">
            {detail.data.events.map((event) => (
              <li key={event.id}>
                {formatDay(event.date)} · {texts.chequeStatuses[event.toStatus]}
                {event.note !== null && ` · ${event.note}`}
              </li>
            ))}
          </ol>
          {detail.data.endorsements.length > 0 && (
            <>
              <h3>{t.endorsements}</h3>
              <ol className="hd-treasury-timeline">
                {detail.data.endorsements.map((endorsement) => (
                  <li key={endorsement.id}>
                    {endorsement.name}
                    {endorsement.taxId !== null && ` · ${endorsement.taxId}`}
                  </li>
                ))}
              </ol>
            </>
          )}
        </div>
      )}
    </Modal>
  );
};

export { ChequesScreen };
export type { ChequesScreenProps };
