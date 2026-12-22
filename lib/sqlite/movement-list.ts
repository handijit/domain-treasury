import { searchWords } from "@handijitcom/data";
import type { SqlValue } from "@handijitcom/data/sqlite";
import type { Movement as PartyMovement } from "@handijitcom/domain-party";
import type {
  AccountKind,
  MovementId,
  MovementListRow,
  TreasuryApi,
} from "@handijitcom/domain-treasury";

import type { Context } from "./context";
import type { MovementRow } from "./rows";
import { ACCOUNT_KIND_SQL, MOVEMENT_COLUMNS, toMovement } from "./rows";
import { DAY_CLOSED_SQL, TAKEN_BACK_SQL, undoOf } from "./undo";

/** The movement's columns, of the table named `m`. */
const COLUMNS = MOVEMENT_COLUMNS.split(",")
  .map((column) => `m.${column.trim()}`)
  .join(", ");

type ListedRow = MovementRow & {
  account_name: string;
  account_kind: AccountKind;
  taken_back_by: MovementId | null;
  is_day_closed: number;
};

/** The movements across accounts, and the down payments that stand. */
const createMovementList = (
  context: Context
): Pick<TreasuryApi, "movements" | "downPayments"> => {
  const movements: TreasuryApi["movements"] = (query = {}) => {
    const where: string[] = [];
    const params: SqlValue[] = [];
    const add = (sql: string, ...values: SqlValue[]): void => {
      where.push(sql);
      params.push(...values);
    };
    const oneOf = (sql: string, values: readonly string[]): void => {
      add(`${sql} IN (SELECT value FROM json_each(?))`, JSON.stringify(values));
    };
    if (query.ids != null) oneOf("m.id", query.ids);
    if (query.categoryIds != null) oneOf("m.category_id", query.categoryIds);
    if (query.onlyStanding === true)
      where.push("m.reversed_by IS NULL AND m.reversal_of IS NULL");
    if (query.from != null) add("m.date >= ?", query.from);
    if (query.to != null) add("m.date <= ?", query.to);
    if (query.accountId != null) add("m.account_id = ?", query.accountId);
    if (query.accountKinds != null) oneOf(ACCOUNT_KIND_SQL, query.accountKinds);
    if (query.kinds != null) oneOf("m.kind", query.kinds);
    if (query.partyAccountId != null)
      add("m.party_account_id = ?", query.partyAccountId);
    if (query.sourceType != null)
      add(
        "m.source_type = ? AND m.source_id = ?",
        query.sourceType,
        query.sourceId ?? ""
      );
    for (const word of searchWords(query.search ?? "", 8))
      add("m.search LIKE ?", `%${word}%`);
    // An account taken back has only its opening and the reversal, and no screen to open.
    const from = `FROM treasury_movement m
      JOIN treasury_account a ON a.id = m.account_id AND a.deleted_at IS NULL
      ${where.length === 0 ? "" : `WHERE ${where.join(" AND ")}`}`;
    const { countLimit } = query;
    const { count } = context.get<{ count: number }>(
      `SELECT COUNT(*) AS count FROM (SELECT 1 ${from} LIMIT ?)`,
      ...params,
      countLimit === undefined ? -1 : countLimit + 1
    ) as { count: number };
    const rows = context
      .all<ListedRow>(
        `SELECT ${COLUMNS}, a.name AS account_name, ${ACCOUNT_KIND_SQL} AS account_kind,
           ${TAKEN_BACK_SQL} AS taken_back_by, ${DAY_CLOSED_SQL} AS is_day_closed
         ${from} ORDER BY m.date DESC, m.created_at DESC, m.id DESC LIMIT ? OFFSET ?`,
        ...params,
        Math.min(Math.max(query.limit ?? 200, 1), 1000),
        Math.max(query.offset ?? 0, 0)
      )
      .map((row): MovementListRow => {
        const movement = toMovement(row);
        return {
          ...movement,
          accountName: row.account_name,
          accountKind: row.account_kind,
          takenBackBy: row.taken_back_by,
          undo: undoOf(context, movement, {
            takenBackBy: row.taken_back_by,
            isDayClosed: row.is_day_closed === 1,
          }),
        };
      });
    return countLimit !== undefined && count > countLimit
      ? { rows, total: countLimit, isTotalCapped: true }
      : { rows, total: count };
  };

  const downPayments: TreasuryApi["downPayments"] = (query = {}) => {
    const where = [
      "m.kind = 'down_payment' AND m.reversed_by IS NULL AND m.reversal_of IS NULL",
      `${TAKEN_BACK_SQL} IS NULL`,
    ];
    const params: SqlValue[] = [];
    if (query.sourceType != null) {
      where.push("m.source_type = ? AND m.source_id = ?");
      params.push(query.sourceType, query.sourceId ?? "");
    }
    if (query.partyAccountId != null) {
      where.push("m.party_account_id = ?");
      params.push(query.partyAccountId);
    }
    return context
      .all<MovementRow>(
        `SELECT ${COLUMNS} FROM treasury_movement m WHERE ${where.join(" AND ")}
         ORDER BY m.date, m.created_at, m.id`,
        ...params
      )
      .map((row) => {
        const movement = toMovement(row);
        if (movement.partyMovementId === null)
          return {
            ...movement,
            open: movement.amount,
            openCurrency: movement.currency,
          };
        // The posting is there as long as the line names it (a foreign key).
        const posted = context
          .ledger()
          .get(movement.partyMovementId) as PartyMovement;
        return {
          ...movement,
          open: posted.openAmount,
          openCurrency: posted.currency,
        };
      });
  };

  return { movements, downPayments };
};

export { createMovementList };
