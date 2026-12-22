// The fields of the account record (`/sqlite`'s `accountRecord`) as `@handijitcom/engine-kit`'s
// `defineRecord` takes them. An engine picks the ones its form shows and says any of them in its
// own words: `{ ...ACCOUNT_FIELDS.name, label: "Kasa adı" }`. Plain data: this package does not
// depend on engine-kit.

/** The fields `accountRecord` reads and writes, by name. */
const ACCOUNT_FIELDS = Object.freeze({
  name: { kind: "text", label: "Hesap adı", required: true, search: true },
  code: { kind: "code", label: "Kısa kod", search: true },
  /** Set once. An engine narrows the options to the kinds its record serves (`kinds`). */
  kind: {
    kind: "choice",
    label: "Tür",
    required: true,
    default: "cash",
    options: [
      { value: "cash", label: "Kasa" },
      { value: "bank", label: "Banka hesabı" },
      { value: "pos", label: "POS hesabı" },
      { value: "credit_card", label: "Kredi kartı" },
    ],
  },
  /** Set once. */
  currency: {
    kind: "choice",
    label: "Para birimi",
    required: true,
    default: "TRY",
    options: [
      { value: "TRY", label: "Türk lirası" },
      { value: "USD", label: "ABD doları" },
      { value: "EUR", label: "Euro" },
      { value: "HAS-G", label: "Has altın (gram)" },
    ],
  },
  /**
   * Written as the account's first line; only a new account takes it. Of a credit card, a loan or
   * a lease it is what is owed.
   */
  opening_balance: {
    kind: "number",
    label: "Açılış bakiyesi",
    scale: "kurus",
    min: 0,
  },
  /** Of an opening balance in another currency than the lira. */
  opening_rate: {
    kind: "number",
    label: "Açılış kuru",
    scale: "rate6",
    min: 1,
    help: "Yalnız döviz hesabında: açılış bakiyesinin Türk lirası karşılığı bu kurla yazılır.",
  },
  bank_name: { kind: "text", label: "Banka", search: true },
  branch: { kind: "text", label: "Şube" },
  iban: { kind: "iban", label: "IBAN", search: true },
  account_no: { kind: "text", label: "Hesap numarası", search: true },
  credit_limit: { kind: "number", label: "Limit", scale: "kurus", min: 0 },
  allow_negative: { kind: "boolean", label: "Bakiye eksiye düşebilir" },
  /** A POS account's commission, in parts per million of the gross. */
  commission_ppm: {
    kind: "number",
    label: "Komisyon oranı",
    scale: "ppm",
    min: 0,
    max: 1_000_000,
  },
  settlement_days: {
    kind: "integer",
    label: "Hakediş günü",
    min: 0,
    max: 365,
  },
  /** The bank a POS account pays out to. */
  settlement_account_id: {
    kind: "ref",
    label: "Hakedişin yattığı hesap",
    record: "account",
    display: "name",
    table: "treasury_account",
  },
  note: { kind: "text", label: "Not", multiline: true },
  is_active: { kind: "boolean", label: "Kullanımda", default: true },
  /** Never entered: the sum of the account's movements. */
  balance: {
    kind: "number",
    label: "Bakiye",
    scale: "kurus",
    readOnly: true,
  },
} as const);

export { ACCOUNT_FIELDS };
