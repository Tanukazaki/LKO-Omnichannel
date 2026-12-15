import XLSX from 'xlsx';
import ExcelJS from 'exceljs';
import { normalizeSku } from './db.js';

const FIELD_PATTERNS = {
  sku: [
    'kode variasi',
    'sku',
    'nomor sku',
    'no sku',
    'sku variasi',
    'variation sku',
    'seller sku',
    'kode sku',
    'sku_code'
  ],
  parent_sku: [
    'sku induk',
    'parent sku',
    'kode produk induk',
    'master sku',
    'parent_sku',
    'kode induk'
  ],
  sku_type: ['tipe sku', 'sku type', 'sku_type', 'tipe'],
  product_name: [
    'nama produk',
    'product name',
    'nama barang',
    'produk',
    'product_name',
    'nama item'
  ],
  variant_name: [
    'nama variasi',
    'varian',
    'variasi',
    'variation',
    'variation name',
    'variant_name',
    'variant'
  ],
  category: ['kategori', 'category'],
  packing_alias: [
    'alias',
    'alias packing',
    'nama singkat',
    'nama packing',
    'packing alias',
    'packing_alias',
    'singkatan'
  ],
  sell_price: ['harga jual', 'harga online', 'harga', 'price', 'selling price', 'sell_price'],
  offline_price: ['harga offline', 'offline price', 'offline_price', 'harga toko'],
  wholesale_price: ['harga grosir', 'grosir', 'wholesale price', 'wholesale_price'],
  cost_price: ['harga modal', 'hpp', 'modal', 'cost price', 'cost_price'],
  notes: ['catatan', 'notes', 'keterangan']
};

function cleanHeader(h) {
  return String(h ?? '')
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ');
}

/**
 * Automatically maps spreadsheet headers (including Shopee Indonesia/English exports)
 * to Master SKU internal fields.
 */
export function autoMapColumns(headers) {
  const mapping = {};
  const cleanedHeaders = headers.map((h) => ({ raw: h, clean: cleanHeader(h) }));

  for (const [field, candidates] of Object.entries(FIELD_PATTERNS)) {
    // Exact match first
    let found = cleanedHeaders.find((h) => candidates.includes(h.clean));
    // Partial match fallback
    if (!found) {
      found = cleanedHeaders.find((h) =>
        candidates.some((c) => h.clean === c || h.clean.includes(c))
      );
    }
    mapping[field] = found ? found.raw : '';
  }

  return mapping;
}

/**
 * Parses an uploaded .xlsx, .xls, or .csv buffer into raw rows and suggested column mapping.
 */
export function parseUploadedFile(buffer, originalName = 'upload.csv') {
  const workbook = XLSX.read(buffer, { type: 'buffer' });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    throw new Error('File tidak memiliki sheet/data yang bisa dibaca.');
  }

  const sheet = workbook.Sheets[firstSheetName];
  const rawRows = XLSX.utils.sheet_to_json(sheet, { defval: '', raw: false });

  if (!rawRows || rawRows.length === 0) {
    return {
      fileName: originalName,
      headers: [],
      rawRows: [],
      suggestedMapping: autoMapColumns([]),
      totalRows: 0
    };
  }

  const headerSet = new Set();
  for (const row of rawRows) {
    for (const key of Object.keys(row)) {
      if (key && !key.startsWith('__EMPTY')) {
        headerSet.add(key);
      }
    }
  }
  const headers = [...headerSet];
  const suggestedMapping = autoMapColumns(headers);

  return {
    fileName: originalName,
    headers,
    rawRows,
    suggestedMapping,
    totalRows: rawRows.length
  };
}

/**
 * Parses Rupiah / localized number strings like "Rp 45.000", "45,000", "45000.00" into integer.
 */
export function parsePriceNumber(val) {
  if (val === undefined || val === null || val === '') return null;
  if (typeof val === 'number') {
    return Number.isFinite(val) ? Math.round(val) : null;
  }

  let s = String(val).trim();
  if (!s) return null;

  // Strip currency prefix & spaces
  s = s.replace(/rp\.?/gi, '').replace(/\s+/g, '');

  // Handle formats like "45.000,00" or "45,000.00" or "45.000"
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) {
    s = s.replace(/\./g, '').replace(',', '.');
  } else if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) {
    s = s.replace(/,/g, '');
  } else if (/^\d+,\d{1,2}$/.test(s)) {
    s = s.replace(',', '.');
  } else {
    s = s.replace(/[^\d.-]/g, '');
  }

  const num = Number(s);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num);
}

/**
 * Builds an import preview with per-row validation and duplicate detection.
 */
export function buildImportPreview(rawRows, mapping, existingSkuSet = new Set()) {
  const seenInFile = new Set();
  const rows = [];
  const summary = {
    total: rawRows.length,
    valid: 0,
    duplicate_db: 0,
    duplicate_file: 0,
    error: 0
  };

  for (let i = 0; i < rawRows.length; i++) {
    const raw = rawRows[i] || {};
    const getVal = (field) => {
      const col = mapping?.[field];
      return col ? String(raw[col] ?? '').trim() : '';
    };

    const sku = normalizeSku(getVal('sku'));
    let parentSku = normalizeSku(getVal('parent_sku'));
    const productName = getVal('product_name');
    const variantName = getVal('variant_name');
    const category = getVal('category');
    const packingAlias = getVal('packing_alias');
    const sellPrice = parsePriceNumber(getVal('sell_price'));
    const offlinePrice = parsePriceNumber(getVal('offline_price'));
    const wholesalePrice = parsePriceNumber(getVal('wholesale_price'));
    const costPrice = parsePriceNumber(getVal('cost_price'));
    const notes = getVal('notes');
    const explicitType = getVal('sku_type').toLowerCase();

    if (parentSku === sku && !variantName) {
      parentSku = '';
    }

    const isShopeeMetaRow =
      sku === 'SKU INDUK' ||
      productName.toLowerCase() === 'nama produk' ||
      (/^[0-9A-F]{24,}$/.test(sku) && (productName === '0' || !productName));

    const skuType = ['induk', 'varian', 'tunggal'].includes(explicitType)
      ? explicitType
      : parentSku || variantName
        ? 'varian'
        : 'tunggal';

    let status = 'valid';
    let reason = '';

    if (isShopeeMetaRow) {
      status = 'error';
      reason = 'Baris header/metadata Shopee';
      summary.error++;
    } else if (!sku) {
      status = 'error';
      reason = 'Nomor SKU kosong';
      summary.error++;
    } else if (!productName) {
      status = 'error';
      reason = 'Nama Produk kosong';
      summary.error++;
    } else if (seenInFile.has(sku)) {
      status = 'duplicate_file';
      reason = 'Duplikat di dalam file import';
      summary.duplicate_file++;
    } else if (existingSkuSet.has(sku)) {
      status = 'duplicate_db';
      reason = 'SKU sudah ada di database';
      summary.duplicate_db++;
    } else {
      summary.valid++;
    }

    if (sku) {
      seenInFile.add(sku);
    }

    rows.push({
      rowNumber: i + 1,
      sku,
      parent_sku: parentSku,
      sku_type: skuType,
      product_name: productName,
      variant_name: variantName,
      category,
      packing_alias: packingAlias,
      sell_price: sellPrice,
      offline_price: offlinePrice,
      wholesale_price: wholesalePrice,
      cost_price: costPrice,
      notes,
      status,
      reason
    });
  }

  return { summary, rows };
}

function escapeCsvCell(value) {
  const s = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/**
 * Generates a UTF-8 BOM CSV export friendly for Excel.
 */
export function generateCsvExport(items) {
  const headers = [
    'SKU',
    'SKU Induk',
    'Tipe SKU',
    'Nama Produk',
    'Varian',
    'Kategori',
    'Alias Packing',
    'Harga Jual (Online)',
    'Harga Offline',
    'Harga Grosir',
    'Harga Modal (Avg)',
    'Stok',
    'Harga Beli Terakhir',
    'Supplier Terakhir',
    'Catatan',
    'Aktif',
    'Status Sync Notion'
  ];

  const lines = [headers.map(escapeCsvCell).join(',')];

  for (const item of items) {
    lines.push(
      [
        item.sku,
        item.parent_sku,
        item.sku_type,
        item.product_name,
        item.variant_name,
        item.category,
        item.packing_alias,
        item.sell_price ?? '',
        item.offline_price ?? '',
        item.wholesale_price ?? '',
        item.cost_price ?? '',
        item.stock_qty ?? 0,
        item.last_buy_price ?? '',
        item.last_supplier ?? '',
        item.notes,
        item.is_active ? 'Aktif' : 'Nonaktif',
        item.sync_status
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }

  return '\uFEFF' + lines.join('\r\n');
}

/**
 * Generates an empty CSV template with standard columns for Shopee / Master SKU import.
 */
export function generateTemplateCsv() {
  const headers = [
    'Kode Variasi',
    'SKU Induk',
    'Tipe SKU',
    'Nama Produk',
    'Nama Variasi',
    'Kategori',
    'Alias Packing',
    'Harga Jual',
    'Harga Offline',
    'Harga Grosir',
    'Harga Modal',
    'Catatan'
  ];
  return '\uFEFF' + headers.map(escapeCsvCell).join(',') + '\r\n';
}

/**
 * Generates a clean multi-column .xlsx Excel file with native dropdown validation on "Tipe SKU".
 */
export async function generateXlsxExport(items) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Master SKU', {
    views: [{ state: 'frozen', ySplit: 1 }]
  });

  ws.columns = [
    { header: 'SKU', key: 'sku', width: 18 },
    { header: 'SKU Induk', key: 'parent_sku', width: 16 },
    { header: 'Tipe SKU', key: 'sku_type', width: 12 },
    { header: 'Nama Produk', key: 'product_name', width: 44 },
    { header: 'Varian', key: 'variant_name', width: 18 },
    { header: 'Kategori', key: 'category', width: 18 },
    { header: 'Alias Packing', key: 'packing_alias', width: 22 },
    { header: 'Stok', key: 'stock_qty', width: 9 },
    { header: 'Harga Jual (Online)', key: 'sell_price', width: 18 },
    { header: 'Harga Offline', key: 'offline_price', width: 15 },
    { header: 'Harga Grosir', key: 'wholesale_price', width: 15 },
    { header: 'Harga Modal (Avg)', key: 'cost_price', width: 18 },
    { header: 'Harga Beli Terakhir', key: 'last_buy_price', width: 18 },
    { header: 'Supplier Terakhir', key: 'last_supplier', width: 24 },
    { header: 'Catatan', key: 'notes', width: 26 },
    { header: 'Aktif', key: 'is_active', width: 10 }
  ];

  ws.getRow(1).font = { bold: true };

  for (const item of items) {
    ws.addRow({
      sku: item.sku,
      parent_sku: item.parent_sku || '',
      sku_type: item.sku_type || 'tunggal',
      product_name: item.product_name || '',
      variant_name: item.variant_name || '',
      category: item.category || '',
      packing_alias: item.packing_alias || '',
      stock_qty: item.stock_qty ?? 0,
      sell_price: item.sell_price ?? '',
      offline_price: item.offline_price ?? '',
      wholesale_price: item.wholesale_price ?? '',
      cost_price: item.cost_price ?? '',
      last_buy_price: item.last_buy_price ?? '',
      last_supplier: item.last_supplier || '',
      notes: item.notes || '',
      is_active: item.is_active ? 'Aktif' : 'Nonaktif'
    });
  }

  const maxRow = Math.max(items.length + 500, 1000);
  ws.dataValidations.add(`C2:C${maxRow}`, {
    type: 'list',
    allowBlank: true,
    formulae: ['"tunggal,induk,varian"'],
    showErrorMessage: true,
    errorTitle: 'Tipe SKU Tidak Valid',
    error: 'Pilih salah satu: tunggal, induk, atau varian.'
  });

  return Buffer.from(await wb.xlsx.writeBuffer());
}

/**
 * Generates an empty .xlsx Bulk Update template with a native dropdown on "Tipe SKU" and a Guide sheet.
 */
export async function generateTemplateXlsx() {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Template Bulk Update', {
    views: [{ state: 'frozen', ySplit: 1 }]
  });

  ws.columns = [
    { header: 'Kode Variasi', key: 'sku', width: 18 },
    { header: 'SKU Induk', key: 'parent_sku', width: 16 },
    { header: 'Tipe SKU', key: 'sku_type', width: 12 },
    { header: 'Nama Produk', key: 'product_name', width: 40 },
    { header: 'Nama Variasi', key: 'variant_name', width: 18 },
    { header: 'Kategori', key: 'category', width: 18 },
    { header: 'Alias Packing', key: 'packing_alias', width: 22 },
    { header: 'Harga Jual', key: 'sell_price', width: 14 },
    { header: 'Harga Offline', key: 'offline_price', width: 14 },
    { header: 'Harga Grosir', key: 'wholesale_price', width: 14 },
    { header: 'Harga Modal', key: 'cost_price', width: 14 },
    { header: 'Catatan', key: 'notes', width: 24 }
  ];
  ws.getRow(1).font = { bold: true };

  ws.dataValidations.add('C2:C1000', {
    type: 'list',
    allowBlank: true,
    formulae: ['"tunggal,induk,varian"'],
    showErrorMessage: true,
    errorTitle: 'Tipe SKU Tidak Valid',
    error: 'Pilih salah satu: tunggal, induk, atau varian.'
  });

  const guideWs = wb.addWorksheet('Panduan Kolom', {
    views: [{ state: 'frozen', ySplit: 1 }]
  });
  guideWs.columns = [
    { header: 'Kolom', key: 'Kolom', width: 18 },
    { header: 'Wajib', key: 'Wajib', width: 8 },
    { header: 'Keterangan', key: 'Keterangan', width: 82 }
  ];
  guideWs.getRow(1).font = { bold: true };

  const guideRows = [
    { Kolom: 'Kode Variasi', Wajib: 'Ya', Keterangan: 'Nomor SKU unik (contoh: LKG-001 atau LKG-011-SKR)' },
    { Kolom: 'SKU Induk', Wajib: 'Tidak', Keterangan: 'Kode SKU induk jika produk bervarian (contoh: LKG-011)' },
    { Kolom: 'Tipe SKU', Wajib: 'Tidak', Keterangan: 'Pilih dari dropdown: "tunggal" (tanpa varian), "induk" (kepala varian), atau "varian" (anak varian). BUKAN nama warna/ukuran.' },
    { Kolom: 'Nama Produk', Wajib: 'Ya', Keterangan: 'Nama lengkap produk' },
    { Kolom: 'Nama Variasi', Wajib: 'Tidak', Keterangan: 'Nama varian fisik produk (contoh: Hitam - XL, 25x25 cm, 5 Meter)' },
    { Kolom: 'Kategori', Wajib: 'Tidak', Keterangan: 'Kategori produk (contoh: Rumah Tangga, Dapur, Aksesoris HP)' },
    { Kolom: 'Alias Packing', Wajib: 'Tidak', Keterangan: 'Nama singkat gudang untuk tim packing (contoh: LAP MICRO 25x25)' },
    { Kolom: 'Harga Jual', Wajib: 'Tidak', Keterangan: 'Harga jual online Shopee/TikTok (angka saja, contoh: 15000)' },
    { Kolom: 'Harga Offline', Wajib: 'Tidak', Keterangan: 'Harga jual toko offline (angka saja)' },
    { Kolom: 'Harga Grosir', Wajib: 'Tidak', Keterangan: 'Harga grosir offline (angka saja)' },
    { Kolom: 'Harga Modal', Wajib: 'Tidak', Keterangan: 'HPP modal rata-rata (angka saja)' },
    { Kolom: 'Catatan', Wajib: 'Tidak', Keterangan: 'Catatan tambahan (opsional)' }
  ];
  for (const r of guideRows) {
    guideWs.addRow(r);
  }

  return Buffer.from(await wb.xlsx.writeBuffer());
}
