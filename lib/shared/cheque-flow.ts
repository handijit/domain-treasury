import type {
  AccountKind,
  BatchKind,
  ChequeDirection,
  ChequeLocation,
  ChequeStatus,
} from "../types/model";

/**
 * What a step does on the party ledger. A cheque keeps two postings: its entry (the customer's
 * credit for a received cheque, the supplier's debit for a given one) and its endorsement
 * (the supplier's debit when a received cheque is endorsed onwards).
 * - `post-endorse` / `reverse-endorse`: write or undo the endorsement posting.
 * - `reverse-entry`: undo the entry posting (a bounce, a return).
 * - `repost-entry`: post the entry again as cash (a bounced cheque collected after all).
 */
type PartyEffect =
  "post-endorse" | "reverse-endorse" | "reverse-entry" | "repost-entry";

/** One allowed step of the flow and what it writes. */
type ChequeTransition = {
  direction: ChequeDirection;
  from: ChequeStatus;
  to: ChequeStatus;
  /** Where the cheque is afterwards. */
  location: ChequeLocation;
  /** What the step must be given: an own account, a party, or nothing. */
  needs: "account" | "party" | null;
  /** The kinds of account the step accepts. */
  accountKinds: readonly AccountKind[];
  /** A movement on the account: money in (collected) or out (paid). */
  money: "in" | "out" | null;
  /** A bank charge may come with it. */
  fee: boolean;
  party: readonly PartyEffect[];
  batch: BatchKind;
};

const BANK: readonly AccountKind[] = ["bank"];
const CASH_OR_BANK: readonly AccountKind[] = ["cash", "bank"];
const NONE: readonly AccountKind[] = [];

const step = (
  direction: ChequeDirection,
  from: ChequeStatus,
  to: ChequeStatus,
  batch: BatchKind,
  location: ChequeLocation,
  options: Partial<
    Pick<ChequeTransition, "needs" | "accountKinds" | "money" | "fee" | "party">
  > = {}
): ChequeTransition => ({
  direction,
  from,
  to,
  location,
  needs: options.needs ?? null,
  accountKinds: options.accountKinds ?? NONE,
  money: options.money ?? null,
  fee: options.fee ?? false,
  party: options.party ?? [],
  batch,
});

const COLLECT = {
  needs: "account",
  accountKinds: CASH_OR_BANK,
  money: "in",
  fee: true,
} as const;

/**
 * The cheque and promissory note flow of Turkish pre-accounting practice, with the
 * steps a real portfolio also takes (a cheque taken back from the bank uncollected, a note
 * collected in cash at the counter, a bounced cheque handed back to its customer).
 */
const CHEQUE_TRANSITIONS: readonly ChequeTransition[] = [
  // Received
  step(
    "received",
    "in_portfolio",
    "sent_for_collection",
    "to_collection",
    "bank_collection",
    {
      needs: "account",
      accountKinds: BANK,
    }
  ),
  step("received", "in_portfolio", "pledged", "to_pledge", "bank_pledge", {
    needs: "account",
    accountKinds: BANK,
  }),
  step("received", "in_portfolio", "endorsed", "endorsement", "party", {
    needs: "party",
    party: ["post-endorse"],
  }),
  step(
    "received",
    "in_portfolio",
    "collected",
    "collection",
    "closed",
    COLLECT
  ),
  step("received", "in_portfolio", "returned", "refund", "closed", {
    party: ["reverse-entry"],
  }),
  step("received", "sent_for_collection", "collected", "collection", "closed", {
    ...COLLECT,
    accountKinds: BANK,
  }),
  step("received", "sent_for_collection", "bounced", "bounced", "portfolio", {
    fee: true,
    party: ["reverse-entry"],
  }),
  step(
    "received",
    "sent_for_collection",
    "in_portfolio",
    "refund",
    "portfolio"
  ),
  step("received", "pledged", "collected", "collection", "closed", {
    ...COLLECT,
    accountKinds: BANK,
  }),
  step("received", "pledged", "bounced", "bounced", "portfolio", {
    fee: true,
    party: ["reverse-entry"],
  }),
  step("received", "pledged", "in_portfolio", "refund", "portfolio"),
  step("received", "endorsed", "paid", "other", "closed"),
  step("received", "endorsed", "endorsement_returned", "refund", "portfolio", {
    party: ["reverse-endorse"],
  }),
  step("received", "endorsed", "bounced", "bounced", "portfolio", {
    party: ["reverse-endorse", "reverse-entry"],
  }),
  step(
    "received",
    "endorsement_returned",
    "in_portfolio",
    "other",
    "portfolio"
  ),
  step("received", "endorsement_returned", "bounced", "bounced", "portfolio", {
    party: ["reverse-entry"],
  }),
  step("received", "endorsement_returned", "returned", "refund", "closed", {
    party: ["reverse-entry"],
  }),
  step("received", "bounced", "in_follow_up", "other", "lawyer"),
  step("received", "bounced", "collected", "collection", "closed", {
    ...COLLECT,
    party: ["repost-entry"],
  }),
  step("received", "bounced", "returned", "refund", "closed"),
  step("received", "in_follow_up", "collected", "collection", "closed", {
    ...COLLECT,
    party: ["repost-entry"],
  }),
  // Given
  step("issued", "issued", "paid", "payment", "closed", {
    needs: "account",
    accountKinds: CASH_OR_BANK,
    money: "out",
  }),
  step("issued", "issued", "taken_back", "refund", "closed", {
    party: ["reverse-entry"],
  }),
  step("issued", "issued", "bounced", "bounced", "party", {
    party: ["reverse-entry"],
  }),
  step("issued", "bounced", "paid", "payment", "closed", {
    needs: "account",
    accountKinds: CASH_OR_BANK,
    money: "out",
    party: ["repost-entry"],
  }),
];

/** The step from `from` to `to` for a cheque of `direction`, or undefined when not allowed. */
const findTransition = (
  direction: ChequeDirection,
  from: ChequeStatus,
  to: ChequeStatus
): ChequeTransition | undefined =>
  CHEQUE_TRANSITIONS.find(
    (transition) =>
      transition.direction === direction &&
      transition.from === from &&
      transition.to === to
  );

/** The statuses a cheque of `direction` in `from` may move to, in the flow's order. */
const nextStatuses = (
  direction: ChequeDirection,
  from: ChequeStatus
): ChequeStatus[] =>
  CHEQUE_TRANSITIONS.filter(
    (transition) =>
      transition.direction === direction && transition.from === from
  ).map((transition) => transition.to);

/** The statuses every one of `cheques` may move to: what a batch of them can do. */
const commonNextStatuses = (
  cheques: readonly { direction: ChequeDirection; status: ChequeStatus }[]
): ChequeStatus[] => {
  const [first, ...rest] = cheques;
  if (first === undefined) return [];
  return nextStatuses(first.direction, first.status).filter((to) =>
    rest.every(
      (cheque) =>
        findTransition(cheque.direction, cheque.status, to) !== undefined
    )
  );
};

export { CHEQUE_TRANSITIONS, commonNextStatuses, findTransition, nextStatuses };
export type { PartyEffect, ChequeTransition };
