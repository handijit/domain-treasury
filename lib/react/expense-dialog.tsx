import type { FieldErrors } from "@handijitcom/domain-treasury";
import { WriteFormDialog } from "@handijitcom/app-kit/react";
import type { Kurus } from "@handijitcom/decimal";
import { minorUnitOf } from "@handijitcom/tr-codes";
import { Field, FormGrid, FormGridItem, MoneyInput } from "@handijitcom/ui";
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
};

/** What the dialog asks of the program. */
type ExpensePort = { save: (expense: ExpenseInput) => Promise<unknown> };

type ExpenseDialogProps = {
  port: ExpensePort;
  /** Where it may be paid from: accounts, or payment methods the program turns into one. */
  accounts: readonly { id: string; name: string; currency?: string }[];
  /** The kinds of expense; left out, the field is not shown. */
  categories?: readonly { id: string; name: string }[];
  /** Today in the company's time zone, the day it opens on. */
  today: string;
  onClose: () => void;
  onSaved: () => void;
};

/** Records money spent from a till or a bank (masraf): the account, how much, for what. */
const ExpenseDialog = ({
  port,
  accounts,
  categories,
  today,
  onClose,
  onSaved,
}: ExpenseDialogProps): ReactElement => {
  const texts = useTreasuryTexts();
  const t = texts.screens.expense;
  const submit = usePortSubmit();
  const [date, setDate] = useState(today);
  const [amount, setAmount] = useState<number | null>(null);
  const [accountId, setAccountId] = useState<string | null>(
    accounts[0]?.id ?? null
  );
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [description, setDescription] = useState("");
  const [documentRef, setDocumentRef] = useState("");
  const currency =
    accounts.find((account) => account.id === accountId)?.currency ?? "TRY";
  const save = async (): Promise<void> => {
    const found: FieldErrors = {};
    if (amount === null || amount <= 0)
      found.amount = texts.validation.amountPositive;
    if (accountId === null) found.accountId = texts.validation.required;
    if (categories !== undefined && categoryId === null)
      found.categoryId = texts.validation.required;
    if (Object.keys(found).length > 0) {
      submit.refuse(found);
      return;
    }
    const isSaved = await submit.run(async () => {
      await port.save({
        accountId: accountId as string,
        amount: amount as Kurus,
        date,
        categoryId,
        description: description.trim() || null,
        documentRef: documentRef.trim() || null,
      });
      return true;
    });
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
      testId="treasury-expense"
    >
      <FormGrid>
        <FormGridItem span={4}>
          <Field
            label={`${t.amount} (${currency === "TRY" ? "TL" : currency})`}
            error={submit.fields.amount}
            isRequired
            requiredLabel={texts.screens.common.required}
          >
            {(props) => (
              <MoneyInput
                {...props}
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
