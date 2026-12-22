import type { DashboardTile, ReportDefinition } from "@handijitcom/report";

import { PAYMENT_METHODS, TREASURY_RECORD_TYPES } from "./constants";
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

/** A `CASE` that turns each value of `column` into its label; another value stays as it is. */
const labelSql = (
  column: string,
  labels: readonly (readonly [string, string])[]
): string =>
  `CASE ${column} ${labels
    .map(([value, label]) => `WHEN ${quoted(value)} THEN ${quoted(label)}`)
    .join(" ")} ELSE ${column} END`;

/** The refunds that take a receipt back after its day closed (`takeBack`). */
const RECEIPT_REFUND = `m.kind = 'refund' AND m.document_ref_type = '${TREASURY_RECORD_TYPES.movement}'`;

/**
 * "Gün sonu kasa özeti" for `@handijitcom/report`: the collections, down payments and collected
 * cheques of the days asked about, by payment method, with the refunds that took a receipt of a
 * closed day back as amounts below zero. It opens on today, grouped by day and method.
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
    ...[...REPORT_KINDS, "refund"].map((id) => ({ id })),
    ...extraKinds,
  ].map(
    ({ id: kind, label }: { id: string; label?: string }) =>
      [kind, label ?? texts.movementKinds[kind] ?? kind] as const
  );
  const counted = [...REPORT_KINDS, ...extraKinds.map((kind) => kind.id)];
  return {
    id,
    title: t.title,
    description: t.description,
    keywords: t.keywords,
    ...(group === undefined ? {} : { group }),
    ...(restricted === undefined ? {} : { restricted }),
    source: `SELECT m.id AS id, m.date AS day, acc.name AS till, ${method} AS method,
        ${labelSql(method, methods)} AS method_label,
        ${labelSql("m.kind", kinds)} AS kind_label,
        COALESCE(m.party_name, '') AS account, COALESCE(pa.search, '') AS account_search,
        m.amount AS amount, m.currency AS currency, 1 AS count
      FROM treasury_movement m JOIN treasury_account acc ON acc.id = m.account_id
      LEFT JOIN party_account pa ON pa.id = m.party_account_id
      WHERE m.deleted_at IS NULL AND m.reversed_by IS NULL AND m.reversal_of IS NULL
        AND (m.kind IN (${counted.map(quoted).join(", ")}) OR (${RECEIPT_REFUND}))`,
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
 * payments (kapora) in kuruş of TRY, without the ones taken back.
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
      WHERE m.deleted_at IS NULL AND m.kind IN ('collection', 'down_payment')
        AND m.reversed_by IS NULL AND m.reversal_of IS NULL AND m.date = ?
        AND NOT EXISTS (SELECT 1 FROM treasury_movement r
          WHERE r.kind = 'refund' AND r.document_ref_type = '${TREASURY_RECORD_TYPES.movement}'
            AND r.document_ref_id = m.id)`,
    params: [values["today"] as string],
  }),
  columns: [{ key: "amount", label: texts.dayReport.amount, kind: "money" }],
  ...(link === undefined ? {} : { link }),
});

export { cashDayReport, collectedTodayTile };
export type { CashDayReportOptions, CollectedTodayOptions };
