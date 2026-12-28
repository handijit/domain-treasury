import { fillText, parseKurus, parseRate } from "@handijitcom/app-kit";
import type { Kurus } from "@handijitcom/decimal";
import type {
  Account,
  FieldErrors,
  TreasuryAccountId,
  Movement,
  PaymentMethod,
} from "@handijitcom/domain-treasury";
import { PAYMENT_METHODS } from "@handijitcom/domain-treasury";
import { useAcceptQuestion, WriteButton } from "@handijitcom/app-kit/react";
import { Button, Modal, UIVariant } from "@handijitcom/ui";
import { currencyLabelOf } from "@handijitcom/tr-codes";
import { useState } from "react";
import type { ReactElement } from "react";

import {
  PartyInput,
  Choice,
  DateInput,
  FormError,
  NoteInput,
  ReadsNotice,
  TextInput,
  useSubmit,
} from "./fields";
import type { PartyValue } from "./provider";
import { useTreasury } from "./provider";
import { useLoad } from "./use-load";

/** The kinds a user records by hand in this dialog. */
type ManualKind =
  "collection" | "payment" | "income" | "expense" | "bank_charge";

type MovementDialogProps = {
  isOpen: boolean;
  kind: ManualKind;
  /** The account chosen first. */
  accountId?: TreasuryAccountId | null;
  onClose: () => void;
  /** After the save; `shouldPrint` when "save and print" was chosen. */
  onSaved?: (movement: Movement, shouldPrint: boolean) => void;
};

/** Methods offered by hand: cheques and notes are entered on the cheque screen. */
const METHODS = PAYMENT_METHODS.filter(
  (method) => method !== "cheque" && method !== "promissory_note"
);

/** Records a tahsilat, tediye, income, expense or bank charge on one account. */
const MovementDialog = ({
  isOpen,
  kind,
  accountId = null,
  onClose,
  onSaved,
}: MovementDialogProps): ReactElement => {
  const { client, texts, changed, base, today } = useTreasury();
  const t = texts.screens.movement;
  const submit = useSubmit();
  const ask = useAcceptQuestion();
  const accounts = useLoad<Account[]>(
    () => client.listAccounts({}),
    "accounts"
  );
  const [values, setValues] = useState({
    accountId,
    date: today(),
    amount: "",
    method: null as PaymentMethod | null,
    rate: "",
    partyRate: "",
    party: { id: null, name: "" } as PartyValue,
    category: "",
    documentRef: "",
    description: "",
  });
  const set =
    <Key extends keyof typeof values>(key: Key) =>
    (value: (typeof values)[Key]) => {
      setValues((current) => ({ ...current, [key]: value }));
    };
  const account =
    accounts.data?.find((item) => item.id === values.accountId) ?? null;
  const isForeign = account !== null && account.currency !== base;
  const hasParty = kind === "collection" || kind === "payment";
  const partyCurrency = hasParty ? (values.party.currency ?? null) : null;
  // A dollar account paid at a lira desk needs the dollar's rate (data contract §7.2).
  const needsPartyRate =
    account !== null &&
    values.party.id !== null &&
    partyCurrency !== null &&
    partyCurrency !== base &&
    partyCurrency !== account.currency;
  const numbered = hasParty;
  const errorOf = (field: string): string | undefined => submit.fields[field];

  const save = async (shouldPrint: boolean): Promise<void> => {
    const found: FieldErrors = {};
    const amount = parseKurus(values.amount, account?.currency ?? base);
    if (values.accountId === null) found.accountId = texts.validation.required;
    if (amount === null || amount <= 0)
      found.amount = texts.validation.amountPositive;
    const rate = isForeign ? parseRate(values.rate) : null;
    if (isForeign && (rate === null || rate <= 0))
      found.rate = texts.validation.invalidRate;
    const partyRate = needsPartyRate ? parseRate(values.partyRate) : null;
    if (needsPartyRate && (partyRate === null || partyRate <= 0))
      found.partyRate = texts.validation.invalidRate;
    if (Object.keys(found).length > 0) {
      submit.refuse(found);
      return;
    }
    const input = {
      accountId: values.accountId as TreasuryAccountId,
      kind,
      amount: amount as Kurus,
      date: values.date,
      ...(rate === null ? {} : { rate }),
      method: values.method,
      partyAccountId: hasParty ? values.party.id : null,
      partyName: hasParty ? values.party.name : null,
      ...(partyRate === null ? {} : { partyRate }),
      category: values.category,
      documentRef: values.documentRef,
      description: values.description,
    };
    const movement = await submit.run(() =>
      ask((yes) => client.recordMovement({ ...input, ...yes }))
    );
    // Null: the person went back to correct it.
    if (movement == null) return;
    changed();
    onSaved?.(movement, shouldPrint);
    onClose();
  };

  const options = (accounts.data ?? []).map((item) => ({
    value: item.id,
    label: `${item.name} (${currencyLabelOf(item.currency)})`,
  }));

  return (
    <Modal
      isOpen={isOpen}
      closeLabel={texts.screens.common.close}
      onClose={onClose}
      title={t.titles[kind] as string}
      size="md"
      footer={
        <>
          <Button type="button" variant={UIVariant.SECONDARY} onClick={onClose}>
            {t.cancel}
          </Button>
          {numbered && (
            <WriteButton
              type="button"
              variant={UIVariant.SECONDARY}
              isLoading={submit.isSaving}
              reads={[accounts]}
              onClick={() => save(true)}
            >
              {t.saveAndPrint}
            </WriteButton>
          )}
          <WriteButton
            type="button"
            variant={UIVariant.PRIMARY}
            isLoading={submit.isSaving}
            reads={[accounts]}
            onClick={() => save(false)}
          >
            {t.save}
          </WriteButton>
        </>
      }
    >
      <div className="hd-treasury-form">
        <ReadsNotice reads={[accounts]} />
        <FormError
          message={
            submit.error ?? (accounts.data?.length === 0 ? t.noAccount : null)
          }
        />
        <Choice
          label={t.account}
          options={options}
          value={values.accountId}
          placeholder={t.chooseAccount}
          onChange={(value) => {
            set("accountId")(value as TreasuryAccountId);
          }}
          error={errorOf("accountId")}
          isRequired
        />
        <div className="hd-treasury-form__row">
          <TextInput
            label={t.amount}
            value={values.amount}
            onChange={set("amount")}
            error={errorOf("amount")}
            isRequired
            isNumeric
            suffix={currencyLabelOf(account?.currency ?? base)}
            testId="movement-amount"
            name="amount"
          />
          <DateInput
            label={t.date}
            value={values.date}
            onChange={set("date")}
            error={errorOf("date")}
          />
          {isForeign && (
            <TextInput
              label={t.rate}
              value={values.rate}
              onChange={set("rate")}
              error={errorOf("rate")}
              isRequired
              isNumeric
            />
          )}
        </div>
        <Choice
          label={t.method}
          options={METHODS.map((method) => ({
            value: method,
            label: texts.methods[method],
          }))}
          value={values.method}
          onChange={set("method")}
        />
        {hasParty && (
          <PartyInput
            label={t.party}
            value={values.party}
            onChange={set("party")}
            error={errorOf("partyAccountId") ?? errorOf("partyName")}
          />
        )}
        {needsPartyRate && (
          <TextInput
            label={fillText(t.partyRate, {
              currency: currencyLabelOf(partyCurrency),
            })}
            value={values.partyRate}
            onChange={set("partyRate")}
            error={errorOf("partyRate")}
            isRequired
            isNumeric
          />
        )}
        <div className="hd-treasury-form__row">
          {!hasParty && (
            <TextInput
              label={t.category}
              value={values.category}
              onChange={set("category")}
              error={errorOf("category")}
            />
          )}
          <TextInput
            label={t.documentRef}
            value={values.documentRef}
            onChange={set("documentRef")}
            error={errorOf("documentRef")}
          />
        </div>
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

export { MovementDialog };
export type { ManualKind, MovementDialogProps };
