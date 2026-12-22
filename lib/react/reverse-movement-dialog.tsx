import { formatDay, formatMoney } from "@handijitcom/app-kit";
import { WriteFormDialog } from "@handijitcom/app-kit/react";
import type { MovementListRow } from "@handijitcom/domain-treasury";
import { FormGrid, FormGridItem } from "@handijitcom/ui";
import { useState } from "react";
import type { ReactElement } from "react";

import { Choice, NoteInput, usePortSubmit } from "./fields";
import { useTreasuryTexts } from "./provider";

/** The movement to take back, as `movements` lists it. */
type ReversibleMovement = Pick<
  MovementListRow,
  "id" | "date" | "kind" | "amount" | "currency" | "accountName"
> & {
  undo: NonNullable<MovementListRow["undo"]>;
};

/** What the dialog asks of the program (`TreasuryApi.takeBack`). */
type ReverseMovementPort = {
  takeBack: (
    id: ReversibleMovement["id"],
    input: { reason: string | null; accountId: string | null }
  ) => Promise<unknown>;
};

type ReverseMovementDialogProps = {
  movement: ReversibleMovement;
  port: ReverseMovementPort;
  /**
   * The accounts the money may go back from, when it is not written as its own counter-line; the
   * first choice is the program's own rule. Left out, the program decides.
   */
  accounts?: readonly { id: string; name: string }[];
  /** Whether the reason must be written. Default true. */
  isReasonRequired?: boolean;
  onClose: () => void;
  onDone: () => void;
};

/**
 * Takes a movement back: says what will be written (a counter-line, a refund or an adjustment
 * today, by the movement's `undo`) and asks why.
 */
const ReverseMovementDialog = ({
  movement,
  port,
  accounts = [],
  isReasonRequired = true,
  onClose,
  onDone,
}: ReverseMovementDialogProps): ReactElement => {
  const texts = useTreasuryTexts();
  const t = texts.screens.takeBack;
  const submit = usePortSubmit();
  const [reason, setReason] = useState("");
  const [accountId, setAccountId] = useState<string | null>(null);
  const { undo } = movement;
  const words = {
    reversal: { text: t.reversalText, submit: t.submitReversal },
    refund: { text: t.refundText, submit: t.submitRefund },
    adjustment: { text: t.adjustmentText, submit: t.submitAdjustment },
  }[undo];
  const save = async (): Promise<void> => {
    const written = reason.trim();
    if (isReasonRequired && written === "") {
      submit.refuse({ reason: texts.validation.reasonRequired });
      return;
    }
    const isDone = await submit.run(async () => {
      await port.takeBack(movement.id, { reason: written || null, accountId });
      return true;
    });
    if (isDone === true) onDone();
  };
  const summary = [
    formatDay(movement.date),
    texts.movementKinds[movement.kind] ?? movement.kind,
    movement.accountName,
    formatMoney(movement.amount, movement.currency),
  ].join(" · ");
  return (
    <WriteFormDialog
      isOpen
      title={t.title}
      description={
        <>
          {summary}
          <br />
          {words.text}
        </>
      }
      submitLabel={words.submit}
      isSubmitting={submit.isSaving}
      isDirty={reason.trim() !== ""}
      error={submit.error}
      onClose={onClose}
      onSubmit={save}
      testId="treasury-take-back"
    >
      <FormGrid>
        {undo !== "reversal" && accounts.length > 0 && (
          <FormGridItem span={12}>
            <Choice
              label={undo === "refund" ? t.refundAccount : t.account}
              options={accounts.map(({ id, name }) => ({
                value: id,
                label: name,
              }))}
              value={accountId}
              placeholder={movement.accountName}
              error={submit.fields.accountId}
              onChange={setAccountId}
            />
          </FormGridItem>
        )}
        <FormGridItem span={12}>
          <NoteInput
            label={t.reason}
            value={reason}
            error={submit.fields.reason}
            onChange={setReason}
          />
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

export { ReverseMovementDialog };
export type {
  ReverseMovementDialogProps,
  ReverseMovementPort,
  ReversibleMovement,
};
