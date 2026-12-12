import type { PaymentMethod } from "@handijitcom/domain-treasury";
import { PAYMENT_METHODS } from "@handijitcom/domain-treasury";

// Lists by payment method and by movement kind follow the order the module declares them in
// (`PAYMENT_METHODS`, then the movement kinds as the service knows them), never the spelling of
// their codes; no method comes first, and a kind the service does not know comes last.

/** An SQL expression of a method column's place in `PAYMENT_METHODS` (-1 for none). */
const methodRankSql = (column: string): string =>
  `CASE ${column} ${PAYMENT_METHODS.map(
    (method, index) => `WHEN '${method}' THEN ${String(index)}`
  ).join(" ")} ELSE -1 END`;

/** Compares two methods by their place in `PAYMENT_METHODS`; none first. */
const byMethod = (a: PaymentMethod | null, b: PaymentMethod | null): number =>
  (a === null ? -1 : PAYMENT_METHODS.indexOf(a)) -
  (b === null ? -1 : PAYMENT_METHODS.indexOf(b));

/** Compares two kinds by their place in `kinds` (the service's, in order). */
const byKind =
  (kinds: readonly string[]) =>
  (a: string, b: string): number => {
    const rank = (kind: string): number => {
      const index = kinds.indexOf(kind);
      return index < 0 ? kinds.length : index;
    };
    return rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0);
  };

export { byKind, byMethod, methodRankSql };
