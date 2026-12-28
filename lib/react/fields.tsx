import type { FieldErrors } from "@handijitcom/domain-treasury";
import { fieldErrorsOf } from "@handijitcom/domain-treasury";
import { messageOf as readableMessage } from "@handijitcom/app-kit";
import { isServiceError } from "@handijitcom/data";
import type { FormRead } from "@handijitcom/app-kit/react";
import type { SelectOption } from "@handijitcom/ui";
import {
  Alert,
  Button,
  DateField,
  Field,
  Input,
  Select,
  Textarea,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import { isCurrencyCode } from "@handijitcom/tr-codes";
import { useCallback, useState } from "react";
import type { ReactElement } from "react";

import type { PartyValue } from "./provider";
import { useTreasury, useTreasuryTexts } from "./provider";

type TextInputProps = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  isRequired?: boolean;
  /** Money and numbers: a decimal keyboard and figures aligned to the end. */
  isNumeric?: boolean;
  suffix?: string;
  hint?: string;
  testId?: string;
  /** What a question of the service calls the box (`details.field`). */
  name?: string;
};

/** A labelled text input with its error under it. */
const TextInput = ({
  label,
  value,
  onChange,
  error,
  isRequired = false,
  isNumeric = false,
  suffix,
  hint,
  testId,
  name,
}: TextInputProps): ReactElement => (
  <Field
    label={label}
    error={error}
    isRequired={isRequired}
    requiredLabel={useTreasuryTexts().screens.common.required}
    hint={hint}
  >
    {(props) => (
      <Input
        {...props}
        name={name}
        value={value}
        inputMode={isNumeric ? "decimal" : undefined}
        className={isNumeric ? "hd-treasury-numeric" : undefined}
        suffix={suffix}
        testId={testId}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
    )}
  </Field>
);

/** A labelled figure that is shown, not typed in (a computed total). */
const ShownValue = ({
  label,
  value,
  suffix,
}: {
  label: string;
  value: string;
  suffix?: string;
}): ReactElement => (
  <Field label={label}>
    {(props) => (
      <Input
        {...props}
        value={value}
        readOnly
        className="hd-treasury-numeric"
        suffix={suffix}
      />
    )}
  </Field>
);

/** A labelled multi-line note. */
const NoteInput = ({
  label,
  value,
  onChange,
  error,
}: Pick<
  TextInputProps,
  "label" | "value" | "onChange" | "error"
>): ReactElement => (
  <Field label={label} error={error}>
    {(props) => (
      <Textarea
        {...props}
        value={value}
        rows={2}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
    )}
  </Field>
);

/** A labelled day picker (YYYY-MM-DD). */
const DateInput = ({
  label,
  value,
  onChange,
  error,
  isRequired = true,
}: Pick<
  TextInputProps,
  "label" | "value" | "onChange" | "error" | "isRequired"
>): ReactElement => (
  <Field
    label={label}
    error={error}
    isRequired={isRequired}
    requiredLabel={useTreasuryTexts().screens.common.required}
  >
    {(props) => (
      <DateField
        {...props}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
    )}
  </Field>
);

type ChoiceProps<Value extends string> = {
  label: string;
  options: SelectOption<Value>[];
  value: Value | null;
  onChange: (value: Value) => void;
  error?: string;
  isRequired?: boolean;
  placeholder?: string;
};

/** A labelled choice from a list. */
const Choice = <Value extends string>({
  label,
  options,
  value,
  onChange,
  error,
  isRequired = false,
  placeholder,
}: ChoiceProps<Value>): ReactElement => {
  const common = useTreasuryTexts().screens.common;
  return (
    <Field
      label={label}
      error={error}
      isRequired={isRequired}
      requiredLabel={common.required}
    >
      {(props) => (
        <Select<Value>
          {...props}
          label={label}
          options={options}
          value={value}
          placeholder={placeholder ?? common.choose}
          onChange={onChange}
        />
      )}
    </Field>
  );
};

/** The party of a form: the program's picker, or a name typed in. */
const PartyInput = ({
  label,
  value,
  onChange,
  error,
}: {
  label: string;
  value: PartyValue;
  onChange: (value: PartyValue) => void;
  error?: string;
}): ReactElement => {
  const { renderParty } = useTreasury();
  if (renderParty !== null) {
    return (
      <>
        {renderParty({
          id: "treasury-party-field",
          label,
          value,
          onChange,
          error,
        })}
      </>
    );
  }
  return (
    <TextInput
      label={label}
      value={value.name}
      error={error}
      onChange={(name) => {
        onChange({ id: null, name });
      }}
    />
  );
};

/**
 * The currency a typed code stands for while the user types it: the code once it is a known
 * one (`@handijitcom/tr-codes`), else TRY, so amounts are read and shown with a real minor unit.
 */
const knownCurrency = (text: string): string => {
  const code = text.trim().toUpperCase();
  return isCurrencyCode(code) ? code : "TRY";
};

/**
 * Whether a posting to a party account of `partyCurrency` needs that currency's rate: neither
 * TRY nor the cash side's currency (data contract §7.2).
 */
const needsPartyRate = (
  party: PartyValue,
  currencies: readonly string[]
): party is PartyValue & { currency: string } =>
  party.id !== null &&
  party.currency !== undefined &&
  party.currency !== "TRY" &&
  currencies.some((currency) => currency !== party.currency);

/** The form-level error of a refused save. */
const FormError = ({
  message,
}: {
  message: string | null;
}): ReactElement | null =>
  message === null ? null : <Alert tone="danger">{message}</Alert>;

/** What a dialog's failed reads say, each sentence once, with the way to read them again. */
const ReadsNotice = ({
  reads,
}: {
  reads: readonly FormRead[];
}): ReactElement | null => {
  const { retry } = useTreasuryTexts().screens.common;
  const failed = reads.filter(({ error }) => error !== null);
  if (failed.length === 0) return null;
  return (
    <Alert
      tone="danger"
      action={
        <Button
          type="button"
          variant={UIVariant.SECONDARY}
          size={UISize.SMALL}
          onClick={() => {
            failed.forEach(({ reload }) => {
              reload();
            });
          }}
        >
          {retry}
        </Button>
      }
    >
      {[...new Set(failed.map(({ error }) => error))].join(" ")}
    </Alert>
  );
};

/** A save in progress: its error, the errors of its fields, and the call that runs it. */
type Submit = {
  isSaving: boolean;
  error: string | null;
  fields: FieldErrors;
  /** Runs `save`; resolves to its value, or to undefined when it was refused. */
  run: <Value>(save: () => Promise<Value>) => Promise<Value | undefined>;
  /** Shows errors found before calling the service. */
  refuse: (fields: FieldErrors) => void;
};

/** The save of a dialog that talks to a port: it needs no `TreasuryProvider`. */
const usePortSubmit = (): Submit => {
  const { failed } = useTreasuryTexts().screens.common;
  return useSubmitWith(
    useCallback((error: unknown) => readableMessage(error, failed), [failed])
  );
};

const useSubmit = (): Submit => useSubmitWith(useTreasury().messageOf);

const useSubmitWith = (messageOf: (error: unknown) => string): Submit => {
  const texts = useTreasuryTexts();
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<FieldErrors>({});
  const run = useCallback(
    async <Value,>(save: () => Promise<Value>): Promise<Value | undefined> => {
      setIsSaving(true);
      setError(null);
      setFields({});
      try {
        return await save();
      } catch (failure) {
        setError(messageOf(failure));
        setFields(isServiceError(failure) ? fieldErrorsOf(failure.fields) : {});
        return undefined;
      } finally {
        setIsSaving(false);
      }
    },
    [messageOf]
  );
  const refuse = useCallback(
    (found: FieldErrors) => {
      setFields(found);
      setError(texts.errors.INVALID_INPUT);
    },
    [texts]
  );
  return { isSaving, error, fields, run, refuse };
};

export {
  PartyInput,
  knownCurrency,
  needsPartyRate,
  Choice,
  DateInput,
  FormError,
  NoteInput,
  ReadsNotice,
  ShownValue,
  TextInput,
  usePortSubmit,
  useSubmit,
};
export type { Submit };
