import fs from 'node:fs';
import path from 'node:path';
import { createHmac } from 'node:crypto';
import {
  getDataDir,
  getSkuByCode,
  updateSku,
  upsertShopeeOrder,
  normalizeSku
} from './db.js';

const SHOPEE_HOSTS = {
  live: 'https://partner.shopeemobile.com',
  sandbox: 'https://partner.test-stable.shopeemobile.com'
};

function getConfigPath() {
  return path.join(getDataDir(), 'shopee-config.json');
}

function maskSecret(secret) {
  if (!secret) return '';
  if (secret.length <= 10) return '****';
  return `${secret.slice(0, 4)}****${secret.slice(-4)}`;
}

/**
 * Generates lowercase hex HMAC-SHA256 signature for Shopee Open Platform v2.
 */
export function generateShopeeSign(partnerKey, baseString) {
  return createHmac('sha256', String(partnerKey)).update(String(baseString)).digest('hex');
}

export function getShopeeConfig() {
  const cfgPath = getConfigPath();
  let fileCfg = {};
  if (fs.existsSync(cfgPath)) {
    try {
      fileCfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    } catch {
      fileCfg = {};
    }
  }

  return {
    partner_id: String(fileCfg.partner_id || process.env.SHOPEE_PARTNER_ID || '').trim(),
    partner_key: String(fileCfg.partner_key || process.env.SHOPEE_PARTNER_KEY || '').trim(),
    env: fileCfg.env === 'sandbox' ? 'sandbox' : 'live',
    redirect_url: String(fileCfg.redirect_url || 'https://example.com').trim(),
    shop_id: String(fileCfg.shop_id || '').trim(),
    shop_name: String(fileCfg.shop_name || '').trim(),
    access_token: String(fileCfg.access_token || '').trim(),
    refresh_token: String(fileCfg.refresh_token || '').trim(),
    token_expires_at: Number(fileCfg.token_expires_at || 0),
    auto_sync_stock: fileCfg.auto_sync_stock !== undefined ? Boolean(fileCfg.auto_sync_stock) : true,
    auto_deduct_stock: fileCfg.auto_deduct_stock !== undefined ? Boolean(fileCfg.auto_deduct_stock) : true,
    auto_sync_orders: fileCfg.auto_sync_orders !== undefined ? Boolean(fileCfg.auto_sync_orders) : true,
    auto_sync_interval_min: Math.max(1, Math.min(60, Number(fileCfg.auto_sync_interval_min || 2))),
    last_product_sync_at: fileCfg.last_product_sync_at || '',
    last_order_sync_at: fileCfg.last_order_sync_at || ''
  };
}

export function getPublicShopeeConfig() {
  const cfg = getShopeeConfig();
  return {
    configured: Boolean(cfg.partner_id && cfg.partner_key),
    connected: Boolean(cfg.shop_id && cfg.access_token),
    partner_id: cfg.partner_id,
    partner_key_masked: maskSecret(cfg.partner_key),
    env: cfg.env,
    redirect_url: cfg.redirect_url,
    shop_id: cfg.shop_id,
    shop_name: cfg.shop_name,
    token_expires_at: cfg.token_expires_at,
    auto_sync_stock: cfg.auto_sync_stock,
    auto_deduct_stock: cfg.auto_deduct_stock,
    auto_sync_orders: cfg.auto_sync_orders,
    auto_sync_interval_min: cfg.auto_sync_interval_min,
    auto_sync_state: getShopeeAutoSyncState(),
    last_product_sync_at: cfg.last_product_sync_at,
    last_order_sync_at: cfg.last_order_sync_at
  };
}

export function saveShopeeConfig(payload = {}) {
  const current = getShopeeConfig();
  const nextPartnerKey =
    payload.partner_key !== undefined &&
    String(payload.partner_key).trim() !== '' &&
    !String(payload.partner_key).includes('****')
      ? String(payload.partner_key).trim()
      : current.partner_key;

  const next = {
    partner_id:
      payload.partner_id !== undefined ? String(payload.partner_id).trim() : current.partner_id,
    partner_key: nextPartnerKey,
    env: payload.env === 'sandbox' ? 'sandbox' : payload.env === 'live' ? 'live' : current.env,
    redirect_url:
      payload.redirect_url !== undefined
        ? String(payload.redirect_url).trim() || 'https://example.com'
        : current.redirect_url,
    shop_id: payload.shop_id !== undefined ? String(payload.shop_id).trim() : current.shop_id,
    shop_name: payload.shop_name !== undefined ? String(payload.shop_name).trim() : current.shop_name,
    access_token: payload.access_token !== undefined ? String(payload.access_token).trim() : current.access_token,
    refresh_token: payload.refresh_token !== undefined ? String(payload.refresh_token).trim() : current.refresh_token,
    token_expires_at:
      payload.token_expires_at !== undefined ? Number(payload.token_expires_at || 0) : current.token_expires_at,
    auto_sync_stock:
      payload.auto_sync_stock !== undefined ? Boolean(payload.auto_sync_stock) : current.auto_sync_stock,
    auto_deduct_stock:
      payload.auto_deduct_stock !== undefined ? Boolean(payload.auto_deduct_stock) : current.auto_deduct_stock,
    auto_sync_orders:
      payload.auto_sync_orders !== undefined ? Boolean(payload.auto_sync_orders) : current.auto_sync_orders,
    auto_sync_interval_min:
      payload.auto_sync_interval_min !== undefined
        ? Math.max(1, Math.min(60, Number(payload.auto_sync_interval_min) || 2))
        : current.auto_sync_interval_min,
    last_product_sync_at:
      payload.last_product_sync_at !== undefined ? payload.last_product_sync_at : current.last_product_sync_at,
    last_order_sync_at:
      payload.last_order_sync_at !== undefined ? payload.last_order_sync_at : current.last_order_sync_at
  };

  const targetDir = getDataDir();
  fs.mkdirSync(targetDir, { recursive: true });
  fs.writeFileSync(getConfigPath(), JSON.stringify(next, null, 2), 'utf8');
  return getPublicShopeeConfig();
}

function getHost(env) {
  return SHOPEE_HOSTS[env === 'sandbox' ? 'sandbox' : 'live'];
}

/**
 * Builds the OAuth authorization URL for connecting a Shopee shop.
 */
export function buildShopeeAuthUrl() {
  const cfg = getShopeeConfig();
  if (!cfg.partner_id || !cfg.partner_key) {
    const err = new Error('Partner ID dan Partner Key Shopee wajib diisi terlebih dahulu.');
    err.status = 400;
    throw err;
  }

  const apiPath = '/api/v2/shop/auth_partner';
  const timestamp = Math.floor(Date.now() / 1000);
  const baseString = `${cfg.partner_id}${apiPath}${timestamp}`;
  const sign = generateShopeeSign(cfg.partner_key, baseString);
  const host = getHost(cfg.env);

  const url = `${host}${apiPath}?partner_id=${encodeURIComponent(cfg.partner_id)}&redirect=${encodeURIComponent(cfg.redirect_url)}&timestamp=${timestamp}&sign=${sign}`;
  return { url, timestamp, sign };
}

async function shopeePublicPost(apiPath, bodyObj, cfg = getShopeeConfig()) {
  const timestamp = Math.floor(Date.now() / 1000);
  const baseString = `${cfg.partner_id}${apiPath}${timestamp}`;
  const sign = generateShopeeSign(cfg.partner_key, baseString);
  const host = getHost(cfg.env);

  const url = `${host}${apiPath}?partner_id=${encodeURIComponent(cfg.partner_id)}&timestamp=${timestamp}&sign=${sign}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(bodyObj)
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || (data.error && data.error !== '')) {
    const resultList = data?.response?.result_list;
    let detailMsg = '';
    if (Array.isArray(resultList) && resultList.length > 0) {
      const fails = resultList
        .map((r) => {
          const reason = r.fail_message || r.fail_error;
          return reason ? `${r.order_sn || ''}: ${reason}`.trim() : '';
        })
        .filter(Boolean);
      if (fails.length > 0) {
        detailMsg = ` (${fails.slice(0, 3).join('; ')})`;
      }
    }
    const baseMsg = data.message || data.error || `Shopee API error (${res.status})`;
    const err = new Error(`${baseMsg}${detailMsg}`);
    err.status = res.status >= 400 ? res.status : 400;
    throw err;
  }
  return data;
}

/**
 * Exchanges the OAuth authorization code for access_token & refresh_token.
 */
export async function exchangeShopeeCode(code, shopId) {
  const cfg = getShopeeConfig();
  if (!cfg.partner_id || !cfg.partner_key) {
    throw new Error('Partner ID dan Partner Key belum dikonfigurasi.');
  }
  if (!code || !shopId) {
    throw new Error('Parameter code atau shop_id tidak ditemukan.');
  }

  const data = await shopeePublicPost(
    '/api/v2/auth/token/get',
    {
      code: String(code),
      shop_id: Number(shopId),
      partner_id: Number(cfg.partner_id)
    },
    cfg
  );

  const expiresAt = Math.floor(Date.now() / 1000) + Number(data.expire_in || 14400);
  saveShopeeConfig({
    shop_id: String(shopId),
    access_token: data.access_token || '',
    refresh_token: data.refresh_token || '',
    token_expires_at: expiresAt
  });

  // Fetch shop name for display
  try {
    const info = await shopeeShopRequest('/api/v2/shop/get_shop_info');
    if (info?.shop_name) {
      saveShopeeConfig({ shop_name: info.shop_name });
    }
  } catch {
    // non-fatal if shop_info fails
  }

  return getPublicShopeeConfig();
}

/**
 * Refreshes an expired Shopee access_token using refresh_token.
 */
export async function refreshShopeeToken() {
  const cfg = getShopeeConfig();
  if (!cfg.partner_id || !cfg.partner_key || !cfg.refresh_token || !cfg.shop_id) {
    const err = new Error('Koneksi toko Shopee belum lengkap. Silakan hubungkan ulang toko Anda.');
    err.status = 400;
    throw err;
  }

  const data = await shopeePublicPost(
    '/api/v2/auth/access_token/get',
    {
      refresh_token: cfg.refresh_token,
      shop_id: Number(cfg.shop_id),
      partner_id: Number(cfg.partner_id)
    },
    cfg
  );

  const expiresAt = Math.floor(Date.now() / 1000) + Number(data.expire_in || 14400);
  saveShopeeConfig({
    access_token: data.access_token || '',
    refresh_token: data.refresh_token || cfg.refresh_token,
    token_expires_at: expiresAt
  });

  return getShopeeConfig();
}

/**
 * Executes an authenticated Shop-level Shopee Open Platform v2 request.
 */
export async function shopeeShopRequest(apiPath, { method = 'GET', query = {}, body } = {}) {
  let cfg = getShopeeConfig();
  if (!cfg.partner_id || !cfg.partner_key || !cfg.access_token || !cfg.shop_id) {
    const err = new Error('Toko Shopee belum terhubung. Silakan klik "Hubungkan Toko Shopee" terlebih dahulu.');
    err.status = 400;
    throw err;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (cfg.token_expires_at && nowSec >= cfg.token_expires_at - 300 && cfg.refresh_token) {
    cfg = await refreshShopeeToken();
  }

  const makeCall = async (activeCfg) => {
    const timestamp = Math.floor(Date.now() / 1000);
    const baseString = `${activeCfg.partner_id}${apiPath}${timestamp}${activeCfg.access_token}${activeCfg.shop_id}`;
    const sign = generateShopeeSign(activeCfg.partner_key, baseString);
    const host = getHost(activeCfg.env);

    const params = new URLSearchParams({
      partner_id: activeCfg.partner_id,
      timestamp: String(timestamp),
      access_token: activeCfg.access_token,
      shop_id: activeCfg.shop_id,
      sign
    });
    for (const [k, v] of Object.entries(query || {})) {
      if (v !== undefined && v !== null && v !== '') {
        params.set(k, String(v));
      }
    }

    const res = await fetch(`${host}${apiPath}?${params.toString()}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined
    });
    const data = await res.json().catch(() => ({}));
    return { res, data };
  };

  let { res, data } = await makeCall(cfg);
  if ((res.status === 401 || data?.error === 'error_auth') && cfg.refresh_token) {
    cfg = await refreshShopeeToken();
    ({ res, data } = await makeCall(cfg));
  }

  if (!res.ok || (data.error && data.error !== '')) {
    const resultList = data?.response?.result_list;
    let detailMsg = '';
    if (Array.isArray(resultList) && resultList.length > 0) {
      const fails = resultList
        .map((r) => {
          const reason = r.fail_message || r.fail_error;
          return reason ? `${r.order_sn || ''}: ${reason}`.trim() : '';
        })
        .filter(Boolean);
      if (fails.length > 0) {
        detailMsg = ` (${fails.slice(0, 3).join('; ')})`;
      }
    }
    const baseMsg = data.message || data.error || `Shopee API error (${res.status})`;
    const err = new Error(`${baseMsg}${detailMsg}`);
    err.status = res.status >= 400 ? res.status : 400;
    throw err;
  }

  return data.response !== undefined ? data.response : data;
}

function extractShopeeStock(stockInfoV2) {
  const sellerStock = stockInfoV2?.seller_stock;
  if (Array.isArray(sellerStock) && sellerStock.length > 0) {
    return Number(sellerStock[0].stock ?? 0);
  }
  const summary = stockInfoV2?.summary_info;
  if (summary && summary.total_available_stock !== undefined) {
    return Number(summary.total_available_stock);
  }
  return null;
}

/**
 * Syncs Shopee products, variants, and product images into local Master SKUs.
 */
export async function syncShopeeProductsAndImages({ pullStockIfZero = true } = {}) {
  const itemIds = [];
  let offset = 0;

  while (true) {
    const listResp = await shopeeShopRequest('/api/v2/product/get_item_list', {
      query: { offset, page_size: 50, item_status: 'NORMAL' }
    });
    const items = listResp?.item || [];
    for (const it of items) {
      if (it.item_id) itemIds.push(it.item_id);
    }
    if (!listResp?.has_next_page) break;
    offset = listResp.next_offset ?? offset + 50;
  }

  const nowIso = new Date().toISOString();
  let matched = 0;
  let unmatched = 0;
  let imagesUpdated = 0;

  for (let i = 0; i < itemIds.length; i += 50) {
    const chunk = itemIds.slice(i, i + 50);
    const baseResp = await shopeeShopRequest('/api/v2/product/get_item_base_info', {
      query: { item_id_list: chunk.join(',') }
    });
    const baseItems = baseResp?.item_list || [];

    for (const item of baseItems) {
      const baseImage = item.image?.image_url_list?.[0] || '';

      if (item.has_model) {
        const modelResp = await shopeeShopRequest('/api/v2/product/get_model_list', {
          query: { item_id: item.item_id }
        });
        const models = modelResp?.model || [];
        const tierVars = modelResp?.tier_variation || [];

        for (const model of models) {
          const skuCode = normalizeSku(model.model_sku || item.item_sku);
          if (!skuCode) {
            unmatched++;
            continue;
          }
          const local = getSkuByCode(skuCode);
          if (!local) {
            unmatched++;
            continue;
          }

          let modelImage = baseImage;
          if (Array.isArray(model.tier_index) && tierVars[0]?.option_list) {
            const optIdx = model.tier_index[0];
            const optImg = tierVars[0].option_list[optIdx]?.image?.image_url;
            if (optImg) modelImage = optImg;
          }

          const patch = {
            shopee_item_id: String(item.item_id),
            shopee_model_id: String(model.model_id),
            shopee_synced_at: nowIso
          };
          if (modelImage) {
            patch.image_url = modelImage;
            imagesUpdated++;
          }
          if (pullStockIfZero && Number(local.stock_qty || 0) === 0) {
            const spStock = extractShopeeStock(model.stock_info_v2);
            if (spStock !== null && spStock > 0) patch.stock_qty = spStock;
          }

          updateSku(local.id, patch, { skipResetSync: true });
          matched++;
        }
      } else {
        const skuCode = normalizeSku(item.item_sku);
        const local = skuCode ? getSkuByCode(skuCode) : null;
        if (!local) {
          unmatched++;
          continue;
        }

        const patch = {
          shopee_item_id: String(item.item_id),
          shopee_model_id: '0',
          shopee_synced_at: nowIso
        };
        if (baseImage) {
          patch.image_url = baseImage;
          imagesUpdated++;
        }
        if (pullStockIfZero && Number(local.stock_qty || 0) === 0) {
          const spStock = extractShopeeStock(item.stock_info_v2);
          if (spStock !== null && spStock > 0) patch.stock_qty = spStock;
        }

        updateSku(local.id, patch, { skipResetSync: true });
        matched++;
      }
    }
  }

  saveShopeeConfig({ last_product_sync_at: nowIso });
  return {
    total_shopee_items: itemIds.length,
    matched,
    unmatched,
    images_updated: imagesUpdated
  };
}

/**
 * Pushes local stock_qty of a mapped SKU to Shopee via v2.product.update_stock.
 */
export async function pushStockToShopee(skuItem) {
  if (!skuItem?.shopee_item_id) {
    const err = new Error(`SKU ${skuItem?.sku || ''} belum ter-mapping ke produk Shopee.`);
    err.status = 400;
    throw err;
  }

  const stock = Math.max(0, Math.round(Number(skuItem.stock_qty || 0)));
  const modelId = skuItem.shopee_model_id ? Number(skuItem.shopee_model_id) : 0;

  const resp = await shopeeShopRequest('/api/v2/product/update_stock', {
    method: 'POST',
    body: {
      item_id: Number(skuItem.shopee_item_id),
      stock_list: [
        {
          model_id: modelId,
          seller_stock: [{ stock }]
        }
      ]
    }
  });

  updateSku(
    skuItem.id,
    { shopee_synced_at: new Date().toISOString() },
    { skipResetSync: true }
  );

  return {
    ok: true,
    sku: skuItem.sku,
    stock,
    response: resp
  };
}

async function fetchOrderSnsByQuery(baseQuery, maxPages = 20) {
  const found = [];
  let cursor = '';
  for (let page = 0; page < maxPages; page++) {
    const listResp = await shopeeShopRequest('/api/v2/order/get_order_list', {
      query: {
        ...baseQuery,
        page_size: 100,
        cursor
      }
    });
    const list = listResp?.order_list || [];
    for (const o of list) {
      if (o.order_sn) found.push(o.order_sn);
    }
    if (!listResp?.more || !listResp?.next_cursor) break;
    cursor = listResp.next_cursor;
  }
  return found;
}

/**
 * Pulls recent Shopee orders across active fulfillment statuses + recent updates
 * and stores them in shopee_orders (deducting local stock once if enabled).
 */
export async function syncShopeeOrders({ days = 14, quick = false } = {}) {
  const cfg = getShopeeConfig();
  const clampedDays = Math.max(1, Math.min(15, Number(days) || 14));
  const timeTo = Math.floor(Date.now() / 1000);
  const timeFrom = timeTo - clampedDays * 86400;

  const orderSnSet = new Set();

  // 1. Fetch all pages for active fulfillment statuses so none are missed
  for (const status of ['READY_TO_SHIP', 'PROCESSED', 'UNPAID']) {
    const sns = await fetchOrderSnsByQuery(
      {
        time_range_field: 'create_time',
        time_from: timeFrom,
        time_to: timeTo,
        order_status: status
      },
      20
    );
    for (const sn of sns) orderSnSet.add(sn);
  }

  // 2. Also fetch recent updates across all statuses so shipped/completed/cancelled orders stay current
  const updateFrom = timeTo - (quick ? 2 : clampedDays) * 86400;
  const recentUpdatedSns = await fetchOrderSnsByQuery(
    {
      time_range_field: 'update_time',
      time_from: updateFrom,
      time_to: timeTo
    },
    quick ? 3 : 5
  );
  for (const sn of recentUpdatedSns) orderSnSet.add(sn);

  const orderSns = [...orderSnSet];

  let newOrders = 0;
  let updatedOrders = 0;
  let stockDeductedCount = 0;

  for (let i = 0; i < orderSns.length; i += 50) {
    const chunk = orderSns.slice(i, i + 50);
    const detailResp = await shopeeShopRequest('/api/v2/order/get_order_detail', {
      query: {
        order_sn_list: chunk.join(','),
        response_optional_fields:
          'buyer_username,total_amount,item_list,shipping_carrier,package_list'
      }
    });

    const orders = detailResp?.order_list || [];
    for (const o of orders) {
      const mappedItems = (o.item_list || []).map((it) => ({
        item_id: it.item_id,
        model_id: it.model_id,
        sku: normalizeSku(it.model_sku || it.item_sku),
        item_name: it.item_name || '',
        model_name: it.model_name || '',
        qty: Number(it.model_quantity_purchased || 0),
        price: Number(it.model_discounted_price || it.model_original_price || 0),
        image_url: it.image_info?.image_url || ''
      }));

      const trackingNumber = o.package_list?.[0]?.package_number || '';
      const res = upsertShopeeOrder(
        {
          order_sn: o.order_sn,
          order_status: o.order_status,
          buyer_username: o.buyer_username || '',
          total_amount: o.total_amount || 0,
          shipping_carrier: o.shipping_carrier || '',
          tracking_number: trackingNumber,
          create_time: o.create_time || 0,
          update_time: o.update_time || 0,
          items: mappedItems
        },
        { autoDeductStock: cfg.auto_deduct_stock }
      );

      if (res.is_new) newOrders++;
      else updatedOrders++;
      if (res.stock_deducted_now) stockDeductedCount++;
    }
  }

  saveShopeeConfig({ last_order_sync_at: new Date().toISOString() });

  return {
    total_fetched: orderSns.length,
    new_orders: newOrders,
    updated_orders: updatedOrders,
    stock_deducted_orders: stockDeductedCount
  };
}

// --- Background Auto-Sync Scheduler ---
const autoSyncState = {
  active: false,
  running: false,
  interval_min: 2,
  last_run_at: '',
  next_run_at: '',
  last_error: '',
  last_result: null
};
let autoSyncTimer = null;
let initialSyncTimer = null;

export function getShopeeAutoSyncState() {
  return { ...autoSyncState };
}

async function runAutoSyncTick() {
  if (autoSyncState.running) return;
  const cfg = getShopeeConfig();
  if (!cfg.auto_sync_orders || !cfg.access_token || !cfg.shop_id) return;

  autoSyncState.running = true;
  try {
    const result = await syncShopeeOrders({ days: 14, quick: true });
    autoSyncState.last_run_at = new Date().toISOString();
    autoSyncState.last_result = result;
    autoSyncState.last_error = '';
    if (result.new_orders > 0 || result.stock_deducted_orders > 0) {
      console.log(
        `[Shopee Auto-Sync] ${result.total_fetched} pesanan (${result.new_orders} baru, ${result.stock_deducted_orders} potong stok)`
      );
    }
  } catch (err) {
    autoSyncState.last_error = err.message || 'Auto-sync error';
    console.warn(`[Shopee Auto-Sync] Gagal: ${autoSyncState.last_error}`);
  } finally {
    autoSyncState.running = false;
    const ms = Math.max(1, Math.min(60, Number(cfg.auto_sync_interval_min || 2))) * 60_000;
    autoSyncState.next_run_at = autoSyncState.active ? new Date(Date.now() + ms).toISOString() : '';
  }
}

export function stopShopeeAutoSync() {
  if (autoSyncTimer) {
    clearInterval(autoSyncTimer);
    autoSyncTimer = null;
  }
  if (initialSyncTimer) {
    clearTimeout(initialSyncTimer);
    initialSyncTimer = null;
  }
  autoSyncState.active = false;
  autoSyncState.next_run_at = '';
}

export function startShopeeAutoSync({ runInitial = true } = {}) {
  stopShopeeAutoSync();
  const cfg = getShopeeConfig();
  if (!cfg.auto_sync_orders || !cfg.access_token || !cfg.shop_id) {
    autoSyncState.active = false;
    return getShopeeAutoSyncState();
  }

  const intervalMin = Math.max(1, Math.min(60, Number(cfg.auto_sync_interval_min || 2)));
  const ms = intervalMin * 60_000;
  autoSyncState.active = true;
  autoSyncState.interval_min = intervalMin;
  autoSyncState.next_run_at = new Date(Date.now() + ms).toISOString();

  autoSyncTimer = setInterval(runAutoSyncTick, ms);
  if (typeof autoSyncTimer.unref === 'function') autoSyncTimer.unref();

  if (runInitial) {
    initialSyncTimer = setTimeout(runAutoSyncTick, 5000);
    if (typeof initialSyncTimer.unref === 'function') initialSyncTimer.unref();
  }

  return getShopeeAutoSyncState();
}

export function restartShopeeAutoSync() {
  if (process.env.NODE_ENV === 'test') return getShopeeAutoSyncState();
  return startShopeeAutoSync({ runInitial: true });
}

// --- Chunked Historical Order Backfill (Non-Stock-Deducting) ---
const backfillState = {
  running: false,
  done: false,
  error: '',
  total_chunks: 0,
  completed_chunks: 0,
  total_orders_found: 0,
  processed_orders: 0,
  new_orders: 0,
  updated_orders: 0,
  current_range: ''
};

export function getShopeeBackfillState() {
  return { ...backfillState };
}

function formatDateId(unixSec) {
  const d = new Date(unixSec * 1000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function startShopeeBackfill({ days = 30, chunkDays = 3 } = {}) {
  if (backfillState.running) {
    return getShopeeBackfillState();
  }

  const cfg = getShopeeConfig();
  if (!cfg.partner_id || !cfg.partner_key || !cfg.access_token || !cfg.shop_id) {
    const err = new Error('Toko Shopee belum terhubung. Silakan hubungkan toko Shopee terlebih dahulu.');
    err.status = 400;
    throw err;
  }

  const totalDays = Math.max(1, Math.min(90, Number(days) || 30));
  const stepDays = Math.max(1, Math.min(14, Number(chunkDays) || 3));
  const nowSec = Math.floor(Date.now() / 1000);
  const startSec = nowSec - totalDays * 86400;

  const windows = [];
  for (let t = startSec; t < nowSec; t += stepDays * 86400) {
    const winEnd = Math.min(nowSec, t + stepDays * 86400);
    windows.push([t, winEnd]);
  }

  backfillState.running = true;
  backfillState.done = false;
  backfillState.error = '';
  backfillState.total_chunks = windows.length;
  backfillState.completed_chunks = 0;
  backfillState.total_orders_found = 0;
  backfillState.processed_orders = 0;
  backfillState.new_orders = 0;
  backfillState.updated_orders = 0;
  backfillState.current_range = '';

  (async () => {
    try {
      for (const [winFrom, winTo] of windows) {
        backfillState.current_range = `${formatDateId(winFrom)} s/d ${formatDateId(winTo)}`;
        const sns = await fetchOrderSnsByQuery(
          {
            time_range_field: 'create_time',
            time_from: winFrom,
            time_to: winTo
          },
          50
        );
        const uniqueSns = [...new Set(sns)];
        backfillState.total_orders_found += uniqueSns.length;

        for (let i = 0; i < uniqueSns.length; i += 50) {
          const chunk = uniqueSns.slice(i, i + 50);
          const detailResp = await shopeeShopRequest('/api/v2/order/get_order_detail', {
            query: {
              order_sn_list: chunk.join(','),
              response_optional_fields:
                'buyer_username,total_amount,item_list,shipping_carrier,package_list'
            }
          });

          const orders = detailResp?.order_list || [];
          for (const o of orders) {
            const mappedItems = (o.item_list || []).map((it) => ({
              item_id: it.item_id,
              model_id: it.model_id,
              sku: normalizeSku(it.model_sku || it.item_sku),
              item_name: it.item_name || '',
              model_name: it.model_name || '',
              qty: Number(it.model_quantity_purchased || 0),
              price: Number(it.model_discounted_price || it.model_original_price || 0),
              image_url: it.image_info?.image_url || ''
            }));
            const trackingNumber = o.package_list?.[0]?.package_number || '';
            const res = upsertShopeeOrder(
              {
                order_sn: o.order_sn,
                order_status: o.order_status,
                buyer_username: o.buyer_username || '',
                total_amount: o.total_amount || 0,
                shipping_carrier: o.shipping_carrier || '',
                tracking_number: trackingNumber,
                create_time: o.create_time || 0,
                update_time: o.update_time || 0,
                items: mappedItems
              },
              { autoDeductStock: false }
            );
            backfillState.processed_orders++;
            if (res.is_new) backfillState.new_orders++;
            else backfillState.updated_orders++;
          }
        }
        backfillState.completed_chunks++;
      }

      saveShopeeConfig({ last_order_sync_at: new Date().toISOString() });
      backfillState.running = false;
      backfillState.done = true;
      backfillState.current_range = '';
    } catch (err) {
      backfillState.error = err.message || 'Gagal menarik riwayat pesanan Shopee.';
      backfillState.running = false;
    }
  })();

  return getShopeeBackfillState();
}

/**
 * Executes an authenticated Shop-level Shopee API request that returns binary data (e.g., PDF).
 */
export async function shopeeShopBinaryRequest(apiPath, { method = 'POST', query = {}, body } = {}) {
  let cfg = getShopeeConfig();
  if (!cfg.partner_id || !cfg.partner_key || !cfg.access_token || !cfg.shop_id) {
    const err = new Error('Toko Shopee belum terhubung. Silakan hubungkan toko Shopee terlebih dahulu.');
    err.status = 400;
    throw err;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (cfg.token_expires_at && nowSec >= cfg.token_expires_at - 300 && cfg.refresh_token) {
    cfg = await refreshShopeeToken();
  }

  const makeCall = async (activeCfg) => {
    const timestamp = Math.floor(Date.now() / 1000);
    const baseString = `${activeCfg.partner_id}${apiPath}${timestamp}${activeCfg.access_token}${activeCfg.shop_id}`;
    const sign = generateShopeeSign(activeCfg.partner_key, baseString);
    const host = getHost(activeCfg.env);

    const params = new URLSearchParams({
      partner_id: activeCfg.partner_id,
      timestamp: String(timestamp),
      access_token: activeCfg.access_token,
      shop_id: activeCfg.shop_id,
      sign
    });
    for (const [k, v] of Object.entries(query || {})) {
      if (v !== undefined && v !== null && v !== '') {
        params.set(k, String(v));
      }
    }

    const res = await fetch(`${host}${apiPath}?${params.toString()}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined
    });
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('application/json') || contentType.includes('text/')) {
      const data = await res.json().catch(() => ({}));
      return { res, isJson: true, data, buffer: null };
    }
    const buf = Buffer.from(await res.arrayBuffer());
    return { res, isJson: false, data: null, buffer: buf };
  };

  let result = await makeCall(cfg);
  if ((result.res.status === 401 || result.data?.error === 'error_auth') && cfg.refresh_token) {
    cfg = await refreshShopeeToken();
    result = await makeCall(cfg);
  }

  if (result.isJson) {
    const data = result.data || {};
    const err = new Error(
      data.message || data.error || `Shopee API error (${result.res.status})`
    );
    err.status = result.res.status >= 400 ? result.res.status : 400;
    throw err;
  }

  if (!result.res.ok || !result.buffer || result.buffer.length === 0) {
    const err = new Error(`Gagal mengunduh dokumen Shopee (${result.res.status})`);
    err.status = result.res.status >= 400 ? result.res.status : 500;
    throw err;
  }

  return result.buffer;
}

/**
 * Fetches rich order + shipping document metadata (tracking number, sort codes, recipient, SKU packing aliases)
 * for one or more Shopee order_sns.
 */
export async function fetchShopeeShippingDataForOrders(orderSns = []) {
  const cleanSns = [...new Set((orderSns || []).map((s) => String(s || '').trim()).filter(Boolean))];
  if (cleanSns.length === 0) {
    const err = new Error('Pilih minimal 1 nomor pesanan Shopee.');
    err.status = 400;
    throw err;
  }

  const enrichedOrders = [];

  for (let i = 0; i < cleanSns.length; i += 50) {
    const chunk = cleanSns.slice(i, i + 50);
    const detailResp = await shopeeShopRequest('/api/v2/order/get_order_detail', {
      query: {
        order_sn_list: chunk.join(','),
        response_optional_fields:
          'buyer_username,total_amount,item_list,shipping_carrier,package_list,recipient_address,cod,message_to_seller,note,payment_method'
      }
    });

    const orders = detailResp?.order_list || [];
    for (const o of orders) {
      const pkg = o.package_list?.[0] || {};
      const packageNumber = pkg.package_number || '';
      let trackingNumber = '';

      try {
        const trackResp = await shopeeShopRequest('/api/v2/logistics/get_tracking_number', {
          query: {
            order_sn: o.order_sn,
            package_number: packageNumber || undefined
          }
        });
        trackingNumber = trackResp?.tracking_number || '';
      } catch {
        trackingNumber = '';
      }

      let docInfo = {};
      try {
        const docResp = await shopeeShopRequest(
          '/api/v2/logistics/get_shipping_document_data_info',
          {
            method: 'POST',
            body: {
              order_sn: o.order_sn,
              package_number: packageNumber || undefined,
              recipient_address_info: [
                { key: 'recipient_sort_code' },
                { key: 'sender_sort_code' },
                { key: 'return_sort_code' },
                { key: 'third_party_logistic_name' },
                { key: 'zone' },
                { key: 'deliver_area' }
              ]
            }
          }
        );
        docInfo = docResp?.shipping_document_info || docResp || {};
      } catch {
        docInfo = {};
      }

      const recipient = o.recipient_address || {};
      const items = (o.item_list || []).map((it) => {
        const skuCode = normalizeSku(it.model_sku || it.item_sku);
        const masterSku = skuCode ? getSkuByCode(skuCode) : null;
        return {
          sku: skuCode,
          item_name: it.item_name || '',
          model_name: it.model_name || '',
          packing_alias: masterSku?.packing_alias || '',
          qty: Number(it.model_quantity_purchased || 1),
          price: Number(it.model_discounted_price || it.model_original_price || 0)
        };
      });

      const finalTracking =
        trackingNumber ||
        docInfo.tracking_number ||
        packageNumber ||
        '';

      // Keep local tracking_number updated if newly resolved
      if (finalTracking) {
        try {
          upsertShopeeOrder(
            {
              order_sn: o.order_sn,
              order_status: o.order_status,
              buyer_username: o.buyer_username || '',
              total_amount: o.total_amount || 0,
              shipping_carrier: o.shipping_carrier || '',
              tracking_number: finalTracking,
              create_time: o.create_time || 0,
              update_time: o.update_time || 0,
              items: (o.item_list || []).map((it) => ({
                item_id: it.item_id,
                model_id: it.model_id,
                sku: normalizeSku(it.model_sku || it.item_sku),
                item_name: it.item_name || '',
                model_name: it.model_name || '',
                qty: Number(it.model_quantity_purchased || 0),
                price: Number(it.model_discounted_price || it.model_original_price || 0),
                image_url: it.image_info?.image_url || ''
              }))
            },
            { autoDeductStock: false }
          );
        } catch {
          // ignore local cache update error
        }
      }

      enrichedOrders.push({
        order_sn: o.order_sn,
        order_status: o.order_status || '',
        shipping_carrier:
          docInfo.third_party_logistic_name || o.shipping_carrier || 'SPX Express',
        tracking_number: finalTracking,
        package_number: packageNumber,
        cod: Boolean(o.cod),
        total_amount: Number(o.total_amount || 0),
        buyer_username: o.buyer_username || '',
        recipient_name: recipient.name || o.buyer_username || '',
        recipient_phone: recipient.phone || '',
        recipient_address: recipient.full_address || '',
        message_to_seller: o.message_to_seller || o.note || '',
        sort_code:
          docInfo.recipient_sort_code?.first_recipient_sort_code ||
          docInfo.recipient_sort_code ||
          docInfo.destination_base_code ||
          docInfo.zone_code ||
          docInfo.zone ||
          '',
        deliver_area: docInfo.deliver_area || recipient.district || recipient.city || '',
        items
      });
    }
  }

  return enrichedOrders;
}

/**
 * Creates, polls, and downloads the official Shopee PDF shipping document (Mode B).
 */
export async function downloadOfficialShopeeShippingDocument(
  orderSns = [],
  { documentType = 'THERMAL_AIR_WAYBILL' } = {}
) {
  const cleanSns = [...new Set((orderSns || []).map((s) => String(s || '').trim()).filter(Boolean))];
  if (cleanSns.length === 0) {
    const err = new Error('Pilih minimal 1 nomor pesanan Shopee.');
    err.status = 400;
    throw err;
  }

  const orderList = [];
  for (let i = 0; i < cleanSns.length; i += 50) {
    const chunk = cleanSns.slice(i, i + 50);
    const detailResp = await shopeeShopRequest('/api/v2/order/get_order_detail', {
      query: {
        order_sn_list: chunk.join(','),
        response_optional_fields: 'package_list'
      }
    });

    for (const o of detailResp?.order_list || []) {
      const status = String(o.order_status || '').toUpperCase();
      if (status === 'UNPAID' || status === 'CANCELLED') {
        const err = new Error(
          `Pesanan ${o.order_sn} berstatus ${status} sehingga tidak bisa cetak resi.`
        );
        err.status = 400;
        throw err;
      }

      const packageNumber = o.package_list?.[0]?.package_number || '';
      let trackingNumber = '';
      try {
        const trackResp = await shopeeShopRequest('/api/v2/logistics/get_tracking_number', {
          query: {
            order_sn: o.order_sn,
            package_number: packageNumber || undefined
          }
        });
        trackingNumber = trackResp?.tracking_number || '';
      } catch {
        trackingNumber = '';
      }

      const entry = { order_sn: o.order_sn };
      if (packageNumber) entry.package_number = packageNumber;
      if (trackingNumber) entry.tracking_number = trackingNumber;
      orderList.push(entry);
    }
  }

  if (orderList.length === 0) {
    const err = new Error('Pesanan tidak ditemukan di Shopee.');
    err.status = 404;
    throw err;
  }

  let activeDocType = documentType || 'THERMAL_AIR_WAYBILL';
  try {
    const paramResp = await shopeeShopRequest(
      '/api/v2/logistics/get_shipping_document_parameter',
      {
        method: 'POST',
        body: {
          order_list: orderList.map((o) => ({
            order_sn: o.order_sn,
            package_number: o.package_number
          }))
        }
      }
    );
    const firstParam = paramResp?.result_list?.[0];
    if (firstParam) {
      const selectable = Array.isArray(firstParam.selectable_shipping_document_type)
        ? firstParam.selectable_shipping_document_type
        : [];
      if (selectable.includes(activeDocType)) {
        // keep preferred docType
      } else if (firstParam.suggest_shipping_document_type) {
        activeDocType = firstParam.suggest_shipping_document_type;
      } else if (selectable.length > 0) {
        activeDocType = selectable[0];
      }
    }
  } catch {
    // proceed with default activeDocType
  }

  const createPayload = (docType) => ({
    order_list: orderList.map((o) => ({
      ...o,
      shipping_document_type: docType
    }))
  });

  const pollBody = {
    order_list: orderList.map((o) => ({
      order_sn: o.order_sn,
      package_number: o.package_number,
      shipping_document_type: activeDocType
    }))
  };

  let alreadyReady = false;
  try {
    const createResp = await shopeeShopRequest('/api/v2/logistics/create_shipping_document', {
      method: 'POST',
      body: createPayload(activeDocType)
    });
    const failedCreate = (createResp?.result_list || []).find((r) => r.fail_message || r.fail_error);
    if (failedCreate) {
      // Check if document was already generated earlier and is READY
      try {
        const preStatus = await shopeeShopRequest(
          '/api/v2/logistics/get_shipping_document_result',
          { method: 'POST', body: pollBody }
        );
        const rList = preStatus?.result_list || [];
        if (rList.length > 0 && rList.every((r) => r.status === 'READY')) {
          alreadyReady = true;
        }
      } catch {
        // ignore
      }
      if (!alreadyReady) {
        throw new Error(
          `${failedCreate.order_sn || ''}: ${failedCreate.fail_message || failedCreate.fail_error}`
        );
      }
    }
  } catch (err) {
    if (activeDocType === 'THERMAL_AIR_WAYBILL') {
      activeDocType = 'NORMAL_AIR_WAYBILL';
      pollBody.order_list.forEach((o) => {
        o.shipping_document_type = activeDocType;
      });
      await shopeeShopRequest('/api/v2/logistics/create_shipping_document', {
        method: 'POST',
        body: createPayload(activeDocType)
      });
    } else {
      throw err;
    }
  }

  if (!alreadyReady) {
    for (let attempt = 0; attempt < 6; attempt++) {
      await new Promise((r) => setTimeout(r, 700));
      try {
        const statusResp = await shopeeShopRequest(
          '/api/v2/logistics/get_shipping_document_result',
          { method: 'POST', body: pollBody }
        );
        const resultList = statusResp?.result_list || [];
        const allReady =
          resultList.length > 0 && resultList.every((r) => r.status === 'READY');
        if (allReady) break;
        const failed = resultList.find((r) => r.status === 'FAILED');
        if (failed) {
          throw new Error(failed.fail_message || `Shopee gagal membuat resi untuk ${failed.order_sn}`);
        }
      } catch (err) {
        if (attempt === 5) throw err;
      }
    }
  }

  const buffer = await shopeeShopBinaryRequest('/api/v2/logistics/download_shipping_document', {
    method: 'POST',
    body: {
      shipping_document_type: activeDocType,
      order_list: orderList.map((o) => ({
        order_sn: o.order_sn,
        package_number: o.package_number
      }))
    }
  });

  return { buffer, document_type: activeDocType };
}
