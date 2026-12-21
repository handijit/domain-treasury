import type { TreasuryError } from "../../lib/index";

/** The refusal `work` throws; the test fails when it throws none. */
const refusalOf = (work: () => unknown): TreasuryError => {
  try {
    work();
  } catch (error) {
    return error as TreasuryError;
  }
  throw new Error("expected a refusal");
};

/** The refusal's name (`details.reason`). */
const reasonOf = (work: () => unknown): unknown =>
  refusalOf(work).details["reason"];

export { reasonOf, refusalOf };
