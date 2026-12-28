import { parseKurus, parseRate } from "@handijitcom/app-kit";
import { useAcceptQuestion, WriteFormDialog } from "@handijitcom/app-kit/react";
import type { FormRead } from "@handijitcom/app-kit/react";
import { BASE_CURRENCY } from "@handijitcom/decimal";
import type { Kurus } from "@handijitcom/decimal";
import type {
  Account,
  FieldErrors,
  TransferInput,
  TreasuryAccountId,
} from "@handijitcom/domain-treasury";
import { currencyLabelOf } from "@handijitcom/tr-codes";
import { useState } from "react";
import type { ReactElement } from "react";

import {
  Choice,
  DateInput,
  NoteInput,
  TextInput,
  usePortSubmit,
  useSubmit,
} from "./fields";
import type { Submit } from "./fields";
import { useTreasury, useTreasuryTexts } from "./provider";
import { useLoad } from "./use-load";

/** What the dialog asks of a program that writes through operations of its own. */
type TransferPort = { transfer: (input: TransferInput) => Promise<unknown> };

type TransferAccount = Pick<Account, "id" | "name" | "currency">;

type TransferDialogProps = {
  isOpen: boolean;
  onClose: () => void;
  fromAccountId?: TreasuryAccountId | null;
} & (
  | {
      /** The program's own operations: no `TreasuryProvider` is needed then. */
      port: TransferPort;
      /** The accounts money may move between. */
      accounts: readonly TransferAccount[];
      /** Today in the company's time zone, the day it opens on. */
      today: string;
    }
  | { port?: undefined; accounts?: undefined; today?: undefined }
);

type FormProps = Pick<
  TransferDialogProps,
  "isOpen" | "onClose" | "fromAccountId"
> & {
  port: TransferPort;
  accounts: readonly TransferAccount[];
  today: string;
  submit: Submit;
  /** The reads the accounts come from; a program's own port hands them over read. */
  reads?: readonly FormRead[];
};

const TransferForm = ({
  isOpen,
  onClose,
  fromAccountId = null,
  port,
  accounts,
  today,
  submit,
  reads,
}: FormProps): ReactElement => {
  const texts = useTreasuryTexts();
  const t = texts.screens.transfer;
  const [values, setValues] = useState({
    from: fromAccountId,
    to: null as TreasuryAccountId | null,
    amount: "",
    toAmount: "",
    fromRate: "",
    toRate: "",
    date: today,
    description: "",
  });
  const set =
    <Key extends keyof typeof values>(key: Key) =>
    (value: (typeof values)[Key]) => {
      setValues((current) => ({ ...current, [key]: value }));
    };
  const find = (id: TreasuryAccountId | null) =>
    accounts.find((account) => account.id === id) ?? null;
  const from = find(values.from);
  const to = find(values.to);
  const differs = from !== null && to !== null && from.currency !== to.currency;
  const needsRates =
    from !== null &&
    to !== null &&
    from.currency !== BASE_CURRENCY &&
    to.currency !== BASE_CURRENCY;
  const errorOf = (field: string): string | undefined => submit.fields[field];

  const ask = useAcceptQuestion();

  const save = async (): Promise<void> => {
    const found: FieldErrors = {};
    const amount = parseKurus(values.amount, from?.currency ?? BASE_CURRENCY);
    const toAmount = differs
      ? parseKurus(values.toAmount, (to as { currency: string }).currency)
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
    const input = {
      fromAccountId: values.from as TreasuryAccountId,
      toAccountId: values.to as TreasuryAccountId,
      amount: amount as Kurus,
      ...(toAmount === null ? {} : { toAmount }),
      ...(fromRate === null ? {} : { fromRate }),
      ...(toRate === null ? {} : { toRate }),
      date: values.date,
      description: values.description,
    };
    const isSaved = await submit.run(() =>
      ask(async (yes) => {
        await port.transfer({ ...input, ...yes });
        return true;
      })
    );
    if (isSaved !== true) return;
    onClose();
  };

  const options = accounts.map((account) => ({
    value: account.id,
    label: `${account.name} (${currencyLabelOf(account.currency)})`,
  }));

  return (
    <WriteFormDialog
      isOpen={isOpen}
      onClose={onClose}
      title={t.title}
      submitLabel={t.save}
      isSubmitting={submit.isSaving}
      isDirty={values.amount !== "" || values.description !== ""}
      error={submit.error ?? undefined}
      onSubmit={save}
      reads={reads}
      testId="treasury-transfer"
    >
      <div className="hd-treasury-form">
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
            suffix={currencyLabelOf(from?.currency ?? BASE_CURRENCY)}
            testId="transfer-amount"
            name="amount"
          />
          {differs && (
            <TextInput
              label={t.toAmount}
              value={values.toAmount}
              onChange={set("toAmount")}
              error={errorOf("toAmount")}
              isRequired
              isNumeric
              suffix={currencyLabelOf(to.currency)}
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
    </WriteFormDialog>
  );
};

/** The dialog over the `TreasuryProvider` around it. */
const ProviderTransfer = (
  props: Pick<TransferDialogProps, "isOpen" | "onClose" | "fromAccountId">
): ReactElement => {
  const { client, changed, today } = useTreasury();
  const accounts = useLoad(() => client.listAccounts({}), "accounts");
  return (
    <TransferForm
      {...props}
      accounts={accounts.data ?? []}
      reads={[accounts]}
      port={{
        transfer: async (input) => {
          await client.transfer(input);
          changed();
        },
      }}
      today={today()}
      submit={useSubmit()}
    />
  );
};

const PortTransfer = (
  props: Omit<FormProps, "submit" | "reads">
): ReactElement => <TransferForm {...props} submit={usePortSubmit()} />;

/** Moves money between two own accounts, in one or two currencies. */
const TransferDialog = ({
  port,
  accounts,
  today,
  ...props
}: TransferDialogProps): ReactElement =>
  port === undefined ? (
    <ProviderTransfer {...props} />
  ) : (
    <PortTransfer {...props} port={port} accounts={accounts} today={today} />
  );

export { TransferDialog };
export type { TransferDialogProps, TransferPort };
