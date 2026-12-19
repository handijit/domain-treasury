# Changelog

All notable changes to this package are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the package follows
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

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
