import { asKurus, mulDiv, sum } from "@handijitcom/decimal";
import type { Kurus } from "@handijitcom/decimal";

import type { DenominationCount } from "../types/model";

/**
 * The notes and coins of the currencies a Turkish till meets, largest first, in the minor
 * unit. Another currency is counted as one total.
 */
const DENOMINATIONS: Readonly<Record<string, readonly number[]>> = {
  TRY: [20_000, 10_000, 5_000, 2_000, 1_000, 500, 100, 50, 25, 10, 5, 1],
  USD: [10_000, 5_000, 2_000, 1_000, 500, 200, 100, 25, 10, 5, 1],
  EUR: [
    50_000, 20_000, 10_000, 5_000, 2_000, 1_000, 500, 200, 100, 50, 20, 10, 5,
    2, 1,
  ],
  GBP: [5_000, 2_000, 1_000, 500, 200, 100, 50, 20, 10, 5, 2, 1],
};

/** The denominations of `currency`, or an empty list when it is counted as a total. */
const denominationsOf = (currency: string): readonly number[] =>
  DENOMINATIONS[currency] ?? [];

/** The total of a count: Σ value × count, exact (`@handijitcom/decimal`). */
const countTotal = (breakdown: readonly DenominationCount[]): Kurus =>
  sum(breakdown.map(({ value, count }) => asKurus(mulDiv(value, count, 1))));

/** Counted minus expected: positive is a surplus, negative a shortage. */
const countDifference = (expected: Kurus, counted: Kurus): Kurus =>
  asKurus(counted - expected);

export { countDifference, countTotal, DENOMINATIONS, denominationsOf };
