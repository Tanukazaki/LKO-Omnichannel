import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const VALID_SKU_TYPES = new Set(['induk', 'varian', 'tunggal']);
const VALID_SYNC_STATUSES = new Set(['pending', 'synced', 'error']);
const SORT_COLUMNS = new Set([
  'id',
  'sku',
  'parent_sku',
  'sku_type',
  'product_name',
  'variant_name',
  'category',
  'packing_alias',
  'sell_price',
  'offline_price',
  'wholesale_price',
  'cost_price',
  'stock_qty',
  'last_buy_price',
  'last_supplier',
  'last_restock_at',
  'sync_status',
  'created_at',
  'updated_at'
]);

let db = null;
let currentDataDir = null;

/**
 * Normalizes a SKU code for case-insensitive uniqueness checks and lookups.
 */
export function normalizeSku(sku) {
  return String(sku ?? '').trim().toUpperCase();
}

export function getDataDir() {
  if (currentDataDir) return currentDataDir;
  return process.env.DATA_DIR || path.join(ROOT_DIR, 'data');
}

function getDb() {
  if (!db) {
    initDb();
  }
  return db;
}

export function closeDb() {
  if (db) {
    try {
      db.close();
    } catch {
      // ignore close errors
    }
    db = null;
  }
}

function parseNullableInt(val) {
  if (val === undefined || val === null || val === '') return null;
  const num = Number(val);
  if (!Number.isFinite(num)) return null;
  return Math.round(num);
}

function parseBoolInt(val, defaultVal = 1) {
  if (val === undefined || val === null || val === '') return defaultVal;
  if (typeof val === 'boolean') return val ? 1 : 0;
  if (typeof val === 'number') return val ? 1 : 0;
  const s = String(val).trim().toLowerCase();
  if (['0', 'false', 'no', 'tidak', 'nonaktif'].includes(s)) return 0;
  if (['1', 'true', 'yes', 'ya', 'aktif'].includes(s)) return 1;
  return defaultVal;
}

function sanitizeSkuType(val, fallback = 'tunggal') {
  const s = String(val ?? '').trim().toLowerCase();
  return VALID_SKU_TYPES.has(s) ? s : fallback;
}

function sanitizeSyncStatus(val, fallback = 'pending') {
  const s = String(val ?? '').trim().toLowerCase();
  return VALID_SYNC_STATUSES.has(s) ? s : fallback;
}

function mapRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    sku: row.sku,
    sku_normalized: row.sku_normalized,
    parent_sku: row.parent_sku || '',
    sku_type: row.sku_type,
    product_name: row.product_name,
    variant_name: row.variant_name || '',
    category: row.category || '',
    packing_alias: row.packing_alias || '',
    sell_price: row.sell_price === null || row.sell_price === undefined ? null : Number(row.sell_price),
    offline_price: row.offline_price === null || row.offline_price === undefined ? null : Number(row.offline_price),
    wholesale_price: row.wholesale_price === null || row.wholesale_price === undefined ? null : Number(row.wholesale_price),
    cost_price: row.cost_price === null || row.cost_price === undefined ? null : Number(row.cost_price),
    stock_qty: Number(row.stock_qty || 0),
    min_stock: Number(row.min_stock ?? 5),
    last_buy_price: row.last_buy_price === null || row.last_buy_price === undefined ? null : Number(row.last_buy_price),
    last_supplier: row.last_supplier || '',
    last_restock_at: row.last_restock_at || '',
    notes: row.notes || '',
    is_active: Boolean(row.is_active),
    image_url: row.image_url || '',
    shopee_item_id: row.shopee_item_id || '',
    shopee_model_id: row.shopee_model_id || '',
    shopee_synced_at: row.shopee_synced_at || '',
    notion_page_id: row.notion_page_id || '',
    notion_synced_at: row.notion_synced_at || '',
    sync_status: row.sync_status,
    sync_error: row.sync_error || '',
    created_at: row.created_at,
    updated_at: row.updated_at
  };
}

/**
 * Initializes the SQLite database, creates tables/indexes, and ensures master-sku.json exists.
 */
export function initDb(dataDir) {
  const targetDir = dataDir || process.env.DATA_DIR || path.join(ROOT_DIR, 'data');
  fs.mkdirSync(targetDir, { recursive: true });

  if (db) {
    try {
      db.close();
    } catch {
      // ignore close errors during re-init
    }
    db = null;
  }

  currentDataDir = targetDir;
  const dbPath = path.join(targetDir, 'master-sku.db');
  db = new DatabaseSync(dbPath);

  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS skus (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sku TEXT NOT NULL,
      sku_normalized TEXT NOT NULL UNIQUE,
      parent_sku TEXT DEFAULT '',
      sku_type TEXT NOT NULL DEFAULT 'tunggal' CHECK(sku_type IN ('induk', 'varian', 'tunggal')),
      product_name TEXT NOT NULL,
      variant_name TEXT DEFAULT '',
      category TEXT DEFAULT '',
      packing_alias TEXT DEFAULT '',
      sell_price INTEGER DEFAULT NULL,
      cost_price INTEGER DEFAULT NULL,
      notes TEXT DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      notion_page_id TEXT DEFAULT '',
      notion_synced_at TEXT DEFAULT '',
      sync_status TEXT NOT NULL DEFAULT 'pending' CHECK(sync_status IN ('pending', 'synced', 'error')),
      sync_error TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_skus_parent_sku ON skus(parent_sku);
    CREATE INDEX IF NOT EXISTS idx_skus_category ON skus(category);
    CREATE INDEX IF NOT EXISTS idx_skus_product_name ON skus(product_name);

    CREATE TABLE IF NOT EXISTS restock_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sku_id INTEGER NOT NULL,
      sku TEXT NOT NULL,
      product_name TEXT NOT NULL,
      qty_in INTEGER NOT NULL,
      unit_price INTEGER NOT NULL,
      total_cost INTEGER NOT NULL,
      supplier_name TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      prev_stock INTEGER NOT NULL DEFAULT 0,
      prev_avg_cost INTEGER DEFAULT NULL,
      new_stock INTEGER NOT NULL DEFAULT 0,
      new_avg_cost INTEGER NOT NULL,
      restock_date TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_restock_sku_id ON restock_logs(sku_id);
    CREATE INDEX IF NOT EXISTS idx_restock_date ON restock_logs(restock_date);

    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS sales_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_no TEXT NOT NULL UNIQUE,
      sale_date TEXT NOT NULL,
      channel TEXT NOT NULL DEFAULT 'offline',
      buyer_name TEXT DEFAULT '',
      buyer_phone TEXT DEFAULT '',
      buyer_address TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      subtotal INTEGER NOT NULL DEFAULT 0,
      discount INTEGER NOT NULL DEFAULT 0,
      shipping INTEGER NOT NULL DEFAULT 0,
      grand_total INTEGER NOT NULL DEFAULT 0,
      total_qty INTEGER NOT NULL DEFAULT 0,
      total_cost INTEGER NOT NULL DEFAULT 0,
      estimated_profit INTEGER NOT NULL DEFAULT 0,
      source_app TEXT NOT NULL DEFAULT 'invoice-a6-thermal',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sales_orders_date ON sales_orders(sale_date);
    CREATE INDEX IF NOT EXISTS idx_sales_orders_channel ON sales_orders(channel);

    CREATE TABLE IF NOT EXISTS sales_order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sale_order_id INTEGER NOT NULL,
      sku_id INTEGER DEFAULT NULL,
      sku TEXT DEFAULT '',
      sku_normalized TEXT DEFAULT '',
      product_name TEXT NOT NULL,
      qty INTEGER NOT NULL,
      unit_price INTEGER NOT NULL,
      line_total INTEGER NOT NULL,
      cost_price INTEGER DEFAULT NULL,
      prev_stock INTEGER DEFAULT NULL,
      new_stock INTEGER DEFAULT NULL,
      FOREIGN KEY (sale_order_id) REFERENCES sales_orders(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_sales_items_order_id ON sales_order_items(sale_order_id);
    CREATE INDEX IF NOT EXISTS idx_sales_items_sku_norm ON sales_order_items(sku_normalized);

    CREATE TABLE IF NOT EXISTS shopee_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_sn TEXT NOT NULL UNIQUE,
      order_status TEXT NOT NULL DEFAULT '',
      buyer_username TEXT DEFAULT '',
      total_amount INTEGER DEFAULT 0,
      shipping_carrier TEXT DEFAULT '',
      tracking_number TEXT DEFAULT '',
      create_time INTEGER DEFAULT 0,
      update_time INTEGER DEFAULT 0,
      items_json TEXT DEFAULT '[]',
      stock_deducted INTEGER NOT NULL DEFAULT 0,
      synced_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_shopee_orders_status ON shopee_orders(order_status);
    CREATE INDEX IF NOT EXISTS idx_shopee_orders_create ON shopee_orders(create_time);

    CREATE TABLE IF NOT EXISTS stock_opname_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sku_id INTEGER NOT NULL,
      sku TEXT NOT NULL,
      product_name TEXT NOT NULL,
      system_stock INTEGER NOT NULL,
      physical_stock INTEGER NOT NULL,
      diff_qty INTEGER NOT NULL,
      notes TEXT DEFAULT '',
      opname_date TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (sku_id) REFERENCES skus(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_opname_date ON stock_opname_logs(opname_date);
    CREATE INDEX IF NOT EXISTS idx_opname_sku_id ON stock_opname_logs(sku_id);
  `);

  // Safe schema migrations for existing SQLite databases
  const existingCols = new Set(
    db.prepare('PRAGMA table_info(skus)').all().map((c) => c.name)
  );
  if (!existingCols.has('stock_qty')) {
    db.exec('ALTER TABLE skus ADD COLUMN stock_qty INTEGER NOT NULL DEFAULT 0');
  }
  if (!existingCols.has('last_buy_price')) {
    db.exec('ALTER TABLE skus ADD COLUMN last_buy_price INTEGER DEFAULT NULL');
  }
  if (!existingCols.has('last_supplier')) {
    db.exec("ALTER TABLE skus ADD COLUMN last_supplier TEXT DEFAULT ''");
  }
  if (!existingCols.has('last_restock_at')) {
    db.exec("ALTER TABLE skus ADD COLUMN last_restock_at TEXT DEFAULT ''");
  }
  if (!existingCols.has('offline_price')) {
    db.exec('ALTER TABLE skus ADD COLUMN offline_price INTEGER DEFAULT NULL');
  }
  if (!existingCols.has('wholesale_price')) {
    db.exec('ALTER TABLE skus ADD COLUMN wholesale_price INTEGER DEFAULT NULL');
  }
  if (!existingCols.has('image_url')) {
    db.exec("ALTER TABLE skus ADD COLUMN image_url TEXT DEFAULT ''");
  }
  if (!existingCols.has('shopee_item_id')) {
    db.exec("ALTER TABLE skus ADD COLUMN shopee_item_id TEXT DEFAULT ''");
  }
  if (!existingCols.has('shopee_model_id')) {
    db.exec("ALTER TABLE skus ADD COLUMN shopee_model_id TEXT DEFAULT ''");
  }
  if (!existingCols.has('shopee_synced_at')) {
    db.exec("ALTER TABLE skus ADD COLUMN shopee_synced_at TEXT DEFAULT ''");
  }
  if (!existingCols.has('min_stock')) {
    db.exec('ALTER TABLE skus ADD COLUMN min_stock INTEGER NOT NULL DEFAULT 5');
  }

  const jsonPath = path.join(targetDir, 'master-sku.json');
  if (!fs.existsSync(jsonPath)) {
    syncJsonMirror();
  }

  return db;
}

/**
 * Lists SKUs with optional search, filters, and sorting.
 */
export function listSkus({
  q = '',
  prefix = '',
  category = '',
  sku_type = '',
  sync_status = '',
  status = '',
  stock_filter = '',
  active_only = false,
  sort = 'updated_at',
  order = 'desc'
} = {}) {
  const conn = getDb();
  const conditions = [];
  const params = [];

  if (q && String(q).trim()) {
    const term = `%${String(q).trim()}%`;
    conditions.push(`(
      sku LIKE ? COLLATE NOCASE OR
      parent_sku LIKE ? COLLATE NOCASE OR
      product_name LIKE ? COLLATE NOCASE OR
      variant_name LIKE ? COLLATE NOCASE OR
      packing_alias LIKE ? COLLATE NOCASE OR
      category LIKE ? COLLATE NOCASE OR
      notes LIKE ? COLLATE NOCASE
    )`);
    params.push(term, term, term, term, term, term, term);
  }

  if (prefix && String(prefix).trim()) {
    conditions.push('sku_normalized LIKE ?');
    params.push(`${normalizeSku(prefix)}-%`);
  }

  if (category && String(category).trim()) {
    conditions.push('category = ?');
    params.push(String(category).trim());
  }

  if (sku_type && VALID_SKU_TYPES.has(String(sku_type).trim().toLowerCase())) {
    conditions.push('sku_type = ?');
    params.push(String(sku_type).trim().toLowerCase());
  }

  if (sync_status && VALID_SYNC_STATUSES.has(String(sync_status).trim().toLowerCase())) {
    conditions.push('sync_status = ?');
    params.push(String(sync_status).trim().toLowerCase());
  }

  if (status === 'active' || active_only === true || active_only === 'true' || active_only === '1') {
    conditions.push('is_active = 1');
  } else if (status === 'archived') {
    conditions.push('is_active = 0');
  }

  if (stock_filter === 'low') {
    conditions.push('stock_qty > 0 AND stock_qty <= min_stock');
  } else if (stock_filter === 'out') {
    conditions.push('stock_qty <= 0');
  } else if (stock_filter === 'alert') {
    conditions.push('stock_qty <= min_stock');
  }

  const sortCol = SORT_COLUMNS.has(sort) ? sort : 'updated_at';
  const sortOrder = String(order).toLowerCase() === 'asc' ? 'ASC' : 'DESC';

  let sql = 'SELECT * FROM skus';
  if (conditions.length > 0) {
    sql += ' WHERE ' + conditions.join(' AND ');
  }
  sql += ` ORDER BY ${sortCol} ${sortOrder}, id DESC`;

  const rows = conn.prepare(sql).all(...params);
  const recentMap = getRecentRestocksMap(conn, 5);
  const mapped = rows.map((row) => ({
    ...mapRow(row),
    recent_restocks: recentMap.get(row.id) || []
  }));

  if (sortCol === 'sku') {
    const dir = sortOrder === 'ASC' ? 1 : -1;
    mapped.sort((a, b) => dir * a.sku.localeCompare(b.sku, 'id', { numeric: true, sensitivity: 'base' }));
  } else if (sortCol === 'product_name') {
    const dir = sortOrder === 'ASC' ? 1 : -1;
    mapped.sort((a, b) => dir * a.product_name.localeCompare(b.product_name, 'id', { sensitivity: 'base' }));
  }

  return mapped;
}

function getRecentRestocksMap(conn, limitPerSku = 5) {
  const rows = conn
    .prepare(
      'SELECT id, sku_id, restock_date, supplier_name, unit_price, qty_in FROM restock_logs ORDER BY restock_date DESC, id DESC'
    )
    .all();

  const map = new Map();
  for (const r of rows) {
    let list = map.get(r.sku_id);
    if (!list) {
      list = [];
      map.set(r.sku_id, list);
    }
    if (list.length < limitPerSku) {
      list.push({
        id: r.id,
        restock_date: r.restock_date,
        supplier_name: r.supplier_name || '',
        unit_price: Number(r.unit_price),
        qty_in: Number(r.qty_in)
      });
    }
  }
  return map;
}

/**
 * Returns aggregate statistics for dashboard cards and filters.
 */
export function getStats({ status = '' } = {}) {
  const conn = getDb();
  const totals = conn.prepare(`
    SELECT
      COUNT(*) AS total,
      SUM(CASE WHEN sku_type = 'induk' THEN 1 ELSE 0 END) AS induk,
      SUM(CASE WHEN sku_type = 'varian' THEN 1 ELSE 0 END) AS varian,
      SUM(CASE WHEN sku_type = 'tunggal' THEN 1 ELSE 0 END) AS tunggal,
      SUM(CASE WHEN sync_status = 'pending' THEN 1 ELSE 0 END) AS pending,
      SUM(CASE WHEN sync_status = 'synced' THEN 1 ELSE 0 END) AS synced,
      SUM(CASE WHEN sync_status = 'error' THEN 1 ELSE 0 END) AS error,
      SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END) AS active
    FROM skus
  `).get();

  const statusClause =
    status === 'active'
      ? 'is_active = 1'
      : status === 'archived'
        ? 'is_active = 0'
        : '';

  const catSql = statusClause
    ? `SELECT DISTINCT category FROM skus WHERE ${statusClause} AND category IS NOT NULL AND TRIM(category) != '' ORDER BY category ASC`
    : `SELECT DISTINCT category FROM skus WHERE category IS NOT NULL AND TRIM(category) != '' ORDER BY category ASC`;

  const categories = conn.prepare(catSql).all().map((r) => r.category);

  const skuSql = statusClause
    ? `SELECT sku_normalized FROM skus WHERE ${statusClause}`
    : 'SELECT sku_normalized FROM skus';
  const skuRows = conn.prepare(skuSql).all();
  const prefixMap = new Map();
  for (const row of skuRows) {
    const m = String(row.sku_normalized || '').match(/^([A-Z0-9]+)-/);
    if (m) {
      prefixMap.set(m[1], (prefixMap.get(m[1]) || 0) + 1);
    }
  }
  const prefixes = [...prefixMap.entries()]
    .map(([prefix, count]) => ({ prefix, count }))
    .sort((a, b) => b.count - a.count || a.prefix.localeCompare(b.prefix));

  const totalCount = Number(totals?.total || 0);
  const activeCount = Number(totals?.active || 0);

  const stockAlerts = conn.prepare(`
    SELECT
      SUM(CASE WHEN is_active = 1 AND stock_qty > 0 AND stock_qty <= min_stock THEN 1 ELSE 0 END) AS low_stock_count,
      SUM(CASE WHEN is_active = 1 AND stock_qty <= 0 THEN 1 ELSE 0 END) AS out_of_stock_count
    FROM skus
  `).get();

  const pendingOrdersRow = conn.prepare(`
    SELECT COUNT(*) AS cnt
    FROM shopee_orders
    WHERE order_status IN ('UNPAID', 'READY_TO_SHIP', 'PROCESSED', 'RETRY_SHIP')
  `).get();

  const d = new Date();
  const todayLocalIso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const todaySalesRow = conn.prepare(`
    SELECT
      COUNT(*) AS cnt,
      COALESCE(SUM(grand_total), 0) AS total_sales,
      COALESCE(SUM(estimated_profit), 0) AS total_profit
    FROM sales_orders
    WHERE sale_date = ?
  `).get(todayLocalIso);

  const startOfDaySec = Math.floor(new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0).getTime() / 1000);
  const endOfDaySec = startOfDaySec + 86399;
  const todayShopeeRows = conn.prepare(`
    SELECT total_amount, items_json
    FROM shopee_orders
    WHERE create_time >= ? AND create_time <= ?
      AND order_status NOT IN ('CANCELLED', 'IN_CANCEL', 'UNPAID')
  `).all(startOfDaySec, endOfDaySec);

  let todayShopeeTotal = 0;
  let todayShopeeProfit = 0;
  if (todayShopeeRows.length > 0) {
    const costMap = new Map(
      conn.prepare('SELECT sku_normalized, cost_price FROM skus').all().map((r) => [r.sku_normalized, Number(r.cost_price || 0)])
    );
    for (const sp of todayShopeeRows) {
      const amt = Number(sp.total_amount || 0);
      todayShopeeTotal += amt;
      let orderCost = 0;
      try {
        const items = JSON.parse(sp.items_json || '[]');
        for (const it of items) {
          const skuNorm = normalizeSku(it.sku || it.model_sku || it.item_sku);
          const unitCost = costMap.get(skuNorm) || 0;
          orderCost += unitCost * Number(it.qty || 0);
        }
      } catch {
        // ignore invalid json
      }
      todayShopeeProfit += amt - orderCost;
    }
  }

  return {
    total: totalCount,
    by_type: {
      induk: Number(totals?.induk || 0),
      varian: Number(totals?.varian || 0),
      tunggal: Number(totals?.tunggal || 0)
    },
    by_sync: {
      pending: Number(totals?.pending || 0),
      synced: Number(totals?.synced || 0),
      error: Number(totals?.error || 0)
    },
    active: activeCount,
    archived: totalCount - activeCount,
    low_stock_count: Number(stockAlerts?.low_stock_count || 0),
    out_of_stock_count: Number(stockAlerts?.out_of_stock_count || 0),
    pending_orders_count: Number(pendingOrdersRow?.cnt || 0),
    today_sales_count: Number(todaySalesRow?.cnt || 0) + todayShopeeRows.length,
    today_sales_total: Number(todaySalesRow?.total_sales || 0) + todayShopeeTotal,
    today_profit_total: Number(todaySalesRow?.total_profit || 0) + todayShopeeProfit,
    categories,
    prefixes
  };
}

export function getSkuById(id) {
  const conn = getDb();
  const numId = Number(id);
  if (!Number.isInteger(numId) || numId <= 0) return null;
  const row = conn.prepare('SELECT * FROM skus WHERE id = ?').get(numId);
  if (!row) return null;
  const recent = conn
    .prepare(
      'SELECT id, restock_date, supplier_name, unit_price, qty_in FROM restock_logs WHERE sku_id = ? ORDER BY restock_date DESC, id DESC LIMIT 5'
    )
    .all(numId)
    .map((r) => ({
      id: r.id,
      restock_date: r.restock_date,
      supplier_name: r.supplier_name || '',
      unit_price: Number(r.unit_price),
      qty_in: Number(r.qty_in)
    }));
  return {
    ...mapRow(row),
    recent_restocks: recent
  };
}

export function getSkuByCode(sku) {
  const conn = getDb();
  const norm = normalizeSku(sku);
  if (!norm) return null;
  const row = conn.prepare('SELECT * FROM skus WHERE sku_normalized = ?').get(norm);
  return mapRow(row);
}

export function checkDuplicate(sku, excludeId = null) {
  const conn = getDb();
  const norm = normalizeSku(sku);
  if (!norm) return { exists: false, existing: null };

  let row;
  if (excludeId !== null && excludeId !== undefined && excludeId !== '') {
    row = conn
      .prepare('SELECT * FROM skus WHERE sku_normalized = ? AND id != ?')
      .get(norm, Number(excludeId));
  } else {
    row = conn.prepare('SELECT * FROM skus WHERE sku_normalized = ?').get(norm);
  }

  return {
    exists: Boolean(row),
    existing: mapRow(row)
  };
}

/**
 * Suggests the next sequential SKU code for a given prefix (e.g., LKG -> LKG-001).
 */
export function suggestNextCode(prefix = 'LKG') {
  const conn = getDb();
  const cleanPrefix = String(prefix || 'LKG')
    .trim()
    .toUpperCase()
    .replace(/-+$/, '') || 'LKG';

  const likePattern = `${cleanPrefix}-%`;
  const rows = conn
    .prepare('SELECT sku_normalized FROM skus WHERE sku_normalized LIKE ?')
    .all(likePattern);

  let maxNum = 0;
  let padLen = 3;
  const regex = new RegExp(`^${cleanPrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-(\\d+)$`);

  for (const r of rows) {
    const match = regex.exec(r.sku_normalized);
    if (match) {
      const num = parseInt(match[1], 10);
      if (num > maxNum) maxNum = num;
      if (match[1].length > padLen) padLen = match[1].length;
    }
  }

  const nextNum = String(maxNum + 1).padStart(padLen, '0');
  return `${cleanPrefix}-${nextNum}`;
}

/**
 * Creates a new SKU record and refreshes the JSON mirror.
 */
export function createSku(payload) {
  const conn = getDb();
  const rawSku = String(payload?.sku ?? '').trim();
  const productName = String(payload?.product_name ?? '').trim();

  if (!rawSku) {
    const err = new Error('Nomor SKU wajib diisi.');
    err.code = 'VALIDATION_ERROR';
    err.status = 400;
    throw err;
  }
  if (!productName) {
    const err = new Error('Nama Produk wajib diisi.');
    err.code = 'VALIDATION_ERROR';
    err.status = 400;
    throw err;
  }

  const skuNorm = normalizeSku(rawSku);
  const dup = checkDuplicate(skuNorm);
  if (dup.exists) {
    const err = new Error(`SKU "${skuNorm}" sudah terdaftar (${dup.existing.product_name}).`);
    err.code = 'DUPLICATE_SKU';
    err.status = 409;
    err.existing = dup.existing;
    throw err;
  }

  const now = new Date().toISOString();
  const skuType = sanitizeSkuType(payload.sku_type, payload.parent_sku || payload.variant_name ? 'varian' : 'tunggal');
  const syncStatus = sanitizeSyncStatus(payload.sync_status, 'pending');

  const minStock = Math.max(0, parseNullableInt(payload.min_stock) ?? 5);

  const stmt = conn.prepare(`
    INSERT INTO skus (
      sku, sku_normalized, parent_sku, sku_type, product_name, variant_name,
      category, packing_alias, sell_price, offline_price, wholesale_price, cost_price, stock_qty, min_stock,
      last_buy_price, last_supplier, last_restock_at,
      notes, is_active, image_url, shopee_item_id, shopee_model_id, shopee_synced_at,
      notion_page_id, notion_synced_at, sync_status, sync_error, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const result = stmt.run(
    skuNorm,
    skuNorm,
    normalizeSku(payload.parent_sku),
    skuType,
    productName,
    String(payload.variant_name ?? '').trim(),
    String(payload.category ?? '').trim(),
    String(payload.packing_alias ?? '').trim(),
    parseNullableInt(payload.sell_price),
    parseNullableInt(payload.offline_price),
    parseNullableInt(payload.wholesale_price),
    parseNullableInt(payload.cost_price),
    Math.max(0, parseNullableInt(payload.stock_qty) ?? 0),
    minStock,
    parseNullableInt(payload.last_buy_price),
    String(payload.last_supplier ?? '').trim(),
    String(payload.last_restock_at ?? '').trim(),
    String(payload.notes ?? '').trim(),
    parseBoolInt(payload.is_active, 1),
    String(payload.image_url ?? '').trim(),
    String(payload.shopee_item_id ?? '').trim(),
    String(payload.shopee_model_id ?? '').trim(),
    String(payload.shopee_synced_at ?? '').trim(),
    String(payload.notion_page_id ?? '').trim(),
    String(payload.notion_synced_at ?? '').trim(),
    syncStatus,
    String(payload.sync_error ?? '').trim(),
    now,
    now
  );

  syncJsonMirror();
  return getSkuById(result.lastInsertRowid);
}

/**
 * Updates an existing SKU record by ID and refreshes the JSON mirror.
 */
export function updateSku(id, payload, { skipResetSync = false } = {}) {
  const conn = getDb();
  const existing = getSkuById(id);
  if (!existing) {
    const err = new Error('Data SKU tidak ditemukan.');
    err.code = 'NOT_FOUND';
    err.status = 404;
    throw err;
  }

  const nextSku = payload.sku !== undefined ? normalizeSku(payload.sku) : existing.sku;
  const nextProductName =
    payload.product_name !== undefined ? String(payload.product_name).trim() : existing.product_name;

  if (!nextSku) {
    const err = new Error('Nomor SKU wajib diisi.');
    err.code = 'VALIDATION_ERROR';
    err.status = 400;
    throw err;
  }
  if (!nextProductName) {
    const err = new Error('Nama Produk wajib diisi.');
    err.code = 'VALIDATION_ERROR';
    err.status = 400;
    throw err;
  }

  const dup = checkDuplicate(nextSku, existing.id);
  if (dup.exists) {
    const err = new Error(`SKU "${nextSku}" sudah digunakan oleh produk lain (${dup.existing.product_name}).`);
    err.code = 'DUPLICATE_SKU';
    err.status = 409;
    err.existing = dup.existing;
    throw err;
  }

  const now = new Date().toISOString();
  const nextParentSku =
    payload.parent_sku !== undefined ? normalizeSku(payload.parent_sku) : existing.parent_sku;
  const nextSkuType =
    payload.sku_type !== undefined ? sanitizeSkuType(payload.sku_type, existing.sku_type) : existing.sku_type;
  const nextVariant =
    payload.variant_name !== undefined ? String(payload.variant_name).trim() : existing.variant_name;
  const nextCategory =
    payload.category !== undefined ? String(payload.category).trim() : existing.category;
  const nextAlias =
    payload.packing_alias !== undefined ? String(payload.packing_alias).trim() : existing.packing_alias;
  const nextSell =
    payload.sell_price !== undefined ? parseNullableInt(payload.sell_price) : existing.sell_price;
  const nextOffline =
    payload.offline_price !== undefined ? parseNullableInt(payload.offline_price) : existing.offline_price;
  const nextWholesale =
    payload.wholesale_price !== undefined ? parseNullableInt(payload.wholesale_price) : existing.wholesale_price;
  const nextCost =
    payload.cost_price !== undefined ? parseNullableInt(payload.cost_price) : existing.cost_price;
  const nextStock =
    payload.stock_qty !== undefined
      ? Math.max(0, parseNullableInt(payload.stock_qty) ?? 0)
      : existing.stock_qty;
  const nextMinStock =
    payload.min_stock !== undefined
      ? Math.max(0, parseNullableInt(payload.min_stock) ?? 5)
      : existing.min_stock;
  const nextLastBuyPrice =
    payload.last_buy_price !== undefined ? parseNullableInt(payload.last_buy_price) : existing.last_buy_price;
  const nextLastSupplier =
    payload.last_supplier !== undefined ? String(payload.last_supplier).trim() : existing.last_supplier;
  const nextLastRestockAt =
    payload.last_restock_at !== undefined ? String(payload.last_restock_at).trim() : existing.last_restock_at;
  const nextNotes =
    payload.notes !== undefined ? String(payload.notes).trim() : existing.notes;
  const nextActive =
    payload.is_active !== undefined ? parseBoolInt(payload.is_active, 1) : (existing.is_active ? 1 : 0);
  const nextImageUrl =
    payload.image_url !== undefined ? String(payload.image_url).trim() : existing.image_url;
  const nextShopeeItemId =
    payload.shopee_item_id !== undefined ? String(payload.shopee_item_id).trim() : existing.shopee_item_id;
  const nextShopeeModelId =
    payload.shopee_model_id !== undefined ? String(payload.shopee_model_id).trim() : existing.shopee_model_id;
  const nextShopeeSyncedAt =
    payload.shopee_synced_at !== undefined ? String(payload.shopee_synced_at).trim() : existing.shopee_synced_at;

  const nextNotionPageId =
    payload.notion_page_id !== undefined ? String(payload.notion_page_id).trim() : existing.notion_page_id;
  const nextNotionSyncedAt =
    payload.notion_synced_at !== undefined ? String(payload.notion_synced_at).trim() : existing.notion_synced_at;
  const nextSyncStatus =
    payload.sync_status !== undefined
      ? sanitizeSyncStatus(payload.sync_status, 'pending')
      : skipResetSync
        ? existing.sync_status
        : 'pending';
  const nextSyncError =
    payload.sync_error !== undefined
      ? String(payload.sync_error).trim()
      : skipResetSync
        ? existing.sync_error
        : '';

  conn.prepare(`
    UPDATE skus SET
      sku = ?,
      sku_normalized = ?,
      parent_sku = ?,
      sku_type = ?,
      product_name = ?,
      variant_name = ?,
      category = ?,
      packing_alias = ?,
      sell_price = ?,
      offline_price = ?,
      wholesale_price = ?,
      cost_price = ?,
      stock_qty = ?,
      min_stock = ?,
      last_buy_price = ?,
      last_supplier = ?,
      last_restock_at = ?,
      notes = ?,
      is_active = ?,
      image_url = ?,
      shopee_item_id = ?,
      shopee_model_id = ?,
      shopee_synced_at = ?,
      notion_page_id = ?,
      notion_synced_at = ?,
      sync_status = ?,
      sync_error = ?,
      updated_at = ?
    WHERE id = ?
  `).run(
    nextSku,
    nextSku,
    nextParentSku,
    nextSkuType,
    nextProductName,
    nextVariant,
    nextCategory,
    nextAlias,
    nextSell,
    nextOffline,
    nextWholesale,
    nextCost,
    nextStock,
    nextMinStock,
    nextLastBuyPrice,
    nextLastSupplier,
    nextLastRestockAt,
    nextNotes,
    nextActive,
    nextImageUrl,
    nextShopeeItemId,
    nextShopeeModelId,
    nextShopeeSyncedAt,
    nextNotionPageId,
    nextNotionSyncedAt,
    nextSyncStatus,
    nextSyncError,
    now,
    existing.id
  );

  syncJsonMirror();
  return getSkuById(existing.id);
}

/**
 * Deletes a SKU by ID and refreshes the JSON mirror.
 */
export function deleteSku(id) {
  const conn = getDb();
  const existing = getSkuById(id);
  if (!existing) {
    const err = new Error('Data SKU tidak ditemukan.');
    err.code = 'NOT_FOUND';
    err.status = 404;
    throw err;
  }

  conn.prepare('DELETE FROM skus WHERE id = ?').run(existing.id);
  syncJsonMirror();
  return existing;
}

/**
 * Bulk inserts or updates SKUs inside a single SQLite transaction.
 */
export function bulkUpsertSkus(rows, duplicateStrategy = 'skip') {
  const conn = getDb();
  const strategy = duplicateStrategy === 'update' ? 'update' : 'skip';
  const now = new Date().toISOString();

  let inserted = 0;
  let updated = 0;
  let skipped = 0;
  const errors = [];

  const selectExistingStmt = conn.prepare('SELECT * FROM skus WHERE sku_normalized = ?');
  const insertStmt = conn.prepare(`
    INSERT INTO skus (
      sku, sku_normalized, parent_sku, sku_type, product_name, variant_name,
      category, packing_alias, sell_price, offline_price, wholesale_price, cost_price, notes, is_active,
      notion_page_id, notion_synced_at, sync_status, sync_error, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const updateStmt = conn.prepare(`
    UPDATE skus SET
      parent_sku = ?,
      sku_type = ?,
      product_name = ?,
      variant_name = ?,
      category = ?,
      packing_alias = ?,
      sell_price = ?,
      offline_price = ?,
      wholesale_price = ?,
      cost_price = ?,
      notes = ?,
      is_active = ?,
      sync_status = 'pending',
      sync_error = '',
      updated_at = ?
    WHERE id = ?
  `);

  conn.exec('BEGIN');
  try {
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i] || {};
      const skuNorm = normalizeSku(row.sku);
      const productName = String(row.product_name ?? '').trim();

      if (!skuNorm || !productName) {
        errors.push({ index: i, sku: skuNorm, reason: 'SKU atau Nama Produk kosong.' });
        continue;
      }

      const existing = selectExistingStmt.get(skuNorm);
      const skuType = sanitizeSkuType(
        row.sku_type,
        row.parent_sku || row.variant_name ? 'varian' : 'tunggal'
      );

      if (existing) {
        if (strategy === 'skip') {
          skipped++;
          continue;
        }
        updateStmt.run(
          row.parent_sku !== undefined ? normalizeSku(row.parent_sku) : existing.parent_sku,
          skuType,
          productName,
          row.variant_name !== undefined ? String(row.variant_name).trim() : existing.variant_name,
          row.category !== undefined ? String(row.category).trim() : existing.category,
          row.packing_alias !== undefined ? String(row.packing_alias).trim() : existing.packing_alias,
          row.sell_price !== undefined ? parseNullableInt(row.sell_price) : existing.sell_price,
          row.offline_price !== undefined ? parseNullableInt(row.offline_price) : existing.offline_price,
          row.wholesale_price !== undefined ? parseNullableInt(row.wholesale_price) : existing.wholesale_price,
          row.cost_price !== undefined ? parseNullableInt(row.cost_price) : existing.cost_price,
          row.notes !== undefined ? String(row.notes).trim() : existing.notes,
          row.is_active !== undefined ? parseBoolInt(row.is_active, 1) : existing.is_active,
          now,
          existing.id
        );
        updated++;
      } else {
        insertStmt.run(
          skuNorm,
          skuNorm,
          normalizeSku(row.parent_sku),
          skuType,
          productName,
          String(row.variant_name ?? '').trim(),
          String(row.category ?? '').trim(),
          String(row.packing_alias ?? '').trim(),
          parseNullableInt(row.sell_price),
          parseNullableInt(row.offline_price),
          parseNullableInt(row.wholesale_price),
          parseNullableInt(row.cost_price),
          String(row.notes ?? '').trim(),
          parseBoolInt(row.is_active, 1),
          String(row.notion_page_id ?? '').trim(),
          String(row.notion_synced_at ?? '').trim(),
          sanitizeSyncStatus(row.sync_status, 'pending'),
          String(row.sync_error ?? '').trim(),
          now,
          now
        );
        inserted++;
      }
    }
    conn.exec('COMMIT');
  } catch (err) {
    conn.exec('ROLLBACK');
    throw err;
  }

  syncJsonMirror();
  return { inserted, updated, skipped, errors };
}

/**
 * Bulk archives or restores SKUs by ID list inside a transaction.
 */
export function bulkSetActive(ids, isActive) {
  const conn = getDb();
  const cleanIds = [...new Set((Array.isArray(ids) ? ids : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  if (cleanIds.length === 0) {
    const err = new Error('Pilih minimal 1 SKU.');
    err.code = 'VALIDATION_ERROR';
    err.status = 400;
    throw err;
  }

  const activeInt = isActive ? 1 : 0;
  const now = new Date().toISOString();
  const stmt = conn.prepare(
    "UPDATE skus SET is_active = ?, sync_status = 'pending', sync_error = '', updated_at = ? WHERE id = ?"
  );

  let updated = 0;
  conn.exec('BEGIN');
  try {
    for (const id of cleanIds) {
      const info = stmt.run(activeInt, now, id);
      updated += Number(info.changes || 0);
    }
    conn.exec('COMMIT');
  } catch (err) {
    conn.exec('ROLLBACK');
    throw err;
  }

  syncJsonMirror();
  return { updated, is_active: Boolean(activeInt) };
}

/**
 * Records an incoming restock batch, computes moving-average cost price,
 * updates last purchase price & supplier on the SKU, and logs the batch.
 */
export function recordRestock({
  sku_id,
  qty_in,
  unit_price,
  supplier_name = '',
  restock_date = '',
  current_stock_override = undefined,
  notes = ''
} = {}) {
  const conn = getDb();
  const existing = getSkuById(sku_id);
  if (!existing) {
    const err = new Error('Produk SKU tidak ditemukan.');
    err.code = 'NOT_FOUND';
    err.status = 404;
    throw err;
  }

  const qty = Math.round(Number(qty_in));
  if (!Number.isFinite(qty) || qty <= 0) {
    const err = new Error('Qty masuk harus lebih dari 0.');
    err.code = 'VALIDATION_ERROR';
    err.status = 400;
    throw err;
  }

  const unitPrice = Math.round(Number(unit_price));
  if (!Number.isFinite(unitPrice) || unitPrice < 0) {
    const err = new Error('Harga beli per pcs tidak valid.');
    err.code = 'VALIDATION_ERROR';
    err.status = 400;
    throw err;
  }

  const hasOverride =
    current_stock_override !== undefined &&
    current_stock_override !== null &&
    String(current_stock_override).trim() !== '';
  const prevStock = hasOverride
    ? Math.round(Number(current_stock_override) || 0)
    : Math.round(Number(existing.stock_qty || 0));

  const prevAvgCost =
    existing.cost_price !== null && existing.cost_price !== undefined
      ? Number(existing.cost_price)
      : null;

  const newStock = prevStock + qty;
  const newAvgCost =
    prevStock > 0 && prevAvgCost !== null
      ? Math.round((prevStock * prevAvgCost + qty * unitPrice) / newStock)
      : unitPrice;

  const totalCost = qty * unitPrice;
  const cleanSupplier = String(supplier_name ?? '').trim();
  const effectiveSupplier = cleanSupplier || existing.last_supplier || '';
  const effectiveDate = String(restock_date || '').trim() || new Date().toISOString().slice(0, 10);
  const cleanNotes = String(notes ?? '').trim();
  const now = new Date().toISOString();

  let logId;
  conn.exec('BEGIN');
  try {
    const logRes = conn.prepare(`
      INSERT INTO restock_logs (
        sku_id, sku, product_name, qty_in, unit_price, total_cost,
        supplier_name, notes, prev_stock, prev_avg_cost, new_stock,
        new_avg_cost, restock_date, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      existing.id,
      existing.sku,
      existing.product_name,
      qty,
      unitPrice,
      totalCost,
      cleanSupplier,
      cleanNotes,
      prevStock,
      prevAvgCost,
      newStock,
      newAvgCost,
      effectiveDate,
      now
    );
    logId = logRes.lastInsertRowid;

    conn.prepare(`
      UPDATE skus SET
        stock_qty = ?,
        cost_price = ?,
        last_buy_price = ?,
        last_supplier = ?,
        last_restock_at = ?,
        sync_status = 'pending',
        sync_error = '',
        updated_at = ?
      WHERE id = ?
    `).run(
      newStock,
      newAvgCost,
      unitPrice,
      effectiveSupplier,
      effectiveDate,
      now,
      existing.id
    );

    conn.exec('COMMIT');
  } catch (err) {
    conn.exec('ROLLBACK');
    throw err;
  }

  syncJsonMirror();
  const log = conn.prepare('SELECT * FROM restock_logs WHERE id = ?').get(logId);
  return {
    log,
    item: getSkuById(existing.id)
  };
}

/**
 * Lists restock history logs with optional search and supplier filter.
 */
export function listRestockLogs({ sku_id = '', q = '', supplier = '', limit = 200 } = {}) {
  const conn = getDb();
  const conditions = [];
  const params = [];

  if (sku_id) {
    conditions.push('sku_id = ?');
    params.push(Number(sku_id));
  }
  if (supplier && String(supplier).trim()) {
    conditions.push('supplier_name = ?');
    params.push(String(supplier).trim());
  }
  if (q && String(q).trim()) {
    const term = `%${String(q).trim()}%`;
    conditions.push(`(
      sku LIKE ? COLLATE NOCASE OR
      product_name LIKE ? COLLATE NOCASE OR
      supplier_name LIKE ? COLLATE NOCASE OR
      notes LIKE ? COLLATE NOCASE
    )`);
    params.push(term, term, term, term);
  }

  let sql = 'SELECT * FROM restock_logs';
  if (conditions.length > 0) {
    sql += ' WHERE ' + conditions.join(' AND ');
  }
  sql += ' ORDER BY restock_date DESC, id DESC LIMIT ?';
  params.push(Math.max(1, Math.min(1000, Number(limit) || 200)));

  return conn.prepare(sql).all(...params);
}

/**
 * Returns unique supplier names for filter dropdown and autocomplete.
 */
export function getSuppliers() {
  const conn = getDb();
  const rows = conn.prepare(`
    SELECT DISTINCT supplier_name AS name FROM restock_logs WHERE supplier_name IS NOT NULL AND TRIM(supplier_name) != ''
    UNION
    SELECT DISTINCT last_supplier AS name FROM skus WHERE last_supplier IS NOT NULL AND TRIM(last_supplier) != ''
    ORDER BY name ASC
  `).all();
  return rows.map((r) => r.name);
}

/**
 * Deletes a restock log entry by ID.
 */
export function deleteRestockLog(id) {
  const conn = getDb();
  const numId = Number(id);
  const existing = conn.prepare('SELECT * FROM restock_logs WHERE id = ?').get(numId);
  if (!existing) {
    const err = new Error('Riwayat restok tidak ditemukan.');
    err.code = 'NOT_FOUND';
    err.status = 404;
    throw err;
  }
  conn.prepare('DELETE FROM restock_logs WHERE id = ?').run(numId);
  return existing;
}

const SHOPEE_DEDUCT_STATUSES = new Set([
  'READY_TO_SHIP',
  'PROCESSED',
  'SHIPPED',
  'COMPLETED',
  'TO_CONFIRM_RECEIVE'
]);

/**
 * Inserts or updates a Shopee order, optionally deducting local SKU stock once (idempotent).
 */
export function upsertShopeeOrder(orderData, { autoDeductStock = false } = {}) {
  const conn = getDb();
  const orderSn = String(orderData?.order_sn ?? '').trim();
  if (!orderSn) {
    throw new Error('order_sn wajib diisi.');
  }

  const orderStatus = String(orderData.order_status ?? '').trim().toUpperCase();
  const buyerUsername = String(orderData.buyer_username ?? '').trim();
  const totalAmount = Math.round(Number(orderData.total_amount || 0));
  const shippingCarrier = String(orderData.shipping_carrier ?? '').trim();
  const trackingNumber = String(orderData.tracking_number ?? '').trim();
  const createTime = Number(orderData.create_time || 0);
  const updateTime = Number(orderData.update_time || 0);
  const items = Array.isArray(orderData.items) ? orderData.items : [];
  const itemsJson = JSON.stringify(items);
  const now = new Date().toISOString();

  let stockDeductedNow = false;
  let isNew = false;

  conn.exec('BEGIN');
  try {
    const existing = conn.prepare('SELECT * FROM shopee_orders WHERE order_sn = ?').get(orderSn);
    let stockDeductedFlag = existing ? Number(existing.stock_deducted || 0) : 0;

    const shouldDeduct =
      Boolean(autoDeductStock) &&
      stockDeductedFlag === 0 &&
      SHOPEE_DEDUCT_STATUSES.has(orderStatus);

    if (shouldDeduct) {
      const findSkuStmt = conn.prepare('SELECT id, stock_qty FROM skus WHERE sku_normalized = ?');
      const updateStockStmt = conn.prepare(
        "UPDATE skus SET stock_qty = ?, sync_status = 'pending', updated_at = ? WHERE id = ?"
      );

      for (const item of items) {
        const skuNorm = normalizeSku(item.sku || item.model_sku || item.item_sku);
        const qty = Math.max(0, Math.round(Number(item.qty || item.model_quantity_purchased || 0)));
        if (!skuNorm || qty <= 0) continue;
        const found = findSkuStmt.get(skuNorm);
        if (found) {
          const nextStock = Math.max(0, Number(found.stock_qty || 0) - qty);
          updateStockStmt.run(nextStock, now, found.id);
        }
      }
      stockDeductedFlag = 1;
      stockDeductedNow = true;
    }

    if (existing) {
      conn.prepare(`
        UPDATE shopee_orders SET
          order_status = ?,
          buyer_username = ?,
          total_amount = ?,
          shipping_carrier = ?,
          tracking_number = ?,
          create_time = ?,
          update_time = ?,
          items_json = ?,
          stock_deducted = ?,
          synced_at = ?
        WHERE order_sn = ?
      `).run(
        orderStatus,
        buyerUsername,
        totalAmount,
        shippingCarrier,
        trackingNumber,
        createTime,
        updateTime,
        itemsJson,
        stockDeductedFlag,
        now,
        orderSn
      );
    } else {
      isNew = true;
      conn.prepare(`
        INSERT INTO shopee_orders (
          order_sn, order_status, buyer_username, total_amount, shipping_carrier,
          tracking_number, create_time, update_time, items_json, stock_deducted, synced_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        orderSn,
        orderStatus,
        buyerUsername,
        totalAmount,
        shippingCarrier,
        trackingNumber,
        createTime,
        updateTime,
        itemsJson,
        stockDeductedFlag,
        now
      );
    }

    conn.exec('COMMIT');
  } catch (err) {
    conn.exec('ROLLBACK');
    throw err;
  }

  if (stockDeductedNow) {
    syncJsonMirror();
  }

  const saved = conn.prepare('SELECT * FROM shopee_orders WHERE order_sn = ?').get(orderSn);
  return {
    order: {
      ...saved,
      items: JSON.parse(saved.items_json || '[]'),
      stock_deducted: Boolean(saved.stock_deducted)
    },
    is_new: isNew,
    stock_deducted_now: stockDeductedNow
  };
}

/**
 * Lists synced Shopee orders enriched with packing_alias and image_url from Master SKU.
 */
export function listShopeeOrders({ q = '', status = '', limit = 300 } = {}) {
  const conn = getDb();
  const conditions = [];
  const params = [];

  if (status && String(status).trim()) {
    conditions.push('order_status = ?');
    params.push(String(status).trim().toUpperCase());
  }

  if (q && String(q).trim()) {
    const term = `%${String(q).trim()}%`;
    conditions.push(`(
      order_sn LIKE ? COLLATE NOCASE OR
      buyer_username LIKE ? COLLATE NOCASE OR
      tracking_number LIKE ? COLLATE NOCASE OR
      items_json LIKE ? COLLATE NOCASE
    )`);
    params.push(term, term, term, term);
  }

  let sql = 'SELECT * FROM shopee_orders';
  if (conditions.length > 0) {
    sql += ' WHERE ' + conditions.join(' AND ');
  }
  sql += ' ORDER BY create_time DESC, id DESC LIMIT ?';
  params.push(Math.max(1, Math.min(1000, Number(limit) || 300)));

  const skuLookupRows = conn
    .prepare('SELECT sku_normalized, packing_alias, image_url FROM skus')
    .all();
  const skuMap = new Map(skuLookupRows.map((r) => [r.sku_normalized, r]));

  const rows = conn.prepare(sql).all(...params);
  return rows.map((row) => {
    let items = [];
    try {
      items = JSON.parse(row.items_json || '[]');
    } catch {
      items = [];
    }
    const enrichedItems = items.map((it) => {
      const skuNorm = normalizeSku(it.sku || it.model_sku || it.item_sku);
      const match = skuMap.get(skuNorm);
      return {
        ...it,
        sku: skuNorm,
        packing_alias: match?.packing_alias || '',
        image_url: match?.image_url || it.image_url || ''
      };
    });

    return {
      id: row.id,
      order_sn: row.order_sn,
      order_status: row.order_status,
      buyer_username: row.buyer_username || '',
      total_amount: Number(row.total_amount || 0),
      shipping_carrier: row.shipping_carrier || '',
      tracking_number: row.tracking_number || '',
      create_time: Number(row.create_time || 0),
      update_time: Number(row.update_time || 0),
      items: enrichedItems,
      stock_deducted: Boolean(row.stock_deducted),
      synced_at: row.synced_at
    };
  });
}

/**
 * Builds the AI-friendly JSON mirror object from current database state.
 */
export function getJsonMirrorData() {
  const conn = getDb();
  const rows = conn.prepare('SELECT * FROM skus ORDER BY sku_normalized ASC').all().map(mapRow);
  const categories = [...new Set(rows.map((r) => r.category).filter(Boolean))].sort();

  const bySku = {};
  for (const item of rows) {
    bySku[item.sku] = {
      id: item.id,
      sku: item.sku,
      parent_sku: item.parent_sku,
      sku_type: item.sku_type,
      product_name: item.product_name,
      variant_name: item.variant_name,
      category: item.category,
      packing_alias: item.packing_alias,
      sell_price: item.sell_price,
      offline_price: item.offline_price,
      wholesale_price: item.wholesale_price,
      cost_price: item.cost_price,
      stock_qty: item.stock_qty,
      last_buy_price: item.last_buy_price,
      last_supplier: item.last_supplier,
      last_restock_at: item.last_restock_at,
      image_url: item.image_url,
      shopee_item_id: item.shopee_item_id,
      shopee_model_id: item.shopee_model_id,
      is_active: item.is_active
    };
  }

  return {
    schema_version: '1.0',
    generated_at: new Date().toISOString(),
    total: rows.length,
    categories,
    items: rows,
    by_sku: bySku
  };
}

/**
 * Atomically writes data/master-sku.json so external AI/bots can safely read it anytime.
 */
export function syncJsonMirror() {
  const targetDir = getDataDir();
  fs.mkdirSync(targetDir, { recursive: true });
  const jsonPath = path.join(targetDir, 'master-sku.json');
  const tmpPath = path.join(targetDir, 'master-sku.json.tmp');

  const data = getJsonMirrorData();
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, jsonPath);
  return data;
}

/**
 * Records or updates a sale from an invoice and deducts linked SKU stock_qty (allowing negative stock).
 * Idempotent by invoice_no: if the invoice was already synced, previously deducted quantities are restored first.
 */
export function syncSaleFromInvoice(payload = {}) {
  const conn = getDb();
  const invoiceNo = String(payload.invoice_no || '').trim();
  if (!invoiceNo) {
    const err = new Error('Nomor invoice wajib diisi.');
    err.code = 'VALIDATION_ERROR';
    err.status = 400;
    throw err;
  }

  const rawItems = Array.isArray(payload.items) ? payload.items : [];
  const normalizedInputItems = rawItems
    .map((it) => {
      const name = String(it?.name ?? it?.product_name ?? '').trim();
      const qty = Math.max(1, Math.round(Number(it?.qty) || 1));
      const unitPrice = Math.max(0, Math.round(Number(it?.unit_price ?? it?.price) || 0));
      const sku = String(it?.sku ?? '').trim();
      return {
        sku,
        sku_normalized: normalizeSku(sku),
        product_name: name,
        qty,
        unit_price: unitPrice,
        line_total: qty * unitPrice
      };
    })
    .filter((it) => it.product_name.length > 0);

  if (normalizedInputItems.length === 0) {
    const err = new Error('Daftar item penjualan tidak boleh kosong.');
    err.code = 'VALIDATION_ERROR';
    err.status = 400;
    throw err;
  }

  const saleDate =
    String(payload.sale_date || payload.invoice_date || '').trim() ||
    new Date().toISOString().slice(0, 10);
  const channel = String(payload.channel || 'offline').trim().toLowerCase() || 'offline';
  const buyerName = String(payload.buyer_name || '').trim();
  const buyerPhone = String(payload.buyer_phone || '').trim();
  const buyerAddress = String(payload.buyer_address || '').trim();
  const notes = String(payload.notes || '').trim();
  const sourceApp = String(payload.source_app || 'invoice-a6-thermal').trim() || 'invoice-a6-thermal';

  const subtotal = normalizedInputItems.reduce((sum, it) => sum + it.line_total, 0);
  const discount = Math.max(0, Math.round(Number(payload.discount) || 0));
  const shipping = Math.max(0, Math.round(Number(payload.shipping) || 0));
  const grandTotal = Math.max(0, subtotal - discount + shipping);
  const totalQty = normalizedInputItems.reduce((sum, it) => sum + it.qty, 0);
  const now = new Date().toISOString();

  let orderId;
  let action = 'created';
  const negativeStockWarnings = [];

  conn.exec('BEGIN');
  try {
    const existingOrder = conn
      .prepare('SELECT id FROM sales_orders WHERE invoice_no = ?')
      .get(invoiceNo);

    if (existingOrder) {
      action = 'updated';
      orderId = existingOrder.id;
      const oldItems = conn
        .prepare('SELECT sku_id, qty FROM sales_order_items WHERE sale_order_id = ?')
        .all(orderId);
      const restoreStmt = conn.prepare(
        "UPDATE skus SET stock_qty = stock_qty + ?, sync_status = 'pending', sync_error = '', updated_at = ? WHERE id = ?"
      );
      for (const oldIt of oldItems) {
        if (oldIt.sku_id) {
          restoreStmt.run(Number(oldIt.qty || 0), now, oldIt.sku_id);
        }
      }
      conn.prepare('DELETE FROM sales_order_items WHERE sale_order_id = ?').run(orderId);
    }

    const findSkuStmt = conn.prepare(
      'SELECT id, sku, product_name, stock_qty, cost_price FROM skus WHERE sku_normalized = ?'
    );
    const deductSkuStmt = conn.prepare(
      "UPDATE skus SET stock_qty = ?, sync_status = 'pending', sync_error = '', updated_at = ? WHERE id = ?"
    );

    let totalCost = 0;
    const resolvedItems = [];

    for (const item of normalizedInputItems) {
      let skuRow = null;
      if (item.sku_normalized) {
        skuRow = findSkuStmt.get(item.sku_normalized);
      }

      if (skuRow) {
        const prevStock = Number(skuRow.stock_qty || 0);
        const newStock = prevStock - item.qty;
        deductSkuStmt.run(newStock, now, skuRow.id);

        const unitCost =
          skuRow.cost_price !== null && skuRow.cost_price !== undefined
            ? Number(skuRow.cost_price)
            : null;
        if (unitCost !== null) {
          totalCost += unitCost * item.qty;
        }
        if (newStock < 0) {
          negativeStockWarnings.push({
            sku: skuRow.sku,
            product_name: item.product_name || skuRow.product_name,
            new_stock: newStock
          });
        }

        resolvedItems.push({
          sku_id: skuRow.id,
          sku: skuRow.sku,
          sku_normalized: item.sku_normalized,
          product_name: item.product_name,
          qty: item.qty,
          unit_price: item.unit_price,
          line_total: item.line_total,
          cost_price: unitCost,
          prev_stock: prevStock,
          new_stock: newStock
        });
      } else {
        resolvedItems.push({
          sku_id: null,
          sku: item.sku,
          sku_normalized: item.sku_normalized,
          product_name: item.product_name,
          qty: item.qty,
          unit_price: item.unit_price,
          line_total: item.line_total,
          cost_price: null,
          prev_stock: null,
          new_stock: null
        });
      }
    }

    const estimatedProfit = subtotal - discount - totalCost;

    if (existingOrder) {
      conn
        .prepare(
          `
          UPDATE sales_orders SET
            sale_date = ?, channel = ?, buyer_name = ?, buyer_phone = ?,
            buyer_address = ?, notes = ?, subtotal = ?, discount = ?, shipping = ?,
            grand_total = ?, total_qty = ?, total_cost = ?, estimated_profit = ?,
            source_app = ?, updated_at = ?
          WHERE id = ?
        `
        )
        .run(
          saleDate,
          channel,
          buyerName,
          buyerPhone,
          buyerAddress,
          notes,
          subtotal,
          discount,
          shipping,
          grandTotal,
          totalQty,
          totalCost,
          estimatedProfit,
          sourceApp,
          now,
          orderId
        );
    } else {
      const insertRes = conn
        .prepare(
          `
          INSERT INTO sales_orders (
            invoice_no, sale_date, channel, buyer_name, buyer_phone, buyer_address,
            notes, subtotal, discount, shipping, grand_total, total_qty, total_cost,
            estimated_profit, source_app, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `
        )
        .run(
          invoiceNo,
          saleDate,
          channel,
          buyerName,
          buyerPhone,
          buyerAddress,
          notes,
          subtotal,
          discount,
          shipping,
          grandTotal,
          totalQty,
          totalCost,
          estimatedProfit,
          sourceApp,
          now,
          now
        );
      orderId = Number(insertRes.lastInsertRowid);
    }

    const insertItemStmt = conn.prepare(`
      INSERT INTO sales_order_items (
        sale_order_id, sku_id, sku, sku_normalized, product_name,
        qty, unit_price, line_total, cost_price, prev_stock, new_stock
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const ri of resolvedItems) {
      insertItemStmt.run(
        orderId,
        ri.sku_id,
        ri.sku,
        ri.sku_normalized,
        ri.product_name,
        ri.qty,
        ri.unit_price,
        ri.line_total,
        ri.cost_price,
        ri.prev_stock,
        ri.new_stock
      );
    }

    conn.exec('COMMIT');
  } catch (err) {
    conn.exec('ROLLBACK');
    throw err;
  }

  syncJsonMirror();

  const order = conn.prepare('SELECT * FROM sales_orders WHERE id = ?').get(orderId);
  const items = conn
    .prepare('SELECT * FROM sales_order_items WHERE sale_order_id = ? ORDER BY id ASC')
    .all(orderId);

  return {
    action,
    order: { ...order, items },
    items,
    negative_stock_warnings: negativeStockWarnings
  };
}

/**
 * Lists sales orders with optional search, date range, and channel filters, plus aggregate summary.
 */
export function listSalesOrders({
  q = '',
  date_from = '',
  date_to = '',
  channel = '',
  limit = 200
} = {}) {
  const conn = getDb();
  const conditions = [];
  const params = [];

  if (date_from && String(date_from).trim()) {
    conditions.push('sale_date >= ?');
    params.push(String(date_from).trim());
  }
  if (date_to && String(date_to).trim()) {
    conditions.push('sale_date <= ?');
    params.push(String(date_to).trim());
  }
  if (channel && String(channel).trim()) {
    conditions.push('channel = ?');
    params.push(String(channel).trim().toLowerCase());
  }
  if (q && String(q).trim()) {
    const term = `%${String(q).trim()}%`;
    conditions.push(`(
      invoice_no LIKE ? COLLATE NOCASE OR
      buyer_name LIKE ? COLLATE NOCASE OR
      buyer_phone LIKE ? COLLATE NOCASE OR
      notes LIKE ? COLLATE NOCASE OR
      EXISTS (
        SELECT 1 FROM sales_order_items si
        WHERE si.sale_order_id = sales_orders.id
          AND (si.sku LIKE ? COLLATE NOCASE OR si.product_name LIKE ? COLLATE NOCASE)
      )
    )`);
    params.push(term, term, term, term, term, term);
  }

  const whereClause = conditions.length > 0 ? 'WHERE ' + conditions.join(' AND ') : '';
  const safeLimit = Math.max(1, Math.min(500, Number(limit) || 200));

  const orders = conn
    .prepare(
      `SELECT * FROM sales_orders ${whereClause} ORDER BY sale_date DESC, id DESC LIMIT ?`
    )
    .all(...params, safeLimit);

  const summaryRow = conn
    .prepare(
      `SELECT
        COUNT(*) AS total_orders,
        COALESCE(SUM(total_qty), 0) AS total_qty,
        COALESCE(SUM(grand_total), 0) AS total_revenue,
        COALESCE(SUM(total_cost), 0) AS total_cost,
        COALESCE(SUM(estimated_profit), 0) AS estimated_profit
      FROM sales_orders ${whereClause}`
    )
    .get(...params);

  const itemStmt = conn.prepare(
    'SELECT * FROM sales_order_items WHERE sale_order_id = ? ORDER BY id ASC'
  );
  const enrichedOrders = orders.map((o) => ({
    ...o,
    items: itemStmt.all(o.id)
  }));

  return {
    items: enrichedOrders,
    summary: {
      total_orders: Number(summaryRow?.total_orders || 0),
      total_qty: Number(summaryRow?.total_qty || 0),
      total_revenue: Number(summaryRow?.total_revenue || 0),
      total_cost: Number(summaryRow?.total_cost || 0),
      estimated_profit: Number(summaryRow?.estimated_profit || 0)
    }
  };
}

/**
 * Deletes a sales order by ID and optionally restores deducted SKU stock.
 */
export function deleteSaleOrder(id, { restoreStock = true } = {}) {
  const conn = getDb();
  const numId = Number(id);
  const existing = conn.prepare('SELECT * FROM sales_orders WHERE id = ?').get(numId);
  if (!existing) {
    const err = new Error('Data penjualan tidak ditemukan.');
    err.code = 'NOT_FOUND';
    err.status = 404;
    throw err;
  }

  const now = new Date().toISOString();
  conn.exec('BEGIN');
  try {
    if (restoreStock) {
      const oldItems = conn
        .prepare('SELECT sku_id, qty FROM sales_order_items WHERE sale_order_id = ?')
        .all(numId);
      const restoreStmt = conn.prepare(
        "UPDATE skus SET stock_qty = stock_qty + ?, sync_status = 'pending', sync_error = '', updated_at = ? WHERE id = ?"
      );
      for (const oldIt of oldItems) {
        if (oldIt.sku_id) {
          restoreStmt.run(Number(oldIt.qty || 0), now, oldIt.sku_id);
        }
      }
    }
    conn.prepare('DELETE FROM sales_order_items WHERE sale_order_id = ?').run(numId);
    conn.prepare('DELETE FROM sales_orders WHERE id = ?').run(numId);
    conn.exec('COMMIT');
  } catch (err) {
    conn.exec('ROLLBACK');
    throw err;
  }

  syncJsonMirror();
  return existing;
}

/**
 * Deletes a sales order by invoice_no (used when rolling back from invoice-a6-thermal).
 */
export function deleteSaleByInvoiceNo(invoiceNo, { restoreStock = true } = {}) {
  const conn = getDb();
  const cleanNo = String(invoiceNo || '').trim();
  if (!cleanNo) return null;
  const existing = conn
    .prepare('SELECT id FROM sales_orders WHERE invoice_no = ?')
    .get(cleanNo);
  if (!existing) return null;
  return deleteSaleOrder(existing.id, { restoreStock });
}

/**
 * Quickly updates numeric fields (stock_qty, sell_price, offline_price, wholesale_price, cost_price, min_stock)
 * for inline table editing.
 */
export function quickUpdateSku(id, fields = {}) {
  const conn = getDb();
  const existing = getSkuById(id);
  if (!existing) {
    const err = new Error('Data SKU tidak ditemukan.');
    err.code = 'NOT_FOUND';
    err.status = 404;
    throw err;
  }

  const updates = [];
  const params = [];

  if (fields.stock_qty !== undefined) {
    const num = Number(fields.stock_qty);
    if (!Number.isFinite(num)) {
      const err = new Error('Stok harus berupa angka valid.');
      err.code = 'VALIDATION_ERROR';
      err.status = 400;
      throw err;
    }
    updates.push('stock_qty = ?');
    params.push(Math.round(num));
  }

  if (fields.min_stock !== undefined) {
    const num = Math.max(0, parseNullableInt(fields.min_stock) ?? 5);
    updates.push('min_stock = ?');
    params.push(num);
  }

  for (const col of ['sell_price', 'offline_price', 'wholesale_price', 'cost_price']) {
    if (fields[col] !== undefined) {
      updates.push(`${col} = ?`);
      params.push(parseNullableInt(fields[col]));
    }
  }

  if (updates.length === 0) {
    return existing;
  }

  const now = new Date().toISOString();
  updates.push("sync_status = 'pending'", 'updated_at = ?');
  params.push(now, existing.id);

  conn.prepare(`UPDATE skus SET ${updates.join(', ')} WHERE id = ?`).run(...params);
  syncJsonMirror();
  return getSkuById(existing.id);
}

/**
 * Records a physical stock opname adjustment and updates SKU stock_qty.
 */
export function recordStockOpname({ sku_id, physical_stock, notes = '', opname_date } = {}) {
  const conn = getDb();
  const existing = getSkuById(sku_id);
  if (!existing) {
    const err = new Error('Data SKU tidak ditemukan.');
    err.code = 'NOT_FOUND';
    err.status = 404;
    throw err;
  }

  const phys = Number(physical_stock);
  if (!Number.isFinite(phys) || Math.round(phys) < 0) {
    const err = new Error('Stok fisik wajib berupa angka 0 atau lebih.');
    err.code = 'VALIDATION_ERROR';
    err.status = 400;
    throw err;
  }

  const finalPhys = Math.round(phys);
  const sysStock = Number(existing.stock_qty || 0);
  const diffQty = finalPhys - sysStock;
  const d = new Date();
  const dateStr =
    String(opname_date || '').trim() ||
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const now = new Date().toISOString();

  conn.exec('BEGIN');
  let insertRes;
  try {
    insertRes = conn
      .prepare(
        `INSERT INTO stock_opname_logs (
          sku_id, sku, product_name, system_stock, physical_stock, diff_qty, notes, opname_date, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        existing.id,
        existing.sku,
        existing.product_name,
        sysStock,
        finalPhys,
        diffQty,
        String(notes || '').trim(),
        dateStr,
        now
      );

    conn
      .prepare("UPDATE skus SET stock_qty = ?, sync_status = 'pending', updated_at = ? WHERE id = ?")
      .run(finalPhys, now, existing.id);

    conn.exec('COMMIT');
  } catch (err) {
    conn.exec('ROLLBACK');
    throw err;
  }

  syncJsonMirror();
  const opname = conn.prepare('SELECT * FROM stock_opname_logs WHERE id = ?').get(insertRes.lastInsertRowid);
  return {
    item: getSkuById(existing.id),
    opname
  };
}

/**
 * Lists recent stock opname logs.
 */
export function listStockOpnames({ q = '', limit = 50 } = {}) {
  const conn = getDb();
  const lim = Math.min(200, Math.max(1, Number(limit) || 50));
  if (q && String(q).trim()) {
    const term = `%${String(q).trim()}%`;
    return conn
      .prepare(
        `SELECT * FROM stock_opname_logs
         WHERE sku LIKE ? COLLATE NOCASE OR product_name LIKE ? COLLATE NOCASE OR notes LIKE ? COLLATE NOCASE
         ORDER BY opname_date DESC, id DESC LIMIT ?`
      )
      .all(term, term, term, lim);
  }
  return conn
    .prepare('SELECT * FROM stock_opname_logs ORDER BY opname_date DESC, id DESC LIMIT ?')
    .all(lim);
}

function toLocalDateStr(unixSec) {
  if (!unixSec) return '';
  const d = new Date(Number(unixSec) * 1000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Returns unified sales report combining offline/manual sales_orders and Shopee shopee_orders,
 * with summary breakdown and top 10 best-selling products.
 */
export function getUnifiedSalesReport({
  q = '',
  date_from = '',
  date_to = '',
  channel = '',
  limit = 200
} = {}) {
  const conn = getDb();
  const cleanChannel = String(channel || '').trim().toLowerCase();
  const cleanQ = String(q || '').trim().toLowerCase();
  const cleanFrom = String(date_from || '').trim();
  const cleanTo = String(date_to || '').trim();

  const skuCostMap = new Map(
    conn
      .prepare('SELECT sku_normalized, cost_price, product_name FROM skus')
      .all()
      .map((r) => [r.sku_normalized, { cost: Number(r.cost_price || 0), name: r.product_name || '' }])
  );

  const combined = [];

  // 1. Offline / Manual Sales
  if (cleanChannel !== 'shopee') {
    const offCond = [];
    const offParams = [];
    if (cleanFrom) {
      offCond.push('sale_date >= ?');
      offParams.push(cleanFrom);
    }
    if (cleanTo) {
      offCond.push('sale_date <= ?');
      offParams.push(cleanTo);
    }
    if (cleanChannel && cleanChannel !== 'shopee') {
      offCond.push('LOWER(channel) = ?');
      offParams.push(cleanChannel);
    }
    let sql = 'SELECT * FROM sales_orders';
    if (offCond.length > 0) sql += ' WHERE ' + offCond.join(' AND ');
    sql += ' ORDER BY sale_date DESC, id DESC';

    const orders = conn.prepare(sql).all(...offParams);
    if (orders.length > 0) {
      const ids = orders.map((o) => o.id);
      const placeholders = ids.map(() => '?').join(',');
      const allItems = conn
        .prepare(`SELECT * FROM sales_order_items WHERE sale_order_id IN (${placeholders}) ORDER BY id ASC`)
        .all(...ids);
      const itemMap = new Map();
      for (const it of allItems) {
        if (!itemMap.has(it.sale_order_id)) itemMap.set(it.sale_order_id, []);
        itemMap.get(it.sale_order_id).push(it);
      }

      for (const o of orders) {
        const items = itemMap.get(o.id) || [];
        if (cleanQ) {
          const hay = [
            o.invoice_no,
            o.buyer_name,
            ...items.map((x) => `${x.sku} ${x.product_name}`)
          ]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(cleanQ)) continue;
        }
        combined.push({
          id: o.id,
          source: 'offline',
          invoice_no: o.invoice_no,
          sale_date: o.sale_date,
          create_time: Math.floor(new Date(o.created_at || o.sale_date).getTime() / 1000) || 0,
          channel: o.channel || 'offline',
          order_status: 'COMPLETED',
          buyer_name: o.buyer_name || '',
          buyer_phone: o.buyer_phone || '',
          grand_total: Number(o.grand_total || 0),
          total_qty: Number(o.total_qty || 0),
          total_cost: Number(o.total_cost || 0),
          estimated_profit: Number(o.estimated_profit || 0),
          items
        });
      }
    }
  }

  // 2. Shopee Orders (exclude cancelled/unpaid)
  if (cleanChannel !== 'offline') {
    const spCond = ["order_status NOT IN ('CANCELLED', 'IN_CANCEL', 'UNPAID')"];
    const spParams = [];
    if (cleanFrom) {
      const fromSec = Math.floor(new Date(`${cleanFrom}T00:00:00`).getTime() / 1000);
      if (Number.isFinite(fromSec)) {
        spCond.push('create_time >= ?');
        spParams.push(fromSec);
      }
    }
    if (cleanTo) {
      const toSec = Math.floor(new Date(`${cleanTo}T23:59:59`).getTime() / 1000);
      if (Number.isFinite(toSec)) {
        spCond.push('create_time <= ?');
        spParams.push(toSec);
      }
    }
    const spSql = `SELECT * FROM shopee_orders WHERE ${spCond.join(' AND ')} ORDER BY create_time DESC, id DESC`;
    const spRows = conn.prepare(spSql).all(...spParams);

    for (const row of spRows) {
      let rawItems = [];
      try {
        rawItems = JSON.parse(row.items_json || '[]');
      } catch {
        rawItems = [];
      }

      if (cleanQ) {
        const hay = [
          row.order_sn,
          row.buyer_username,
          ...rawItems.map((x) => `${x.sku || ''} ${x.item_name || ''}`)
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(cleanQ)) continue;
      }

      let orderQty = 0;
      let orderCost = 0;
      const items = rawItems.map((it) => {
        const skuNorm = normalizeSku(it.sku || it.model_sku || it.item_sku);
        const qty = Number(it.qty || 0);
        const unitPrice = Number(it.price || 0);
        const skuMeta = skuCostMap.get(skuNorm);
        const unitCost = skuMeta ? skuMeta.cost : 0;
        orderQty += qty;
        orderCost += unitCost * qty;
        return {
          sku: skuNorm,
          product_name: it.item_name || skuMeta?.name || skuNorm || 'Produk Shopee',
          model_name: it.model_name || '',
          qty,
          unit_price: unitPrice,
          line_total: unitPrice * qty
        };
      });

      const grandTotal = Number(row.total_amount || 0);
      combined.push({
        id: `sp-${row.id}`,
        source: 'shopee',
        invoice_no: row.order_sn,
        sale_date: toLocalDateStr(row.create_time),
        create_time: Number(row.create_time || 0),
        channel: 'shopee',
        order_status: row.order_status,
        buyer_name: row.buyer_username || '',
        buyer_phone: '',
        grand_total: grandTotal,
        total_qty: orderQty,
        total_cost: orderCost,
        estimated_profit: grandTotal - orderCost,
        items
      });
    }
  }

  // Aggregate summary & top 10 products across all matching orders
  let totalQty = 0;
  let totalRevenue = 0;
  let totalProfit = 0;
  let shopeeOrders = 0;
  let shopeeRevenue = 0;
  let offlineOrders = 0;
  let offlineRevenue = 0;
  const prodMap = new Map();

  for (const ord of combined) {
    totalQty += ord.total_qty;
    totalRevenue += ord.grand_total;
    totalProfit += ord.estimated_profit;
    if (ord.source === 'shopee') {
      shopeeOrders++;
      shopeeRevenue += ord.grand_total;
    } else {
      offlineOrders++;
      offlineRevenue += ord.grand_total;
    }

    for (const it of ord.items || []) {
      const key = it.sku || it.product_name || 'LAINNYA';
      if (!prodMap.has(key)) {
        prodMap.set(key, {
          sku: it.sku || '',
          product_name: it.product_name || key,
          total_qty: 0,
          total_revenue: 0
        });
      }
      const entry = prodMap.get(key);
      entry.total_qty += Number(it.qty || 0);
      entry.total_revenue += Number(it.line_total || Number(it.unit_price || 0) * Number(it.qty || 0));
    }
  }

  const topProducts = [...prodMap.values()]
    .sort((a, b) => b.total_qty - a.total_qty || b.total_revenue - a.total_revenue)
    .slice(0, 10);

  combined.sort((a, b) => b.sale_date.localeCompare(a.sale_date) || b.create_time - a.create_time);
  const lim = Math.max(1, Math.min(500, Number(limit) || 200));

  return {
    summary: {
      total_orders: combined.length,
      total_qty: totalQty,
      total_revenue: totalRevenue,
      total_profit: totalProfit,
      shopee_orders: shopeeOrders,
      shopee_revenue: shopeeRevenue,
      offline_orders: offlineOrders,
      offline_revenue: offlineRevenue
    },
    top_products: topProducts,
    items: combined.slice(0, lim)
  };
}
