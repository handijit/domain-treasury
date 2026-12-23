import { asKurus } from "@handijitcom/decimal";
import type { TableDefinition } from "@handijitcom/data";
import { purgeRecord } from "@handijitcom/data/sqlite";
import type {
  MovementId,
  PartyAccountId,
  SessionId,
  SessionSummary,
  TreasuryAccountId,
} from "@handijitcom/domain-treasury";

import type { Context } from "./context";
import { TREASURY_TABLES } from "./tables";

/** What a removal takes out of the tills. */
type RemovePartyMoneyInput = {
  /**
   * The lines that go. `amount` is signed like the line, in the account's currency: the whole
   * line, or the part of it that was paid for what goes; the line stays with the rest.
   */
  readonly lines: readonly {
    readonly id: MovementId;
    readonly amount: number;
  }[];
  /** The party accounts that go whole: their deposits and the cheques in the portfolio go too. */
  readonly partyAccountIds?: readonly PartyAccountId[];
  readonly reason?: string | null;
};

type Line = {
  id: MovementId;
  account_id: TreasuryAccountId;
  amount: number;
  amount_base: number;
  session_id: SessionId | null;
};

const list = (ids: readonly string[]): string => JSON.stringify(ids);
const IN = "IN (SELECT value FROM json_each(?))";

/**
 * Takes a removed customer's or vehicle's money out of the tills (program-docs ORTAK.md section 7).
 * Nothing is written against it: the lines go, or keep the part that was paid for something else,
 * and the balances are what the lines left add up to, below zero too. A closed shift stays as it
 * was counted; it only says how much left its lines since, and its report prints as it did. The
 * open shift no longer expects the money. No undo takes it back.
 */
const createPartyMoneyRemoval =
  (
    context: Context,
    {
      sessionSummary,
      rebuildBalances,
    }: {
      sessionSummary: (id: SessionId) => SessionSummary;
      rebuildBalances: (ids: readonly TreasuryAccountId[]) => unknown;
    }
  ) =>
  ({
    lines,
    partyAccountIds = [],
    reason = null,
  }: RemovePartyMoneyInput): void =>
    context.tx(() => {
      // Legs, reversals and steps name each other: they are checked once all of them are gone.
      context.run("PRAGMA defer_foreign_keys = ON");
      const purge = (table: TableDefinition, ids: readonly string[]): void => {
        for (const id of ids) purgeRecord(context.data, { table, id, reason });
      };
      const idsOf = (sql: string, ids: readonly string[]): string[] =>
        context.all<{ id: string }>(sql, list(ids)).map(({ id }) => id);

      const parties = [...partyAccountIds];
      const cheques = idsOf(
        `SELECT id FROM treasury_cheque WHERE party_account_id ${IN}`,
        parties
      );
      if (
        cheques.length > 0 &&
        context.get(
          `SELECT 1 FROM treasury_cheque WHERE id ${IN} AND status <> 'in_portfolio'
             AND deleted_at IS NULL LIMIT 1`,
          list(cheques)
        ) !== undefined
      )
        throw new TypeError("removal: a cheque left the portfolio");

      const taken = new Map<TreasuryAccountId, number>();
      const shifts = new Map<SessionId, number>();
      const whole: MovementId[] = [];
      for (const { id, amount } of lines) {
        const line = context.get<Line>(
          "SELECT id, account_id, amount, amount_base, session_id FROM treasury_movement WHERE id = ?",
          id
        );
        if (line === undefined) throw new TypeError(`removal: no line ${id}`);
        if (
          !Number.isSafeInteger(amount) ||
          Math.sign(amount) !== Math.sign(line.amount) ||
          Math.abs(amount) > Math.abs(line.amount)
        )
          throw new TypeError(`removal: ${String(amount)} is no part of ${id}`);
        taken.set(line.account_id, (taken.get(line.account_id) ?? 0) + amount);
        if (line.session_id !== null)
          shifts.set(
            line.session_id,
            (shifts.get(line.session_id) ?? 0) + amount
          );
        if (amount === line.amount) whole.push(id);
      }

      // What each closed shift was printed with is kept before its lines change.
      for (const [id, amount] of shifts) {
        const { session, totalIn, totalOut, byKind } = sessionSummary(id);
        if (session.status === "open") continue;
        context.run(
          `UPDATE treasury_session SET removed = removed + ?, closed_totals = COALESCE(closed_totals, ?),
             version = version + 1, updated_at = ? WHERE id = ?`,
          amount,
          JSON.stringify({ totalIn, totalOut, byKind }),
          context.now(),
          id
        );
      }
      for (const [account, amount] of taken) {
        const open = context.openSessionId(account);
        const before = amount - (open === null ? 0 : (shifts.get(open) ?? 0));
        if (open !== null && before !== 0)
          context.run(
            `UPDATE treasury_session SET removed_before = removed_before + ?,
               version = version + 1, updated_at = ? WHERE id = ?`,
            before,
            context.now(),
            open
          );
      }

      for (const { id, amount } of lines) {
        if (whole.includes(id)) continue;
        const { amount: first, amount_base: base } = context.get<Line>(
          "SELECT amount, amount_base FROM treasury_movement WHERE id = ?",
          id
        ) as Line;
        const left = asKurus(first - amount);
        context.run(
          `UPDATE treasury_movement SET first_amount = COALESCE(first_amount, amount),
             first_amount_base = COALESCE(first_amount_base, amount_base), amount = ?, amount_base = ?,
             version = version + 1, updated_at = ? WHERE id = ?`,
          left,
          Math.round((base * left) / first),
          context.now(),
          id
        );
        // A `purge` entry, not an update: no undo takes it back.
        context.data.journal.append({
          table: "treasury_movement",
          rowId: id,
          op: "purge",
          version: null,
          changes: { detached: ["amount", "amount_base"] },
          reason,
        });
      }

      const deposits = [
        ...new Set([
          ...idsOf(
            `SELECT id FROM treasury_deposit WHERE party_account_id ${IN}`,
            parties
          ),
          ...idsOf(
            `SELECT id FROM treasury_deposit WHERE movement_id ${IN}`,
            whole
          ),
        ]),
      ];
      purge(
        TREASURY_TABLES.depositEvent,
        idsOf(
          `SELECT id FROM treasury_deposit_event WHERE deposit_id ${IN}`,
          deposits
        )
      );
      purge(TREASURY_TABLES.deposit, deposits);
      purge(
        TREASURY_TABLES.endorsement,
        idsOf(
          `SELECT id FROM treasury_endorsement WHERE cheque_id ${IN}`,
          cheques
        )
      );
      purge(
        TREASURY_TABLES.chequeEvent,
        idsOf(
          `SELECT id FROM treasury_cheque_event WHERE cheque_id ${IN}`,
          cheques
        )
      );
      purge(TREASURY_TABLES.cheque, cheques);
      purge(
        TREASURY_TABLES.batch,
        idsOf(
          `SELECT id FROM treasury_batch WHERE party_account_id ${IN}`,
          parties
        )
      );
      purge(TREASURY_TABLES.movement, whole);
      rebuildBalances([...taken.keys()]);
    });

export type { RemovePartyMoneyInput };
export { createPartyMoneyRemoval };
