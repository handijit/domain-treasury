import { parseKurus, parseRate } from "@handijitcom/app-kit";
import type { Kurus } from "@handijitcom/decimal";
import type {
  Account,
  FieldErrors,
  TreasuryAccountId,
} from "@handijitcom/domain-treasury";
import { Button, Modal, UIVariant } from "@handijitcom/ui";
import { useState } from "react";
import type { ReactElement } from "react";

import {
  Choice,
  DateInput,
  FormError,
  NoteInput,
  TextInput,
  useSubmit,
} from "./fields";
import { useTreasury } from "./provider";
import { useLoad } from "./use-load";

type TransferDialogProps = {
  isOpen: boolean;
  onClose: () => void;
  fromAccountId?: TreasuryAccountId | null;
};

/** Moves money between two own accounts, in one or two currencies. */
const TransferDialog = ({
  isOpen,
  onClose,
  fromAccountId = null,
}: TransferDialogProps): ReactElement => {
  const { client, texts, changed, base, today } = useTreasury();
  const t = texts.screens.transfer;
  const submit = useSubmit();
  const accounts = useLoad<Account[]>(
    () => client.listAccounts({}),
    "accounts"
  );
  const [values, setValues] = useState({
    from: fromAccountId,
    to: null as TreasuryAccountId | null,
    amount: "",
    toAmount: "",
    fromRate: "",
    toRate: "",
    date: today(),
    description: "",
  });
  const set =
    <Key extends keyof typeof values>(key: Key) =>
    (value: (typeof values)[Key]) => {
      setValues((current) => ({ ...current, [key]: value }));
    };
  const find = (id: TreasuryAccountId | null): Account | null =>
    accounts.data?.find((account) => account.id === id) ?? null;
  const from = find(values.from);
  const to = find(values.to);
  const differs = from !== null && to !== null && from.currency !== to.currency;
  const needsRates =
    from !== null &&
    to !== null &&
    from.currency !== base &&
    to.currency !== base;
  const errorOf = (field: string): string | undefined => submit.fields[field];

  const save = async (): Promise<void> => {
    const found: FieldErrors = {};
    const amount = parseKurus(values.amount, from?.currency ?? base);
    const toAmount = differs
      ? parseKurus(values.toAmount, (to as Account).currency)
      : null;
    const fromRate = needsRates ? parseRate(values.fromRate) : null;
    const toRate = needsRates ? parseRate(values.toRate) : null;
    if (values.from === null) found.fromAccountId = texts.validation.required;
    if (values.to === null) found.toAccountId = texts.validation.required;
    if (amount === null || amount <= 0)
      found.amount = texts.validation.amountPositive;
    if (differs && (toAmount === null || toAmount <= 0))
      found.toAmount = texts.validation.amountPositive;
    if (needsRates && (fromRate === null || fromRate <= 0))
      found.fromRate = texts.validation.invalidRate;
    if (needsRates && (toRate === null || toRate <= 0))
      found.toRate = texts.validation.invalidRate;
    if (Object.keys(found).length > 0) {
      submit.refuse(found);
      return;
    }
    const saved = await submit.run(() =>
      client.transfer({
        fromAccountId: values.from as TreasuryAccountId,
        toAccountId: values.to as TreasuryAccountId,
        amount: amount as Kurus,
        ...(toAmount === null ? {} : { toAmount }),
        ...(fromRate === null ? {} : { fromRate }),
        ...(toRate === null ? {} : { toRate }),
        date: values.date,
        description: values.description,
      })
    );
    if (saved === undefined) return;
    changed();
    onClose();
  };

  const options = (accounts.data ?? []).map((account) => ({
    value: account.id,
    label: `${account.name} (${account.currency})`,
  }));

  return (
    <Modal
      isOpen={isOpen}
      closeLabel={texts.screens.common.close}
      onClose={onClose}
      title={t.title}
      size="md"
      footer={
        <>
          <Button variant={UIVariant.SECONDARY} onClick={onClose}>
            {t.cancel}
          </Button>
          <Button
            variant={UIVariant.PRIMARY}
            isLoading={submit.isSaving}
            onClick={() => {
              void save();
            }}
          >
            {t.save}
          </Button>
        </>
      }
    >
      <div className="hd-treasury-form">
        <FormError message={submit.error} />
        <div className="hd-treasury-form__row">
          <Choice
            label={t.from}
            options={options}
            value={values.from}
            onChange={(value) => {
              set("from")(value as TreasuryAccountId);
            }}
            error={errorOf("fromAccountId")}
            isRequired
          />
          <Choice
            label={t.to}
            options={options}
            value={values.to}
            onChange={(value) => {
              set("to")(value as TreasuryAccountId);
            }}
            error={errorOf("toAccountId")}
            isRequired
          />
        </div>
        <div className="hd-treasury-form__row">
          <TextInput
            label={t.amount}
            value={values.amount}
            onChange={set("amount")}
            error={errorOf("amount")}
            isRequired
            isNumeric
            suffix={from?.currency ?? base}
            testId="transfer-amount"
          />
          {differs && (
            <TextInput
              label={t.toAmount}
              value={values.toAmount}
              onChange={set("toAmount")}
              error={errorOf("toAmount")}
              isRequired
              isNumeric
              suffix={to.currency}
              testId="transfer-to-amount"
            />
          )}
          <DateInput
            label={t.date}
            value={values.date}
            onChange={set("date")}
            error={errorOf("date")}
          />
        </div>
        {needsRates && (
          <div className="hd-treasury-form__row">
            <TextInput
              label={t.fromRate}
              value={values.fromRate}
              onChange={set("fromRate")}
              error={errorOf("fromRate")}
              isRequired
              isNumeric
            />
            <TextInput
              label={t.toRate}
              value={values.toRate}
              onChange={set("toRate")}
              error={errorOf("toRate")}
              isRequired
              isNumeric
            />
          </div>
        )}
        <NoteInput
          label={t.description}
          value={values.description}
          onChange={set("description")}
          error={errorOf("description")}
        />
      </div>
    </Modal>
  );
};

export { TransferDialog };
export type { TransferDialogProps };
