import type { Kurus } from "@handijitcom/decimal";
import { formatDay, formatMoney } from "@handijitcom/app-kit";
import type { Column } from "@handijitcom/app-kit/react";
import { Page, VirtualTable } from "@handijitcom/app-kit/react";
import type {
  CashFlowReport,
  CashFlowRow,
  Granularity,
} from "@handijitcom/domain-treasury";
import { getDaysInMonth } from "@handijitcom/date";
import { Checkbox, DateRange, SegmentedControl, Stat } from "@handijitcom/ui";
import { useState } from "react";
import type { ReactElement } from "react";

import { useTreasury } from "./provider";
import { useLoad } from "./use-load";

/**
 * This month and the two after it: from this month's first day to the third month's last, the
 * month's length from `@handijitcom/date`'s `getDaysInMonth`.
 */
const quarterAhead = (today: string): { start: string; end: string } => {
  const [year, month] = today.split("-").map(Number) as [number, number];
  const last = year * 12 + month + 1; // the third month, counted from January of year 0
  const endYear = Math.floor(last / 12);
  const endMonth = (last % 12) + 1;
  const pad = (value: number, width: number): string =>
    String(value).padStart(width, "0");
  return {
    start: `${today.slice(0, 7)}-01`,
    end: `${pad(endYear, 4)}-${pad(endMonth, 2)}-${pad(getDaysInMonth(endYear, endMonth), 2)}`,
  };
};

/**
 * Money in and out of the cash, bank and POS accounts by day, week or month, with what falls
 * due.
 */
const CashFlowScreen = (): ReactElement => {
  const { client, texts, base, today } = useTreasury();
  const t = texts.screens.cashFlow;
  const [range, setRange] = useState(() => quarterAhead(today()));
  const [granularity, setGranularity] = useState<Granularity>("week");
  const [projected, setProjected] = useState(true);
  const isValid =
    range.start !== "" && range.end !== "" && range.start <= range.end;
  const report = useLoad<CashFlowReport | null>(
    () =>
      isValid
        ? client.cashFlow({
            from: range.start,
            to: range.end,
            granularity,
            includeProjected: projected,
          })
        : Promise.resolve(null),
    JSON.stringify([range, granularity, projected])
  );
  const money = (amount: Kurus): string => formatMoney(amount, base);
  const columns: Column<CashFlowRow>[] = [
    {
      key: "period",
      label: t.period,
      width: "120px",
      render: (row) => formatDay(row.period),
    },
    {
      key: "in",
      label: t.in,
      width: "1fr",
      align: "end",
      render: (row) => money(row.in),
    },
    {
      key: "out",
      label: t.out,
      width: "1fr",
      align: "end",
      render: (row) => money(row.out),
    },
    {
      key: "net",
      label: t.net,
      width: "1fr",
      align: "end",
      render: (row) => money(row.net),
    },
    {
      key: "projectedIn",
      label: t.projectedIn,
      width: "1fr",
      align: "end",
      drop: 2,
      render: (row) => money(row.projectedIn),
    },
    {
      key: "projectedOut",
      label: t.projectedOut,
      width: "1fr",
      align: "end",
      drop: 1,
      render: (row) => money(row.projectedOut),
    },
    {
      key: "closing",
      label: t.closing,
      width: "1fr",
      align: "end",
      render: (row) => money(row.closing),
    },
  ];
  const data = report.data;
  return (
    <Page
      title={t.title}
      subtitle={t.subtitle}
      testId="treasury-cash-flow"
      toolbar={
        <div className="hd-treasury-toolbar">
          <DateRange
            value={range}
            onChange={setRange}
            startLabel={t.from}
            endLabel={t.to}
            size="sm"
          />
          <SegmentedControl<Granularity>
            label={t.granularity}
            size="sm"
            value={granularity}
            options={[
              { value: "day", label: t.day },
              { value: "week", label: t.week },
              { value: "month", label: t.month },
            ]}
            onChange={setGranularity}
          />
          <Checkbox
            label={t.projected}
            checked={projected}
            onChange={(event) => {
              setProjected(event.target.checked);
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
            label={t.in}
            value={money(data.totalIn)}
          />
          <Stat
            variant="inline"
            size="sm"
            label={t.out}
            value={money(data.totalOut)}
          />
          <Stat
            variant="inline"
            size="sm"
            label={t.projectedIn}
            value={money(data.projectedIn)}
          />
          <Stat
            variant="inline"
            size="sm"
            label={t.projectedOut}
            value={money(data.projectedOut)}
          />
          <Stat
            variant="inline"
            size="sm"
            label={t.closing}
            value={money(data.closing)}
          />
        </div>
      )}
      <VirtualTable<CashFlowRow>
        label={t.tableLabel}
        columns={columns}
        rows={data?.rows ?? []}
        rowKey={(row) => row.period}
        isLoading={report.isLoading && data === null}
        error={report.error}
        onRetry={report.reload}
        rowTone={(row) => (row.closing < 0 ? "danger" : null)}
        empty={{ title: t.emptyTitle }}
        testId="treasury-cash-flow-table"
      />
    </Page>
  );
};

export { CashFlowScreen };
