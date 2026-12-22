import {
  formatScaled,
  parseDecimal,
  parseKurus,
  parseRate,
} from "@handijitcom/app-kit";
import type { Kurus, Ppm } from "@handijitcom/decimal";
import { currencyLabelOf, isCurrencyCode } from "@handijitcom/tr-codes";
import type {
  Account,
  AccountInput,
  AccountKind,
  FieldErrors,
} from "@handijitcom/domain-treasury";
import {
  ACCOUNT_KINDS,
  hasErrors,
  validateAccountInput,
} from "@handijitcom/domain-treasury";
import {
  Button,
  Checkbox,
  Modal,
  SegmentedControl,
  UIVariant,
} from "@handijitcom/ui";
import { useState } from "react";
import type { ReactElement } from "react";

import {
  DateInput,
  FormError,
  NoteInput,
  TextInput,
  useSubmit,
} from "./fields";
import { useTreasury } from "./provider";

type AccountFormProps = {
  isOpen: boolean;
  onClose: () => void;
  /** The account to edit; a new one when omitted. */
  account?: Account | null;
  /** The kind a new account starts with. */
  kind?: AccountKind;
  onSaved?: (account: Account) => void;
};

/** A stored figure as the input shows it (app-kit's `formatScaled`); empty for none. */
const decimalText = (value: number | null, scale: number): string =>
  value === null ? "" : formatScaled(value, scale);

/** The digits an amount is read with: the typed currency's, or TRY's until it is a known one. */
const parsingCurrency = (text: string): string => {
  const code = text.trim().toUpperCase();
  return isCurrencyCode(code) ? code : "TRY";
};

/** Parses an optional figure: empty is null, a wrong one is NaN (the form refuses it). */
const optional = <T extends number>(
  text: string,
  parse: (value: string) => T | null
): T | null => {
  if (text.trim() === "") return null;
  return parse(text) ?? (Number.NaN as T);
};

/** The new-account and edit-account form, in a dialog. */
const AccountForm = ({
  isOpen,
  onClose,
  account = null,
  kind = "cash",
  onSaved,
}: AccountFormProps): ReactElement => {
  const { client, texts, changed, base, today } = useTreasury();
  const t = texts.screens.accountForm;
  const submit = useSubmit();
  const [values, setValues] = useState(() => ({
    kind: account?.kind ?? kind,
    name: account?.name ?? "",
    code: account?.code ?? "",
    currency: account?.currency ?? base,
    bankName: account?.bankName ?? "",
    branch: account?.branch ?? "",
    iban: account?.iban ?? "",
    accountNo: account?.accountNo ?? "",
    creditLimit: decimalText(account?.creditLimit ?? null, 2),
    commission: decimalText(account?.commissionPpm ?? null, 4),
    settlementDays:
      account?.settlementDays === null || account === null
        ? ""
        : String(account.settlementDays),
    allowNegative: account?.allowNegative ?? false,
    note: account?.note ?? "",
    openingBalance: "",
    openingDate: today(),
    openingRate: "",
  }));
  const set =
    <Key extends keyof typeof values>(key: Key) =>
    (value: (typeof values)[Key]) => {
      setValues((current) => ({ ...current, [key]: value }));
    };
  const isNew = account === null;
  const isBank = values.kind === "bank" || values.kind === "loan";
  const isPos = values.kind === "pos";
  const errorOf = (field: string): string | undefined => submit.fields[field];

  const save = async (): Promise<void> => {
    const opening = optional<Kurus>(values.openingBalance, (text) =>
      parseKurus(text, parsingCurrency(values.currency))
    );
    // Only what the kind shows is sent: a figure typed for another kind and left behind when
    // the kind changed neither blocks the save nor lands on the account.
    const hasBankName = isBank || isPos || values.kind === "credit_card";
    const fields = {
      name: values.name,
      code: values.code,
      ...(hasBankName
        ? { bankName: values.bankName, branch: values.branch }
        : {}),
      ...(isBank ? { iban: values.iban, accountNo: values.accountNo } : {}),
      ...(values.kind === "cash"
        ? {}
        : {
            creditLimit: optional<Kurus>(values.creditLimit, (text) =>
              parseKurus(text, parsingCurrency(values.currency))
            ),
          }),
      ...(isPos
        ? {
            // A percentage with four decimals is parts per million: %1,89 is 18 900.
            commissionPpm: optional<Ppm>(
              values.commission,
              (text) => parseDecimal(text, 4) as Ppm | null
            ),
            settlementDays: optional(values.settlementDays, (text) =>
              /^\d+$/.test(text.trim()) ? Number(text.trim()) : null
            ),
          }
        : {}),
      allowNegative: values.allowNegative,
      note: values.note,
    };
    const input: AccountInput = {
      kind: values.kind,
      currency: values.currency.trim().toUpperCase(),
      ...fields,
      ...(isNew && opening !== null
        ? {
            openingBalance: opening,
            openingDate: values.openingDate,
            ...(values.openingRate.trim() === ""
              ? {}
              : {
                  openingRate:
                    parseRate(values.openingRate) ??
                    (Number.NaN as NonNullable<AccountInput["openingRate"]>),
                }),
          }
        : {}),
    };
    const found: FieldErrors = validateAccountInput(input, texts);
    if (hasErrors(found)) {
      submit.refuse(found);
      return;
    }
    const saved = await submit.run(() =>
      isNew
        ? client.createAccount(input)
        : client.updateAccount(
            (account as Account).id,
            (account as Account).version,
            fields
          )
    );
    if (saved === undefined) return;
    changed();
    onSaved?.(saved);
    onClose();
  };

  return (
    <Modal
      isOpen={isOpen}
      closeLabel={texts.screens.common.close}
      onClose={onClose}
      title={isNew ? t.createTitle : t.editTitle}
      size="lg"
      footer={
        <>
          <Button type="button" variant={UIVariant.SECONDARY} onClick={onClose}>
            {t.cancel}
          </Button>
          <Button
            type="button"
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
        {isNew && (
          <SegmentedControl<AccountKind>
            label={t.kind}
            value={values.kind}
            options={ACCOUNT_KINDS.map((value) => ({
              value,
              label: texts.accountKinds[value],
            }))}
            onChange={set("kind")}
          />
        )}
        <div className="hd-treasury-form__row">
          <TextInput
            label={t.name}
            value={values.name}
            onChange={set("name")}
            error={errorOf("name")}
            isRequired
            testId="account-name"
          />
          <TextInput
            label={t.code}
            value={values.code}
            onChange={set("code")}
            error={errorOf("code")}
          />
          {isNew && (
            <TextInput
              label={t.currency}
              value={values.currency}
              onChange={set("currency")}
              error={errorOf("currency")}
            />
          )}
        </div>
        {(isBank || isPos || values.kind === "credit_card") && (
          <div className="hd-treasury-form__row">
            <TextInput
              label={t.bankName}
              value={values.bankName}
              onChange={set("bankName")}
              error={errorOf("bankName")}
            />
            <TextInput
              label={t.branch}
              value={values.branch}
              onChange={set("branch")}
              error={errorOf("branch")}
            />
          </div>
        )}
        {isBank && (
          <div className="hd-treasury-form__row">
            <TextInput
              label={t.iban}
              value={values.iban}
              onChange={set("iban")}
              error={errorOf("iban")}
            />
            <TextInput
              label={t.accountNo}
              value={values.accountNo}
              onChange={set("accountNo")}
              error={errorOf("accountNo")}
            />
          </div>
        )}
        {isPos && (
          <div className="hd-treasury-form__row">
            <TextInput
              label={t.commission}
              value={values.commission}
              onChange={set("commission")}
              error={errorOf("commissionPpm")}
              isNumeric
            />
            <TextInput
              label={t.settlementDays}
              value={values.settlementDays}
              onChange={set("settlementDays")}
              error={errorOf("settlementDays")}
              isNumeric
            />
          </div>
        )}
        {values.kind !== "cash" && (
          <div className="hd-treasury-form__row">
            <TextInput
              label={t.creditLimit}
              value={values.creditLimit}
              onChange={set("creditLimit")}
              error={errorOf("creditLimit")}
              isNumeric
            />
          </div>
        )}
        <Checkbox
          label={t.allowNegative}
          checked={values.allowNegative}
          onChange={(event) => {
            set("allowNegative")(event.target.checked);
          }}
        />
        {isNew && (
          <div className="hd-treasury-form__row">
            <TextInput
              label={t.openingBalance}
              value={values.openingBalance}
              onChange={set("openingBalance")}
              error={errorOf("openingBalance")}
              isNumeric
              suffix={currencyLabelOf(values.currency)}
            />
            <DateInput
              label={t.openingDate}
              value={values.openingDate}
              onChange={set("openingDate")}
              error={errorOf("openingDate")}
              isRequired={false}
            />
            {values.currency.trim().toUpperCase() !== base && (
              <TextInput
                label={t.openingRate}
                value={values.openingRate}
                onChange={set("openingRate")}
                error={errorOf("openingRate")}
                isNumeric
              />
            )}
          </div>
        )}
        <NoteInput
          label={t.note}
          value={values.note}
          onChange={set("note")}
          error={errorOf("note")}
        />
      </div>
    </Modal>
  );
};

export { AccountForm };
export type { AccountFormProps };
