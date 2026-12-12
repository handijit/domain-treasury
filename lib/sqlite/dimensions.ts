import { searchWords, uniqueKey } from "@handijitcom/data";
import type { SqlValue } from "@handijitcom/data/sqlite";
import type {
  Category,
  CategoryId,
  CategoryInput,
  CategoryPatch,
  CategoryQuery,
  CostCenterId,
  Dimension,
  DimensionInput,
  DimensionPatch,
  DimensionQuery,
  TreasuryApi,
  TreasuryRefusal,
  MovementInput,
  ProjectId,
} from "@handijitcom/domain-treasury";
import {
  validateCategoryInput,
  validateDimensionInput,
} from "@handijitcom/domain-treasury";
import { compareTr } from "@handijitcom/tr";

import type { Context } from "./context";

// The income and expense categories (a tree), the cost centers and the projects a movement is
// booked to (bookkeeping engine §3.3; membership funds map an expense category to a fund).

type CategoryRow = {
  id: CategoryId;
  version: number;
  kind: Category["kind"];
  name: string;
  parent_id: CategoryId | null;
  accounting_code: string | null;
  is_active: number;
  created_at: string;
  updated_at: string;
};

type DimensionRow = {
  id: string;
  version: number;
  code: string;
  name: string;
  is_active: number;
  note: string | null;
  created_at: string;
  updated_at: string;
};

const clean = (value: string | null | undefined): string | null =>
  value?.trim() || null;

/** The rules of the two flat lists: their table, store and refusals. */
type DimensionKind = {
  table: "treasury_cost_center" | "treasury_project";
  store: "costCenter" | "project";
  notFound: TreasuryRefusal;
};

const COST_CENTER: DimensionKind = {
  table: "treasury_cost_center",
  store: "costCenter",
  notFound: "COST_CENTER_NOT_FOUND",
};

const PROJECT: DimensionKind = {
  table: "treasury_project",
  store: "project",
  notFound: "PROJECT_NOT_FOUND",
};

/** What a movement's dimensions must be: live, active, and a category of the money's way. */
type MovementDimensions = Pick<
  MovementInput,
  "categoryId" | "costCenterId" | "projectId"
>;

/** The API part, and the check the movements make with it. */
type DimensionsPart = {
  api: Pick<
    TreasuryApi,
    | "listCategories"
    | "createCategory"
    | "updateCategory"
    | "listCostCenters"
    | "createCostCenter"
    | "updateCostCenter"
    | "listProjects"
    | "createProject"
    | "updateProject"
  >;
  assertMovementDimensions: (
    input: MovementDimensions,
    amount: number,
    eitherWay: boolean
  ) => void;
};

const createDimensions = (context: Context): DimensionsPart => {
  const { tx, texts, fail, invalid, stores } = context;

  // Categories ------------------------------------------------------------------------------

  const categoryRows = (): CategoryRow[] =>
    context.all<CategoryRow>(
      "SELECT * FROM treasury_category WHERE deleted_at IS NULL"
    );

  /** The tree in order (each after its parent, siblings by name) with depth and path. */
  const tree = (rows: readonly CategoryRow[]): Category[] => {
    const children = new Map<CategoryId | null, CategoryRow[]>();
    for (const row of rows) {
      const list = children.get(row.parent_id) ?? [];
      list.push(row);
      children.set(row.parent_id, list);
    }
    const out: Category[] = [];
    const walk = (parent: CategoryId | null, depth: number, path: string) => {
      const list = (children.get(parent) ?? []).sort(
        (a, b) =>
          // Siblings of a kind have distinct names (a unique index).
          (a.kind === "income" ? 0 : 1) - (b.kind === "income" ? 0 : 1) ||
          compareTr(a.name, b.name)
      );
      for (const row of list) {
        const here = path === "" ? row.name : `${path} / ${row.name}`;
        out.push({
          id: row.id,
          version: row.version,
          kind: row.kind,
          name: row.name,
          parentId: row.parent_id,
          accountingCode: row.accounting_code,
          isActive: row.is_active === 1,
          depth,
          path: here,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        });
        walk(row.id, depth + 1, here);
      }
    };
    walk(null, 0, "");
    return out;
  };

  const category = (id: CategoryId): Category =>
    tree(categoryRows()).find((each) => each.id === id) ??
    fail("CATEGORY_NOT_FOUND");

  const listCategories = ({
    kind,
    includeInactive,
  }: CategoryQuery = {}): Category[] =>
    tree(categoryRows()).filter(
      (each) =>
        (kind == null || each.kind === kind) &&
        (includeInactive === true || each.isActive)
    );

  const assertNameFree = (
    kind: Category["kind"],
    parentId: CategoryId | null,
    name: string,
    exceptId: CategoryId | null
  ): void => {
    if (
      context.get(
        `SELECT 1 FROM treasury_category WHERE kind = ? AND IFNULL(parent_id, '') = ? AND name_key = ?
           AND deleted_at IS NULL AND id IS NOT ?`,
        kind,
        parentId ?? "",
        uniqueKey(name),
        exceptId
      ) !== undefined
    )
      fail("DUPLICATE_CATEGORY", { name });
  };

  const assertParent = (
    kind: Category["kind"],
    parentId: CategoryId | null,
    selfId: CategoryId | null
  ): void => {
    if (parentId === null) return;
    const parent = category(parentId);
    if (parent.kind !== kind)
      invalid({ parentId: texts.validation.categoryParentKind });
    // Up the parent's chain: the category itself there would close a loop.
    for (let at: CategoryId | null = parentId; at !== null;) {
      if (at === selfId) fail("CATEGORY_CYCLE");
      at = category(at).parentId;
    }
  };

  const createCategory = (input: CategoryInput): Category =>
    tx(() => {
      invalid(validateCategoryInput(input, true, texts));
      const name = input.name.trim();
      const parentId = input.parentId ?? null;
      assertParent(input.kind, parentId, null);
      assertNameFree(input.kind, parentId, name, null);
      const row = stores.category.insert({
        kind: input.kind,
        name,
        name_key: uniqueKey(name),
        parent_id: parentId,
        accounting_code: clean(input.accountingCode),
        is_active: true,
      });
      return category(row.id as CategoryId);
    });

  const updateCategory = (
    id: CategoryId,
    version: number,
    patch: CategoryPatch
  ): Category =>
    tx(() => {
      const current = category(id);
      invalid(validateCategoryInput(patch, false, texts));
      const name = patch.name === undefined ? current.name : patch.name.trim();
      const parentId =
        patch.parentId === undefined ? current.parentId : patch.parentId;
      if (patch.parentId !== undefined)
        assertParent(current.kind, parentId, id);
      assertNameFree(current.kind, parentId, name, id);
      const changes: Record<string, unknown> = {
        name,
        name_key: uniqueKey(name),
        parent_id: parentId,
      };
      if (patch.accountingCode !== undefined)
        changes.accounting_code = clean(patch.accountingCode);
      if (patch.isActive !== undefined) changes.is_active = patch.isActive;
      stores.category.update(id, version, changes);
      return category(id);
    });

  // Cost centers and projects ---------------------------------------------------------------

  const toDimension = <I extends CostCenterId | ProjectId>(
    row: DimensionRow
  ): Dimension<I> => ({
    id: row.id as I,
    version: row.version,
    code: row.code,
    name: row.name,
    isActive: row.is_active === 1,
    note: row.note,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });

  const dimensionOf = <I extends CostCenterId | ProjectId>(
    kind: DimensionKind,
    id: string
  ): Dimension<I> => {
    const row = context.get<DimensionRow>(
      `SELECT * FROM ${kind.table} WHERE id = ? AND deleted_at IS NULL`,
      id
    );
    return row === undefined ? fail(kind.notFound) : toDimension<I>(row);
  };

  const listDimensions = <I extends CostCenterId | ProjectId>(
    kind: DimensionKind,
    { includeInactive, search }: DimensionQuery = {}
  ): Dimension<I>[] => {
    const where = ["deleted_at IS NULL"];
    const params: SqlValue[] = [];
    if (includeInactive !== true) where.push("is_active = 1");
    for (const word of searchWords(search ?? "", 8)) {
      where.push("search LIKE ?");
      params.push(`%${word}%`);
    }
    return context
      .all<DimensionRow>(
        `SELECT * FROM ${kind.table} WHERE ${where.join(" AND ")}`,
        ...params
      )
      .map((row) => toDimension<I>(row))
      .sort(
        // Live codes are distinct, folded (a unique index).
        (a, b) => compareTr(a.code, b.code)
      );
  };

  const assertCodeFree = (
    kind: DimensionKind,
    code: string,
    exceptId: string | null
  ): void => {
    if (
      context.get(
        `SELECT 1 FROM ${kind.table} WHERE code_key = ? AND deleted_at IS NULL AND id IS NOT ?`,
        uniqueKey(code),
        exceptId
      ) !== undefined
    )
      fail("DUPLICATE_RECORD_CODE", { code });
  };

  const createDimension = <I extends CostCenterId | ProjectId>(
    kind: DimensionKind,
    input: DimensionInput
  ): Dimension<I> =>
    tx(() => {
      invalid(validateDimensionInput(input, true, texts));
      const code = input.code.trim();
      assertCodeFree(kind, code, null);
      const row = stores[kind.store].insert({
        code,
        code_key: uniqueKey(code),
        name: input.name.trim(),
        is_active: true,
        note: clean(input.note),
      });
      return dimensionOf<I>(kind, row.id as string);
    });

  const updateDimension = <I extends CostCenterId | ProjectId>(
    kind: DimensionKind,
    id: I,
    version: number,
    patch: DimensionPatch
  ): Dimension<I> =>
    tx(() => {
      dimensionOf<I>(kind, id);
      invalid(validateDimensionInput(patch, false, texts));
      const changes: Record<string, unknown> = {};
      if (patch.code !== undefined) {
        const code = patch.code.trim();
        assertCodeFree(kind, code, id);
        changes.code = code;
        changes.code_key = uniqueKey(code);
      }
      if (patch.name !== undefined) changes.name = patch.name.trim();
      if (patch.note !== undefined) changes.note = clean(patch.note);
      if (patch.isActive !== undefined) changes.is_active = patch.isActive;
      stores[kind.store].update(id, version, changes);
      return dimensionOf<I>(kind, id);
    });

  // A movement's dimensions -----------------------------------------------------------------

  /**
   * Refuses a movement's category, cost center or project that is gone or out of use, and a
   * category of the other way (an income category on money out) unless the kind goes either
   * way (a correction: an expense refunded counts down its expense category).
   */
  const assertMovementDimensions = (
    input: MovementDimensions,
    amount: number,
    eitherWay: boolean
  ): void => {
    const live = (found: { isActive: boolean; name: string }): void => {
      if (!found.isActive) fail("RECORD_INACTIVE", { name: found.name });
    };
    if (input.categoryId != null) {
      const found = category(input.categoryId);
      live(found);
      if (!eitherWay && found.kind !== (amount > 0 ? "income" : "expense"))
        invalid({ categoryId: texts.validation.categoryKind });
    }
    if (input.costCenterId != null)
      live(dimensionOf(COST_CENTER, input.costCenterId));
    if (input.projectId != null) live(dimensionOf(PROJECT, input.projectId));
  };

  const api: DimensionsPart["api"] = {
    listCategories,
    createCategory,
    updateCategory,
    listCostCenters: (query) => listDimensions(COST_CENTER, query),
    createCostCenter: (input) => createDimension(COST_CENTER, input),
    updateCostCenter: (id, version, patch) =>
      updateDimension(COST_CENTER, id, version, patch),
    listProjects: (query) => listDimensions(PROJECT, query),
    createProject: (input) => createDimension(PROJECT, input),
    updateProject: (id, version, patch) =>
      updateDimension(PROJECT, id, version, patch),
  };
  return { api, assertMovementDimensions };
};

export { createDimensions };
