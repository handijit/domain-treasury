import type { FieldErrors } from "@handijitcom/domain-treasury";
import { fillText, formatPct } from "@handijitcom/app-kit";
import { useAcceptQuestion, WriteFormDialog } from "@handijitcom/app-kit/react";
import { BASE_CURRENCY } from "@handijitcom/decimal";
import type { Kurus, Pct2, Rate6 } from "@handijitcom/decimal";
import { currencyLabelOf, minorUnitOf } from "@handijitcom/tr-codes";
import {
  Field,
  FormGrid,
  FormGridItem,
  MoneyInput,
  RateInput,
} from "@handijitcom/ui";
import { useState } from "react";
import type { ReactElement } from "react";

import { Choice, DateInput, TextInput, usePortSubmit } from "./fields";
import { useTreasuryTexts } from "./provider";

/** What the dialog saves. */
type ExpenseInput = {
  /** The id of the account picked, as the program gave it. */
  accountId: string;
  /** Above zero, in the account's currency. */
  amount: Kurus;
  date: string;
  /** The id of the category picked; null when the program gives none. */
  categoryId: string | null;
  description: string | null;
  documentRef: string | null;
  /** The VAT rate picked, null for none; left out when the program offers no rates. */
  vatRate?: Pct2 | null;
  /** The lira rate of a foreign account's currency; left out for a lira account. */
  rate?: Rate6;
  /** The questions the user said yes to (an account going below zero); left out for none. */
  accept?: readonly string[];
};

/** What the dialog asks of the program. */
type ExpensePort = { save: (expense: ExpenseInput) => Promise<unknown> };

type ExpenseDialogProps = {
  port: ExpensePort;
  /** Money spent, or money that came in without a sale (rent, interest). Default `expense`. */
  kind?: "expense" | "income";
  /** Where it may be paid from: accounts, or payment methods the program turns into one. */
  accounts: readonly { id: string; name: string; currency?: string }[];
  /** The kinds of expense; left out, the field is not shown. */
  categories?: readonly { id: string; name: string }[];
  /** The VAT rates offered (%20 is 2 000); left out, the field is not shown. */
  vatRates?: readonly Pct2[];
  /** Today in the company's time zone, the day it opens on. */
  today: string;
  onClose: () => void;
  onSaved: () => void;
};

const NO_VAT = "none";

/**
 * Records money spent from a till or a bank (masraf), or money that came in: the account, how
 * much, for what.
 */
const ExpenseDialog = ({
  port,
  kind = "expense",
  accounts,
  categories,
  vatRates,
  today,
  onClose,
  onSaved,
}: ExpenseDialogProps): ReactElement => {
  const texts = useTreasuryTexts();
  const t = texts.screens[kind];
  const submit = usePortSubmit();
  const ask = useAcceptQuestion();
  const [date, setDate] = useState(today);
  const [amount, setAmount] = useState<number | null>(null);
  const [accountId, setAccountId] = useState<string | null>(
    accounts[0]?.id ?? null
  );
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [rate, setRate] = useState<number | null>(null);
  const [vatRate, setVatRate] = useState<string>(NO_VAT);
  const [description, setDescription] = useState("");
  const [documentRef, setDocumentRef] = useState("");
  const currency =
    accounts.find((account) => account.id === accountId)?.currency ??
    BASE_CURRENCY;
  const isForeign = currency !== BASE_CURRENCY;
  const save = async (): Promise<void> => {
    const found: FieldErrors = {};
    if (amount === null || amount <= 0)
      found.amount = texts.validation.amountPositive;
    if (isForeign && (rate === null || rate <= 0))
      found.rate = texts.validation.invalidRate;
    if (accountId === null) found.accountId = texts.validation.required;
    if (categories !== undefined && categoryId === null)
      found.categoryId = texts.validation.required;
    if (Object.keys(found).length > 0) {
      submit.refuse(found);
      return;
    }
    const input: ExpenseInput = {
      accountId: accountId as string,
      amount: amount as Kurus,
      date,
      categoryId,
      description: description.trim() || null,
      documentRef: documentRef.trim() || null,
      ...(isForeign ? { rate: rate as Rate6 } : {}),
      ...(vatRates === undefined
        ? {}
        : { vatRate: vatRate === NO_VAT ? null : (Number(vatRate) as Pct2) }),
    };
    const isSaved = await submit.run(() =>
      ask(async (yes) => {
        await port.save({ ...input, ...yes });
        return true;
      })
    );
    if (isSaved === true) onSaved();
  };
  return (
    <WriteFormDialog
      isOpen
      title={t.title}
      submitLabel={t.save}
      isSubmitting={submit.isSaving}
      isDirty={
        amount !== null ||
        description.trim() !== "" ||
        documentRef.trim() !== ""
      }
      error={submit.error}
      onClose={onClose}
      onSubmit={save}
      testId={`treasury-${kind}`}
    >
      <FormGrid>
        <FormGridItem span={4}>
          <Field
            label={`${t.amount} (${currencyLabelOf(currency)})`}
            error={submit.fields.amount}
            isRequired
            requiredLabel={texts.screens.common.required}
          >
            {(props) => (
              <MoneyInput
                {...props}
                name="amount"
                value={amount}
                minorDigits={minorUnitOf(currency)}
                onChange={setAmount}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={4}>
          <DateInput
            label={t.date}
            value={date}
            error={submit.fields.date}
            onChange={setDate}
          />
        </FormGridItem>
        <FormGridItem span={6}>
          <Choice
            label={t.account}
            isRequired
            options={accounts.map(({ id, name }) => ({
              value: id,
              label: name,
            }))}
            value={accountId}
            error={submit.fields.accountId}
            onChange={setAccountId}
          />
        </FormGridItem>
        {isForeign && (
          <FormGridItem span={6}>
            <Field
              label={fillText(t.rate, { currency: currencyLabelOf(currency) })}
              error={submit.fields.rate}
              isRequired
              requiredLabel={texts.screens.common.required}
            >
              {(props) => (
                <RateInput {...props} value={rate} onChange={setRate} />
              )}
            </Field>
          </FormGridItem>
        )}
        {categories !== undefined && (
          <FormGridItem span={6}>
            <Choice
              label={t.category}
              isRequired
              options={categories.map(({ id, name }) => ({
                value: id,
                label: name,
              }))}
              value={categoryId}
              error={submit.fields.categoryId}
              onChange={setCategoryId}
            />
          </FormGridItem>
        )}
        {vatRates !== undefined && (
          <FormGridItem span={6}>
            <Choice
              label={t.vatRate}
              options={[
                { value: NO_VAT, label: t.noVat },
                ...vatRates.map((rate) => ({
                  value: String(rate),
                  label: formatPct(rate),
                })),
              ]}
              value={vatRate}
              error={submit.fields.vatRate}
              onChange={setVatRate}
            />
          </FormGridItem>
        )}
        <FormGridItem span={6}>
          <TextInput
            label={t.documentRef}
            value={documentRef}
            error={submit.fields.documentRef}
            onChange={setDocumentRef}
          />
        </FormGridItem>
        <FormGridItem span={12}>
          <TextInput
            label={t.description}
            value={description}
            error={submit.fields.description}
            onChange={setDescription}
          />
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

export { ExpenseDialog };
export type { ExpenseDialogProps, ExpenseInput, ExpensePort };
