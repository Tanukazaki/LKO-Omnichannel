# LKO Omnichannel (Master SKU & Omnichannel Hub)

Aplikasi **Single Source of Truth** untuk mengelola Master Katalog Produk & Nomor SKU (induk & varian), dilengkapi:
- Penyimpanan lokal **SQLite** (`data/master-sku.db`) + mirror otomatis **JSON** (`data/master-sku.json`) yang ramah dibaca oleh AI/bot lain.
- **Input satuan cepat** dengan auto-generate kode SKU (`LKG-001`, dst.) dan validasi duplikat real-time (case-insensitive).
- **Import massal Excel/CSV export Shopee** (`.xlsx`, `.xls`, `.csv`) dengan pemetaan kolom otomatis, preview status, dan pilihan strategi duplikat.
- **Sinkronisasi 2 arah ke Database Notion** (Push Lokal &rarr; Notion, Pull Notion &rarr; Lokal, serta Auto-Setup kolom database Notion).

## Cara Menjalankan

```powershell
cd "d:\AntiGravity\Agentic Workflow\program-master-sku"
npm.cmd install
npm.cmd start
```

Buka browser di: `http://localhost:3000`

> Catatan: Gunakan `npm.cmd` di PowerShell Windows jika execution policy memblokir `npm.ps1`.

## Struktur Folder

- `server.js` — Entry point Express server
- `src/db.js` — Layer SQLite (`node:sqlite`) & generator `data/master-sku.json`
- `src/importer.js` — Parser Excel/CSV Shopee, auto-mapping kolom, preview, & export CSV
- `src/notion.js` — Integrasi REST API Notion (config, test koneksi, auto-setup schema, push/pull)
- `src/routes.js` — Endpoint REST API `/api/*`
- `public/` — Frontend Web App (`index.html`, `styles.css`, `app.js`)
- `data/` — Lokasi database lokal (`master-sku.db`), JSON mirror (`master-sku.json`), dan konfigurasi Notion (`notion-config.json`)
- `test/api.test.js` — Automated test suite

## Akses Ramah AI / Bot Lain

AI atau skrip otomasi dapat membaca data Master SKU melalui dua cara:

1. **Baca file JSON lokal langsung:**
   `data/master-sku.json` selalu diperbarui secara atomik setiap ada perubahan data, berisi:
   - `items`: array seluruh SKU lengkap
   - `by_sku`: dictionary lookup cepat berdasarkan kode SKU (misal `by_sku["LKG-001"]`)
   - `categories`: daftar kategori unik
2. **Via REST API:**
   - `GET /api/export/json` — seluruh katalog JSON
   - `GET /api/skus?q=keyword` — pencarian cepat berdasarkan SKU, nama produk, varian, atau alias packing
   - `GET /api/skus/LKG-001` — detail satu SKU spesifik

## Setup Sinkronisasi Notion

1. Buat Internal Integration di [notion.so/my-integrations](https://www.notion.so/my-integrations) dan salin token-nya.
2. Buka Database Master SKU Anda di Notion &rarr; menu `...` (kanan atas) &rarr; **Connections** &rarr; tambahkan integration tersebut.
3. Di aplikasi web, klik tombol **Notion: Belum Terhubung** (kanan atas), tempel Token & URL/ID Database Notion, klik **Simpan Konfigurasi**, lalu klik **Auto-Setup Kolom Database**.

## Menjalankan Test

```powershell
npm.cmd test
```
