import type {
  Movement,
  MovementId,
  MovementUndo,
} from "@handijitcom/domain-treasury";

import type { Context } from "./context";
import { SOURCE } from "./context";

// How a movement may be taken back: the one rule `reverseMovement`, `takeBack` and the movement
// list share.

/**
 * Kinds a reversal may not touch: they belong to a cheque, a settlement, a closing or a
 * deposit, and are taken back there.
 */
const NOT_REVERSIBLE: ReadonlySet<string> = new Set([
  "pos_settlement",
  "commission",
  "count_difference",
  "cheque_collection",
  "cheque_payment",
  "intermediary_collection",
  "deposit",
  "deposit_refund",
  "guarantee",
  "guarantee_refund",
]);

/** The receipts a refund takes back. */
const REFUNDED: ReadonlySet<string> = new Set(["collection", "down_payment"]);

/** What a refund of part of a receipt names the receipt by (`refundParty`). */
const REFUND_OF = "treasury.refund_of";

/** The day a movement is taken back on unless one is given: never before its own. */
const undoDay = (context: Context, movement: Movement): string => {
  const today = context.today();
  return today < movement.date ? movement.date : today;
};

/** What of a receipt was given back by standing refunds, in its account's currency. */
const refundedOf = (context: Context, id: MovementId): number =>
  (
    context.get<{ total: number }>(
      `SELECT COALESCE(SUM(-amount), 0) AS total FROM treasury_movement
       WHERE document_ref_type = '${REFUND_OF}' AND document_ref_id = ?`,
      id
    ) as { total: number }
  ).total;

/** Whether part of a receipt was given back: the rest goes back the same way, never the whole. */
const isPartlyRefunded = (context: Context, id: MovementId): boolean =>
  refundedOf(context, id) > 0;

/** The live correction of movement `m`: a refund or an adjustment `takeBack` wrote for it. */
const TAKEN_BACK_SQL = `(SELECT r.id FROM treasury_movement r
  WHERE r.document_ref_type = '${SOURCE.movement}' AND r.document_ref_id = m.id
    AND r.kind IN ('refund', 'adjustment') LIMIT 1)`;

/** Whether the cash day of movement `m`, or of another leg of its transfer, was closed. */
const DAY_CLOSED_SQL = `EXISTS (SELECT 1 FROM treasury_movement g
  JOIN treasury_session s ON s.id = g.session_id
  WHERE s.status = 'closed' AND (g.id = m.id OR g.group_id = m.group_id))`;

/** What happened to a movement since it was written. */
type MovementState = { takenBackBy: MovementId | null; isDayClosed: boolean };

const movementState = (context: Context, id: MovementId): MovementState => {
  const row = context.get<{ by: MovementId | null; closed: number }>(
    `SELECT ${TAKEN_BACK_SQL} AS by, ${DAY_CLOSED_SQL} AS closed
     FROM treasury_movement m WHERE m.id = ?`,
    id
  ) as { by: MovementId | null; closed: number };
  return { takenBackBy: row.by, isDayClosed: row.closed === 1 };
};

/** Whether the movement is itself the refund or adjustment that took another back: final. */
const isCorrection = (movement: Movement): boolean =>
  movement.documentRefType === SOURCE.movement &&
  (movement.kind === "refund" || movement.kind === "adjustment");

/**
 * How a movement is taken back, or null when it cannot be. `isElsewhere`: the money goes back
 * from another account, so its own counter-line would be wrong.
 */
const undoOf = (
  context: Context,
  movement: Movement,
  { takenBackBy, isDayClosed }: MovementState,
  isElsewhere = false
): MovementUndo | null => {
  if (
    movement.reversedBy !== null ||
    movement.reversalOf !== null ||
    movement.chequeId !== null ||
    takenBackBy !== null ||
    isCorrection(movement) ||
    (REFUNDED.has(movement.kind) && isPartlyRefunded(context, movement.id)) ||
    NOT_REVERSIBLE.has(movement.kind)
  )
    return null;
  if (!isDayClosed && !isElsewhere && movement.settlementId === null)
    return "reversal";
  if (REFUNDED.has(movement.kind)) return "refund";
  return context.kinds.get(movement.kind)?.manual === true
    ? "adjustment"
    : null;
};

export {
  DAY_CLOSED_SQL,
  isCorrection,
  isPartlyRefunded,
  movementState,
  NOT_REVERSIBLE,
  REFUND_OF,
  refundedOf,
  TAKEN_BACK_SQL,
  undoDay,
  undoOf,
};
