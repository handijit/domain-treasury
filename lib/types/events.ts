import type { ExpectedReceipt, Deposit, DepositEvent } from "./finance";
import type { ChequeId } from "./ids";
import type {
  Movement,
  Cheque,
  ChequeEvent,
  Batch,
  CashSession,
} from "./model";

/**
 * What the service tells the host after a write, inside the same transaction: a sector
 * package writes its own rows here (a commission split, a loyalty point), and a throw undoes
 * the whole operation. Named as the engine specifications name their hooks.
 */
type TreasuryEvent =
  | {
      type: "treasury.collection_recorded";
      movement: Movement;
    }
  | {
      type: "treasury.payment_recorded";
      movement: Movement;
    }
  | {
      type: "treasury.movement_recorded";
      movement: Movement;
    }
  | {
      type: "treasury.transfer_recorded";
      movements: Movement[];
    }
  | {
      type: "treasury.movement_reversed";
      original: Movement;
      reversal: Movement;
    }
  | {
      /** A movement of a closed day (or paid out) taken back by a refund or an adjustment today. */
      type: "treasury.movement_taken_back";
      original: Movement;
      movement: Movement;
    }
  | {
      type: "treasury.pos_settled";
      settlementId: string;
      movements: Movement[];
    }
  | {
      type: "treasury.cheque_status_changed";
      cheque: Cheque;
      from: Cheque["status"] | null;
      batch: Batch;
    }
  | {
      /** A cheque's last step was taken back; `cheque` is null when that was its entry. */
      type: "treasury.cheque_step_taken_back";
      chequeId: ChequeId;
      cheque: Cheque | null;
      takenBack: ChequeEvent;
    }
  | {
      type: "treasury.session_opened";
      session: CashSession;
    }
  | {
      type: "treasury.session_closed";
      session: CashSession;
    }
  | {
      /** The last closed day of a till was opened again. */
      type: "treasury.session_reopened";
      session: CashSession;
    }
  | {
      type: "treasury.expected_settled";
      settlementId: string;
      receipts: ExpectedReceipt[];
      movements: Movement[];
    }
  | {
      type: "treasury.expected_cancelled";
      sourceType: string;
      receipts: ExpectedReceipt[];
      reason: string | null;
    }
  | {
      type: "treasury.expected_settlement_reversed";
      settlementId: string;
      receipts: ExpectedReceipt[];
    }
  | {
      type: "treasury.deposit_event";
      deposit: Deposit;
      event: DepositEvent;
      movement: Movement | null;
    };
/** The type names of `TreasuryEvent`. */
type TreasuryEventType = TreasuryEvent["type"];

export type { TreasuryEvent, TreasuryEventType };
