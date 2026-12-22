import {
  fillText,
  formatMoney,
  parseKurus,
  parseRate,
} from "@handijitcom/app-kit";
import { asKurus } from "@handijitcom/decimal";
import type {
  Batch,
  ChequeDirection,
  ChequeInput,
  ChequeKind,
  FieldErrors,
} from "@handijitcom/domain-treasury";
import {
  CHEQUE_KINDS,
  hasErrors,
  validateChequeInput,
} from "@handijitcom/domain-treasury";
import {
  Button,
  Modal,
  SegmentedControl,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import { currencyLabelOf } from "@handijitcom/tr-codes";
import { useState } from "react";
import type { ReactElement } from "react";

import {
  PartyInput,
  knownCurrency,
  needsPartyRate,
  DateInput,
  FormError,
  NoteInput,
  TextInput,
  useSubmit,
} from "./fields";
import type { PartyValue } from "./provider";
import { useTreasury } from "./provider";

type ChequeEntryDialogProps = {
  isOpen: boolean;
  direction: ChequeDirection;
  onClose: () => void;
  /** After the save, with the batch (print its makbuz with `batchReceiptData`). */
  onSaved?: (batch: Batch) => void;
};

type Row = {
  key: number;
  kind: ChequeKind;
  serialNo: string;
  dueDate: string;
  amount: string;
  currency: string;
  rate: string;
  bankName: string;
  branch: string;
  accountNo: string;
  drawerName: string;
  drawerTaxId: string;
};

/** Takes cheques and notes into the portfolio from a customer, or gives them to a supplier. */
const ChequeEntryDialog = ({
  isOpen,
  direction,
  onClose,
  onSaved,
}: ChequeEntryDialogProps): ReactElement => {
  const { client, texts, changed, base, today } = useTreasury();
  const t = texts.screens.chequeEntry;
  const submit = useSubmit();
  const blank = (key: number): Row => ({
    key,
    kind: "cheque",
    serialNo: "",
    dueDate: "",
    amount: "",
    currency: base,
    rate: "",
    bankName: "",
    branch: "",
    accountNo: "",
    drawerName: "",
    drawerTaxId: "",
  });
  const [rows, setRows] = useState<Row[]>(() => [blank(1)]);
  const [date, setDate] = useState(today);
  const [party, setParty] = useState<PartyValue>({ id: null, name: "" });
  const [note, setNote] = useState("");
  const [partyRateText, setPartyRateText] = useState("");
  const update = (key: number, field: keyof Row) => (value: string) => {
    setRows((current) =>
      current.map((row) => (row.key === key ? { ...row, [field]: value } : row))
    );
  };
  const totals = new Map<string, number>();
  for (const row of rows) {
    const currency = knownCurrency(row.currency);
    const amount = parseKurus(row.amount, currency) ?? 0;
    totals.set(currency, (totals.get(currency) ?? 0) + amount);
  }
  const askPartyRate = needsPartyRate(party, [...totals.keys()]);
  const errorOf = (index: number, field: string): string | undefined =>
    submit.fields[`items.${String(index)}.${field}`];

  const save = async (): Promise<void> => {
    const items: ChequeInput[] = rows.map((row) => {
      const currency = row.currency.trim().toUpperCase();
      return {
        kind: row.kind,
        serialNo: row.serialNo,
        dueDate: row.dueDate,
        amount:
          parseKurus(row.amount, knownCurrency(currency)) ??
          (Number.NaN as ChequeInput["amount"]),
        currency,
        ...(currency === base
          ? {}
          : {
              rate:
                parseRate(row.rate) ??
                (Number.NaN as NonNullable<ChequeInput["rate"]>),
            }),
        // A note has no bank: what was typed while the row was a cheque stays behind.
        ...(row.kind === "cheque"
          ? {
              bankName: row.bankName,
              branch: row.branch,
              accountNo: row.accountNo,
            }
          : {}),
        drawerName: row.drawerName,
        drawerTaxId: row.drawerTaxId,
      };
    });
    const found: FieldErrors = {};
    items.forEach((item, index) => {
      for (const [field, message] of Object.entries(
        validateChequeInput(item, texts)
      )) {
        found[`items.${String(index)}.${field}`] = message;
      }
    });
    const partyRate = askPartyRate ? parseRate(partyRateText) : null;
    if (askPartyRate && (partyRate === null || partyRate <= 0))
      found.partyRate = texts.validation.invalidRate;
    if (hasErrors(found)) {
      submit.refuse(found);
      return;
    }
    const result = await submit.run(() =>
      client.enterCheques({
        direction,
        date,
        partyAccountId: party.id,
        partyName: party.name,
        ...(partyRate === null ? {} : { partyRate }),
        items,
        note,
      })
    );
    if (result === undefined) return;
    changed();
    onSaved?.(result.batch);
    onClose();
  };

  return (
    <Modal
      isOpen={isOpen}
      closeLabel={texts.screens.common.close}
      onClose={onClose}
      title={direction === "received" ? t.receiveTitle : t.giveTitle}
      size="xl"
      footer={
        <>
          <span className="hd-treasury-footer-total">
            {t.total}:{" "}
            {[...totals]
              .map(([currency, amount]) =>
                formatMoney(asKurus(amount), currency)
              )
              .join(" + ")}
          </span>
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
        <div className="hd-treasury-form__row">
          <DateInput
            label={t.date}
            value={date}
            onChange={setDate}
            error={submit.fields.date}
          />
          <PartyInput
            label={t.party}
            value={party}
            onChange={setParty}
            error={submit.fields.partyAccountId ?? submit.fields.partyName}
          />
          {askPartyRate && (
            <TextInput
              label={fillText(t.partyRate, {
                currency: currencyLabelOf(party.currency),
              })}
              value={partyRateText}
              onChange={setPartyRateText}
              error={submit.fields.partyRate}
              isRequired
              isNumeric
            />
          )}
        </div>
        {rows.map((row, index) => (
          <fieldset
            key={row.key}
            className="hd-treasury-fieldset"
            data-testid={`cheque-row-${String(index)}`}
          >
            <legend>{`${String(index + 1)}.`}</legend>
            <div className="hd-treasury-form__row">
              <SegmentedControl<ChequeKind>
                label={t.kind}
                size="sm"
                value={row.kind}
                options={CHEQUE_KINDS.map((kind) => ({
                  value: kind,
                  label: texts.chequeKinds[kind],
                }))}
                onChange={(kind) => {
                  update(row.key, "kind")(kind);
                }}
              />
              <TextInput
                label={t.serialNo}
                value={row.serialNo}
                onChange={update(row.key, "serialNo")}
                error={errorOf(index, "serialNo")}
                isRequired
              />
              <DateInput
                label={t.dueDate}
                value={row.dueDate}
                onChange={update(row.key, "dueDate")}
                error={errorOf(index, "dueDate")}
              />
              <TextInput
                label={t.amount}
                value={row.amount}
                onChange={update(row.key, "amount")}
                error={errorOf(index, "amount")}
                isRequired
                isNumeric
              />
              <TextInput
                label={t.currency}
                value={row.currency}
                onChange={update(row.key, "currency")}
                error={errorOf(index, "currency")}
              />
              {row.currency.trim().toUpperCase() !== base && (
                <TextInput
                  label={t.rate}
                  value={row.rate}
                  onChange={update(row.key, "rate")}
                  error={errorOf(index, "rate")}
                  isRequired
                  isNumeric
                />
              )}
            </div>
            <div className="hd-treasury-form__row">
              {row.kind === "cheque" && (
                <>
                  <TextInput
                    label={t.bankName}
                    value={row.bankName}
                    onChange={update(row.key, "bankName")}
                    error={errorOf(index, "bankName")}
                  />
                  <TextInput
                    label={t.branch}
                    value={row.branch}
                    onChange={update(row.key, "branch")}
                    error={errorOf(index, "branch")}
                  />
                  <TextInput
                    label={t.accountNo}
                    value={row.accountNo}
                    onChange={update(row.key, "accountNo")}
                    error={errorOf(index, "accountNo")}
                  />
                </>
              )}
              <TextInput
                label={t.drawerName}
                value={row.drawerName}
                onChange={update(row.key, "drawerName")}
                error={errorOf(index, "drawerName")}
              />
              <TextInput
                label={t.drawerTaxId}
                value={row.drawerTaxId}
                onChange={update(row.key, "drawerTaxId")}
                error={errorOf(index, "drawerTaxId")}
              />
              {rows.length > 1 && (
                <Button
                  type="button"
                  size={UISize.SMALL}
                  variant={UIVariant.GHOST}
                  onClick={() => {
                    setRows((current) =>
                      current.filter((item) => item.key !== row.key)
                    );
                  }}
                >
                  {t.removeRow}
                </Button>
              )}
            </div>
          </fieldset>
        ))}
        <div>
          <Button
            type="button"
            size={UISize.SMALL}
            variant={UIVariant.OUTLINE}
            onClick={() => {
              setRows((current) => [
                ...current,
                blank(Math.max(...current.map((row) => row.key)) + 1),
              ]);
            }}
          >
            {t.addRow}
          </Button>
        </div>
        <NoteInput label={t.note} value={note} onChange={setNote} />
      </div>
    </Modal>
  );
};

export { ChequeEntryDialog };
export type { ChequeEntryDialogProps };
