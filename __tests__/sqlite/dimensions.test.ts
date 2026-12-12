import { asPct2 } from "@handijitcom/decimal";
import { describe, expect, test } from "vitest";

import { fieldErrorsOf, TREASURY_TEXTS } from "../../lib/index";
import type {
  CategoryId,
  CostCenterId,
  TreasuryError,
  ProjectId,
} from "../../lib/index";
import { MISSING, setup, tl } from "../support/treasury";

const errorOf = (work: () => unknown): TreasuryError => {
  try {
    work();
  } catch (error) {
    return error as TreasuryError;
  }
  throw new Error("expected a refusal");
};

const v = TREASURY_TEXTS.validation;

describe("categories", () => {
  test("a tree lists each category after its parent, income first, siblings in Turkish order", () => {
    const { service } = setup();
    const rent = service.createCategory({
      kind: "expense",
      name: " Kira ",
      accountingCode: " 770.01 ",
    });
    const office = service.createCategory({
      kind: "expense",
      name: "Ofis",
      parentId: rent.id,
    });
    const sales = service.createCategory({ kind: "income", name: "Satış" });
    service.createCategory({ kind: "expense", name: "Çay" });
    expect(rent).toMatchObject({
      version: 1,
      name: "Kira",
      accountingCode: "770.01",
      parentId: null,
      depth: 0,
      path: "Kira",
      isActive: true,
    });
    expect(office).toMatchObject({ depth: 1, path: "Kira / Ofis" });
    expect(service.listCategories().map((each) => each.path)).toEqual([
      "Satış",
      "Çay",
      "Kira",
      "Kira / Ofis",
    ]);
    expect(
      service.listCategories({ kind: "income" }).map((each) => each.id)
    ).toEqual([sales.id]);
  });

  test("a name is unique among its siblings of a kind, folded; a parent is of the same kind and no loop forms", () => {
    const { service } = setup();
    const rent = service.createCategory({ kind: "expense", name: "Kira" });
    const office = service.createCategory({
      kind: "expense",
      name: "Ofis",
      parentId: rent.id,
    });
    expect(
      errorOf(() => service.createCategory({ kind: "expense", name: "KİRA" }))
        .details["reason"]
    ).toBe("DUPLICATE_CATEGORY");
    // The same name elsewhere is another category.
    expect(service.createCategory({ kind: "income", name: "Kira" }).kind).toBe(
      "income"
    );
    service.createCategory({
      kind: "expense",
      name: "Kira",
      parentId: office.id,
    });
    const income = service.createCategory({ kind: "income", name: "Faiz" });
    const wrongKind = errorOf(() =>
      service.createCategory({
        kind: "expense",
        name: "X",
        parentId: income.id,
      })
    );
    expect(fieldErrorsOf(wrongKind.fields)).toEqual({
      parentId: v.categoryParentKind,
    });
    expect(
      errorOf(() =>
        service.updateCategory(rent.id, rent.version, { parentId: office.id })
      ).details["reason"]
    ).toBe("CATEGORY_CYCLE");
    expect(
      errorOf(() =>
        service.updateCategory(rent.id, rent.version, { parentId: rent.id })
      ).details["reason"]
    ).toBe("CATEGORY_CYCLE");
    expect(
      errorOf(() =>
        service.createCategory({
          kind: "expense",
          name: "Y",
          parentId: MISSING as CategoryId,
        })
      ).details["reason"]
    ).toBe("CATEGORY_NOT_FOUND");
  });

  test("an edit renames, moves, recodes and retires a category under the lock", () => {
    const { service } = setup();
    const a = service.createCategory({ kind: "expense", name: "A" });
    const b = service.createCategory({ kind: "expense", name: "B" });
    const moved = service.updateCategory(b.id, b.version, {
      name: " Bb ",
      parentId: a.id,
      accountingCode: "",
      isActive: false,
    });
    expect(moved).toMatchObject({
      version: 2,
      name: "Bb",
      parentId: a.id,
      accountingCode: null,
      isActive: false,
      path: "A / Bb",
    });
    expect(service.listCategories().map((each) => each.name)).toEqual(["A"]);
    expect(
      service.listCategories({ includeInactive: true }).map((each) => each.name)
    ).toEqual(["A", "Bb"]);
    // Nothing given: the category stays as it is.
    expect(service.updateCategory(a.id, a.version, {})).toMatchObject({
      name: "A",
      version: 1,
    });
    const refused = errorOf(() =>
      service.createCategory({ kind: "x" as never, name: " " })
    );
    expect(fieldErrorsOf(refused.fields)).toEqual({
      kind: v.required,
      name: v.required,
    });
    expect(
      fieldErrorsOf(
        errorOf(() =>
          service.updateCategory(a.id, a.version, {
            name: "",
            parentId: "x" as CategoryId,
            accountingCode: "1".repeat(41),
          })
        ).fields
      )
    ).toEqual({
      name: v.required,
      parentId: v.required,
      accountingCode: "En çok 40 karakter yazın.",
    });
    expect(
      errorOf(() =>
        service.updateCategory(MISSING as CategoryId, 1, { name: "Z" })
      ).details["reason"]
    ).toBe("CATEGORY_NOT_FOUND");
  });
});

describe("cost centers and projects", () => {
  test("a code is unique among live ones, folded; lists are by code and searchable", () => {
    const { service } = setup();
    const center = service.createCostCenter({
      code: " ist ",
      name: " İstanbul ",
      note: " şube ",
    });
    service.createCostCenter({ code: "ANK", name: "Ankara" });
    expect(center).toMatchObject({
      version: 1,
      code: "ist",
      name: "İstanbul",
      note: "şube",
      isActive: true,
    });
    expect(
      errorOf(() => service.createCostCenter({ code: "IST", name: "x" }))
        .details["reason"]
    ).toBe("DUPLICATE_RECORD_CODE");
    expect(service.listCostCenters().map((each) => each.code)).toEqual([
      "ANK",
      "ist",
    ]);
    expect(
      service.listCostCenters({ search: "istanbul" }).map((each) => each.id)
    ).toEqual([center.id]);
    const changed = service.updateCostCenter(center.id, center.version, {
      code: "IST2",
      name: "Avrupa",
      note: null,
      isActive: false,
    });
    expect(changed).toMatchObject({
      code: "IST2",
      name: "Avrupa",
      note: null,
      isActive: false,
    });
    expect(service.listCostCenters()).toHaveLength(1);
    expect(service.listCostCenters({ includeInactive: true })).toHaveLength(2);
    expect(
      errorOf(() =>
        service.updateCostCenter(changed.id, changed.version, { code: "ank" })
      ).details["reason"]
    ).toBe("DUPLICATE_RECORD_CODE");
    expect(
      errorOf(() => service.updateCostCenter(MISSING as CostCenterId, 1, {}))
        .details["reason"]
    ).toBe("COST_CENTER_NOT_FOUND");
    expect(service.updateCostCenter(changed.id, changed.version, {})).toEqual(
      changed
    );
  });

  test("projects follow the same rules and refuse an empty code or name", () => {
    const { service } = setup();
    const project = service.createProject({ code: "P1", name: "Yeni şube" });
    expect(service.listProjects()).toEqual([project]);
    expect(
      service.updateProject(project.id, project.version, { name: "Şube" }).name
    ).toBe("Şube");
    expect(
      errorOf(() => service.updateProject(MISSING as ProjectId, 1, {})).details[
        "reason"
      ]
    ).toBe("PROJECT_NOT_FOUND");
    expect(
      fieldErrorsOf(
        errorOf(() =>
          service.createProject({ code: "", name: "", note: "n".repeat(501) })
        ).fields
      )
    ).toEqual({
      code: v.required,
      name: v.required,
      note: "En çok 500 karakter yazın.",
    });
    expect(
      fieldErrorsOf(
        errorOf(() =>
          service.updateProject(project.id, 2, {
            code: "1".repeat(21),
            name: " ",
          })
        ).fields
      )
    ).toEqual({ code: "En çok 20 karakter yazın.", name: v.required });
  });
});

describe("a movement's category, cost center, project and VAT", () => {
  test("they are kept, the VAT inside the amount is worked out at its rate, and a reversal carries them", () => {
    const { service } = setup();
    const till = service.createAccount({
      kind: "cash",
      name: "Treasury",
      openingBalance: tl(10_000),
    });
    const rent = service.createCategory({ kind: "expense", name: "Kira" });
    const center = service.createCostCenter({ code: "M", name: "Merkez" });
    const project = service.createProject({ code: "P", name: "Proje" });
    const expense = service.recordMovement({
      accountId: till.id,
      kind: "expense",
      amount: tl(1_200),
      date: "2026-11-12",
      categoryId: rent.id,
      costCenterId: center.id,
      projectId: project.id,
      vatRate: asPct2(2_000),
      documentRefType: "belge.document",
      documentRefId: MISSING,
      statementLineId: MISSING,
    });
    expect(expense).toMatchObject({
      amount: tl(-1_200),
      categoryId: rent.id,
      costCenterId: center.id,
      projectId: project.id,
      vatRate: 2_000,
      // 1.200,00 × 20 / 120 = 200,00
      vatAmount: tl(200),
      documentRefType: "belge.document",
      documentRefId: MISSING,
      statementLineId: MISSING,
      printedSeries: null,
      printedNo: null,
    });
    const [reversal] = service.reverseMovement(expense.id, { reason: "x" });
    expect(reversal).toMatchObject({
      amount: tl(1_200),
      categoryId: rent.id,
      costCenterId: center.id,
      projectId: project.id,
      vatAmount: tl(200),
      documentRefType: "belge.document",
      statementLineId: null,
    });
  });

  test("the VAT rounds half away from zero at its edges; a given VAT is kept; none without a rate", () => {
    const { service } = setup();
    const till = service.createAccount({
      kind: "cash",
      name: "Treasury",
      openingBalance: tl(10_000),
    });
    const out = (amount: number, vatRate: number, vatAmount?: number) =>
      service.recordMovement({
        accountId: till.id,
        kind: "expense",
        amount: amount as never,
        date: "2026-11-12",
        vatRate: asPct2(vatRate),
        ...(vatAmount === undefined ? {} : { vatAmount: vatAmount as never }),
      });
    // 1 kuruş at %20: 1/6 of a kuruş rounds to 0; 3 kuruş: 0,5 rounds up to 1.
    expect(out(1, 2_000).vatAmount).toBe(0);
    expect(out(3, 2_000).vatAmount).toBe(1);
    expect(out(100, 0).vatAmount).toBe(0);
    // %100: half the gross.
    expect(out(1_001, 10_000).vatAmount).toBe(501);
    expect(out(1_000, 2_000, 150).vatAmount).toBe(150);
    expect(out(1_000, 2_000, 1_000).vatAmount).toBe(1_000);
    expect(
      service.recordMovement({
        accountId: till.id,
        kind: "expense",
        amount: tl(1),
        date: "2026-11-12",
      })
    ).toMatchObject({ vatRate: null, vatAmount: null });
    const refused = errorOf(() =>
      service.recordMovement({
        accountId: till.id,
        kind: "expense",
        amount: tl(10),
        date: "2026-11-12",
        vatRate: asPct2(10_001),
        vatAmount: tl(11),
      })
    );
    expect(fieldErrorsOf(refused.fields)).toEqual({
      vatRate: v.invalidVatRate,
      vatAmount: v.vatTooLarge,
    });
    expect(
      fieldErrorsOf(
        errorOf(() =>
          service.recordMovement({
            accountId: till.id,
            kind: "expense",
            amount: tl(10),
            date: "2026-11-12",
            vatAmount: tl(1),
          })
        ).fields
      )
    ).toEqual({ vatAmount: v.vatNeedsRate });
    expect(
      fieldErrorsOf(
        errorOf(() =>
          service.recordMovement({
            accountId: till.id,
            kind: "expense",
            amount: tl(10),
            date: "2026-11-12",
            vatRate: asPct2(-1),
            vatAmount: -1 as never,
          })
        ).fields
      )
    ).toEqual({
      vatRate: v.invalidVatRate,
      vatAmount: v.amountPositive,
    });
  });

  test("a category of the other way, a retired one and a missing reference are refused", () => {
    const { service } = setup();
    const till = service.createAccount({
      kind: "cash",
      name: "Treasury",
      openingBalance: tl(100),
    });
    const sales = service.createCategory({ kind: "income", name: "Satış" });
    const rent = service.createCategory({ kind: "expense", name: "Kira" });
    const base = {
      accountId: till.id,
      amount: tl(1),
      date: "2026-11-12",
    } as const;
    expect(
      fieldErrorsOf(
        errorOf(() =>
          service.recordMovement({
            ...base,
            kind: "expense",
            categoryId: sales.id,
          })
        ).fields
      )
    ).toEqual({ categoryId: v.categoryKind });
    expect(
      fieldErrorsOf(
        errorOf(() =>
          service.recordMovement({
            ...base,
            kind: "income",
            categoryId: rent.id,
          })
        ).fields
      )
    ).toEqual({ categoryId: v.categoryKind });
    expect(
      service.recordMovement({ ...base, kind: "income", categoryId: sales.id })
        .categoryId
    ).toBe(sales.id);
    service.updateCategory(rent.id, rent.version, { isActive: false });
    expect(
      errorOf(() =>
        service.recordMovement({
          ...base,
          kind: "expense",
          categoryId: rent.id,
        })
      ).details["reason"]
    ).toBe("RECORD_INACTIVE");
    const center = service.createCostCenter({ code: "C", name: "C" });
    service.updateCostCenter(center.id, center.version, { isActive: false });
    expect(
      errorOf(() =>
        service.recordMovement({
          ...base,
          kind: "expense",
          costCenterId: center.id,
        })
      ).details["reason"]
    ).toBe("RECORD_INACTIVE");
    expect(
      errorOf(() =>
        service.recordMovement({
          ...base,
          kind: "expense",
          projectId: MISSING as ProjectId,
        })
      ).details["reason"]
    ).toBe("PROJECT_NOT_FOUND");
    expect(
      fieldErrorsOf(
        errorOf(() =>
          service.recordMovement({
            ...base,
            kind: "expense",
            categoryId: "x" as CategoryId,
            costCenterId: "x" as CostCenterId,
            projectId: "x" as ProjectId,
            statementLineId: "x",
            documentRefType: "Belge",
            documentRefId: "x",
          })
        ).fields
      )
    ).toEqual({
      categoryId: v.required,
      costCenterId: v.required,
      projectId: v.required,
      statementLineId: v.required,
      documentRefType: v.invalidSourceType,
      documentRefId: v.invalidSourceId,
    });
    expect(
      fieldErrorsOf(
        errorOf(() =>
          service.recordMovement({
            ...base,
            kind: "expense",
            documentRefId: MISSING,
          })
        ).fields
      )
    ).toEqual({ documentRefType: v.required });
    expect(
      fieldErrorsOf(
        errorOf(() =>
          service.recordMovement({
            ...base,
            kind: "expense",
            documentRefType: "belge.document",
          })
        ).fields
      )
    ).toEqual({ documentRefId: v.required });
  });
});
