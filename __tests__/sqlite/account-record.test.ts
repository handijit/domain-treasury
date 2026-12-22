import { defineRecord, serviceRecordOps } from "@handijitcom/engine-kit";
import { describe, expect, test } from "vitest";

import { ACCOUNT_FIELDS, TREASURY_TEXTS } from "../../lib/index";
import { accountRecord } from "../../lib/sqlite";
import type { AccountRecordOptions } from "../../lib/sqlite";
import { setup, tl } from "../support/treasury";

type Row = Record<string, unknown> & { id: string; version: number };
type Answer<T> = { ok: true; value: T } | { ok: false; error: unknown };

const { settlement_account_id, ...FIELDS } = ACCOUNT_FIELDS;

const ACCOUNT = defineRecord({
  id: "account",
  module: "billing",
  class: "main",
  channel: "billing.account",
  terms: { one: "account", many: "account.plural" },
  fields: { ...FIELDS, settlement_account_id },
  title: "name",
  list: {
    columns: [
      { field: "name" },
      { field: "kind" },
      { field: "balance" },
      { field: "code" },
    ],
    defaultSort: { field: "name", direction: "asc" },
    filters: [
      { id: "kind", label: "Tür", field: "kind", kind: "choice" },
      {
        id: "active",
        label: "Kullanımda",
        field: "is_active",
        kind: "boolean",
      },
    ],
  },
  import: false,
  export: false,
  print: false,
  permissions: { read: "billing.read", write: "billing.write" },
});

const open = (options?: AccountRecordOptions) => {
  const world = setup();
  const record = accountRecord(world.service, options);
  const list = (
    query: Partial<Parameters<typeof record.list>[0]> = {}
  ): string[] =>
    record
      .list({
        search: "",
        filters: {},
        sort: { field: "name", direction: "asc" },
        offset: 0,
        limit: 50,
        ...query,
      })
      .rows.map((row) => row["name"] as string);
  const save = (
    values: Record<string, unknown>,
    previous: Row | null = null
  ): Row =>
    record.get(
      record.save(
        {
          id: previous?.id ?? null,
          version: previous?.version ?? null,
          values,
        },
        previous
      )
    ) as Row;
  return { ...world, record, list, save };
};

const issuesOf = (work: () => unknown): Record<string, string> => {
  try {
    work();
  } catch (error) {
    return Object.fromEntries(
      (error as { fields: { field: string; message: string }[] }).fields.map(
        ({ field, message }) => [field, message]
      )
    );
  }
  throw new Error("expected a refusal");
};

describe("the accounts as a record", () => {
  test("engine-kit's channels read and write it", () => {
    const { data, service } = setup();
    const ops = serviceRecordOps(ACCOUNT, accountRecord(service), {
      track: (_label, work) => data.transaction(work),
    });
    const call = (action: string, input: unknown): unknown =>
      ops[`billing.account:${action}`]?.(input);
    const saved = call("save", {
      name: "Kuyum kasası",
      currency: "HAS-G",
      kind: "cash",
    }) as Answer<Row> | Row;
    expect(JSON.stringify(saved)).toContain("Kuyum kasası");
    expect(service.listAccounts()[0]).toMatchObject({ currency: "HAS-G" });
    expect(JSON.stringify(call("list", {}))).toContain("Kuyum kasası");
    expect(
      JSON.stringify(call("list", { filters: { active: false } }))
    ).not.toContain("Kuyum kasası");
  });

  test("a save writes only what the form shows: the hidden IBAN and limit stay", () => {
    const { service, save } = open();
    const account = service.createAccount({
      kind: "bank",
      name: "Ziraat",
      code: "Z1",
      iban: "TR330006100519786457841326",
      creditLimit: tl(100),
      note: "ana hesap",
    });
    const before = {
      id: account.id,
      version: account.version,
      is_active: true,
    };
    const after = save({ name: "Ziraat Kadıköy", is_active: true }, before);
    expect(after).toMatchObject({
      name: "Ziraat Kadıköy",
      code: "Z1",
      iban: "TR330006100519786457841326",
      credit_limit: tl(100),
      note: "ana hesap",
      is_active: true,
    });
    // Emptied in the form: cleared. Only the switch: nothing else is written.
    expect(save({ code: null }, after)["code"]).toBeNull();
    const now = service.getAccount(account.id);
    expect(
      save(
        { is_active: false },
        { id: now.id, version: now.version, is_active: true }
      )
    ).toMatchObject({ is_active: false, name: "Ziraat Kadıköy" });
    expect(
      issuesOf(() =>
        save({ name: null }, { ...after, version: now.version + 1 })
      )
    ).toEqual({ name: TREASURY_TEXTS.validation.required });
  });

  test("the kind, the currency and the opening balance are set once", () => {
    const { save } = open({ kinds: ["cash", "bank"] });
    const till = save({
      name: "Kasa",
      opening_balance: tl(5),
      is_active: true,
    });
    expect(till).toMatchObject({
      kind: "cash",
      currency: "TRY",
      balance: tl(5),
    });
    expect(
      issuesOf(() =>
        save({ kind: "bank", currency: "USD", opening_balance: tl(1) }, till)
      )
    ).toEqual({
      kind: TREASURY_TEXTS.validation.fixedAfterCreate,
      currency: TREASURY_TEXTS.validation.fixedAfterCreate,
      opening_balance: TREASURY_TEXTS.validation.fixedAfterCreate,
    });
    expect(
      save({ kind: "cash", currency: "TRY", opening_balance: null }, till).id
    ).toBe(till.id);
    expect(save({ name: "Eski", is_active: false })["is_active"]).toBe(false);
    expect(issuesOf(() => save({}))).toHaveProperty("name");
  });

  test("an opening balance is dated by the program's day", () => {
    const { service, save } = open({ today: () => "2026-10-01" });
    const { id } = save({ name: "Kasa", opening_balance: tl(5) });
    expect(service.statement({ accountId: id as never }).rows).toMatchObject([
      { date: "2026-10-01", amount: tl(5) },
    ]);
  });

  test("lists its kinds in Turkish order, by the column asked, filtered and paged", () => {
    const { service, record, list } = open({ kinds: ["cash", "bank"] });
    service.createAccount({ kind: "cash", name: "Şube", code: "B" });
    service.createAccount({
      kind: "cash",
      name: "Çarşı",
      openingBalance: tl(9),
    });
    service.createAccount({ kind: "bank", name: "Ziraat", code: "A" });
    const pos = service.createAccount({ kind: "pos", name: "POS" });
    expect(list()).toEqual(["Çarşı", "Şube", "Ziraat"]);
    expect(list({ sort: { field: "name", direction: "desc" } })).toEqual([
      "Ziraat",
      "Şube",
      "Çarşı",
    ]);
    expect(list({ sort: { field: "balance", direction: "desc" } })[0]).toBe(
      "Çarşı"
    );
    // No code comes last either way.
    expect(list({ sort: { field: "code", direction: "asc" } })).toEqual([
      "Ziraat",
      "Şube",
      "Çarşı",
    ]);
    expect(list({ sort: { field: "code", direction: "desc" } })).toEqual([
      "Şube",
      "Ziraat",
      "Çarşı",
    ]);
    expect(list({ search: "ŞUBE" })).toEqual(["Şube"]);
    expect(list({ filters: { kind: ["bank"], active: true } })).toEqual([
      "Ziraat",
    ]);
    expect(list({ filters: { kind: [], active: false } })).toEqual([]);
    expect(list({ filters: { balance: { from: 1 } } })).toHaveLength(3);
    expect(list({ offset: 1, limit: 1 })).toEqual(["Şube"]);
    expect(record.get(pos.id)).toBeNull();
  });

  test("a removal makes it passive; an import's undo takes the account away with its opening balance", () => {
    const { service, record, save } = open();
    const till = save({ name: "Boş" });
    record.remove(till);
    expect(service.getAccount(till.id as never).isActive).toBe(false);
    const imported = save({ name: "Aktarılan", opening_balance: tl(5) });
    expect(() => record.remove(imported)).toThrow(/sıfır değil/);
    record.undoInsert(imported);
    expect(record.get(imported.id)).toBeNull();
    // Used since: the user's money keeps it.
    const used = save({ name: "Kullanılan", opening_balance: tl(5) });
    service.recordMovement({
      accountId: used.id as never,
      kind: "income",
      amount: tl(1),
      date: "2026-11-12",
    });
    expect(() => record.undoInsert(used)).toThrow(/sıfır değil/);
  });

  test("an account taken back leaves nothing in the way of the same row again", () => {
    const { record, save, service } = open();
    const row = { name: "Merkez", code: "M1", opening_balance: tl(5) };
    record.undoInsert(save(row));
    record.undoInsert(save({ name: "Açılışsız", code: "M2" }));
    expect(service.listAccounts({ includeInactive: true })).toEqual([]);
    expect(service.movements().rows).toEqual([]);
    const again = save(row);
    expect(service.listAccounts().map(({ id }) => id)).toEqual([again.id]);
    // Its cash day was opened: it stays, passive and without the money of the file.
    const till = save({ name: "Kasa 2", opening_balance: tl(5) });
    service.openSession({ accountId: till.id as never, date: "2026-11-12" });
    record.undoInsert(till);
    expect(service.getAccount(till.id as never)).toMatchObject({
      balance: 0,
      isActive: false,
    });
    expect(service.rebuildBalances()).toMatchObject({ fixed: [] });
  });

  test("a card starts with what is owed on it, a foreign account at its rate", () => {
    const { save, service } = open();
    const card = save({
      kind: "credit_card",
      name: "Şirket kartı",
      opening_balance: tl(40),
    });
    expect(service.getAccount(card.id as never).balance).toBe(-tl(40));
    const dollars = save({
      kind: "bank",
      name: "Dolar",
      currency: "USD",
      opening_balance: tl(10),
      opening_rate: 42_500_000,
    });
    expect(
      service.statement({ accountId: dollars.id as never }).rows
    ).toMatchObject([{ amount: tl(10), amountBase: tl(425) }]);
    expect(() => save({ opening_rate: 1 }, dollars)).toThrow();
  });
});
