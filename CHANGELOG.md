# Changelog

All notable changes to this package are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the package follows
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [3.21.2] - 2026-12-31

### Fixed

- The day end says the expenses as a share of what went out ("Bunun masrafı", set in under "Çıkan"); they read as an
  amount of their own, taken from the till a second time. The totals are what they were.
- The question asked before more is paid than an account holds names it alone: "“Kasa” içinde … var, … çıkıyor; eksiye
  düşer". It called a till an account ("hesap").

## [3.21.1] - 2026-12-28

### Fixed

- A receipt prints the party's telephone the way it is read out (`0532 610 44 18`), not the way it is stored
  (`+905326104418`), on the sheet and on the roll; a number that is not a Turkish one is printed as it was typed.

## [3.21.0] - 2026-12-28

### Added

- `receiptPrintData(data, { purpose, partyPhone, about })`: a receipt says what the money is for in one line ("Ne için":
  "Ocak aidatı · Papatya B 12"), the party's telephone, and the records it is about, a box each, on the sheet and on the
  80 mm roll. What the program does not give is not printed; a receipt printed before is printed again as it was.

### Fixed

- `refundDeposit`, `transitionCheques` (an own cheque paid) and `settlePos` take `accept`: they asked before an account
  went below zero and could not be answered with yes. Their dialogs ask it as the others do; the day end's handover
  passes the yes on too.
- `settleExpected` never asks about the commission it keeps back: it comes out of the money that has just come in.

## [3.20.0] - 2026-12-28

### Added

- `cashDayReport` shows the money paid out beside the receipts: "Çıkan" (payments, expenses, refunds and a program's own
  kinds of payment) and "Net", on the total row and in Excel too. "Tutar" and "Adet" are what they were. Transfers
  between accounts, and deposits with their returns, are in none of them.
- A question's refusal names the box it is about (`details.field`: `amount`, `counted`), where app-kit 8.31's "Düzelt" goes.

### Changed

- The expense, movement and transfer dialogs and the day end ask with app-kit's question: "Düzelt" is the main button and
  goes back to the box, "Evet, yine de" writes. Pressing the same button once more is no longer the yes, and the text
  `screens.common.askAgain` is gone. `useAccept` is called as before and shows the same question. Needs app-kit 8.31.

### Fixed

- The day end's printout leaves a kind's empty side blank instead of "0,00", and a program's own line of zero out.
- A long name ran off the 80 mm receipt: words go on to the next line, only amounts keep to one.

## [3.19.0] - 2026-12-28

### Added

- `reopenSession(id, { reason? })`: an account's last closed day is opened again. Its count difference and handover are
  taken back, what was written since is that day's, and a day opened after it goes. Event `treasury.session_reopened`.
- `refundParty({ partyAccountId, amount, … })` gives a party what it is owed, out of the accounts its receipts came into.
- `accept` on `recordMovement`, `recordReceipt`, `recordPayment`, `transfer`, `refundParty`, `closeSession` and the
  party's cash bridge: the questions answered with yes. A refusal that is a question says its word in `details.accept`.
- Option `ask`: `overDebt` asks before a receipt above the debt, `largeDifference` before a day end that far off, and
  `futureDate` refuses a day that has not come. None of them is on by default.
- `CashClosePort.close` gets the yes as a second argument, to spread into every input.
- `useAccept` (`/react`): the same question in a program's own dialog. A refusal is a question when its `details.accept`
  is a word, whether it comes as data's `ServiceError` or app-kit's `ProgramRefusalError`.

### Changed

- `INSUFFICIENT_BALANCE` is a question (`insufficient_balance`) and says what the account holds and what leaves it. The
  dialogs ask it; pressing the button once more is the yes.

### Fixed

- Taking a mistake back (`takeBack`, `reverseMovement`, a cheque's step) is never refused for the account's balance.
- A payment to a party of a closed day can be taken back, by an adjustment today.
- A movement dated ahead is taken back on its own day when none is given; it was refused as an invalid date.
- A till below zero opens its day without a count; it was refused as an invalid count.
- A closed day's report is named by the day it was closed for, not the one it was opened on.

## [3.18.3] - 2026-12-27

### Fixed

- `MovementDialog`, `PosSettlementDialog`, `ChequeMoveDialog` and `TransferDialog` (over the provider): nothing is saved
  before the accounts, and a POS account's waiting receipts, have arrived; the button says "Bilgiler okunuyor.". A read
  that failed says its sentence in the dialog with "Yeniden dene". Another POS account's receipts are no longer paid out
  while the chosen one's are on their way, and "none waiting" is said only once that is known.
- The saves of the first three are greyed with the reason while the program is read-only, as the others' are.

### Changed

- `CashCloseWizard` names its day as what its finish waits for (`reads`); it showed no button before the day was read already.
- Needs `@handijitcom/app-kit` 8.27.

## [3.18.2] - 2026-12-26

### Fixed

- `statement` and `cashFlow` over every day: with 730,000 lines an account's statement took 3.9 s (5.6 s newest first) and
  a year's cash flow 1.6 s; they take 0.2–0.3 s and 0.4 s. The balance after each line is carried along the page instead of
  over every line, and the cash flow is added up by day in the database. A statement's page past the middle is read from the other end. The results are the same.

## [3.18.1] - 2026-12-26

### Fixed

- `CashCloseWizard`: a till of gold (`HAS-G`) speaks of gold and grams, not of money: its count is "Sayılan altın (g has)",
  one left blank says "Kasadaki altını tartıp gramını yazın (ör. 12,350).", and what is handed over is gold. The words are
  `cashClose.gold`; the sentence above the button is the uncounted till's own.

## [3.18.0] - 2026-12-26

### Added

- `tillsToCount({ currency? })`: the tills of `dayTills` for the day end's screen, read without opening a day.
- `CashCloseTill.account`: with it a till whose day is not open is shown at what it holds, and is opened by the button that
  closes it.
- `expected` in `CloseSessionInput` and in the counts `CashCloseWizard` gives: `closeSessions` refuses the close
  (`SESSION_CHANGED`) when the till holds something else by then.

### Changed

- `CashCloseWizard` is one screen instead of steps. The tills stand one under another, the difference is seen as the count is
  typed, a reason is asked for only where something differs, and one button closes the day. The notes and coins open beside
  the total when wanted; `extraSteps` are sections between the counts and the reasons. With several tills each field's name
  carries its till's.
- The button reads the day again before it writes: money that moved during the count is shown, and the close waits. A second
  press writes nothing. A reason typed for a count that was then put right is not kept.

## [3.17.0] - 2026-12-26

### Added

- Schema version 5: `treasury_movement_card_idx`, the card payments with what a report over years asks of them. A report
  of what the cards' companies owe and paid reads the index alone: over 730,000 payments a third of the pages, and half
  the time at its first opening. Writing a card payment takes about a tenth longer.

## [3.16.1] - 2026-12-26

### Fixed

- `countedMovementSql`: a line that takes nothing back and was not reversed no longer looks for its twin by id. A report
  over a year of 730,000 card payments took half as long again with the look-up. What counts is as it was.

## [3.16.0] - 2026-12-25

### Added

- `countedMovementSql(alias?, within?)`: the movements that count, for a report's own SQL over `treasury_movement`. The
  package's totals and the programs' reports share it. `takesBackSql(alias?)` is the id of the line a movement takes back.

### Changed

- Money taken back on a later day is seen on both days: it stays on its own day and goes out on the day it was taken
  back, for receipts, expenses, transfers, a program's own kinds, cheques and deposits alike. Only a pair of the same day
  and the same account falls, both lines together. `cashDayReport` and `collectedTodayTile` left both out until now;
  the in and out of `statement`, `cashFlow`, `daySummary` and `sessionSummary` counted both also on one day. Balances
  are as they were, and `statement` still lists every line.
- `cashDayReport` shows the correction of a closed day's cheque or of a program's own kind (a tip) too.

### Fixed

- `incomeExpense`: a closed day's expense taken back without a category was counted as income, and a deposit's or a
  cheque's correction as money earned or spent. A correction counts as the line it corrects.

## [3.15.0] - 2026-12-24

### Fixed

- `reverseDepositEvent`: a cash deposit whose day was closed could not be taken back. It is taken back with a
  correction on the day of the taking back, as receipts and cheques are; the closed day keeps its figures. A till
  that works with days and is closed is opened first.
- `CashCloseWizard`: a refusal after its page was left was said twice, by the package and by app-kit's `Wizard`. The
  wizard alone says it; `@handijitcom/app-kit` 8.8 or newer is needed.

## [3.14.1] - 2026-12-24

### Fixed

- The day end's report names its totals: the last row of "Kasa hareketleri" says "Toplam", where its first cell
  was empty.
- The report no longer writes the till's name twice: it stays in its box and the letterhead has no subtitle, the
  day being in a box too. Reports already kept print as they first did.

## [3.14.0] - 2026-12-24

### Added

- `removePartyMoney({ lines, partyAccountIds?, reason? })` on the service: the money of a removed customer or
  vehicle leaves the tills. A line that also paid for something that stays keeps that part. Balances may go
  below zero.
- `Movement.removedAmount`, `SessionSummary.removed`, `removedBefore` and `asClosed`, all absent when nothing
  was removed. A receipt and a closed day's report print as they first did; the day end says "Silinen
  kayıtlar" when the open day began with money that left since.
- Schema version 4: the amount a line first had, what left a shift, the totals it closed with.

## [3.13.0] - 2026-12-23

### Added

- `dayTills({ date?, currency? })` on the service: the tills a day end counts, every active one that no
  record owns, each with its day open (`{ account, session }`). The first is the one `accountFor` gives cash
  to, then its currency's others and the other currencies', each the oldest first.

- `defaultAccount({ method, currency? })` on the service: the account `accountFor` gives money to when none
  is picked, without making one or opening a till's day; null while there is none.

### Fixed

- `accountFor` without an `accountId` gives the oldest account of the kind and currency, not the first by
  name: a second till whose name sorted before the first took the cash from then on, and a day end that
  asked `accountFor` for its till counted that one alone.

### Upgrading

An engine's own code for this can go:

- a default till picked with `listAccounts({ kind: "cash" })` and a sort by id (or its first row): use
  `accountFor({ method: "cash" })`, or `defaultAccount` where nothing may be opened. A till, POS or bank the user picked goes in `accountId`, as before.
- a day end's list of tills with its `currentSession(...) ?? openSession(...)`: use `dayTills()`. A program
  that counts lira alone passes `currency: "TRY"`; one whose day runs past midnight passes its business day
  as `date`, and takes its default till as `dayTills({ currency: "TRY", date })[0].account`, since
  `accountFor` opens a till on the calendar day.
- `closeSessions` still closes exactly the sessions it is given: compare them with `dayTills()` where a
  missing count must be refused. Tills with an owner (a courier's, a vehicle's) are never in the list.

## [3.12.0] - 2026-12-23

### Added

- `formatCashDifference(difference, { currency?, texts? })`, also in `/react`: a count's difference in the day
  end's own words ("Fark yok", "Eksik 5,00 TL", "Fazla 5,00 TL"), for a list of closed days.

- `sessionPrintData` gives the till's difference and each comparison's in those words (`differenceText`).

### Changed

- The closing reports print "Eksik 5,00 TL", never "-5,00 TL"; one kept before prints as it did. The
  refusal that asks for the reason names the amount without a sign too.

## [3.11.1] - 2026-12-23

### Fixed

- `CashCloseWizard`: how the sales were paid stands a whole rhythm (`--hd-space-4`) under the day's money;
  it was closer than two blocks of a page may be.

## [3.11.0] - 2026-12-23

### Added

- `CashCloseTill.label`: what the till's step counts, when its account's name does not say it.
- `CashCloseTill.sales`: how the day's sales were paid, summed under the day's money, also what never
  reached the till (an institution's share, a sale on account).

### Changed

- `CashCloseWizard` names the notes and coins as people do, "200 TL", "50 kuruş", under one heading
  "Adetler"; the text key `denominationCount` gave way to `minorUnits`.
- The account's name is no longer said again under a step that is called by it, nor as "Kasa: Kasa".

## [3.10.0] - 2026-12-22

### Added

- `movements({ countLimit })` counts no further than the limit: the page answers `total: countLimit` and
  `isTotalCapped: true` when there are more. Without it the count is the whole one, as before.

### Fixed

- `CashCloseWizard` calls `onDone` only while it is on screen: whoever opened another page before the close was
  written was pulled back to the till. A refusal that comes after they left is said in a notice.

## [3.9.0] - 2026-12-22

### Added

- `takeBackAccount(id, version, reason?)`: an account opened by mistake goes with its opening balance when nothing
  else names it (`null`; its name and code are free again), and becomes passive otherwise.

### Fixed

- `accountRecord(...).undoInsert` takes an unused account away: it stayed behind passive, and the same row could not
  be imported again.

## [3.8.1] - 2026-12-22

### Fixed

- A currency is written as people read it ("TL", "g has") in the dialogs, the account list and the refusals; the
  code itself was shown. Requires `@handijitcom/tr-codes` ^1.4.0 (`currencyLabelOf`).
- `chequeRisk(...).total` counts only the unpaid cheques whose entry stands on the account: a bounced cheque's debt
  is back on the balance, and adding the total to it counted that debt twice. `bounced` still says it on its own.

## [3.8.0] - 2026-12-22

### Added

- `setStatementLine(movementId, lineId | null)`: a standing movement is matched with a line of the
  bank's statement, or parted from it, after it was written. Refusal `STATEMENT_LINE_SET`
  (`WRONG_STATUS`) when it is another line's.

## [3.7.0] - 2026-12-22

### Added

- `takeBackChequeStep(id, { date?, reason? })`: the last step of a cheque or note is taken back with
  the money, the account's line and the bank's fee it wrote; `null` when it was the entry itself (the
  cheque is gone and its number is free). Event `treasury.cheque_step_taken_back`.
- `bankNote` and `bankLiability` of a dishonoured cheque, on the transition and its event.
- `ChequeEvent.feeMovementId` and `reverses`.

Schema step 3 adds these columns; nothing in earlier data changes.

## [3.6.3] - 2026-12-22

### Changed

- `@handijitcom/app-kit` 8 is accepted beside 7: nothing this package uses changed in it.

## [3.6.2] - 2026-12-22

### Fixed

- The notice of a closed day goes by itself (10 seconds with its printout, else the usual time); it
  stayed over the page until it was closed by hand.

## [3.6.1] - 2026-12-22

### Fixed

- No button of the package sends the form it stands in by itself: each says its type, and lint
  (`handijit/button-has-type`, `@handijitcom/config` 1.6) refuses one that does not.

## [3.6.0] - 2026-12-22

### Added

- `accountRecord` takes `today`: an opening balance is dated by the program's day, so a sample's till opens before its
  first movement.

### Fixed

- `CashCloseWizard`: the counted total stands apart from the counts above it.

## [3.5.1] - 2026-12-22

### Fixed

- The choices of the dialogs (account, category, VAT, transfer, cheque) show their names above them: they stood without
  one beside fields that had theirs.

## [3.5.0] - 2026-12-22

### Added

- `statement` takes `newestFirst`: an account's page opens with its last lines, each with the balance after it.

## [3.4.0] - 2026-12-22

### Fixed

- `ExpenseDialog` asks for the rate of an account in another currency (`rate`): without it the service
  refused every expense paid from such an account.

## [3.3.0] - 2026-12-22

### Added

- `TransferDialog` takes a `port` with `accounts` and `today`: a program that writes through its own operations needs no
  `TreasuryProvider` for a transfer.
- `ExpenseDialog` offers the VAT rates it is given (`vatRates`) and writes income too (`kind="income"`).

### Fixed

- `TransferDialog` stayed open for writing in a read-only program; it is greyed and says why.

## [3.2.0] - 2026-12-22

### Added

- `movements` lists by `ids` and `categoryIds`, and with `onlyStanding` leaves out what a counter-line took
  back, so a movement's page knows how it may be taken back and a list shows only what counts.
- `accountRecord` takes `opening_rate` (`ACCOUNT_FIELDS.opening_rate`): a foreign account's opening balance
  could not be saved from an engine's form.

### Fixed

- `accountRecord` writes the opening balance of a credit card, a loan and a lease as what is owed.

## [3.1.3] - 2026-12-22

### Fixed

- `CashCloseWizard`: 3.1.2 drew the blockers and the count in narrow columns side by side; they stand
  one above the other again.

## [3.1.2] - 2026-12-22

### Fixed

- `CashCloseWizard`: what stands in the way of the close stood closer to the count than one rhythm.

## [3.1.1] - 2026-12-22

### Fixed

- While the program is read-only, the save of `ExpenseDialog` and of `ReverseMovementDialog` is greyed
  and says why. Peer: `@handijitcom/app-kit` `^7.3.0`, whose `WriteFormDialog` they are.

## [3.1.0] - 2026-12-22

### Added

- `cashDayReport({ kinds })`: more movement kinds in the day's money, each its own line: a
  program's own kind with its label (a tip), or `{ id: "refund" }` for the refunds of sales too.

## [3.0.1] - 2026-12-22

### Fixed

- Schema step 2: a partial index on `treasury_movement.statement_line_id`. Listing bank statement
  lines with what is settled against them (`@handijitcom/matching`) read the whole ledger; it
  reads only the movements that name a line now. No row changes.

## [3.0.0] - 2026-12-22

### Added

- `takeBack`: a movement is taken back whatever happened since: its counter-lines while its day is
  open, else a numbered refund or an adjustment today, linked to it; event
  `treasury.movement_taken_back`.
- `movements` (every account, each row with how it may be taken back), `downPayments` (what stands,
  with its open amount) and `closeSessions` (several tills in one transaction).
- `/sqlite`: `accountFor` (the account and open day of a payment method), `accountRecord` (the
  accounts as engine-kit's `RecordService`) and `movePartyAccount` (domain-party 1.6's `onAccountMerge`: after two cards
  are merged their receipts and down payments can still be cancelled and refunded).
- `/react`: `CashCloseWizard` (Gün sonu), `ReverseMovementDialog` and `ExpenseDialog`, each on a
  narrow port.
- `cashDayReport` and `collectedTodayTile` for `@handijitcom/report` (optional peer, types only);
  the tile counts down payments too.
- `receiptLiveData`, a stamp on the receipt's layouts, and `lines` of `sessionPrintData`.
- `ACCOUNT_FIELDS`; `rate` and `rateDate` of `openSession` and `closeSession`.

### Changed

- **Breaking:** `openSession` with a count other than the balance needs a `note`; the difference is
  journaled as `treasury.opening_difference`.
- **Breaking:** peers `@handijitcom/app-kit` `^7.1.0` and `@handijitcom/ui` `^4.14.0`.
- The closing report is titled "GÜN SONU TUTANAĞI", and the texts say "gün sonu" and "kasa günü".
- `reverseMovement` refuses a movement already taken back by a refund.

### Fixed

- The difference and the handover of a foreign or gold till were refused for a missing rate; they
  take the till's last rate, or the one given.
- A receipt taken back printed with no mark of it.

### Removed

- **Breaking:** `CashCountScreen` and the texts `screens.cashCount`; use `CashCloseWizard` and
  `screens.cashClose`.

## [2.0.0] - 2026-12-19

### Removed

- **Breaking:** `usage()` and the `TreasuryUsage` type. They counted records for a trial limit; the
  license-key model (D43) has no trial and no limits.

## [1.2.4] - 2026-12-19

### Changed

- Works with `@handijitcom/app-kit` 7 (peer `|| ^7.0.0`): the license-key model (D43) changes only
  a program's start, frame and settings, nothing this package uses.
- Doc comments name the license (not the trial or the subscription) as what makes the program read-only.

## [1.2.3] - 2026-12-18

### Changed

- Works with `@handijitcom/app-kit` 6 (peer `|| ^6.0.0`): Back is now the shell's (owner, 18 Dec 2026, S1).

## [1.2.2] - 2026-12-16

### Changed

- Accepts `@handijitcom/app-kit` 5 (peer `^1.0.0 || ^2.0.0 || ^3.0.0 || ^4.0.0 || ^5.0.0`): 5 changes only the program frame
  (D41: Eklentiler in the menu, the sign-in gate), nothing this package uses.

## [1.2.1] - 2026-12-15

### Changed

- Accepts `@handijitcom/app-kit` 4 (peer `^1.0.0 || ^2.0.0 || ^3.0.0 || ^4.0.0`): 4.0 removed only the feature
  switches and the menu limit, which this package never used.

## [1.2.0] - 2026-12-15

### Changed

- Accepts `@handijitcom/app-kit` 3 (peer `^1.0.0 || ^2.0.0 || ^3.0.0`); tests run
  against it. The smoke test installs the peers at the lockfile's versions
  (`@handijitcom/config`'s `handijit-smoke-install`).

## [1.1.0] - 2026-12-15

### Changed

- Accepts the new majors; tests and the smoke test run against ui 4 and app-kit 2. Peers:
  `@handijitcom/ui` `^3.20.0 || ^4.0.0` and `@handijitcom/app-kit` `^1.0.0 || ^2.0.0`.
- An endorsed cheque's badge is `warning` (was `ink`).

## [1.0.1] - 2026-12-14

### Fixed

- **The closing report names the shift by its opening day** (`sessionPrintData().session`,
  "12.11.2026") instead of a piece of its id ("#0193a3c4").
- **The 80 mm receipt names what was paid** (`documentRef`: the invoice, the work order), as the
  A5 receipt does.

## [1.0.0] - 2026-12-12

The first release under `@handijitcom`, rebuilt from `@handijit/domain-treasury` 0.3.4
(unpublished) for the service engine's `billing` module. A comparison with the archive in random
worlds (names mapped) found no difference in answers, refusals or balances.

### Changed

- **Names in English** (ORTAK §2, §14): `Kasa*` → `Treasury*`, `cari*` → `party*`, bordro →
  batch; tables `treasury_*`, record types `treasury.<entity>`, events `treasury.*`; account
  kinds, movement kinds, payment methods, cheque kinds, directions, statuses and locations, batch
  kinds, deposit kinds and steps in English. The option `cari` is `ledger`, `depositCariKind`
  is `depositPartyKind`.
- **Refusals** carry ORTAK §10's code (`INVALID`, `NOT_FOUND`, `CONFLICT`, `WRONG_STATUS`,
  `BLOCKED`, `PERIOD_LOCKED`) with the old code in `details.reason`
  (`TREASURY_REFUSAL_CODES`).
- **Printing** through `@handijitcom/doc-template`: `treasuryTemplates` (receipt on A5 and an
  80 mm roll, closing report on A4 and a roll) with `receiptPrintData` and `sessionPrintData`
  replace the `/print` entry's HTML pages and ESC/POS slips; the look is
  `@handijitcom/document-theme`'s.
- **An endorser is added under the cheque's lock**: `addEndorsement(chequeId, version, input)`
  moves the cheque's version (`endorsements_version`) and returns the cheque's detail.
- Lists by movement kind and payment method (a session's summary, the day summary) follow the
  declared order instead of the codes' spelling.
- One schema step; `TREASURY_MODULE` for an engine's migration chain.
- Peers: `@handijitcom/data` 2.1, `date`, `decimal`, `domain-party` 1, `tr` 1.1 (`isIban`,
  `isTckn`, `isVkn`, `compareTr`), `tr-codes`, `app-kit` 1, `ui` 3; screens pass ui 3's required
  mark and placeholder words from the texts.
- The cash bridge takes a ledger entry's method by its code or its name in the texts.

### Added

- The cash count screen hands the counted cash over to another account at the close (E3).

### Fixed

- The account form sent figures typed for another kind (a POS's commission left behind when
  the kind changed): they blocked the save with no visible field. Only what the kind shows is
  sent now.
- The cheque dialogs likewise: a note row no longer takes the bank typed while it was a cheque,
  and a step no longer sends a charge or a rate typed for another step.

### Removed

- The `/print` entry (`renderReceiptHtml`, `renderReceiptSlip`, `renderClosingReportHtml`,
  `renderClosingSlip`, `PrintOptions`), replaced by the doc-template layouts.
- `program-tools verify contract` and its sample database; the unused day helpers of the pure
  entry.
