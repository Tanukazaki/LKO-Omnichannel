# Update Log — Program Master SKU (`program-master-sku`)

File ini mencatat setiap perubahan fitur secara kronologis agar mudah ditinjau atau di-undo kapan saja.
Untuk membatalkan perubahan tertentu, cukup sebutkan nomor step-nya (contoh: **"undo STEP-14"**).

---

### `STEP-01` — Fondasi Aplikasi Master SKU + SQLite + JSON Mirror + Notion Sync (2026-12-13)
- **Ringkasan:** Membangun aplikasi awal dengan SQLite (`data/master-sku.db`), mirror atomik `data/master-sku.json` ramah AI, import Excel/CSV Shopee, export JSON/CSV, dan sinkronisasi 2 arah ke Notion.
- **File Terdampak:** `package.json`, `.gitignore`, `.env.example`, `server.js`, `src/db.js`, `src/importer.js`, `src/notion.js`, `src/routes.js`, `public/index.html`, `public/styles.css`, `public/app.js`, `README.md`, `test/api.test.js`.
- **Catatan Undo:** Fondasi awal project (tidak disarankan di-undo kecuali ingin reset total).

---

### `STEP-02` — Mode Gelap / Dark Mode (2026-12-13)
- **Ringkasan:** Menambahkan tombol toggle tema (`🌙 Gelap` / `☀️ Terang`) di header dengan penyimpanan preferensi di `localStorage` (`master-sku-theme`).
- **File Terdampak:** `public/index.html`, `public/styles.css` (`[data-theme="dark"]`), `public/app.js` (`toggleTheme`, `updateThemeToggleLabel`).
- **Catatan Undo:** Hapus tombol `#btn-theme-toggle` + script init tema di `index.html`, blok `[data-theme="dark"]` di `styles.css`, dan fungsi theme toggle di `app.js`.

---

### `STEP-03` — Perbaikan Sinkronisasi Notion & Progres Live (2026-12-13)
- **Ringkasan:** Menambahkan auto-setup kolom Notion sebelum Push, retry otomatis saat rate-limit HTTP `429`, fallback format angka, dan indikator progres live saat push ratusan SKU.
- **File Terdampak:** `src/notion.js` (`syncProgress`, `getSyncProgress`, retry 429), `src/routes.js` (`GET /api/notion/progress`), `public/app.js` (`handleNotionPush` polling).
- **Catatan Undo:** Hapus endpoint `/api/notion/progress` dan polling di `handleNotionPush()`.

---

### `STEP-04` — Pembersihan Data Sampah, Mode Grup Expand/Collapse, & Cover Notion (2026-12-13)
- **Ringkasan:** Menyaring baris metadata Shopee saat import, menambahkan `beautifyNotionDatabase` & `archiveNotionPage`, mengaktifkan tombol `🗂️ Mode Grup: OFF/ON` di web app, membersihkan 2 baris metadata dari 599 → 597 SKU, serta memasang cover & icon Notion.
- **File Terdampak:** `src/importer.js`, `src/notion.js`, `src/routes.js` (`POST /api/notion/beautify`), `public/index.html`, `public/styles.css`, `public/app.js`.
- **Catatan Undo:** Hapus `#btn-toggle-group` + `#btn-notion-beautify`, rute `/api/notion/beautify`, dan logika grouping di `renderTable()`.

---

### `STEP-05` — Penataan 3 Tab View di Database Notion via Notion MCP (2026-12-13)
- **Ringkasan:** Mengatur database Notion `Master SKU produk` menjadi 3 tab view: `📦 Semua Produk` (Group by `Tipe SKU`), `🗂️ Produk Bervarian` (Group by `SKU Induk`), dan `🏷️ Siap Packing`.
- **File Terdampak:** Konfigurasi view langsung di workspace Notion (bukan file lokal).
- **Catatan Undo:** Hapus/ubah view langsung di UI Notion atau via `notion-update-view`.

---

### `STEP-06` — Filter Urutan (Sort) Natural Numerik & Alfabetis (2026-12-13)
- **Ringkasan:** Menambahkan dropdown `#filter-sort` (`Terbaru Diubah`, `SKU Kecil → Besar`, `SKU Besar → Kecil`, `Nama A → Z / Z → A`, `Harga Jual`) dengan pengurutan numerik alami untuk kode SKU dan penyimpanan di `localStorage`.
- **File Terdampak:** `src/db.js` (`listSkus`), `public/index.html` (`#filter-sort`), `public/app.js`, `test/api.test.js` (test #9).
- **Catatan Undo:** Hapus `#filter-sort` dari UI dan logika `localeCompare` di `listSkus()`.

---

### `STEP-07` — Filter Awalan SKU (Prefix) (2026-12-13)
- **Ringkasan:** Menambahkan dropdown `#filter-prefix` (`LKG`, `ACC`, `KBL`, `TG`, dll.) lengkap dengan jumlah item per awalan.
- **File Terdampak:** `src/db.js` (`listSkus`, `getStats`), `src/routes.js`, `public/index.html` (`#filter-prefix`), `public/app.js` (`renderPrefixOptions`), `test/api.test.js` (test #10).
- **Catatan Undo:** Hapus `#filter-prefix` dan parameter `prefix` di `listSkus`/`getStats`.

---

### `STEP-08` — Filter Produk Aktif/Arsip, 1-Klik Arsipkan, & Arsipkan Massal (2026-12-13)
- **Ringkasan:** Default tampilan ke Produk Aktif saja, menambahkan pilihan Arsip/Semua, tombol 1-klik `Arsipkan`/`Aktifkan`, serta checkbox + bar `Arsipkan Massal` / `Aktifkan Kembali`.
- **File Terdampak:** `src/db.js` (`bulkSetActive`, `status` filter), `src/routes.js` (`POST /api/skus/bulk-status`), `public/index.html`, `public/styles.css`, `public/app.js`, `test/api.test.js` (test #11).
- **Catatan Undo:** Hapus `#filter-status`, `#bulk-action-bar`, `POST /api/skus/bulk-status`, dan `bulkSetActive`.

---

### `STEP-09` — File Batch Launcher Windows (2026-12-13)
- **Ringkasan:** Membuat file launcher double-click untuk menyalakan server lokal dan membuka browser ke `http://localhost:3000`.
- **File Terdampak:** `Buka Master SKU.bat`.
- **Catatan Undo:** Hapus file `Buka Master SKU.bat`.

---

### `STEP-10` — Modul Barang Masuk / Restok + HPP Rata-Rata Tertimbang + Dropdown 5x Log Supplier (2026-12-14)
- **Ringkasan:** Menambahkan tabel `restock_logs`, kolom `stock_qty`, `last_buy_price`, `last_supplier`, `last_restock_at`, perhitungan otomatis HPP Rata-Rata Tertimbang (*Moving Average*), tab `🚚 Barang Masuk / Restok`, modal input dengan simulasi live, serta dropdown ringkas `<details>` 5 transaksi kulakan & supplier terakhir di tabel SKU utama & modal Edit.
- **File Terdampak:** `src/db.js`, `src/importer.js`, `src/routes.js` (`/api/restocks`), `public/index.html`, `public/styles.css`, `public/app.js`, `test/api.test.js` (test #12 & #13).
- **Catatan Undo:** Hapus tab `#tab-restocks`, modal `#modal-restock`, rute `/api/restocks`, dan fungsi `recordRestock`/`listRestockLogs` (tabel `restock_logs` boleh dibiarkan agar riwayat tidak hilang).

---

### `STEP-11` — Harga Offline, Harga Grosir, & Tab Daftar Harga Offline (2026-12-14)
- **Ringkasan:** Menambahkan kolom `offline_price` & `wholesale_price` di tampilan bertumpuk kolom `Harga Jual (On / Off)`, form Tambah/Edit SKU, importer/export, serta tab khusus kasir `🏪 Daftar Harga Offline` tanpa Harga Modal & Supplier.
- **File Terdampak:** `src/db.js`, `src/importer.js`, `public/index.html`, `public/app.js`, `test/api.test.js` (test #14).
- **Catatan Undo:** Hapus tab `#tab-offline`, input `#field-offline-price` & `#field-wholesale-price`, dan tampilan bertumpuk di `renderRowHtml`.

---

### `STEP-12` — Perbaikan Duplikasi `public/app.js` (2026-12-14)
- **Ringkasan:** Menulis ulang `public/app.js` secara bersih untuk mengatasi `SyntaxError: Identifier 'switchTab' has already been declared` sehingga seluruh 596 produk tampil kembali.
- **File Terdampak:** `public/app.js`.
- **Catatan Undo:** Tidak perlu di-undo (bug fix).

---

### `STEP-13` — Integrasi Shopee Open Platform v2 (OAuth, Sync Foto & Zoom, Pesanan, & Auto-Sync Stok) (2026-12-15)
- **Ringkasan:** Menambahkan konektor Shopee Open Platform v2 (HMAC-SHA256 + OAuth + auto-refresh token), kolom `image_url`, `shopee_item_id`, `shopee_model_id`, `shopee_synced_at`, tabel `shopee_orders` dengan potong stok idempoten, auto-sync stok ke Shopee saat ubah stok / restok, thumbnail + zoom preview foto produk di tabel SKU, tab `🛒 Pesanan Shopee`, serta modal `#modal-shopee`.
- **File Terdampak:** `.gitignore`, `src/shopee.js`, `src/db.js`, `src/routes.js` (`/api/shopee/*`), `public/index.html`, `public/styles.css`, `public/app.js`, `test/api.test.js` (test #16).
- **Catatan Undo:** Hapus `src/shopee.js`, rute `/api/shopee/*`, pemanggilan `pushStockToShopee` di `PUT /api/skus/:id` & `POST /api/restocks`, serta `#tab-orders`, `#modal-shopee`, `#modal-image-preview`.

---

### `STEP-14` — Export & Template Excel (`.xlsx`) Rapi Per Kolom (2026-12-15)
- **Ringkasan:** Menambahkan `Export Excel (.xlsx)` (`GET /api/export/xlsx`) dan `Template Bulk Update (.xlsx)` 2-sheet (`GET /api/export/template-xlsx`) agar tiap field terpisah rapi per kolom saat dibuka di Excel Windows Indonesia.
- **File Terdampak:** `src/importer.js` (`generateXlsxExport`, `generateTemplateXlsx`), `src/routes.js`, `public/index.html`, `public/app.js`, `test/api.test.js` (test #17).
- **Catatan Undo:** Hapus `generateXlsxExport`/`generateTemplateXlsx`, endpoint `/api/export/xlsx` & `/api/export/template-xlsx`, serta tombol `#btn-export-xlsx`.


---

### `STEP-15` — Dropdown Excel Asli pada Kolom `Tipe SKU` (2026-12-15)
- **Ringkasan:** Mengganti generator `.xlsx` pada Export Excel & Template Bulk Update ke `exceljs` agar kolom `Tipe SKU` (kolom `C`) memiliki dropdown pilihan (`tunggal`, `induk`, `varian`) + freeze header baris 1 + font header tebal.
- **File Terdampak:** `package.json` (`exceljs`), `src/importer.js` (`generateXlsxExport`, `generateTemplateXlsx`), `src/routes.js`, `test/api.test.js` (test #17).
- **Catatan Undo:** Kembalikan `generateXlsxExport`/`generateTemplateXlsx` ke versi sinkron `XLSX.write` di `STEP-14` dan hapus `asyncHandler` pada `/export/xlsx` & `/export/template-xlsx`.


---

### `STEP-16` — Fitur "Tempel Link Callback" OAuth Shopee untuk Localhost (2026-12-15)
- **Ringkasan:** Mengubah default `redirect_url` Shopee menjadi `https://example.com` (sesuai syarat domain publik `https://` di Shopee Open Platform), membuka otorisasi OAuth di tab baru, dan menambahkan kotak **Tempel Link Callback** (`POST /api/shopee/callback-manual`) agar bisa langsung menukar `code` & `shop_id` tanpa perlu VPS/domain sendiri.
- **File Terdampak:** `src/shopee.js`, `src/routes.js` (`POST /api/shopee/callback-manual`), `public/index.html`, `public/app.js` (`handleConnectShopeeOAuth`, `handleFinishShopeeManualOAuth`), `test/api.test.js` (test #16).
- **Catatan Undo:** Hapus `POST /api/shopee/callback-manual`, kotak `#shopee-callback-url` & `#btn-shopee-finish-oauth`, dan kembalikan `window.location.href = res.url` di `handleConnectShopeeOAuth()`.


---

### `STEP-17` — Rebranding Nama Program Menjadi "LKO Omnichannel" (2026-12-15)
- **Ringkasan:** Mengubah nama tampilan aplikasi, logo badge (`LKO`), judul tab browser, deskripsi, log startup server, dan membuat launcher `Buka LKO Omnichannel.bat` (tanpa mengubah folder `program-master-sku/` agar tidak memutus shortcut/integrasi lokal).
- **File Terdampak:** `public/index.html`, `server.js`, `package.json`, `README.md`, `Buka Master SKU.bat`, `Buka LKO Omnichannel.bat`.
- **Catatan Undo:** Kembalikan teks `LKO Omnichannel` / `LKO` ke `Master Katalog & SKU` / `SKU` dan hapus `Buka LKO Omnichannel.bat`.


---

## STEP-18 — Laporan Rangkuman Harga Shipment & Reminder Notion (2026-12-15)
- **Ringkasan Perubahan:**
  - Membuat script generator laporan [scripts/generate-shipment-reports.mjs](file:///d:/AntiGravity/Agentic%20Workflow/program-master-sku/scripts/generate-shipment-reports.mjs) untuk membaca `Shipment_Rapi.xlsx` (8.586 baris, Mei 2022 – Nov 2026) dan mencocokkannya secara *read-only* dengan 596 SKU di `data/master-sku.db`.
  - Menghasilkan 3 file Excel terstruktur di folder `laporan-kulakan/`:
    1. `1_Harga_SKU_Existing_LKO.xlsx` (**420 SKU** existing siap upload ke LKO Omnichannel dengan harga beli terakhir, tanggal kulakan terakhir, & supplier terakhir).
    2. `2_Harga_SKU_Baru_Belum_di_LKO.xlsx` (**19 SKU** baru 2025–2026 yang belum ada di LKO Omnichannel).
    3. `3_Review_Produk_Bundling.xlsx` (**86 SKU** terindikasi bundling lengkap dengan dropdown `Dijual Per (Dropdown)` di kolom K, `Pembagi Custom` di kolom L, dan rumus otomatis `Harga Modal Final (Rp)` di kolom M).
  - Menyimpan daftar **64 Master SKU dengan multi-varian harga** ke `laporan-kulakan/multi-variant-skipped.json` & [4_Reminder_64_SKU_Multi_Varian.md](file:///d:/AntiGravity/Agentic%20Workflow/program-master-sku/laporan-kulakan/4_Reminder_64_SKU_Multi_Varian.md), serta menambahkannya ke halaman Notion **Bank Ide Spontan** (`https://app.notion.com/p/4356cf5059d381bcada1fe7e9fcf9742`).
  - Menjaga `LKG-381` dan `LKG-409` tetap terpisah sebagai 2 produk berbeda, serta mengabaikan 30 SKU lama/typo.
- **File yang Ditambah / Diubah:**
  - `scripts/generate-shipment-reports.mjs` (baru)
  - `laporan-kulakan/1_Harga_SKU_Existing_LKO.xlsx` (baru)
  - `laporan-kulakan/2_Harga_SKU_Baru_Belum_di_LKO.xlsx` (baru)
  - `laporan-kulakan/3_Review_Produk_Bundling.xlsx` (baru)
  - `laporan-kulakan/4_Reminder_64_SKU_Multi_Varian.md` (baru)
  - `laporan-kulakan/multi-variant-skipped.json` (baru)
  - `UPDATE_LOG.md`
- **Catatan Undo:** Hapus folder `laporan-kulakan/` dan `scripts/generate-shipment-reports.mjs`, lalu hapus bagian `Reminder: Rapikan 64 Master SKU` di halaman Notion Bank Ide Spontan.

---

## STEP-19 — Inisialisasi Git & Push ke GitHub (`LKO-Omnichannel`) (2026-12-15)
- **Ringkasan Perubahan:**
  - Menambahkan `laporan-kulakan/` ke `.gitignore` agar laporan harga kulakan & supplier tetap tersimpan lokal dan tidak ikut ter-push.
  - Menginisialisasi repository Git (`branch: main`) di folder `program-master-sku/` dan menghubungkannya ke `https://github.com/Tanukazaki/LKO-Omnichannel.git`.
  - Melakukan *initial commit* dan *push* seluruh kode sumber aplikasi, script, dan unit test (tanpa file rahasia `.env`, `data/*.db`, `data/*config.json`, `node_modules/`, maupun `laporan-kulakan/`).
- **File yang Ditambah / Diubah:**
  - `.gitignore` (menambahkan `laporan-kulakan/`)
  - `UPDATE_LOG.md`
- **Catatan Undo:** Hapus folder `.git` jika ingin melepas koneksi Git lokal, atau `git remote remove origin` untuk melepas remote.

---

## STEP-20 — Ringkas Nama Produk & Varian 1 Baris (`...`) + Hover Tooltip (2026-12-15)
- **Ringkasan Perubahan:**
  - Merapikan tampilan **Nama Produk** (`.product-title`) dan **Varian** (`.variant-sub`, `.truncate-cell`) menjadi **1 baris ringkas** dengan tanda `...` (*text truncate / ellipsis*) di tabel Master SKU, header grup, Daftar Harga Offline, Riwayat Restok, dan Preview Import.
  - Menambahkan **Floating Hover Tooltip** (`#floating-tooltip` & `initFloatingTooltip()`) yang langsung memunculkan teks lengkap secara instan saat kursor diarahkan ke nama produk/varian yang terpotong `...`.
- **File yang Diubah:**
  - `public/styles.css`
  - `public/app.js`
  - `UPDATE_LOG.md`
- **Catatan Undo:** Hapus aturan `white-space: nowrap; overflow: hidden; text-overflow: ellipsis` pada `.product-title`, `.variant-sub`, dan `.truncate-cell` di `public/styles.css`, serta hapus `initFloatingTooltip()` dan atribut `data-full-text` di `public/app.js`.

---

## STEP-21 — Hapus Kolom Alias Packing dari Tabel Utama & Preview Import (2026-12-15)
- **Ringkasan Perubahan:**
  - Menghapus kolom `Alias Packing` dari tabel Master SKU (`public/index.html` & `public/app.js`) dan tabel Preview Import agar tampilan tabel lebih lega.
  - Menyesuaikan `colspan` baris kosong dan header grup dari `11` menjadi `10`, serta memperbarui placeholder kolom pencarian.
  - Kolom database `packing_alias` dan API backend tetap dipertahankan agar data lama dan unit test tetap aman.
- **File yang Diubah:**
  - `public/index.html`
  - `public/app.js`
  - `UPDATE_LOG.md`
- **Catatan Undo:** Kembalikan `<th>Alias Packing</th>` dan `<td>${aliasHtml}</td>` serta ubah `colspan="10"` kembali ke `colspan="11"`.

---

## STEP-22 — Hapus Kolom Kategori dari Tabel Utama & Daftar Harga Offline (2026-12-15)
- **Ringkasan Perubahan:**
  - Menghapus kolom `Kategori` dari tabel **Master SKU** dan tabel **Daftar Harga Offline** (`public/index.html` & `public/app.js`).
  - Menyesuaikan `colspan` baris kosong dan header grup dari `10` → `9` (tabel utama) dan `6` → `5` (tabel offline).
  - Kolom database `category` dan API backend tetap dipertahankan agar data dan unit test tetap aman.
- **File yang Diubah:**
  - `public/index.html`
  - `public/app.js`
  - `UPDATE_LOG.md`
- **Catatan Undo:** Kembalikan `<th>Kategori</th>`, `<td>${item.category ...}</td>`, serta kembalikan `colspan="9"` → `10` dan `colspan="5"` → `6`.

---

## STEP-23 — Hapus Semua Icon & Emoji dari UI LKO Omnichannel (2026-12-15)
- **Ringkasan Perubahan:**
  - Menghapus seluruh emoji dari tab navigasi, tombol aksi, label tema, mode grup, dropdown supplier, dan panduan OAuth Shopee di `public/index.html` dan `public/app.js`.
  - Menghapus 3 elemen `<div class="empty-icon">` di `public/index.html` agar tampilan lebih bersih, ringkas, dan fokus pada data.
- **File yang Diubah:**
  - `public/index.html`
  - `public/app.js`
  - `UPDATE_LOG.md`
- **Catatan Undo:** Kembalikan emoji pada label tombol/navigasi serta `<div class="empty-icon">` jika ingin menampilkan ikon kembali.

---

## STEP-24 — Tambah Fitur Operasional 1–4 (Low Stock Alert, Inline Edit, Stock Opname, KPI Harian) (2026-12-15)
- **Ringkasan Perubahan:**
  1. **Peringatan Stok Menipis & Batas Stok Aman:** Menambahkan kolom `min_stock` (default `5`) di `skus`, filter `stock_filter` (`low`, `out`, `alert`), serta penanda warna & badge `Menipis` / `Habis` di tabel Master SKU.
  2. **Edit Cepat Langsung di Tabel (*Inline Edit*):** Menambahkan endpoint `PATCH /api/skus/:id/quick` dan handler klik langsung pada **Stok**, **Harga Online**, dan **Harga Offline** di tabel utama (`Enter` untuk simpan, `Esc` untuk batal).
  3. **Stock Opname Cepat:** Menambahkan tabel `stock_opname_logs`, endpoint `GET /api/opnames` & `POST /api/opnames`, serta modal **Stock Opname** dengan pencarian SKU, kalkulasi selisih otomatis, dan riwayat opname terbaru.
  4. **Kartu KPI Operasional Harian:** Mengganti 5 kartu ringkasan atas menjadi KPI operasional yang dapat diklik (`Total SKU Aktif`, `Stok Menipis`, `Stok Habis`, `Pesanan Perlu Diproses`, dan `Penjualan Hari Ini`).
- **File yang Diubah:**
  - `src/db.js`
  - `src/routes.js`
  - `public/index.html`
  - `public/styles.css`
  - `public/app.js`
  - `test/api.test.js` (menambah tes #18)
  - `UPDATE_LOG.md`
- **Catatan Undo:** Gunakan `git revert HEAD` atau `git checkout` ke commit `27b5610` untuk mengembalikan ke versi sebelum fitur 1–4.

---

## STEP-25 — Perbaiki Class Panel Modal Stock Opname (2026-12-15)
- **Ringkasan Perubahan:**
  - Mengubah `<div class="modal-card modal-lg">` menjadi `<div class="modal-panel" style="max-width: 760px;">` pada `#modal-opname` di `public/index.html` agar modal Stock Opname memiliki background solid, border, dan scroll yang benar.
- **File yang Diubah:**
  - `public/index.html`
  - `UPDATE_LOG.md`
- **Catatan Undo:** Kembalikan `.modal-panel` ke `.modal-card` jika diperlukan.

---

## STEP-26 — Rangkum Tombol Import & Export Menjadi 1 Dropdown (2026-12-15)
- **Ringkasan Perubahan:**
  - Menggabungkan tombol `Import Excel/CSV`, `Export Excel (.xlsx)`, `Export CSV`, `Export JSON`, dan `Download Template Excel` di topbar menjadi 1 dropdown **`Import / Export ▾`** (`public/index.html`, `public/styles.css`, `public/app.js`).
  - Seluruh ID elemen (`#btn-open-import`, `#btn-export-xlsx`, `#btn-export-csv`) tetap dipertahankan sehingga link export sesuai filter aktif tetap berjalan normal.
- **File yang Diubah:**
  - `public/index.html`
  - `public/styles.css`
  - `public/app.js`
  - `UPDATE_LOG.md`
- **Catatan Undo:** Kembalikan `.export-group` + `#btn-open-import` di `public/index.html` dan hapus listener dropdown di `public/app.js`.

---

## STEP-27 — Text Truncate Universal + Pesanan Shopee Mode SKU + Tooltip (2026-12-16)
- **Ringkasan Perubahan:**
  - Menerapkan *text truncate / ellipsis* (`.truncate-cell`, `.truncate-sm`, `.sales-item-chip`) + *floating hover tooltip* secara merata di seluruh detail tabel (Master SKU, Supplier, Barang Masuk / Restok, Pesanan Shopee, Laporan Penjualan, dan Riwayat Stock Opname).
  - Mengubah kolom item di tab **Pesanan Shopee** menjadi **`Item (SKU × Qty)`** yang ringkas dengan chip SKU (`order-sku-chip`), dan langsung memunculkan nama produk + varian lengkap via hover tooltip (`data-always-tooltip="1"`).
- **File yang Diubah:**
  - `public/index.html`
  - `public/styles.css`
  - `public/app.js`
  - `UPDATE_LOG.md`
- **Catatan Undo:** Kembalikan `itemsHtml` di `loadShopeeOrders()` dan hapus `data-always-tooltip` / `.truncate-sm` jika ingin menampilkan nama panjang langsung di tabel.

---

## STEP-28 — Auto-Sync Pesanan Shopee + Penarikan Lengkap Per Status (2026-12-16)
- **Ringkasan Perubahan:**
  - Mengupgrade `syncShopeeOrders()` di `src/shopee.js` agar menarik **semua halaman (`page_size: 100`) per status aktif** (`READY_TO_SHIP`, `PROCESSED`, `RETRY_SHIP`, `UNPAID`) + update terbaru (`update_time`), sehingga seluruh pesanan *Perlu Diproses* (87+ order) tertarik lengkap tanpa terpotong di 50 baris.
  - Menaikkan batas `listShopeeOrders()` di `src/db.js` menjadi 300 (maksimal 1000).
  - Menambahkan **Background Auto-Sync Scheduler** (`startShopeeAutoSync`, `restartShopeeAutoSync`, `getShopeeAutoSyncState`) di `src/shopee.js`, `server.js`, dan `src/routes.js` yang otomatis menarik pesanan Shopee setiap 2 menit (dapat diatur `1 / 2 / 5 / 10 menit` di modal Shopee).
  - Menambahkan pengaturan **Auto-Sync Pesanan** di modal Shopee (`public/index.html`, `public/app.js`) serta **Auto-Refresh UI** setiap 60 detik saat tab browser aktif.
- **File yang Diubah:**
  - `src/db.js`
  - `src/shopee.js`
  - `src/routes.js`
  - `server.js`
  - `public/index.html`
  - `public/app.js`
  - `UPDATE_LOG.md`
- **Catatan Undo:** Matikan centang *Auto-sync pesanan Shopee otomatis* di modal Shopee, atau revert commit untuk mengembalikan ke sinkronisasi manual.

---

## STEP-29 — Tarik Riwayat Shopee 30 Hari + Laporan Penjualan Bulanan Gabungan (2026-12-16)
- **Ringkasan Perubahan:**
  - Menambahkan fitur **Tarik Riwayat 30 Hari** (*chunked backfill* per 3 hari dengan progress live `POST /api/shopee/backfill-orders` & `GET /api/shopee/backfill-progress`) di `src/shopee.js` dan `src/routes.js` dengan `autoDeductStock: false` agar aman tanpa mengganggu stok gudang.
  - Menambahkan `getUnifiedSalesReport()` & endpoint `GET /api/sales/report` di `src/db.js` dan `src/routes.js` untuk menggabungkan penjualan **Shopee + Offline** dalam satu laporan bulanan, lengkap dengan breakdown omzet per channel dan **Top 10 Produk Terlaris**.
  - Memperbarui `getStats()` agar kartu KPI **Penjualan Hari Ini** menghitung gabungan transaksi Offline + Shopee hari ini.
  - Memperbarui tab **Laporan Penjualan** (`public/index.html` & `public/app.js`) dengan preset periode (`Bulan Ini`, `Hari Ini`, `7 Hari`, `30 Hari`, `Semua`), filter channel (`Shopee`/`Offline`), tombol `Tarik Riwayat 30 Hari` beserta banner progress, serta tabel **Top 10 Produk Terlaris**.
- **File yang Diubah:**
  - `src/shopee.js`
  - `src/db.js`
  - `src/routes.js`
  - `public/index.html`
  - `public/app.js`
  - `test/api.test.js` (menambah tes #19)
  - `UPDATE_LOG.md`
- **Catatan Undo:** Kembalikan `loadSales()` untuk memanggil `/api/sales` jika hanya ingin menampilkan penjualan offline.

---

## STEP-30 — Pasang Logo Resmi PNG Shopee & SPX Express di Resi Thermal Custom (2026-12-16)
- **Ringkasan Perubahan:**
  - Menyimpan logo resmi monokrom transparan `shopee.png` (`450x142`) dan mengonversi + *auto-crop* logo `spx.png` (`381x156`) ke folder `assets/logos/`.
  - Memperbarui `drawShopeeLogo()` dan `drawCourierLogo()` di `src/shippingLabelPdf.js` agar otomatis memakai logo PNG resmi dari `assets/logos/` (dengan fallback vektor/teks jika kurir lain belum punya file logo).
- **File yang Ditambah / Diubah:**
  - `assets/logos/shopee.png` (baru)
  - `assets/logos/spx.png` (baru)
  - `src/shippingLabelPdf.js`
  - `UPDATE_LOG.md`
- **Catatan Undo:** Hapus `assets/logos/` atau hapus pemanggilan `doc.image(...)` di `src/shippingLabelPdf.js` untuk kembali ke gambar vektor.

---

## STEP-31 — Perbaiki Error `order_status is invalid` pada Shopee Order Sync (2026-12-16)
- **Ringkasan Perubahan:**
  - Menghapus status legacy `'RETRY_SHIP'` dari loop `syncShopeeOrders()` di `src/shopee.js` (karena di Shopee Open Platform v2 hanya mendukung `UNPAID`, `READY_TO_SHIP`, `PROCESSED`, dll.).
- **File yang Diubah:**
  - `src/shopee.js`
  - `UPDATE_LOG.md`
- **Catatan Undo:** Tambahkan kembali `'RETRY_SHIP'` jika suatu saat diperlukan.
