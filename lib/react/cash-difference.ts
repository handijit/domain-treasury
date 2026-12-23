import { fillText, formatMoney } from "@handijitcom/app-kit";
import { asKurus, BASE_CURRENCY } from "@handijitcom/decimal";
import type { TreasuryTexts } from "@handijitcom/domain-treasury";
import { TREASURY_TEXTS } from "@handijitcom/domain-treasury";

type CashDifferenceOptions = {
  /** The till's currency; its minor unit is what the difference is in. Default `TRY`. */
  currency?: string;
  /** The words, as `useTreasuryTexts().screens.cashClose` holds them. Default the Turkish ones. */
  texts?: Pick<
    TreasuryTexts["screens"]["cashClose"],
    "noDifference" | "shortage" | "surplus"
  >;
};

/**
 * A count's difference (counted minus expected, in the currency's minor unit) in words, as the day
 * end says it: "Fark yok", "Eksik 5,00 TL", "Fazla 5,00 TL".
 */
const formatCashDifference = (
  difference: number,
  {
    currency = BASE_CURRENCY,
    texts = TREASURY_TEXTS.screens.cashClose,
  }: CashDifferenceOptions = {}
): string =>
  difference === 0
    ? texts.noDifference
    : fillText(difference > 0 ? texts.surplus : texts.shortage, {
        amount: formatMoney(asKurus(Math.abs(difference)), currency),
      });

export { formatCashDifference };
export type { CashDifferenceOptions };
