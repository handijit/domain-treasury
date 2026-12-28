import {
  fillText,
  formatMoney,
  parseKurus,
  parseRate,
} from "@handijitcom/app-kit";
import { sum } from "@handijitcom/decimal";
import type { Kurus, Rate6 } from "@handijitcom/decimal";
import type {
  Account,
  Cheque,
  ChequeStatus,
  TreasuryAccountId,
} from "@handijitcom/domain-treasury";
import {
  commonNextStatuses,
  findTransition,
} from "@handijitcom/domain-treasury";
import { useAcceptQuestion, WriteButton } from "@handijitcom/app-kit/react";
import { Button, Modal, UIVariant } from "@handijitcom/ui";
import { currencyLabelOf } from "@handijitcom/tr-codes";
import { useState } from "react";
import type { ReactElement } from "react";

import {
  PartyInput,
  needsPartyRate,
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

type ChequeMoveDialogProps = {
  isOpen: boolean;
  /** The cheques moved together (one batch). */
  cheques: readonly Cheque[];
  onClose: () => void;
  onSaved?: () => void;
};

/** Moves the chosen cheques to their next status: to the bank, endorsed, collected, bounced… */
const ChequeMoveDialog = ({
  isOpen,
  cheques,
  onClose,
  onSaved,
}: ChequeMoveDialogProps): ReactElement => {
  const { client, texts, changed, base, today } = useTreasury();
  const t = texts.screens.chequeMove;
  const submit = useSubmit();
  const ask = useAcceptQuestion();
  const accounts = useLoad<Account[]>(
    () => client.listAccounts({}),
    "accounts"
  );
  const next = commonNextStatuses(cheques);
  const [to, setTo] = useState<ChequeStatus | null>(next[0] ?? null);
  const [accountId, setAccountId] = useState<TreasuryAccountId | null>(null);
  const [party, setParty] = useState<PartyValue>({ id: null, name: "" });
  const [taxId, setTaxId] = useState("");
  const [date, setDate] = useState(today);
  const [fee, setFee] = useState("");
  const [rate, setRate] = useState("");
  const [partyRateText, setPartyRateText] = useState("");
  const [note, setNote] = useState("");
  const first = cheques[0];
  const transition =
    first === undefined || to === null
      ? undefined
      : findTransition(first.direction, first.status, to);
  const total = sum(cheques.map((cheque) => cheque.amountBase));
  const isForeign = cheques.some((cheque) => cheque.currency !== base);
  const accountOptions = (accounts.data ?? [])
    .filter(
      (account) => transition?.accountKinds.includes(account.kind) ?? false
    )
    .map((account) => ({
      value: account.id,
      label: `${account.name} (${currencyLabelOf(account.currency)})`,
    }));
  const askPartyRate =
    transition?.needs === "party" &&
    needsPartyRate(
      party,
      cheques.map((cheque) => cheque.currency)
    );
  const asksAccount =
    transition !== undefined &&
    (transition.needs === "account" || transition.fee);

  const save = async (): Promise<void> => {
    const feeCurrency =
      accounts.data?.find((account) => account.id === accountId)?.currency ??
      base;
    // Only what the chosen step shows is sent: a charge or a rate typed for another step
    // stays behind.
    const feeAmount =
      transition?.fee !== true || fee.trim() === ""
        ? null
        : (parseKurus(fee, feeCurrency) ?? (Number.NaN as Kurus));
    const chequeRate =
      transition?.money != null && isForeign && rate.trim() !== ""
        ? (parseRate(rate) ?? (Number.NaN as Rate6))
        : null;
    const partyRate = askPartyRate ? parseRate(partyRateText) : null;
    if (askPartyRate && (partyRate === null || partyRate <= 0)) {
      submit.refuse({ partyRate: texts.validation.invalidRate });
      return;
    }
    const result = await submit.run(() =>
      ask((yes) =>
        client.transitionCheques({
          chequeIds: cheques.map((cheque) => cheque.id),
          // Save is enabled only with a next status chosen.
          to: to as ChequeStatus,
          date,
          accountId,
          ...(transition?.needs === "party"
            ? {
                partyAccountId: party.id,
                partyName: party.name,
                partyTaxId: taxId,
              }
            : {}),
          ...(partyRate === null ? {} : { partyRate }),
          fee: feeAmount,
          rate: chequeRate,
          note,
          ...yes,
        })
      )
    );
    // Undefined: a refusal said on the form. Null: "Düzelt".
    if (result == null) return;
    changed();
    onSaved?.();
    onClose();
  };

  return (
    <Modal
      isOpen={isOpen}
      closeLabel={texts.screens.common.close}
      onClose={onClose}
      title={t.title}
      description={fillText(t.selected, {
        count: cheques.length,
        total: formatMoney(total, base),
      })}
      size="md"
      footer={
        <>
          <Button type="button" variant={UIVariant.SECONDARY} onClick={onClose}>
            {t.cancel}
          </Button>
          <WriteButton
            type="button"
            variant={UIVariant.PRIMARY}
            isLoading={submit.isSaving}
            disabled={to === null}
            reads={[accounts]}
            onClick={save}
          >
            {t.save}
          </WriteButton>
        </>
      }
    >
      <div className="hd-treasury-form">
        <ReadsNotice reads={[accounts]} />
        <FormError
          message={submit.error ?? (next.length === 0 ? t.none : null)}
        />
        {next.length > 0 && (
          <Choice
            label={t.to}
            options={next.map((status) => ({
              value: status,
              label: texts.chequeStatuses[status],
            }))}
            value={to}
            onChange={(value) => {
              setTo(value);
              setAccountId(null);
            }}
            isRequired
          />
        )}
        {asksAccount && (
          <Choice
            label={t.account}
            options={accountOptions}
            value={accountId}
            onChange={(value) => {
              setAccountId(value as TreasuryAccountId);
            }}
            error={submit.fields.accountId}
            isRequired={
              transition.needs === "account" &&
              cheques.every((cheque) => cheque.locationAccountId === null)
            }
          />
        )}
        {transition?.needs === "party" && (
          <div className="hd-treasury-form__row">
            <PartyInput
              label={t.party}
              value={party}
              onChange={setParty}
              error={submit.fields.partyAccountId ?? submit.fields.partyName}
            />
            <TextInput label={t.partyTaxId} value={taxId} onChange={setTaxId} />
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
        )}
        <div className="hd-treasury-form__row">
          <DateInput
            label={t.date}
            value={date}
            onChange={setDate}
            error={submit.fields.date}
          />
          {transition?.fee === true && (
            <TextInput
              label={t.fee}
              value={fee}
              onChange={setFee}
              error={submit.fields.fee}
              isNumeric
            />
          )}
          {transition?.money != null && isForeign && (
            <TextInput
              label={t.rate}
              value={rate}
              onChange={setRate}
              error={submit.fields.rate}
              isNumeric
            />
          )}
        </div>
        <NoteInput label={t.note} value={note} onChange={setNote} />
      </div>
    </Modal>
  );
};

export { ChequeMoveDialog };
export type { ChequeMoveDialogProps };
