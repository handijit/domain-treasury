import type { DashboardTile, ReportDefinition } from "@handijitcom/report";

import { MOVEMENT_KINDS, PAYMENT_METHODS } from "./constants";
import { countedMovementSql, takesBackSql } from "./counted-sql";
import { TREASURY_TEXTS } from "./texts";
import type { TreasuryTexts } from "./texts";

// The day's money for `@handijitcom/report`: definitions only, read by that package's runner over
// this package's tables. Its types are all this file takes from it.

/** What both definitions take. */
type DayMoneyOptions = {
  /** The id in the program (`"billing.cash_day"`). */
  id: string;
  /** The permission that shows it. */
  restricted?: string;
  /** The program's words (`mergeTexts`); default the Turkish ones. */
  texts?: TreasuryTexts;
};

type CashDayReportOptions = DayMoneyOptions & {
  /** The catalogue group. */
  group?: string;
  /** What who pays is called ("Müşteri", "Danışan"); default the texts'. */
  partyLabel?: string;
  /**
   * More movement kinds the day's money is made of, each as its own line: the program's own (a
   * tip) with its label, or `{ id: "refund" }` for every refund, not only the ones that took a
   * receipt back. Default none.
   */
  kinds?: readonly { readonly id: string; readonly label?: string }[];
};

type CollectedTodayOptions = DayMoneyOptions & {
  /** Default the texts' ("Bugünkü tahsilat"). */
  title?: string;
  /** Where the tile leads: a route or a report the program knows. */
  link?: string;
};

/** The day's money in, as the report lists it. */
const REPORT_KINDS = [
  "collection",
  "down_payment",
  "cheque_collection",
] as const;

const quoted = (text: string): string => `'${text.replaceAll("'", "''")}'`;

/** A deposit's own money back: the deposit is not in the report, so neither is its return. */
const DEPOSIT_KINDS = ["deposit_refund", "guarantee_refund"];

/** The package's kinds that are no money paid out; a program's own kind says it by its sign. */
const NOT_PAID_OUT = MOVEMENT_KINDS.filter(
  ({ id, sign }) => sign !== "out" || DEPOSIT_KINDS.includes(id)
).map(({ id }) => id);

/** The kinds the package names that are paid out. */
const PAID_OUT = MOVEMENT_KINDS.map(({ id }) => id).filter(
  (id) => !NOT_PAID_OUT.includes(id)
);

/** A `CASE` that turns each value of `column` into its label; another value is `otherwise`. */
const labelSql = (
  column: string,
  labels: readonly (readonly [string, string])[],
  otherwise = column
): string =>
  `CASE ${column} ${labels
    .map(([value, label]) => `WHEN ${quoted(value)} THEN ${quoted(label)}`)
    .join(" ")} ELSE ${otherwise} END`;

/** The movements of these kinds, with the refunds and corrections that took one of them back. */
const ofKinds = (kinds: readonly string[]): string => {
  const list = kinds.map(quoted).join(", ");
  return `(m.kind IN (${list}) OR EXISTS (SELECT 1 FROM treasury_movement source
          WHERE source.id = ${takesBackSql()} AND source.kind IN (${list})))`;
};

/** The money paid out, with what took one of these payments back (above zero, its own day). */
const paidOutSql = (): string =>
  `(CASE WHEN first.id IS NULL THEN m.kind NOT IN (${NOT_PAID_OUT.map(quoted).join(", ")}) AND m.amount < 0
      ELSE first.kind NOT IN (${NOT_PAID_OUT.map(quoted).join(", ")}) AND first.amount < 0 END)`;

/**
 * "Gün sonu kasa özeti" for `@handijitcom/report`: the collections, down payments and collected
 * cheques of the days asked about ("Tutar"), the money paid out beside them ("Çıkan": payments,
 * expenses, refunds) and what is left ("Net"), by payment method. A transfer between two accounts
 * is neither. A line taken back on a later day stays on its own and is below zero, in its own
 * column, on the day it was taken back (`countedMovementSql`). It opens on today, grouped by day
 * and method.
 */
const cashDayReport = ({
  id,
  group,
  restricted,
  partyLabel,
  kinds: extraKinds = [],
  texts = TREASURY_TEXTS,
}: CashDayReportOptions): ReportDefinition => {
  const t = texts.dayReport;
  const method = "COALESCE(m.method_detail, m.method, 'other')";
  const methods = PAYMENT_METHODS.map(
    (value) => [value, texts.methods[value]] as const
  );
  const kinds = [
    ...extraKinds,
    ...[...REPORT_KINDS, "adjustment", ...PAID_OUT].map((id) => ({ id })),
  ].map(
    ({ id: kind, label }: { id: string; label?: string }) =>
      [kind, label ?? texts.movementKinds[kind] ?? kind] as const
  );
  const counted = [...REPORT_KINDS, ...extraKinds.map((kind) => kind.id)];
  const isIn = ofKinds(counted);
  // A program's own kind of payment, which the report has no word for.
  const payment = quoted(texts.movementKinds["payment"] ?? "payment");
  return {
    id,
    title: t.title,
    description: t.description,
    keywords: t.keywords,
    ...(group === undefined ? {} : { group }),
    ...(restricted === undefined ? {} : { restricted }),
    source: `SELECT m.id AS id, m.date AS day, acc.name AS till, ${method} AS method,
        ${labelSql(method, methods)} AS method_label,
        ${labelSql("m.kind", kinds, payment)} AS kind_label,
        COALESCE(m.party_name, '') AS account, COALESCE(pa.search, '') AS account_search,
        CASE WHEN ${isIn} THEN m.amount END AS amount,
        CASE WHEN NOT ${isIn} THEN -m.amount END AS paid_out,
        m.amount AS net, m.currency AS currency, CASE WHEN ${isIn} THEN 1 END AS count
      FROM treasury_movement m JOIN treasury_account acc ON acc.id = m.account_id
      LEFT JOIN treasury_movement first ON first.id = ${takesBackSql()}
      LEFT JOIN party_account pa ON pa.id = m.party_account_id
      WHERE m.deleted_at IS NULL AND ${countedMovementSql()}
        AND (${isIn} OR ${paidOutSql()})`,
    rowKey: "id",
    columns: [
      { key: "day", label: t.day, kind: "date", sort: true, width: 12 },
      { key: "method_label", label: t.method, kind: "text", width: 16 },
      { key: "kind_label", label: t.kind, kind: "text", width: 16 },
      { key: "till", label: t.account, kind: "text", width: 20 },
      {
        key: "account",
        label: partyLabel ?? t.party,
        kind: "text",
        width: 28,
      },
      {
        key: "amount",
        label: t.amount,
        kind: "money",
        currency: { field: "currency" },
        total: "sum",
        sort: true,
        width: 16,
      },
      {
        key: "paid_out",
        label: t.paidOut,
        kind: "money",
        currency: { field: "currency" },
        total: "sum",
        width: 16,
      },
      {
        key: "net",
        label: t.net,
        kind: "money",
        currency: { field: "currency" },
        total: "sum",
        width: 16,
      },
      { key: "count", label: t.count, kind: "integer", total: "sum", width: 8 },
    ],
    filters: [
      {
        key: "period",
        label: t.day,
        type: "dateRange",
        column: "day",
        default: "today",
      },
      {
        key: "method",
        label: t.method,
        type: "choice",
        column: "method",
        options: methods.map(([value, label]) => ({ value, label })),
      },
      {
        key: "account",
        label: partyLabel ?? t.party,
        type: "search",
        column: "account_search",
      },
    ],
    groupings: [
      { key: "method", label: t.grouping, columns: ["day", "method_label"] },
    ],
    defaultGrouping: "method",
    sort: { key: "day", direction: "desc" },
  };
};

/**
 * "Bugünkü tahsilat" for a dashboard of `@handijitcom/report`: today's collections and down
 * payments (kapora) in kuruş of TRY, less what was taken back today, of today or of an earlier day.
 */
const collectedTodayTile = ({
  id,
  title,
  link,
  restricted,
  texts = TREASURY_TEXTS,
}: CollectedTodayOptions): DashboardTile => ({
  id,
  title: title ?? texts.collectedToday,
  ...(restricted === undefined ? {} : { restricted }),
  kind: "value",
  source: (values) => ({
    sql: `SELECT COALESCE(SUM(m.amount_base), 0) AS amount FROM treasury_movement m
      WHERE m.deleted_at IS NULL AND m.date = ?
        AND ${ofKinds(["collection", "down_payment"])}`,
    params: [values["today"] as string],
  }),
  columns: [{ key: "amount", label: texts.dayReport.amount, kind: "money" }],
  ...(link === undefined ? {} : { link }),
});

export { cashDayReport, collectedTodayTile };
export type { CashDayReportOptions, CollectedTodayOptions };
