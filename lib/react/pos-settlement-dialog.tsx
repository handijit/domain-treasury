import {
  formatDay,
  formatKurus,
  formatMoney,
  parseKurus,
} from "@handijitcom/app-kit";
import { asKurus, sum } from "@handijitcom/decimal";
import type { Kurus } from "@handijitcom/decimal";
import type {
  Account,
  TreasuryAccountId,
  MovementId,
  PosPendingItem,
} from "@handijitcom/domain-treasury";
import { useAcceptQuestion, WriteButton } from "@handijitcom/app-kit/react";
import { Button, Checkbox, Modal, UIVariant } from "@handijitcom/ui";
import { currencyLabelOf } from "@handijitcom/tr-codes";
import { useState } from "react";
import type { ReactElement } from "react";

import {
  Choice,
  DateInput,
  FormError,
  ReadsNotice,
  ShownValue,
  TextInput,
  useSubmit,
} from "./fields";
import { useTreasury } from "./provider";
import { useLoad } from "./use-load";

type PosSettlementDialogProps = {
  isOpen: boolean;
  onClose: () => void;
  posAccountId?: TreasuryAccountId | null;
};

/** Pays card receipts out of a POS account to its bank, the commission kept apart. */
const PosSettlementDialog = ({
  isOpen,
  onClose,
  posAccountId = null,
}: PosSettlementDialogProps): ReactElement => {
  const { client, texts, changed, today } = useTreasury();
  const t = texts.screens.pos;
  const submit = useSubmit();
  const ask = useAcceptQuestion();
  const accounts = useLoad<Account[]>(
    () => client.listAccounts({}),
    "accounts"
  );
  const posAccounts = (accounts.data ?? []).filter(
    (account) => account.kind === "pos"
  );
  const [chosenPos, setChosenPos] = useState<TreasuryAccountId | null>(
    posAccountId
  );
  const pos =
    posAccounts.find((account) => account.id === chosenPos) ??
    posAccounts[0] ??
    null;
  const pending = useLoad<PosPendingItem[]>(
    () => (pos === null ? Promise.resolve([]) : client.posPending(pos.id)),
    `pending:${String(pos?.id ?? "")}`
  );
  const reads = [accounts, pending];
  const isRead = reads.every(
    ({ error, isLoading }) => error === null && !isLoading
  );
  const [excluded, setExcluded] = useState<ReadonlySet<MovementId>>(new Set());
  const [bank, setBank] = useState<TreasuryAccountId | null>(null);
  const [date, setDate] = useState(today);
  const [commissionText, setCommissionText] = useState<string | null>(null);
  const items = pending.data ?? [];
  const chosen = items.filter((item) => !excluded.has(item.movementId));
  const currency = pos?.currency ?? "TRY";
  const gross = sum(chosen.map((item) => item.amount));
  const expected = sum(chosen.map((item) => item.expectedCommission));
  const commission: Kurus =
    commissionText === null
      ? expected
      : (parseKurus(commissionText, currency) ?? (Number.NaN as Kurus));
  const bankId = bank ?? pos?.settlementAccountId ?? null;
  const banks = (accounts.data ?? []).filter(
    (account) => account.kind === "bank"
  );

  const save = async (): Promise<void> => {
    // Save is enabled only with chosen receipts, so a POS account is there.
    const target = pos as Account;
    if (Number.isNaN(commission)) {
      submit.refuse({ commission: texts.validation.amountPositive });
      return;
    }
    const saved = await submit.run(() =>
      ask((yes) =>
        client.settlePos({
          posAccountId: target.id,
          movementIds: chosen.map((item) => item.movementId),
          date,
          bankAccountId: bankId,
          commission,
          ...yes,
        })
      )
    );
    // Undefined: a refusal said on the form. Null: "Düzelt".
    if (saved == null) return;
    changed();
    onClose();
  };

  return (
    <Modal
      isOpen={isOpen}
      closeLabel={texts.screens.common.close}
      onClose={onClose}
      title={t.title}
      size="lg"
      footer={
        <>
          <Button type="button" variant={UIVariant.SECONDARY} onClick={onClose}>
            {t.cancel}
          </Button>
          <WriteButton
            type="button"
            variant={UIVariant.PRIMARY}
            isLoading={submit.isSaving}
            disabled={chosen.length === 0}
            reads={reads}
            onClick={save}
          >
            {t.save}
          </WriteButton>
        </>
      }
    >
      <div className="hd-treasury-form">
        <ReadsNotice reads={reads} />
        <FormError message={submit.error} />
        <div className="hd-treasury-form__row">
          {posAccounts.length > 1 && (
            <Choice
              label={texts.accountKinds.pos}
              options={posAccounts.map((account) => ({
                value: account.id,
                label: account.name,
              }))}
              value={(pos as Account).id}
              onChange={(value) => {
                setChosenPos(value as TreasuryAccountId);
                setExcluded(new Set());
                setCommissionText(null);
              }}
            />
          )}
          <Choice
            label={t.bank}
            options={banks.map((account) => ({
              value: account.id,
              label: account.name,
            }))}
            value={bankId}
            onChange={(value) => {
              setBank(value as TreasuryAccountId);
            }}
            error={submit.fields.bankAccountId}
            isRequired
          />
          <DateInput
            label={t.date}
            value={date}
            onChange={setDate}
            error={submit.fields.date}
          />
        </div>
        <fieldset className="hd-treasury-fieldset">
          <legend>{t.pending}</legend>
          {items.length === 0 ? (
            isRead && <p className="hd-treasury-muted">{t.none}</p>
          ) : (
            <ul className="hd-treasury-checklist">
              {items.map((item) => (
                <li key={item.movementId}>
                  <Checkbox
                    label={`${formatDay(item.date)} · ${t.valueDate} ${formatDay(item.valueDate)} · ${formatMoney(item.amount, currency)}${item.description === null ? "" : ` · ${item.description}`}`}
                    checked={!excluded.has(item.movementId)}
                    onChange={(event) => {
                      const next = new Set(excluded);
                      if (event.target.checked) next.delete(item.movementId);
                      else next.add(item.movementId);
                      setExcluded(next);
                      setCommissionText(null);
                    }}
                  />
                </li>
              ))}
            </ul>
          )}
        </fieldset>
        <div className="hd-treasury-form__row">
          <ShownValue
            label={t.gross}
            value={formatKurus(gross, currency)}
            suffix={currencyLabelOf(currency)}
          />
          <TextInput
            label={t.commission}
            value={commissionText ?? formatKurus(expected, currency)}
            onChange={setCommissionText}
            error={submit.fields.commission}
            suffix={currencyLabelOf(currency)}
            isNumeric
            testId="pos-commission"
          />
          <ShownValue
            label={t.net}
            value={
              Number.isNaN(commission)
                ? ""
                : formatKurus(asKurus(gross - commission), currency)
            }
            suffix={currencyLabelOf(currency)}
          />
        </div>
      </div>
    </Modal>
  );
};

export { PosSettlementDialog };
export type { PosSettlementDialogProps };
