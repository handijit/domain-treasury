import { asKurus, BASE_CURRENCY, sum } from "@handijitcom/decimal";
import type { Kurus, Pct2 } from "@handijitcom/decimal";
import type {
  CreditDetail,
  CreditDetailId,
  CreditDetailInput,
  CreditSummary,
  CreditSummaryQuery,
  CreditSummaryRow,
  TreasuryAccountId,
  TreasuryApi,
} from "@handijitcom/domain-treasury";
import {
  CREDIT_ACCOUNT_KINDS,
  validateCreditDetailInput,
} from "@handijitcom/domain-treasury";

import { sortAccounts } from "./accounts";
import type { Context } from "./context";
import type { AccountRow } from "./rows";
import { ACCOUNT_KIND_SQL, ACCOUNT_SELECT, toAccount } from "./rows";

// A loan's, a credit card's or a lease's credit terms, one per account (bookkeeping engine
// §3.3, K37: the cash flow, bookkeeping and car dealer programs read them), and the credit debt
// and limit summary (kredi borç ve limit özeti).

type CreditDetailRow = {
  id: CreditDetailId;
  version: number;
  account_id: TreasuryAccountId;
  limit_amount: Kurus | null;
  used_amount: Kurus | null;
  interest_rate: Pct2 | null;
  revolving: number;
  renewal_on: string | null;
  plan_id: string | null;
  note: string | null;
  created_at: string;
  updated_at: string;
};

const toCreditDetail = (row: CreditDetailRow): CreditDetail => ({
  id: row.id,
  version: row.version,
  accountId: row.account_id,
  limit: row.limit_amount,
  used: row.used_amount,
  interestRate: row.interest_rate,
  revolving: row.revolving === 1,
  renewalOn: row.renewal_on,
  planId: row.plan_id,
  note: row.note,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const createCredit = (
  context: Context
): Pick<
  TreasuryApi,
  "getCreditDetail" | "saveCreditDetail" | "creditSummary"
> => {
  const { tx, texts, fail, invalid, stores } = context;

  const detailRow = (
    accountId: TreasuryAccountId
  ): CreditDetailRow | undefined =>
    context.get<CreditDetailRow>(
      "SELECT * FROM treasury_credit_detail WHERE account_id = ? AND deleted_at IS NULL",
      accountId
    );

  const creditAccount = (accountId: TreasuryAccountId) => {
    const account = context.account(accountId);
    if (!CREDIT_ACCOUNT_KINDS.includes(account.kind))
      fail("NOT_CREDIT_ACCOUNT");
    return account;
  };

  const getCreditDetail = (
    accountId: TreasuryAccountId
  ): CreditDetail | null => {
    creditAccount(accountId);
    const row = detailRow(accountId);
    return row === undefined ? null : toCreditDetail(row);
  };

  const saveCreditDetail = (
    accountId: TreasuryAccountId,
    input: CreditDetailInput,
    version?: number
  ): CreditDetail =>
    tx(() => {
      creditAccount(accountId);
      invalid(validateCreditDetailInput(input, texts));
      const current = detailRow(accountId);
      const has = (key: keyof CreditDetailInput): boolean => key in input;
      const values: Record<string, unknown> = {};
      if (has("limit")) values.limit_amount = input.limit ?? null;
      if (has("used")) values.used_amount = input.used ?? null;
      if (has("interestRate"))
        values.interest_rate = input.interestRate ?? null;
      if (has("revolving")) values.revolving = input.revolving === true;
      if (has("renewalOn")) values.renewal_on = input.renewalOn ?? null;
      if (has("planId")) values.plan_id = input.planId ?? null;
      if (has("note")) values.note = input.note?.trim() || null;
      if (version === undefined) {
        if (current !== undefined) fail("CREDIT_DETAIL_EXISTS");
        stores.creditDetail.insert({
          account_id: accountId,
          revolving: false,
          ...values,
        });
      } else {
        // A version for an account without terms: the row the user saw is gone.
        const row = current ?? fail("ACCOUNT_NOT_FOUND");
        stores.creditDetail.update(row.id, version, values);
      }
      return toCreditDetail(detailRow(accountId) as CreditDetailRow);
    });

  const creditSummary = (query: CreditSummaryQuery = {}): CreditSummary => {
    const kinds = CREDIT_ACCOUNT_KINDS.map(() => "?").join(", ");
    const accounts = sortAccounts(
      context
        .all<AccountRow>(
          `${ACCOUNT_SELECT} WHERE a.deleted_at IS NULL AND ${ACCOUNT_KIND_SQL} IN (${kinds})${query.includeInactive === true ? "" : " AND a.is_active = 1"}`,
          ...CREDIT_ACCOUNT_KINDS
        )
        .map(toAccount)
    );
    const rates = query.rates ?? {};
    const unvalued = new Set<string>();
    const debts: Kurus[] = [];
    const limits: Kurus[] = [];
    const remainders: Kurus[] = [];
    const rows = accounts.map((account): CreditSummaryRow => {
      const row = detailRow(account.id);
      const detail = row === undefined ? null : toCreditDetail(row);
      const debt = asKurus(Math.max(-account.balance, 0));
      const limit = detail?.limit ?? null;
      const used = detail?.used ?? debt;
      const remaining = limit === null ? null : asKurus(limit - used);
      const base = (amount: Kurus): Kurus | null => {
        if (account.currency === BASE_CURRENCY) return amount;
        const rate = rates[account.currency];
        if (rate === undefined) {
          unvalued.add(account.currency);
          return null;
        }
        return context.baseOf(amount, account.currency, rate);
      };
      const debtBase = base(debt);
      if (debtBase !== null) {
        debts.push(debtBase);
        if (limit !== null) {
          limits.push(base(limit) as Kurus);
          remainders.push(base(remaining as Kurus) as Kurus);
        }
      }
      return { account, detail, debt, limit, used, remaining };
    });
    return {
      rows,
      totalDebtBase: sum(debts),
      totalLimitBase: sum(limits),
      totalRemainingBase: sum(remainders),
      unvalued: [...unvalued].sort(),
    };
  };

  return { getCreditDetail, saveCreditDetail, creditSummary };
};

export { createCredit };
