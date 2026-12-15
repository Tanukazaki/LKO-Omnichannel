import fs from 'node:fs';
import path from 'node:path';
import { getDataDir, listSkus, normalizeSku, updateSku, bulkUpsertSkus, getSkuByCode } from './db.js';

const NOTION_API_BASE = 'https://api.notion.com/v1';
const NOTION_VERSION = '2022-06-28';

const syncProgress = {
  running: false,
  action: '',
  total: 0,
  processed: 0,
  created: 0,
  updated: 0,
  failed: 0,
  first_error: ''
};

export function getSyncProgress() {
  return { ...syncProgress };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const EXPECTED_SCHEMA = {
  'SKU Induk': { rich_text: {} },
  'Tipe SKU': {
    select: {
      options: [
        { name: 'tunggal', color: 'default' },
        { name: 'induk', color: 'blue' },
        { name: 'varian', color: 'green' }
      ]
    }
  },
  'Nama Produk': { rich_text: {} },
  Varian: { rich_text: {} },
  Kategori: { select: {} },
  'Alias Packing': { rich_text: {} },
  'Harga Jual': { number: { format: 'rupiah' } },
  'Harga Modal': { number: { format: 'rupiah' } },
  Catatan: { rich_text: {} },
  Aktif: { checkbox: {} }
};

function getConfigPath() {
  return path.join(getDataDir(), 'notion-config.json');
}

/**
 * Extracts a 32-char UUID (formatted with dashes) from either a raw ID or a full Notion URL.
 */
export function parseNotionDatabaseId(input) {
  const raw = String(input ?? '').trim();
  if (!raw) return '';

  const noQuery = raw.split('?')[0];
  const match = noQuery.match(/([0-9a-fA-F]{32}|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})/);
  if (!match) return raw;

  const hex = match[1].replace(/-/g, '').toLowerCase();
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function maskToken(token) {
  if (!token) return '';
  if (token.length <= 10) return '****';
  return `${token.slice(0, 4)}****${token.slice(-4)}`;
}

/**
 * Reads internal Notion configuration (file first, then .env fallback).
 */
export function getNotionConfig() {
  const configPath = getConfigPath();
  let fileCfg = {};
  if (fs.existsSync(configPath)) {
    try {
      fileCfg = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    } catch {
      fileCfg = {};
    }
  }

  const apiKey = String(fileCfg.api_key || process.env.NOTION_API_KEY || '').trim();
  const databaseId = parseNotionDatabaseId(fileCfg.database_id || process.env.NOTION_DATABASE_ID || '');
  const autoSync = Boolean(fileCfg.auto_sync);
  const lastSyncAt = fileCfg.last_sync_at || '';

  return {
    api_key: apiKey,
    database_id: databaseId,
    auto_sync: autoSync,
    last_sync_at: lastSyncAt
  };
}

/**
 * Returns public-safe Notion configuration with masked API token.
 */
export function getPublicNotionConfig() {
  const cfg = getNotionConfig();
  return {
    configured: Boolean(cfg.api_key && cfg.database_id),
    api_key_masked: maskToken(cfg.api_key),
    database_id: cfg.database_id,
    auto_sync: cfg.auto_sync,
    last_sync_at: cfg.last_sync_at
  };
}

/**
 * Saves Notion configuration to data/notion-config.json.
 */
export function saveNotionConfig({ api_key, database_id, auto_sync, last_sync_at } = {}) {
  const current = getNotionConfig();
  const nextApiKey =
    api_key !== undefined && String(api_key).trim() !== '' && !String(api_key).includes('****')
      ? String(api_key).trim()
      : current.api_key;
  const nextDatabaseId =
    database_id !== undefined ? parseNotionDatabaseId(database_id) : current.database_id;
  const nextAutoSync = auto_sync !== undefined ? Boolean(auto_sync) : current.auto_sync;
  const nextLastSync = last_sync_at !== undefined ? last_sync_at : current.last_sync_at;

  const targetDir = getDataDir();
  fs.mkdirSync(targetDir, { recursive: true });

  const payload = {
    api_key: nextApiKey,
    database_id: nextDatabaseId,
    auto_sync: nextAutoSync,
    last_sync_at: nextLastSync
  };

  fs.writeFileSync(getConfigPath(), JSON.stringify(payload, null, 2), 'utf8');
  return getPublicNotionConfig();
}

async function notionFetch(endpoint, { method = 'GET', body, apiKey } = {}) {
  const cfg = getNotionConfig();
  const token = apiKey || cfg.api_key;
  if (!token) {
    const err = new Error('Notion Integration Token belum dikonfigurasi.');
    err.status = 400;
    throw err;
  }

  for (let attempt = 1; attempt <= 4; attempt++) {
    const res = await fetch(`${NOTION_API_BASE}${endpoint}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        'Notion-Version': NOTION_VERSION,
        'Content-Type': 'application/json'
      },
      body: body ? JSON.stringify(body) : undefined
    });

    const data = await res.json().catch(() => ({}));
    if (res.status === 429 && attempt < 4) {
      const retryAfterSec = Number(res.headers.get('retry-after'));
      const waitMs = Number.isFinite(retryAfterSec) && retryAfterSec > 0
        ? retryAfterSec * 1000
        : 1500 * attempt;
      await sleep(waitMs);
      continue;
    }

    if (!res.ok) {
      const err = new Error(data.message || `Notion API error (${res.status})`);
      err.status = res.status;
      err.code = data.code || 'NOTION_API_ERROR';
      throw err;
    }
    return data;
  }
}

function getTitlePropertyName(dbInfo) {
  const props = dbInfo?.properties || {};
  for (const [name, prop] of Object.entries(props)) {
    if (prop?.type === 'title') return name;
  }
  return 'SKU';
}

/**
 * Tests connection to the configured Notion database and checks schema completeness.
 */
export async function testNotionConnection() {
  const cfg = getNotionConfig();
  if (!cfg.api_key || !cfg.database_id) {
    const err = new Error('Token Notion dan Database ID wajib diisi.');
    err.status = 400;
    throw err;
  }

  const dbInfo = await notionFetch(`/databases/${cfg.database_id}`);
  const titleProp = getTitlePropertyName(dbInfo);
  const existingProps = Object.keys(dbInfo.properties || {});
  const missingProps = Object.keys(EXPECTED_SCHEMA).filter((name) => !existingProps.includes(name));

  const dbTitle = Array.isArray(dbInfo.title)
    ? dbInfo.title.map((t) => t.plain_text).join('').trim() || 'Untitled Database'
    : 'Notion Database';

  return {
    ok: true,
    database_title: dbTitle,
    title_property: titleProp,
    existing_properties: existingProps,
    missing_properties: missingProps
  };
}

/**
 * Adds any missing Master SKU columns to the target Notion database.
 */
export async function setupNotionSchema() {
  const cfg = getNotionConfig();
  const check = await testNotionConnection();

  if (check.missing_properties.length === 0) {
    return {
      ok: true,
      added: [],
      message: 'Semua kolom yang dibutuhkan sudah tersedia di database Notion.'
    };
  }

  const propertiesToAdd = {};
  for (const name of check.missing_properties) {
    propertiesToAdd[name] = EXPECTED_SCHEMA[name];
  }

  try {
    await notionFetch(`/databases/${cfg.database_id}`, {
      method: 'PATCH',
      body: { properties: propertiesToAdd }
    });
  } catch (err) {
    if (err.status === 400) {
      const fallbackProps = {};
      for (const [name, schema] of Object.entries(propertiesToAdd)) {
        if (schema?.number) {
          fallbackProps[name] = { number: { format: 'number' } };
        } else {
          fallbackProps[name] = schema;
        }
      }
      await notionFetch(`/databases/${cfg.database_id}`, {
        method: 'PATCH',
        body: { properties: fallbackProps }
      });
    } else {
      throw err;
    }
  }

  return {
    ok: true,
    added: check.missing_properties,
    message: `${check.missing_properties.length} kolom berhasil ditambahkan ke database Notion.`
  };
}

/**
 * Sets a professional cover banner, icon, and description on the Notion database.
 */
export async function beautifyNotionDatabase() {
  const cfg = getNotionConfig();
  if (!cfg.api_key || !cfg.database_id) {
    const err = new Error('Token Notion dan Database ID wajib diisi.');
    err.status = 400;
    throw err;
  }

  await notionFetch(`/databases/${cfg.database_id}`, {
    method: 'PATCH',
    body: {
      icon: { type: 'emoji', emoji: '📦' },
      cover: {
        type: 'external',
        external: {
          url: 'https://images.unsplash.com/photo-1557683316-973673baf926?auto=format&fit=crop&w=1600&q=80'
        }
      },
      description: [
        {
          type: 'text',
          text: {
            content:
              'Single Source of Truth — Master Katalog Produk & Nomor SKU. Gunakan View "Group by SKU Induk" untuk tampilan ringkas.'
          }
        }
      ]
    }
  });

  return {
    ok: true,
    message: 'Cover, icon, dan deskripsi profesional berhasil dipasang di Notion.'
  };
}

/**
 * Archives (soft-deletes) a Notion page by ID.
 */
export async function archiveNotionPage(pageId) {
  if (!pageId) return { ok: false };
  await notionFetch(`/pages/${pageId}`, {
    method: 'PATCH',
    body: { archived: true }
  });
  return { ok: true };
}

function buildNotionProperties(item, titlePropName) {
  const props = {
    [titlePropName]: {
      title: [{ text: { content: item.sku } }]
    },
    'SKU Induk': {
      rich_text: item.parent_sku ? [{ text: { content: item.parent_sku } }] : []
    },
    'Tipe SKU': {
      select: { name: item.sku_type || 'tunggal' }
    },
    'Nama Produk': {
      rich_text: item.product_name ? [{ text: { content: item.product_name } }] : []
    },
    Varian: {
      rich_text: item.variant_name ? [{ text: { content: item.variant_name } }] : []
    },
    'Alias Packing': {
      rich_text: item.packing_alias ? [{ text: { content: item.packing_alias } }] : []
    },
    'Harga Jual': {
      number: item.sell_price !== null && item.sell_price !== undefined ? Number(item.sell_price) : null
    },
    'Harga Modal': {
      number: item.cost_price !== null && item.cost_price !== undefined ? Number(item.cost_price) : null
    },
    Catatan: {
      rich_text: item.notes ? [{ text: { content: item.notes } }] : []
    },
    Aktif: {
      checkbox: Boolean(item.is_active)
    }
  };

  if (item.category) {
    props.Kategori = { select: { name: item.category } };
  } else {
    props.Kategori = { select: null };
  }

  return props;
}

async function queryAllNotionPages(databaseId) {
  const pages = [];
  let cursor = undefined;

  while (true) {
    const res = await notionFetch(`/databases/${databaseId}/query`, {
      method: 'POST',
      body: cursor ? { start_cursor: cursor, page_size: 100 } : { page_size: 100 }
    });
    pages.push(...(res.results || []));
    if (!res.has_more || !res.next_cursor) break;
    cursor = res.next_cursor;
  }

  return pages;
}

function extractPlainText(prop) {
  if (!prop) return '';
  if (prop.type === 'title') {
    return (prop.title || []).map((t) => t.plain_text).join('').trim();
  }
  if (prop.type === 'rich_text') {
    return (prop.rich_text || []).map((t) => t.plain_text).join('').trim();
  }
  if (prop.type === 'select') {
    return prop.select?.name?.trim() || '';
  }
  return '';
}

/**
 * Pushes local SKUs to Notion (creates new pages or updates existing pages).
 */
export async function pushToNotion({ onlyPending = true } = {}) {
  const cfg = getNotionConfig();
  const dbCheck = await testNotionConnection();
  const titlePropName = dbCheck.title_property;

  if (dbCheck.missing_properties.length > 0) {
    await setupNotionSchema();
  }

  const allLocal = listSkus();
  const targets = onlyPending
    ? allLocal.filter((item) => item.sync_status !== 'synced')
    : allLocal;

  if (targets.length === 0) {
    return {
      total: 0,
      created: 0,
      updated: 0,
      failed: 0,
      errors: [],
      first_error: ''
    };
  }

  syncProgress.running = true;
  syncProgress.action = 'push';
  syncProgress.total = targets.length;
  syncProgress.processed = 0;
  syncProgress.created = 0;
  syncProgress.updated = 0;
  syncProgress.failed = 0;
  syncProgress.first_error = '';

  let created = 0;
  let updated = 0;
  let failed = 0;
  const errors = [];

  try {
    // Index existing Notion pages by normalized SKU so we avoid duplicate pages
    const existingPages = await queryAllNotionPages(cfg.database_id);
    const notionPageBySku = new Map();
    for (const page of existingPages) {
      const skuText = normalizeSku(extractPlainText(page.properties?.[titlePropName]));
      if (skuText) {
        notionPageBySku.set(skuText, page.id);
      }
    }

    for (const item of targets) {
      try {
        const properties = buildNotionProperties(item, titlePropName);
        const pageId = item.notion_page_id || notionPageBySku.get(item.sku_normalized);
        const now = new Date().toISOString();

        if (pageId) {
          await notionFetch(`/pages/${pageId}`, {
            method: 'PATCH',
            body: { properties }
          });
          updateSku(
            item.id,
            {
              notion_page_id: pageId,
              notion_synced_at: now,
              sync_status: 'synced',
              sync_error: ''
            },
            { skipResetSync: true }
          );
          updated++;
        } else {
          const createdPage = await notionFetch('/pages', {
            method: 'POST',
            body: {
              parent: { database_id: cfg.database_id },
              properties
            }
          });
          updateSku(
            item.id,
            {
              notion_page_id: createdPage.id,
              notion_synced_at: now,
              sync_status: 'synced',
              sync_error: ''
            },
            { skipResetSync: true }
          );
          created++;
        }
      } catch (err) {
        failed++;
        if (!syncProgress.first_error) {
          syncProgress.first_error = err.message;
        }
        errors.push({ sku: item.sku, message: err.message });
        updateSku(
          item.id,
          {
            sync_status: 'error',
            sync_error: err.message
          },
          { skipResetSync: true }
        );
      } finally {
        syncProgress.processed++;
        syncProgress.created = created;
        syncProgress.updated = updated;
        syncProgress.failed = failed;
      }
    }

    saveNotionConfig({ last_sync_at: new Date().toISOString() });
  } finally {
    syncProgress.running = false;
  }

  return {
    total: targets.length,
    created,
    updated,
    failed,
    errors,
    first_error: errors[0]?.message || ''
  };
}

/**
 * Pulls all pages from the Notion database and upserts them into local SQLite.
 */
export async function pullFromNotion() {
  const cfg = getNotionConfig();
  const dbCheck = await testNotionConnection();
  const titlePropName = dbCheck.title_property;
  const pages = await queryAllNotionPages(cfg.database_id);
  const now = new Date().toISOString();

  const rowsToUpsert = [];
  for (const page of pages) {
    const props = page.properties || {};
    const sku = normalizeSku(extractPlainText(props[titlePropName]));
    if (!sku) continue;

    const productName = extractPlainText(props['Nama Produk']) || sku;
    const parentSku = normalizeSku(extractPlainText(props['SKU Induk']));
    const skuType = extractPlainText(props['Tipe SKU']).toLowerCase() || (parentSku ? 'varian' : 'tunggal');
    const variantName = extractPlainText(props['Varian']);
    const category = extractPlainText(props['Kategori']);
    const packingAlias = extractPlainText(props['Alias Packing']);
    const sellPrice = props['Harga Jual']?.number ?? null;
    const costPrice = props['Harga Modal']?.number ?? null;
    const notes = extractPlainText(props['Catatan']);
    const isActive = props['Aktif']?.type === 'checkbox' ? props['Aktif'].checkbox : true;

    rowsToUpsert.push({
      sku,
      parent_sku: parentSku,
      sku_type: skuType,
      product_name: productName,
      variant_name: variantName,
      category,
      packing_alias: packingAlias,
      sell_price: sellPrice,
      cost_price: costPrice,
      notes,
      is_active: isActive,
      notion_page_id: page.id,
      notion_synced_at: now,
      sync_status: 'synced',
      sync_error: ''
    });
  }

  const result = bulkUpsertSkus(rowsToUpsert, 'update');

  // Ensure notion_page_id & synced status are stamped on updated rows too
  for (const row of rowsToUpsert) {
    const existing = getSkuByCode(row.sku);
    if (existing) {
      updateSku(
        existing.id,
        {
          notion_page_id: row.notion_page_id,
          notion_synced_at: now,
          sync_status: 'synced',
          sync_error: ''
        },
        { skipResetSync: true }
      );
    }
  }

  saveNotionConfig({ last_sync_at: now });

  return {
    total_notion: pages.length,
    ...result
  };
}
