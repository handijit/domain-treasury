import { TREASURY_RECORD_TYPES } from "./constants";

// Which movements a day, a period or a report counts: one rule for this package's totals and for
// the reports programs write over `treasury_movement`. Pure SQL text, so a definition may hold it.

/** Whether movement `m` is itself the refund or adjustment `takeBack` wrote for another line. */
const correctionSql = (m: string): string =>
  `(${m}.document_ref_type = '${TREASURY_RECORD_TYPES.movement}' AND ${m}.kind IN ('refund', 'adjustment'))`;

/**
 * The id of the line movement `m` takes back, by its counter-line or by a later correction; NULL
 * for a line that takes nothing back. A correction is of the kind of the line it corrects.
 */
const takesBackSql = (m = "m"): string =>
  `COALESCE(${m}.reversal_of, CASE WHEN ${correctionSql(m)} THEN ${m}.document_ref_id END)`;

/**
 * The movements that count, for a `WHERE` over `treasury_movement` named `m`. Money taken back on a
 * later day is seen on both: it came in on its own day and went out on the day it was taken back.
 * Only a pair of one day and one account falls, both lines together, so an account's counted lines
 * always add up to its balance at the end of every day. `within: "session"` is a shift's own sum:
 * there a pair falls only when both its lines are the shift's. Nearly no line is part of a pair, so
 * the line says so itself before its twin is looked for: a report asks this of every line of years.
 */
const countedMovementSql = (
  m = "m",
  within: "account" | "session" = "account"
): string => {
  const falls = `twin.account_id = ${m}.account_id AND twin.date = ${m}.date
      AND twin.amount = -${m}.amount AND twin.amount_base = -${m}.amount_base${
        within === "session" ? ` AND twin.session_id IS ${m}.session_id` : ""
      }`;
  return `((${m}.reversed_by IS NULL AND ${m}.reversal_of IS NULL AND ${m}.document_ref_id IS NULL
      OR NOT EXISTS (SELECT 1 FROM treasury_movement twin
        WHERE twin.id IN (${m}.reversed_by, ${takesBackSql(m)}) AND ${falls}))
    AND NOT EXISTS (SELECT 1 FROM treasury_movement twin
      WHERE twin.document_ref_id = ${m}.id AND ${correctionSql("twin")} AND ${falls}))`;
};

export { countedMovementSql, takesBackSql };
