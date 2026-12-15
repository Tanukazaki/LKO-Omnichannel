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
    const err = new Error(data.message || data.error || `Shopee API error (${res.status})`);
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
    const err = new Error(data.message || data.error || `Shopee API error (${res.status})`);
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

/**
 * Pulls recent Shopee orders and stores them in shopee_orders (deducting local stock once if enabled).
 */
export async function syncShopeeOrders({ days = 14 } = {}) {
  const cfg = getShopeeConfig();
  const clampedDays = Math.max(1, Math.min(15, Number(days) || 14));
  const timeTo = Math.floor(Date.now() / 1000);
  const timeFrom = timeTo - clampedDays * 86400;

  const orderSns = [];
  let cursor = '';

  while (true) {
    const listResp = await shopeeShopRequest('/api/v2/order/get_order_list', {
      query: {
        time_range_field: 'update_time',
        time_from: timeFrom,
        time_to: timeTo,
        page_size: 50,
        cursor
      }
    });

    const list = listResp?.order_list || [];
    for (const o of list) {
      if (o.order_sn) orderSns.push(o.order_sn);
    }
    if (!listResp?.more || !listResp?.next_cursor) break;
    cursor = listResp.next_cursor;
  }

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
