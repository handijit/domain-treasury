import { formatMoney } from "@handijitcom/app-kit";
import type { Column } from "@handijitcom/app-kit/react";
import { Page, VirtualTable, WriteButton } from "@handijitcom/app-kit/react";
import type {
  AccountKind,
  BalanceReport,
  BalanceRow,
  TreasuryAccountId,
  MovementId,
} from "@handijitcom/domain-treasury";
import { ACCOUNT_KINDS } from "@handijitcom/domain-treasury";
import { Badge, SegmentedControl, UIVariant } from "@handijitcom/ui";
import { currencyLabelOf } from "@handijitcom/tr-codes";
import { useState } from "react";
import type { ReactElement } from "react";

import { AccountForm } from "./account-form";
import { MovementDialog } from "./movement-dialog";
import { PosSettlementDialog } from "./pos-settlement-dialog";
import { useTreasury } from "./provider";
import { TransferDialog } from "./transfer-dialog";
import { useLoad } from "./use-load";

type AccountsScreenProps = {
  /** Enter or a double click on an account (the host opens its statement). */
  onOpenAccount?: (accountId: TreasuryAccountId) => void;
  /** A receipt was saved with "save and print". */
  onPrintReceipt?: (movementId: MovementId) => void;
};

type Dialog =
  | { kind: "account" }
  | { kind: "movement"; movement: "collection" | "payment" }
  | { kind: "transfer" }
  | { kind: "pos" };

/** The accounts with their balances, and the day's money actions. */
const AccountsScreen = ({
  onOpenAccount,
  onPrintReceipt,
}: AccountsScreenProps): ReactElement => {
  const { client, texts, base } = useTreasury();
  const t = texts.screens.accounts;
  const [filter, setFilter] = useState<AccountKind | "all">("all");
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const report = useLoad<BalanceReport>(() => client.balances({}), "balances");
  const rows = (report.data?.rows ?? []).filter(
    (row) => filter === "all" || row.account.kind === filter
  );
  const hasPos = (report.data?.rows ?? []).some(
    (row) => row.account.kind === "pos"
  );
  const close = (): void => {
    setDialog(null);
  };
  const columns: Column<BalanceRow>[] = [
    {
      key: "name",
      label: t.name,
      width: "minmax(200px, 2fr)",
      render: (row) => (
        <span className="hd-treasury-cell">
          {row.account.name}
          {row.account.code !== null && (
            <span className="hd-treasury-muted"> · {row.account.code}</span>
          )}
        </span>
      ),
    },
    {
      key: "kind",
      label: t.kind,
      width: "140px",
      render: (row) => (
        <Badge tone="neutral">{texts.accountKinds[row.account.kind]}</Badge>
      ),
    },
    {
      key: "bank",
      label: t.bank,
      width: "minmax(120px, 1fr)",
      drop: 1,
      render: (row) => row.account.bankName ?? "",
    },
    {
      key: "currency",
      label: t.currency,
      width: "90px",
      drop: 2,
      render: (row) => currencyLabelOf(row.account.currency),
    },
    {
      key: "balance",
      label: t.balance,
      width: "160px",
      align: "end",
      render: (row) => (
        <span
          className={
            row.balance < 0
              ? "hd-treasury-amount hd-treasury-amount--negative"
              : "hd-treasury-amount"
          }
        >
          {formatMoney(row.balance, row.account.currency)}
        </span>
      ),
    },
  ];
  return (
    <Page
      title={t.title}
      subtitle={t.subtitle}
      testId="treasury-accounts"
      actions={
        <>
          {hasPos && (
            <WriteButton
              type="button"
              variant={UIVariant.SECONDARY}
              onClick={() => {
                setDialog({ kind: "pos" });
              }}
            >
              {t.settle}
            </WriteButton>
          )}
          <WriteButton
            type="button"
            variant={UIVariant.SECONDARY}
            onClick={() => {
              setDialog({ kind: "transfer" });
            }}
          >
            {t.transfer}
          </WriteButton>
          <WriteButton
            type="button"
            variant={UIVariant.SECONDARY}
            onClick={() => {
              setDialog({ kind: "movement", movement: "payment" });
            }}
          >
            {t.payment}
          </WriteButton>
          <WriteButton
            type="button"
            variant={UIVariant.SECONDARY}
            onClick={() => {
              setDialog({ kind: "movement", movement: "collection" });
            }}
          >
            {t.receipt}
          </WriteButton>
          <WriteButton
            type="button"
            variant={UIVariant.PRIMARY}
            onClick={() => {
              setDialog({ kind: "account" });
            }}
          >
            {t.newAccount}
          </WriteButton>
        </>
      }
      toolbar={
        <SegmentedControl<AccountKind | "all">
          label={t.kind}
          size="sm"
          value={filter}
          options={[
            { value: "all", label: t.all },
            ...ACCOUNT_KINDS.map((kind) => ({
              value: kind,
              label: texts.accountKinds[kind],
            })),
          ]}
          onChange={setFilter}
        />
      }
    >
      <VirtualTable<BalanceRow>
        label={t.tableLabel}
        columns={columns}
        rows={rows}
        rowKey={(row) => row.account.id}
        isLoading={report.isLoading && report.data === null}
        error={report.error}
        onRetry={report.reload}
        onOpen={
          onOpenAccount === undefined
            ? undefined
            : (row) => {
                onOpenAccount(row.account.id);
              }
        }
        empty={{ title: t.emptyTitle, description: t.emptyDescription }}
        footer={
          report.data === null ? undefined : (
            <span>
              {t.totalBase}: {formatMoney(report.data.totalBase, base)}
              {report.data.unvalued.length > 0 &&
                ` (+ ${report.data.byCurrency
                  .filter((entry) =>
                    report.data?.unvalued.includes(entry.currency)
                  )
                  .map((entry) => formatMoney(entry.balance, entry.currency))
                  .join(", ")})`}
            </span>
          )
        }
        testId="treasury-accounts-table"
      />
      {dialog?.kind === "account" && <AccountForm isOpen onClose={close} />}
      {dialog?.kind === "movement" && (
        <MovementDialog
          isOpen
          kind={dialog.movement}
          onClose={close}
          onSaved={(movement, shouldPrint) => {
            if (shouldPrint) onPrintReceipt?.(movement.id);
          }}
        />
      )}
      {dialog?.kind === "transfer" && <TransferDialog isOpen onClose={close} />}
      {dialog?.kind === "pos" && <PosSettlementDialog isOpen onClose={close} />}
    </Page>
  );
};

export { AccountsScreen };
export type { AccountsScreenProps };
