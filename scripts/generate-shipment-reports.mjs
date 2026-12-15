import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import XLSX from 'xlsx';
import ExcelJS from 'exceljs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const DB_PATH = path.join(PROJECT_ROOT, 'data', 'master-sku.db');
const INPUT_XLSX =
  'C:/Users/Zulfi/.gemini/antigravity/brain/3bc14a9b-2d5c-4389-bb10-4c8f8475da70/.user_uploaded/media_1797345020583_25b60864.xlsx';
const OUT_DIR = path.join(PROJECT_ROOT, 'laporan-kulakan');

fs.mkdirSync(OUT_DIR, { recursive: true });

// 1. Read LKO Omnichannel DB (READ-ONLY)
const db = new DatabaseSync(DB_PATH, { open: true, readOnly: true });
const dbRows = db
  .prepare(
    `SELECT sku, sku_normalized, parent_sku, sku_type, product_name, variant_name,
            category, packing_alias, sell_price, offline_price, wholesale_price,
            cost_price, notes, is_active
     FROM skus`
  )
  .all();
db.close();

const dbBySku = new Map(dbRows.map((r) => [r.sku_normalized, r]));
console.log(`DB loaded (read-only): ${dbRows.length} SKUs`);

// 2. Read Shipment_Rapi.xlsx
const wb = XLSX.readFile(INPUT_XLSX, { cellDates: false });
const ws = wb.Sheets['Shipment Status'];
if (!ws) throw new Error('Sheet "Shipment Status" tidak ditemukan.');

const merges = ws['!merges'] || [];
const mergeMap = new Map();
for (const m of merges) {
  for (let r = m.s.r; r <= m.e.r; r++) {
    for (let c = m.s.c; c <= m.e.c; c++) {
      mergeMap.set(`${r},${c}`, m);
    }
  }
}

const getRaw = (r, c) => ws[XLSX.utils.encode_cell({ r, c })];
const getCell = (r, c) => {
  const m = mergeMap.get(`${r},${c}`);
  return m ? getRaw(m.s.r, m.s.c) : getRaw(r, c);
};

function excelDate(v) {
  if (typeof v === 'number' && v > 40000 && v < 55000) {
    const d = XLSX.SSF.parse_date_code(v);
    if (d) {
      return `${d.y}-${String(d.m).padStart(2, '0')}-${String(d.d).padStart(2, '0')}`;
    }
  }
  return typeof v === 'string' ? v.trim() : '';
}

function mapSku(skuRaw) {
  const s = String(skuRaw || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
  if (!s || ['-', '0', 'N', 'B', '=', 'MOFANACCESSORIES', '409/381', '999'].includes(s)) {
    return '';
  }
  if (dbBySku.has(s)) return s;
  if (/^\d+$/.test(s)) return 'LKG-' + s.padStart(3, '0');
  return s;
}

const bySku = new Map();
for (let r = 4; r <= 8589; r++) {
  const cellB = getCell(r, 1);
  const cellD = getCell(r, 3);
  const cellE = getCell(r, 4);
  const cellF = getCell(r, 5);
  const cellG = getCell(r, 6);
  const cellH = getCell(r, 7);
  const cellI = getCell(r, 8);
  const cellJ = getCell(r, 9);
  const cellK = getCell(r, 10);

  const prod = cellD ? String(cellD.v ?? '').trim() : '';
  const vari = cellE ? String(cellE.v ?? '').trim() : '';
  const skuRaw = cellH ? String(cellH.v ?? '').trim() : '';
  const qtyRaw = cellF ? cellF.v : '';
  const gVal = cellG ? cellG.v : '';
  const kVal = cellK ? cellK.v : '';
  const kFmt = cellK ? cellK.z || '' : '';
  const kFormula = cellK ? cellK.f || '' : '';

  if (!prod && !vari && !skuRaw && qtyRaw === '' && gVal === '') continue;

  const mDE = mergeMap.get(`${r},4`);
  const variantClean = mDE && mDE.s.c <= 3 && mDE.e.c >= 4 ? '' : vari;

  let price = null;
  let qty = qtyRaw;
  if (r >= 1150 && r <= 1153) {
    price = typeof qtyRaw === 'number' ? qtyRaw : null;
    qty = gVal;
  } else if (typeof gVal === 'number' && gVal > 0) {
    price = gVal;
  } else if (
    r >= 313 &&
    r <= 800 &&
    typeof kVal === 'number' &&
    kVal > 0 &&
    !kFormula &&
    !String(kFmt).includes('/') &&
    !String(kFmt).includes('d')
  ) {
    price = kVal;
  }

  const lko = mapSku(skuRaw);
  if (!lko) continue;
  if (!bySku.has(lko)) bySku.set(lko, []);
  bySku.get(lko).push({
    row: r + 1,
    date: cellB ? excelDate(cellB.v) : '',
    product: prod,
    variant: variantClean,
    qty,
    price,
    skuRaw,
    supplier: cellI ? String(cellI.v ?? '').trim() : '',
    marketplace: cellJ ? String(cellJ.v ?? '').trim() : ''
  });
}

// 3. Classify SKUs
const bundleTextRe =
  /(\bisi\s*\d+|\b\d+\s*(pcs|buah|biji|lembar|lbr|pasang|set|roll)\b|\blusin\b|\bkodi\b|\bgross\b|\bbundle\b|\bbundling\b|\bbox\s*isi\b|\b1\s*kg\b|\b1\/2\s*kg\b|\bkiloan\b)/i;

function estimateDivisor(text) {
  const s = String(text || '');
  let m;
  if ((m = s.match(/\b(\d+)\s*lusin\b/i))) return parseInt(m[1], 10) * 12;
  if (/\blusin\b/i.test(s)) return 12;
  if ((m = s.match(/\b(\d+)\s*kodi\b/i))) return parseInt(m[1], 10) * 20;
  if (/\bkodi\b/i.test(s)) return 20;
  if (/\bgross\b/i.test(s)) return 144;
  if ((m = s.match(/\bisi\s*(\d+)\b/i))) return parseInt(m[1], 10);
  if ((m = s.match(/\b(\d+)\s*(pcs|buah|biji|lembar|lbr|pasang|set|roll)\b/i))) {
    return parseInt(m[1], 10);
  }
  return 1;
}

const cleanExisting = [];
const cleanNew = [];
const bundling = [];
const multiVariantSkipped = [];
const skippedOldNonDb = [];

for (const [sku, list] of bySku) {
  const inDb = dbBySku.has(sku);
  const priced = list.filter((x) => typeof x.price === 'number' && x.price > 0);
  if (!priced.length) continue;

  priced.sort((a, b) => {
    const da = /^\d{4}-\d{2}-\d{2}$/.test(a.date) ? a.date : '0000-00-00';
    const dbDate = /^\d{4}-\d{2}-\d{2}$/.test(b.date) ? b.date : '0000-00-00';
    if (da !== dbDate) return da.localeCompare(dbDate);
    return a.row - b.row;
  });

  const latest = priced[priced.length - 1];
  const latestYr = (latest.date || '').slice(0, 4);

  if (!inDb && (latestYr < '2025' || !sku.startsWith('LKG-'))) {
    skippedOldNonDb.push(sku);
    continue;
  }

  const onLast = priced.filter((x) => x.date === latest.date);
  const uniqPrices = [...new Set(onLast.map((x) => Math.round(x.price)))];
  if (uniqPrices.length > 1) {
    // Deduplicate identical variant+price rows on latest date for cleaner reporting
    const seenVar = new Map();
    for (const item of onLast) {
      const key = `${item.variant || '(Tanpa Varian)'}|${Math.round(item.price)}`;
      if (!seenVar.has(key)) {
        seenVar.set(key, {
          variant: item.variant || '(Tanpa Varian)',
          price: Math.round(item.price),
          qty: item.qty
        });
      }
    }
    multiVariantSkipped.push({
      sku,
      inDb,
      dbProductName: dbBySku.get(sku)?.product_name || '',
      shipmentProductName: latest.product,
      lastDate: latest.date,
      lastSupplier: latest.supplier,
      variants: [...seenVar.values()]
    });
    continue;
  }

  const prices = priced.map((x) => x.price).sort((a, b) => a - b);
  const median = prices[Math.floor(prices.length / 2)];
  const ratio = median > 0 ? latest.price / median : 1;
  const q = Number(latest.qty);
  const text = `${latest.product} ${latest.variant}`;
  const isBundleText = bundleTextRe.test(text);
  const isLowQtyHighPrice = q >= 1 && q <= 5 && latest.price >= 15000;
  const isPriceJump = ratio >= 3;

  if (isBundleText || isLowQtyHighPrice || isPriceJump) {
    const estDiv = estimateDivisor(text);
    const reasons = [];
    if (isBundleText) reasons.push(`Teks bundle (est. ${estDiv})`);
    if (isLowQtyHighPrice) reasons.push(`Qty beli ${q} & harga Rp${Math.round(latest.price).toLocaleString('id-ID')}`);
    if (isPriceJump) reasons.push(`Lonjakan ${ratio.toFixed(1)}x vs median Rp${Math.round(median).toLocaleString('id-ID')}`);

    bundling.push({
      sku,
      inDb,
      dbRow: dbBySku.get(sku) || null,
      latest,
      estDiv: estDiv > 0 ? estDiv : 1,
      reason: reasons.join(' | ')
    });
  } else if (inDb) {
    cleanExisting.push({ sku, dbRow: dbBySku.get(sku), latest });
  } else {
    cleanNew.push({ sku, latest });
  }
}

const naturalSort = (a, b) =>
  a.sku.localeCompare(b.sku, undefined, { numeric: true, sensitivity: 'base' });
cleanExisting.sort(naturalSort);
cleanNew.sort(naturalSort);
bundling.sort(naturalSort);
multiVariantSkipped.sort(naturalSort);

// Helper to style worksheet header
function styleHeader(sheet, headerRowIdx = 1, customFillByCol = {}) {
  const row = sheet.getRow(headerRowIdx);
  row.height = 26;
  row.eachCell((cell, colNumber) => {
    const fillHex = customFillByCol[colNumber] || '1E3A5F';
    const fontHex = customFillByCol[colNumber] ? '111827' : 'FFFFFF';
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fillHex } };
    cell.font = { bold: true, color: { argb: fontHex }, size: 11 };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = {
      top: { style: 'thin', color: { argb: 'CBD5E1' } },
      bottom: { style: 'medium', color: { argb: '94A3B8' } },
      left: { style: 'thin', color: { argb: 'CBD5E1' } },
      right: { style: 'thin', color: { argb: 'CBD5E1' } }
    };
  });
  sheet.views = [{ state: 'frozen', ySplit: headerRowIdx }];
}

const LKO_HEADERS = [
  'Nomor SKU',
  'SKU Induk',
  'Tipe SKU',
  'Nama Produk',
  'Varian',
  'Kategori',
  'Alias Packing',
  'Harga Jual',
  'Harga Offline',
  'Harga Grosir',
  'Harga Modal',
  'Catatan',
  'Tanggal Kulakan Terakhir',
  'Supplier Terakhir',
  'Qty Beli Terakhir',
  'Nama di Shipment'
];

const LKO_WIDTHS = [14, 14, 12, 42, 20, 18, 20, 14, 14, 14, 15, 42, 20, 26, 16, 34];

function buildNote(existingNotes, latest) {
  const info = `Kulakan terakhir ${latest.date || '-'} | Supplier: ${latest.supplier || '-'}`;
  const prev = String(existingNotes || '').trim();
  if (!prev) return info;
  if (prev.includes('Kulakan terakhir')) return prev.replace(/Kulakan terakhir.*$/, info);
  return `${prev} | ${info}`;
}

// 4A. File 1: Existing SKUs
{
  const wb1 = new ExcelJS.Workbook();
  const sheet = wb1.addWorksheet('Siap Import LKO');
  sheet.addRow(LKO_HEADERS);
  styleHeader(sheet, 1);

  for (const { sku, dbRow, latest } of cleanExisting) {
    const r = sheet.addRow([
      dbRow.sku,
      dbRow.parent_sku || '',
      dbRow.sku_type || 'tunggal',
      dbRow.product_name || latest.product,
      dbRow.variant_name || '',
      dbRow.category || '',
      dbRow.packing_alias || '',
      dbRow.sell_price ?? '',
      dbRow.offline_price ?? '',
      dbRow.wholesale_price ?? '',
      Math.round(latest.price),
      buildNote(dbRow.notes, latest),
      latest.date || '',
      latest.supplier || '',
      latest.qty ?? '',
      latest.product || ''
    ]);
    [8, 9, 10, 11].forEach((c) => {
      const cell = r.getCell(c);
      if (typeof cell.value === 'number') cell.numFmt = '#,##0';
    });
  }
  LKO_WIDTHS.forEach((w, idx) => (sheet.getColumn(idx + 1).width = w));
  sheet.autoFilter = { from: 'A1', to: 'P1' };
  await wb1.xlsx.writeFile(path.join(OUT_DIR, '1_Harga_SKU_Existing_LKO.xlsx'));
}

// 4B. File 2: New 2025-2026 SKUs
{
  const wb2 = new ExcelJS.Workbook();
  const sheet = wb2.addWorksheet('SKU Baru Siap Import');
  sheet.addRow(LKO_HEADERS);
  styleHeader(sheet, 1);

  for (const { sku, latest } of cleanNew) {
    const r = sheet.addRow([
      sku,
      '',
      'tunggal',
      latest.product || '',
      latest.variant || '',
      '',
      '',
      '',
      '',
      '',
      Math.round(latest.price),
      buildNote('', latest),
      latest.date || '',
      latest.supplier || '',
      latest.qty ?? '',
      latest.product || ''
    ]);
    r.getCell(11).numFmt = '#,##0';
  }
  LKO_WIDTHS.forEach((w, idx) => (sheet.getColumn(idx + 1).width = w));
  sheet.autoFilter = { from: 'A1', to: 'P1' };
  await wb2.xlsx.writeFile(path.join(OUT_DIR, '2_Harga_SKU_Baru_Belum_di_LKO.xlsx'));
}

// 4C. File 3: Bundling Review with Dropdown + Auto Formula
{
  const wb3 = new ExcelJS.Workbook();
  const sheet = wb3.addWorksheet('Review Bundling');
  const opsiSheet = wb3.addWorksheet('OpsiDropdown');

  const dropdownOptions = [
    ['1 pcs (Satuan)', 1],
    ['1 pack (Jangan dibagi)', 1],
    ['2 pcs', 2],
    ['3 pcs', 3],
    ['5 pcs', 5],
    ['6 pcs', 6],
    ['10 pcs', 10],
    ['12 pcs (1 Lusin)', 12],
    ['20 pcs', 20],
    ['24 pcs', 24],
    ['36 pcs', 36],
    ['50 pcs', 50],
    ['100 pcs', 100],
    ['1000 pcs', 1000],
    ['Custom (Isi kolom sebelah)', 0]
  ];
  opsiSheet.addRow(['Pilihan', 'Pembagi']);
  for (const opt of dropdownOptions) opsiSheet.addRow(opt);
  opsiSheet.getColumn(1).width = 30;
  opsiSheet.getColumn(2).width = 12;

  const headers3 = [
    'Nomor SKU',
    'Status di LKO',
    'Nama Produk',
    'Nama di Shipment',
    'Varian di Shipment',
    'Tanggal Kulakan Terakhir',
    'Supplier Terakhir',
    'Qty Beli',
    'Harga Beli Asli (Rp)',
    'Estimasi Isi Bundle',
    'Dijual Per (Dropdown)',
    'Pembagi Custom (Angka)',
    'Harga Modal Final (Rp)',
    'Catatan Deteksi'
  ];
  sheet.addRow(headers3);
  // Highlight Col 11 (Dropdown) & Col 12 (Custom) with amber header so user knows where to review
  styleHeader(sheet, 1, { 11: 'FDE68A', 12: 'FEF3C7', 13: 'A7F3D0' });

  for (let i = 0; i < bundling.length; i++) {
    const { sku, inDb, dbRow, latest, estDiv, reason } = bundling[i];
    const rowNum = i + 2;
    const rawPrice = Math.round(latest.price);
    const estFinal = Math.round(rawPrice / (estDiv > 0 ? estDiv : 1));
    const formula =
      `IF(K${rowNum}="",ROUND(I${rowNum}/IF(J${rowNum}>0,J${rowNum},1),0),` +
      `IF(K${rowNum}="Custom (Isi kolom sebelah)",IF(L${rowNum}>0,ROUND(I${rowNum}/L${rowNum},0),I${rowNum}),` +
      `ROUND(I${rowNum}/VLOOKUP(K${rowNum},OpsiDropdown!$A$2:$B$16,2,FALSE),0)))`;

    const r = sheet.addRow([
      sku,
      inDb ? 'Existing' : 'Baru',
      dbRow?.product_name || latest.product || '',
      latest.product || '',
      latest.variant || '',
      latest.date || '',
      latest.supplier || '',
      latest.qty ?? '',
      rawPrice,
      estDiv,
      '',
      '',
      { formula, result: estFinal },
      reason
    ]);

    r.getCell(9).numFmt = '#,##0';
    r.getCell(13).numFmt = '#,##0';
    r.getCell(11).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFBEB' } };
    r.getCell(11).dataValidation = {
      type: 'list',
      allowBlank: true,
      formulae: ['OpsiDropdown!$A$2:$A$16'],
      showErrorMessage: true,
      errorTitle: 'Pilihan tidak valid',
      error: 'Silakan pilih opsi dari dropdown yang tersedia.'
    };
    r.getCell(12).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FEFCE8' } };
    r.getCell(13).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'ECFDF5' } };
    r.getCell(13).font = { bold: true };
  }

  const widths3 = [14, 14, 38, 32, 22, 20, 24, 10, 18, 18, 28, 22, 20, 42];
  widths3.forEach((w, idx) => (sheet.getColumn(idx + 1).width = w));
  sheet.autoFilter = { from: 'A1', to: 'N1' };
  await wb3.xlsx.writeFile(path.join(OUT_DIR, '3_Review_Produk_Bundling.xlsx'));
}

// 4D. Save multi-variant skipped JSON for Notion reminder
fs.writeFileSync(
  path.join(OUT_DIR, 'multi-variant-skipped.json'),
  JSON.stringify(multiVariantSkipped, null, 2),
  'utf8'
);

console.log('=== REPORTS GENERATED ===');
console.log('1_Harga_SKU_Existing_LKO.xlsx:', cleanExisting.length, 'SKUs');
console.log('2_Harga_SKU_Baru_Belum_di_LKO.xlsx:', cleanNew.length, 'SKUs');
console.log('3_Review_Produk_Bundling.xlsx:', bundling.length, 'SKUs');
console.log('multi-variant-skipped.json:', multiVariantSkipped.length, 'SKUs');
console.log('Skipped old/legacy non-DB:', skippedOldNonDb.length, 'SKUs');
