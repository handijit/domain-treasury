import { defineTable, schemaTable } from "@handijitcom/data";
import type { TableSpec } from "@handijitcom/data";

const PREFIX = "treasury_";

// The module's tables as `@handijitcom/data`'s table registry knows them (data contract §1, §14):
// the class of each, its columns with their types and scales, the bond columns of the ledger
// and the fields folded into `search`. The store, the sync, the export archive and the contract
// gate read these declarations; `TREASURY_SCHEMA_SQL` makes the same tables. A party reference is
// `@handijitcom/domain-party`'s account or ledger movement, in the dependency's direction.

const account = defineTable({
  name: "treasury_account",
  prefix: PREFIX,
  class: "main",
  columns: {
    kind: { type: "text", specName: "hesap_turu" },
    name: { type: "text", specName: "hesap_adi" },
    code: { type: "text", nullable: true, specName: "hesap_kodu" },
    code_key: { type: "text", nullable: true },
    currency: { type: "text", specName: "para_birimi" },
    bank_name: { type: "text", nullable: true, specName: "banka" },
    branch: { type: "text", nullable: true, specName: "sube" },
    iban: { type: "text", nullable: true, specName: "iban" },
    account_no: { type: "text", nullable: true, specName: "hesap_no" },
    credit_limit: {
      type: "integer",
      nullable: true,
      scale: "kurus",
      specName: "limit",
    },
    commission_ppm: {
      type: "integer",
      nullable: true,
      scale: "ppm",
      specName: "komisyon_orani",
    },
    settlement_days: {
      type: "integer",
      nullable: true,
      specName: "valor_gun",
    },
    settlement_account_id: {
      type: "id",
      nullable: true,
      references: "treasury_account",
      specName: "hakedis_hesabi_id",
    },
    allow_negative: { type: "boolean", specName: "eksi_bakiye" },
    is_active: { type: "boolean", specName: "aktif" },
    note: { type: "text", nullable: true, specName: "aciklama" },
    kind_detail: { type: "text", nullable: true, specName: "hesap_alt_turu" },
    owner_type: { type: "text", nullable: true, specName: "kaynak_turu" },
    owner_id: { type: "text", nullable: true, specName: "kaynak_id" },
  },
  search: ["name", "code", "bank_name", "iban", "account_no"],
  description:
    "A cash register, bank, POS, credit card or loan account; its code is unique among live accounts.",
});

const session = {
  name: "treasury_session",
  prefix: PREFIX,
  class: "main",
  currencyOf: "treasury_account",
  columns: {
    account_id: {
      type: "id",
      references: "treasury_account",
      specName: "kasa_id",
    },
    status: { type: "text", specName: "durum" },
    opened_at: { type: "instant", specName: "acilis_zamani" },
    opening_date: { type: "date", specName: "acilis_tarihi" },
    opening_count: {
      type: "integer",
      scale: "kurus",
      specName: "acilis_sayimi",
    },
    opened_by: { type: "text", nullable: true, specName: "acan" },
    closed_at: { type: "instant", nullable: true, specName: "kapanis_zamani" },
    closing_date: { type: "date", nullable: true, specName: "kapanis_tarihi" },
    expected: {
      type: "integer",
      nullable: true,
      scale: "kurus",
      specName: "beklenen",
    },
    counted: {
      type: "integer",
      nullable: true,
      scale: "kurus",
      specName: "sayilan",
    },
    difference: {
      type: "integer",
      nullable: true,
      scale: "kurus",
      specName: "fark",
    },
    breakdown: { type: "json", specName: "kupurler" },
    comparisons: { type: "json", specName: "karsilastirmalar" },
    note: { type: "text", nullable: true, specName: "aciklama" },
    difference_movement_id: {
      type: "id",
      nullable: true,
      references: "treasury_movement",
      specName: "fark_hareket_id",
    },
    closed_by: { type: "text", nullable: true, specName: "kapatan" },
    handover_account_id: {
      type: "id",
      nullable: true,
      references: "treasury_account",
      specName: "teslim_hesap_id",
    },
    handover_amount: {
      type: "integer",
      nullable: true,
      scale: "kurus",
      specName: "teslim_tutari",
    },
    handover_group_id: { type: "text", nullable: true },
    removed: { type: "integer", scale: "kurus" },
    removed_before: { type: "integer", scale: "kurus" },
    closed_totals: { type: "json", nullable: true },
  },
  description:
    "A shift of a cash register (vardiya), from its opening count to its closing count; amounts in its account's currency.",
} satisfies TableSpec & { currencyOf: string };

const batch = defineTable({
  name: "treasury_batch",
  prefix: PREFIX,
  class: "document",
  final: "finalized_at",
  columns: {
    number: { type: "text", specName: "bordro_no" },
    kind: { type: "text", specName: "bordro_turu" },
    date: { type: "date", specName: "tarih" },
    party_account_id: {
      type: "id",
      nullable: true,
      references: "party_account",
      specName: "cari_hesap_id",
    },
    party_name: { type: "text", nullable: true, specName: "cari_unvan" },
    account_id: {
      type: "id",
      nullable: true,
      references: "treasury_account",
      specName: "hesap_id",
    },
    count: { type: "integer", specName: "adet" },
    currency: { type: "text", specName: "para_birimi" },
    total_base: { type: "integer", scale: "kurus", specName: "tl_toplam" },
    average_due_date: {
      type: "date",
      nullable: true,
      specName: "ortalama_vade",
    },
    note: { type: "text", nullable: true, specName: "aciklama" },
    finalized_at: { type: "instant", nullable: true },
    created_by: { type: "text", nullable: true, specName: "olusturan" },
  },
  description:
    "A batch of cheques moved together (bordro), final when written; its total in lira.",
});

const cheque = defineTable({
  name: "treasury_cheque",
  prefix: PREFIX,
  class: "main",
  columns: {
    kind: { type: "text", specName: "evrak_turu" },
    direction: { type: "text", specName: "yon" },
    serial_no: { type: "text", specName: "evrak_no" },
    serial_key: { type: "text" },
    bank_name: { type: "text", nullable: true, specName: "banka" },
    branch: { type: "text", nullable: true, specName: "sube" },
    account_no: { type: "text", nullable: true, specName: "hesap_no" },
    drawer_name: { type: "text", nullable: true, specName: "kesideci" },
    drawer_tax_id: {
      type: "text",
      nullable: true,
      specName: "kesideci_vergi_no",
    },
    issue_place: { type: "text", nullable: true, specName: "keside_yeri" },
    issue_date: { type: "date", nullable: true, specName: "keside_tarihi" },
    due_date: { type: "date", specName: "vade" },
    amount: { type: "integer", scale: "kurus", specName: "tutar" },
    currency: { type: "text", specName: "para_birimi" },
    rate: { type: "integer", scale: "rate6", specName: "kur" },
    rate_date: { type: "date", nullable: true, specName: "kur_tarihi" },
    amount_base: { type: "integer", scale: "kurus", specName: "tl_tutar" },
    party_account_id: {
      type: "id",
      nullable: true,
      references: "party_account",
      specName: "cari_hesap_id",
    },
    party_name: { type: "text", nullable: true, specName: "cari_unvan" },
    status: { type: "text", specName: "durum" },
    location: { type: "text", specName: "konum" },
    location_account_id: {
      type: "id",
      nullable: true,
      references: "treasury_account",
      specName: "konum_hesap_id",
    },
    location_party_account_id: {
      type: "id",
      nullable: true,
      references: "party_account",
      specName: "ciro_cari_hesap_id",
    },
    location_party_name: {
      type: "text",
      nullable: true,
      specName: "ciro_cari_unvan",
    },
    entry_party_movement_id: {
      type: "id",
      nullable: true,
      references: "party_movement",
    },
    endorse_party_movement_id: {
      type: "id",
      nullable: true,
      references: "party_movement",
    },
    note: { type: "text", nullable: true, specName: "aciklama" },
    // Grows when an endorser is added, so the chain changes under the cheque's lock.
    endorsements_version: { type: "integer" },
  },
  search: [
    "serial_no",
    "drawer_name",
    "bank_name",
    "branch",
    "party_name",
    "location_party_name",
  ],
  description:
    "A cheque or promissory note in the portfolio or given out, with where it is and the ledger movements it stands on.",
});

const endorsement = defineTable({
  name: "treasury_endorsement",
  prefix: PREFIX,
  class: "main",
  columns: {
    cheque_id: {
      type: "id",
      references: "treasury_cheque",
      specName: "evrak_id",
    },
    seq: { type: "integer", specName: "sira" },
    name: { type: "text", specName: "cirantanin_adi" },
    tax_id: { type: "text", nullable: true, specName: "vergi_no" },
    date: { type: "date", nullable: true, specName: "ciro_tarihi" },
    contact: { type: "text", nullable: true, specName: "iletisim" },
  },
  description:
    "An endorser on the back of a cheque, in order; one live row per cheque and place.",
});

const movement = defineTable({
  name: "treasury_movement",
  prefix: PREFIX,
  class: "ledger",
  columns: {
    account_id: {
      type: "id",
      references: "treasury_account",
      specName: "hesap_id",
    },
    number: { type: "text", nullable: true, specName: "makbuz_no" },
    date: { type: "date", specName: "tarih" },
    value_date: { type: "date", nullable: true, specName: "valor" },
    kind: { type: "text", specName: "islem_turu" },
    amount: { type: "integer", scale: "kurus", specName: "tutar" },
    currency: { type: "text", specName: "para_birimi" },
    rate: { type: "integer", scale: "rate6", specName: "kur" },
    rate_date: { type: "date", nullable: true, specName: "kur_tarihi" },
    amount_base: { type: "integer", scale: "kurus", specName: "tl_tutar" },
    method: { type: "text", nullable: true, specName: "odeme_sekli" },
    party_account_id: {
      type: "id",
      nullable: true,
      references: "party_account",
      specName: "cari_hesap_id",
    },
    party_name: { type: "text", nullable: true, specName: "cari_unvan" },
    party_movement_id: {
      type: "id",
      nullable: true,
      references: "party_movement",
      specName: "cari_hareket_id",
    },
    category: { type: "text", nullable: true, specName: "kategori" },
    document_ref: { type: "text", nullable: true, specName: "belge_no" },
    description: { type: "text", nullable: true, specName: "aciklama" },
    group_id: { type: "text", nullable: true, specName: "grup_id" },
    cheque_id: {
      type: "id",
      nullable: true,
      references: "treasury_cheque",
      specName: "evrak_id",
    },
    session_id: {
      type: "id",
      nullable: true,
      references: "treasury_session",
      specName: "vardiya_id",
    },
    reversal_of: {
      type: "id",
      nullable: true,
      references: "treasury_movement",
      specName: "ters_kayit_id",
    },
    reversed_by: {
      type: "id",
      nullable: true,
      references: "treasury_movement",
      link: true,
    },
    settlement_id: {
      type: "text",
      nullable: true,
      link: true,
      specName: "hakedis_id",
    },
    source_type: { type: "text", nullable: true, specName: "kaynak_turu" },
    source_id: { type: "text", nullable: true, specName: "kaynak_id" },
    created_by: { type: "text", nullable: true, specName: "olusturan" },
    method_detail: { type: "text", nullable: true, specName: "odeme_sekli" },
    category_id: {
      type: "id",
      nullable: true,
      references: "treasury_category",
      specName: "kategori_id",
    },
    cost_center_id: {
      type: "id",
      nullable: true,
      references: "treasury_cost_center",
      specName: "masraf_merkezi_id",
    },
    project_id: {
      type: "id",
      nullable: true,
      references: "treasury_project",
      specName: "proje_id",
    },
    vat_rate: {
      type: "integer",
      nullable: true,
      scale: "pct2",
      specName: "kdv_orani",
    },
    vat_amount: {
      type: "integer",
      nullable: true,
      scale: "kurus",
      specName: "kdv_tutari",
    },
    document_ref_type: { type: "text", nullable: true, specName: "belge_turu" },
    document_ref_id: { type: "text", nullable: true, specName: "belge_id" },
    statement_line_id: {
      type: "id",
      nullable: true,
      link: true,
      specName: "ekstre_satir_id",
    },
    printed_series: { type: "text", nullable: true, specName: "matbu_seri" },
    printed_no: { type: "integer", nullable: true, specName: "matbu_sira" },
    first_amount: { type: "integer", nullable: true, scale: "kurus" },
    first_amount_base: { type: "integer", nullable: true, scale: "kurus" },
  },
  search: ["number", "description", "party_name", "document_ref"],
  description:
    "Every line of every account, signed, with its lira value; only ever added, a mistake is reversed. Bond columns: reversed_by, settlement_id, statement_line_id.",
});

const chequeEvent = defineTable({
  name: "treasury_cheque_event",
  prefix: PREFIX,
  class: "ledger",
  columns: {
    cheque_id: {
      type: "id",
      references: "treasury_cheque",
      specName: "evrak_id",
    },
    date: { type: "date", specName: "tarih" },
    from_status: { type: "text", nullable: true, specName: "onceki_durum" },
    to_status: { type: "text", specName: "yeni_durum" },
    batch_id: {
      type: "id",
      nullable: true,
      references: "treasury_batch",
      specName: "bordro_id",
    },
    account_id: {
      type: "id",
      nullable: true,
      references: "treasury_account",
      specName: "hesap_id",
    },
    party_account_id: {
      type: "id",
      nullable: true,
      references: "party_account",
      specName: "cari_hesap_id",
    },
    movement_id: {
      type: "id",
      nullable: true,
      references: "treasury_movement",
      specName: "hareket_id",
    },
    party_movement_ids: { type: "json", specName: "cari_hareket_idleri" },
    fee_movement_id: {
      type: "id",
      nullable: true,
      references: "treasury_movement",
      specName: "masraf_hareket_id",
    },
    reverses: {
      type: "id",
      nullable: true,
      references: "treasury_cheque_event",
      specName: "geri_alinan_id",
    },
    bank_note: { type: "text", nullable: true, specName: "banka_serhi" },
    bank_liability: {
      type: "integer",
      nullable: true,
      scale: "kurus",
      specName: "banka_sorumluluk_tutari",
    },
    note: { type: "text", nullable: true, specName: "aciklama" },
    created_by: { type: "text", nullable: true, specName: "olusturan" },
  },
  description:
    "A cheque's history step by step, with the movement, the charge and the ledger movements each step wrote; a step taken back stays, with the later one that took it back.",
});

const balance = defineTable({
  name: "treasury_balance",
  prefix: PREFIX,
  class: "derived",
  key: ["account_id"],
  columns: {
    account_id: { type: "id", references: "treasury_account" },
    currency: { type: "text" },
    balance: { type: "integer", scale: "kurus", specName: "bakiye" },
    balance_base: { type: "integer", scale: "kurus" },
  },
  description:
    "An account's balance and its lira value at the movements' rates, rebuilt from the movements on every computer (never synced).",
});

const category = defineTable({
  name: "treasury_category",
  prefix: PREFIX,
  class: "main",
  columns: {
    kind: { type: "text", specName: "tur" },
    name: { type: "text", specName: "ad" },
    name_key: { type: "text" },
    parent_id: {
      type: "id",
      nullable: true,
      references: "treasury_category",
      specName: "ust_kategori_id",
    },
    accounting_code: {
      type: "text",
      nullable: true,
      specName: "muhasebe_kodu",
    },
    is_active: { type: "boolean", specName: "aktif" },
  },
  search: ["name", "accounting_code"],
  description:
    "An income or expense category in a tree, with the account code it is exported to; a name is unique among its live siblings.",
});

const dimension = (name: string, what: string) =>
  defineTable({
    name,
    prefix: PREFIX,
    class: "main",
    columns: {
      code: { type: "text", specName: "kod" },
      code_key: { type: "text", businessKey: "code" },
      name: { type: "text", specName: "ad" },
      is_active: { type: "boolean", specName: "aktif" },
      note: { type: "text", nullable: true, specName: "aciklama" },
    },
    search: ["code", "name"],
    description: `A ${what} a movement is booked to; its code is unique among live ones.`,
  });

const creditDetailSpec = {
  name: "treasury_credit_detail",
  prefix: PREFIX,
  class: "main",
  currencyOf: "treasury_account",
  columns: {
    account_id: {
      type: "id",
      references: "treasury_account",
      specName: "hesap_id",
    },
    limit_amount: {
      type: "integer",
      nullable: true,
      scale: "kurus",
      specName: "limit",
    },
    used_amount: {
      type: "integer",
      nullable: true,
      scale: "kurus",
      specName: "kullanilan",
    },
    interest_rate: {
      type: "integer",
      nullable: true,
      scale: "pct2",
      specName: "faiz_orani",
    },
    revolving: { type: "boolean", specName: "rotatif" },
    renewal_on: { type: "date", nullable: true, specName: "yenileme_tarihi" },
    plan_id: { type: "id", nullable: true, specName: "odeme_plani_id" },
    note: { type: "text", nullable: true, specName: "aciklama" },
  },
  description:
    "The credit terms of a loan, credit card or lease account, one live row per account; amounts in the account's currency.",
} satisfies TableSpec & { currencyOf: string };
const creditDetail = defineTable(creditDetailSpec);

const intermediaryContractSpec = {
  name: "treasury_intermediary_contract",
  prefix: PREFIX,
  class: "main",
  currencyOf: "treasury_account",
  columns: {
    name: { type: "text", specName: "araci" },
    intermediary_kind: { type: "text", specName: "araci_turu" },
    merchant_no: { type: "text", specName: "uye_isyeri_no" },
    card_type: { type: "text", nullable: true, specName: "kart_tipi" },
    installments: { type: "integer", specName: "taksit" },
    foreign_card: { type: "boolean", specName: "yurt_disi_kart" },
    commission_ppm: {
      type: "integer",
      scale: "ppm",
      specName: "komisyon_orani",
    },
    fixed_fee: { type: "integer", scale: "kurus", specName: "sabit_ucret" },
    settlement_rule: { type: "json", specName: "valor_kurali" },
    valid_from: { type: "date", specName: "gecerlilik_baslangici" },
    valid_to: { type: "date", nullable: true, specName: "gecerlilik_bitisi" },
    account_id: {
      type: "id",
      references: "treasury_account",
      specName: "hesap_id",
    },
    is_active: { type: "boolean", specName: "aktif" },
    note: { type: "text", nullable: true, specName: "aciklama" },
  },
  search: ["name", "merchant_no", "card_type"],
  description:
    "An intermediary's collection terms (a bank's POS, a platform) for a merchant number, card type and instalments, over a validity that never overlaps another's.",
} satisfies TableSpec & { currencyOf: string };
const intermediaryContract = defineTable(intermediaryContractSpec);

const expectedReceipt = defineTable({
  name: "treasury_expected_receipt",
  prefix: PREFIX,
  class: "main",
  columns: {
    contract_id: {
      type: "id",
      references: "treasury_intermediary_contract",
      specName: "sozlesme_id",
    },
    account_id: {
      type: "id",
      references: "treasury_account",
      specName: "hesap_id",
    },
    source_type: { type: "text", specName: "kaynak_turu" },
    source_id: { type: "text", specName: "kaynak_id" },
    seq: { type: "integer", specName: "taksit_no" },
    sale_date: { type: "date", specName: "satis_tarihi" },
    expected_date: { type: "date", specName: "beklenen_tarih" },
    gross: { type: "integer", scale: "kurus", specName: "brut" },
    commission: { type: "integer", scale: "kurus", specName: "komisyon" },
    expected_net: {
      type: "integer",
      scale: "kurus",
      specName: "beklenen_net",
    },
    currency: { type: "text", specName: "para_birimi" },
    status: { type: "text", specName: "durum" },
    received: {
      type: "integer",
      nullable: true,
      scale: "kurus",
      specName: "gelen",
    },
    received_date: { type: "date", nullable: true, specName: "gelis_tarihi" },
    statement_line_id: {
      type: "id",
      nullable: true,
      specName: "ekstre_satir_id",
    },
    settlement_id: { type: "text", nullable: true, specName: "hakedis_id" },
    note: { type: "text", nullable: true, specName: "aciklama" },
  },
  description:
    "A payout an intermediary owes for a sale or one of its instalments, from waiting to arrived in full or short.",
});

const receiptBook = defineTable({
  name: "treasury_receipt_book",
  prefix: PREFIX,
  class: "main",
  columns: {
    series: { type: "text", specName: "seri" },
    first_no: { type: "integer", specName: "ilk_sira" },
    last_no: { type: "integer", specName: "son_sira" },
    account_id: {
      type: "id",
      nullable: true,
      references: "treasury_account",
      specName: "hesap_id",
    },
    is_active: { type: "boolean", specName: "aktif" },
    note: { type: "text", nullable: true, specName: "aciklama" },
  },
  description:
    "A book of pre-printed receipts (matbu makbuz koçanı): a series and a range no other live book of the series overlaps.",
});

const deposit = defineTable({
  name: "treasury_deposit",
  prefix: PREFIX,
  class: "main",
  columns: {
    kind: { type: "text", specName: "tur" },
    account_id: {
      type: "id",
      references: "treasury_account",
      specName: "hesap_id",
    },
    party_account_id: {
      type: "id",
      nullable: true,
      references: "party_account",
      specName: "cari_hesap_id",
    },
    party_name: { type: "text", nullable: true, specName: "cari_unvan" },
    date: { type: "date", specName: "tarih" },
    amount: { type: "integer", scale: "kurus", specName: "tutar" },
    currency: { type: "text", specName: "para_birimi" },
    rate: { type: "integer", scale: "rate6", specName: "kur" },
    rate_date: { type: "date", nullable: true, specName: "kur_tarihi" },
    amount_base: { type: "integer", scale: "kurus", specName: "tl_tutar" },
    refunded_amount: {
      type: "integer",
      scale: "kurus",
      specName: "iade_edilen",
    },
    offset_amount: {
      type: "integer",
      scale: "kurus",
      specName: "mahsup_edilen",
    },
    status: { type: "text", specName: "durum" },
    source_type: { type: "text", nullable: true, specName: "kaynak_turu" },
    source_id: { type: "text", nullable: true, specName: "kaynak_id" },
    movement_id: {
      type: "id",
      references: "treasury_movement",
      specName: "hareket_id",
    },
    note: { type: "text", nullable: true, specName: "aciklama" },
  },
  search: ["party_name", "note"],
  description:
    "A deposit or guarantee taken from someone, with what was refunded and offset of it; its history is the deposit events.",
});

const depositEventSpec = {
  name: "treasury_deposit_event",
  prefix: PREFIX,
  class: "ledger",
  currencyOf: "treasury_deposit",
  columns: {
    deposit_id: {
      type: "id",
      references: "treasury_deposit",
      specName: "depozito_id",
    },
    kind: { type: "text", specName: "islem" },
    date: { type: "date", specName: "tarih" },
    amount: { type: "integer", scale: "kurus", specName: "tutar" },
    movement_id: {
      type: "id",
      nullable: true,
      references: "treasury_movement",
      specName: "hareket_id",
    },
    reference: { type: "text", nullable: true, specName: "mahsup_karsiligi" },
    note: { type: "text", nullable: true, specName: "aciklama" },
    reverses: {
      type: "id",
      nullable: true,
      references: "treasury_deposit_event",
      specName: "geri_alinan_id",
    },
    created_by: { type: "text", nullable: true, specName: "olusturan" },
  },
  description:
    "A deposit's history step by step: taken, refunded, offset, and each step taken back by a later one; amounts in its deposit's currency.",
} satisfies TableSpec & { currencyOf: string };
const depositEvent = defineTable(depositEventSpec);

/**
 * The module's tables (data contract §1): register them with `@handijitcom/data`'s
 * `createTableRegistry` after `DATA_TABLES` and `@handijitcom/domain-party`'s `PARTY_TABLES`.
 * `schema` is the version table `migrateTreasurySchema` keeps.
 */
const TREASURY_TABLES = Object.freeze({
  account,
  session: defineTable(session),
  batch,
  cheque,
  endorsement,
  movement,
  chequeEvent,
  balance,
  category,
  costCenter: dimension("treasury_cost_center", "cost center (masraf merkezi)"),
  project: dimension("treasury_project", "project"),
  creditDetail,
  intermediaryContract,
  expectedReceipt,
  receiptBook,
  deposit,
  depositEvent,
  schema: schemaTable(PREFIX),
});

export { TREASURY_TABLES };
