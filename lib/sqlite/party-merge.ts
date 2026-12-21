import type { PartyAccountId } from "@handijitcom/domain-treasury";

import type { Context } from "./context";
import { TREASURY_TABLES } from "./tables";

/** Every column of this package that names a party account, from the tables' declarations. */
const PARTY_COLUMNS = Object.values(TREASURY_TABLES).flatMap((table) =>
  Object.entries(table.columns).flatMap(([column, definition]) =>
    "references" in definition && definition.references === "party_account"
      ? [{ table: table.name, column }]
      : []
  )
);

/**
 * Moves every line, cheque, batch and deposit of one party account to another: domain-party's
 * `onAccountMerge` calls it when it merges two accounts. The party movements keep their ids, so
 * a line's `party_movement_id` stays right; amounts, numbers and the names printed on receipts
 * do not change. Each moved row is journaled, as data's `mergeRecords` does. Answers how many
 * rows moved per `table.column`.
 */
const createPartyMerge =
  (context: Context) =>
  (
    fromId: PartyAccountId,
    toId: PartyAccountId,
    reason: string | null = null
  ): Record<string, number> =>
    context.tx(() => {
      if (fromId === toId)
        throw new TypeError(
          "movePartyAccount: an account cannot be moved to itself"
        );
      const moved: Record<string, number> = {};
      for (const { table, column } of PARTY_COLUMNS) {
        const rows = context.all<{ id: string }>(
          `SELECT id FROM ${table} WHERE ${column} = ?`,
          fromId
        );
        for (const { id } of rows) {
          context.run(
            `UPDATE ${table} SET ${column} = ? WHERE id = ?`,
            toId,
            id
          );
          context.data.journal.append({
            table,
            rowId: id,
            op: "update",
            version: null,
            changes: { [column]: [fromId, toId] },
            reason,
          });
        }
        moved[`${table}.${column}`] = rows.length;
      }
      return moved;
    });

export { createPartyMerge };
