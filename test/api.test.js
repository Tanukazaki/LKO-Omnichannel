import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import XLSX from 'xlsx';
import ExcelJS from 'exceljs';
import { createApp } from '../server.js';
import { closeDb, upsertShopeeOrder } from '../src/db.js';
import { generateShopeeSign } from '../src/shopee.js';
import {
  encodeCode128B,
  generateShippingLabelPdfBuffer
} from '../src/shippingLabelPdf.js';

let server;
let baseUrl;
let tempDataDir;

function requestJson(urlPath, options = {}) {
  return fetch(`${baseUrl}${urlPath}`, options).then(async (res) => {
    const text = await res.text();
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
    return { status: res.status, headers: res.headers, data };
  });
}

describe('Master SKU API & Storage', () => {
  before(async () => {
    tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'master-sku-test-'));
    const app = createApp({ dataDir: tempDataDir });
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    closeDb();
    fs.rmSync(tempDataDir, { recursive: true, force: true });
  });

  it('1. starts empty and creates master-sku.json mirror automatically', async () => {
    const res = await requestJson('/api/skus/stats');
    assert.equal(res.status, 200);
    assert.equal(res.data.total, 0);

    const mirrorPath = path.join(tempDataDir, 'master-sku.json');
    assert.equal(fs.existsSync(mirrorPath), true);
    const mirror = JSON.parse(fs.readFileSync(mirrorPath, 'utf8'));
    assert.equal(mirror.total, 0);
    assert.deepEqual(mirror.items, []);
  });

  it('2. creates a SKU and rejects case-insensitive duplicate with HTTP 409', async () => {
    const created = await requestJson('/api/skus', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sku: 'lkg-001',
        sku_type: 'varian',
        parent_sku: 'lkg-000',
        product_name: 'Legging Polos Wanita',
        variant_name: 'Hitam - XL',
        category: 'Pakaian Wanita',
        packing_alias: 'LEG POL HTM XL',
        sell_price: 45000,
        cost_price: 25000
      })
    });

    assert.equal(created.status, 201);
    assert.equal(created.data.item.sku, 'LKG-001');
    assert.equal(created.data.item.parent_sku, 'LKG-000');

    const dup = await requestJson('/api/skus', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sku: 'LKG-001',
        product_name: 'Produk Duplikat'
      })
    });
    assert.equal(dup.status, 409);
  });

  it('3. suggests next sequential SKU code', async () => {
    const next = await requestJson('/api/skus/next-code?prefix=LKG');
    assert.equal(next.status, 200);
    assert.equal(next.data.next_code, 'LKG-002');
  });

  it('4. searches SKUs by packing alias and product name', async () => {
    const byAlias = await requestJson('/api/skus?q=LEG+POL+HTM');
    assert.equal(byAlias.status, 200);
    assert.equal(byAlias.data.total, 1);
    assert.equal(byAlias.data.items[0].sku, 'LKG-001');
  });

  it('5. updates and deletes SKU while keeping JSON mirror in sync', async () => {
    const list = await requestJson('/api/skus');
    const id = list.data.items[0].id;

    const updated = await requestJson(`/api/skus/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        packing_alias: 'LEG HTM XL NEW',
        sell_price: 49000
      })
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.data.item.packing_alias, 'LEG HTM XL NEW');
    assert.equal(updated.data.item.sell_price, 49000);

    const mirrorBeforeDelete = JSON.parse(
      fs.readFileSync(path.join(tempDataDir, 'master-sku.json'), 'utf8')
    );
    assert.equal(mirrorBeforeDelete.by_sku['LKG-001'].packing_alias, 'LEG HTM XL NEW');

    const deleted = await requestJson(`/api/skus/${id}`, { method: 'DELETE' });
    assert.equal(deleted.status, 200);

    const mirrorAfterDelete = JSON.parse(
      fs.readFileSync(path.join(tempDataDir, 'master-sku.json'), 'utf8')
    );
    assert.equal(mirrorAfterDelete.total, 0);
  });

  it('6. previews and commits Shopee CSV import with skip and update strategies', async () => {
    const csvContent = [
      'Kode Variasi,SKU Induk,Nama Produk,Nama Variasi,Kategori,Alias Packing,Harga',
      'LKG-010,LKG-000,Legging Rib,Hitam M,Pakaian Wanita,LEG RIB HTM M,"Rp 55.000"',
      'LKG-011,LKG-000,Legging Rib,Navy L,Pakaian Wanita,LEG RIB NVY L,55000',
      ',,Produk Tanpa SKU,S,Pakaian Wanita,NO SKU,10000'
    ].join('\n');

    const formData = new FormData();
    formData.append('file', new Blob([csvContent], { type: 'text/csv' }), 'shopee-export.csv');

    const preview = await fetch(`${baseUrl}/api/import/preview`, {
      method: 'POST',
      body: formData
    }).then((r) => r.json());

    assert.equal(preview.summary.total, 3);
    assert.equal(preview.summary.valid, 2);
    assert.equal(preview.summary.error, 1);

    const commitSkip = await requestJson('/api/import/commit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rows: preview.rows,
        duplicate_strategy: 'skip'
      })
    });
    assert.equal(commitSkip.status, 200);
    assert.equal(commitSkip.data.inserted, 2);

    // Re-import same rows with updated price using 'update' strategy
    const modifiedRows = preview.rows.map((r) =>
      r.sku === 'LKG-010' ? { ...r, sell_price: 60000 } : r
    );
    const commitUpdate = await requestJson('/api/import/commit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rows: modifiedRows,
        duplicate_strategy: 'update'
      })
    });
    assert.equal(commitUpdate.status, 200);
    assert.equal(commitUpdate.data.updated, 2);

    const checkUpdated = await requestJson('/api/skus/LKG-010');
    assert.equal(checkUpdated.status, 200);
    assert.equal(checkUpdated.data.sell_price, 60000);
  });

  it('7. exports CSV and Shopee import template', async () => {
    const csvRes = await requestJson('/api/export/csv');
    assert.equal(csvRes.status, 200);
    assert.match(csvRes.data, /LKG-010/);

    const tplRes = await requestJson('/api/export/template');
    assert.equal(tplRes.status, 200);
    assert.match(tplRes.data, /Kode Variasi/);
  });

  it('8. saves Notion config with UUID extraction from URL and token masking', async () => {
    const saved = await requestJson('/api/notion/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: 'secret_1234567890abcdef',
        database_id: 'https://www.notion.so/myworkspace/4356cf5059d381bcada1fe7e9fcf9742?v=123',
        auto_sync: true
      })
    });

    assert.equal(saved.status, 200);
    assert.equal(saved.data.configured, true);
    assert.equal(saved.data.database_id, '4356cf50-59d3-81bc-ada1-fe7e9fcf9742');
    assert.equal(saved.data.api_key_masked, 'secr****cdef');
    assert.equal(saved.data.auto_sync, true);
  });

  it('9. sorts SKUs naturally by SKU number and alphabetically by product name', async () => {
    await requestJson('/api/skus', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sku: 'LKG-1000', product_name: 'Alpha Produk' })
    });
    await requestJson('/api/skus', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sku: 'LKG-99', product_name: 'Zeta Produk' })
    });

    const skuDesc = await requestJson('/api/skus?sort=sku&order=desc');
    assert.equal(skuDesc.status, 200);
    assert.equal(skuDesc.data.items[0].sku, 'LKG-1000');
    assert.equal(skuDesc.data.items[1].sku, 'LKG-99');

    const nameAsc = await requestJson('/api/skus?sort=product_name&order=asc');
    assert.equal(nameAsc.status, 200);
    assert.equal(nameAsc.data.items[0].product_name, 'Alpha Produk');
    assert.equal(nameAsc.data.items[nameAsc.data.items.length - 1].product_name, 'Zeta Produk');
  });

  it('10. filters SKUs by prefix and reports prefix counts in stats', async () => {
    await requestJson('/api/skus', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sku: 'ACC-001', product_name: 'Kabel Data USB-C' })
    });

    const filtered = await requestJson('/api/skus?prefix=ACC');
    assert.equal(filtered.status, 200);
    assert.equal(filtered.data.total, 1);
    assert.equal(filtered.data.items[0].sku, 'ACC-001');

    const stats = await requestJson('/api/skus/stats');
    assert.equal(stats.status, 200);
    const accPrefix = stats.data.prefixes.find((p) => p.prefix === 'ACC');
    assert.ok(accPrefix);
    assert.equal(accPrefix.count, 1);
  });

  it('11. archives and restores SKUs in bulk and filters active vs archived stats', async () => {
    const accList = await requestJson('/api/skus?prefix=ACC');
    const accId = accList.data.items[0].id;

    const archived = await requestJson('/api/skus/bulk-status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: [accId], is_active: false })
    });
    assert.equal(archived.status, 200);
    assert.equal(archived.data.updated, 1);

    const activeSkus = await requestJson('/api/skus?status=active&prefix=ACC');
    assert.equal(activeSkus.data.total, 0);

    const archivedSkus = await requestJson('/api/skus?status=archived');
    assert.equal(archivedSkus.data.total, 1);
    assert.equal(archivedSkus.data.items[0].sku, 'ACC-001');

    const activeStats = await requestJson('/api/skus/stats?status=active');
    assert.equal(activeStats.data.prefixes.find((p) => p.prefix === 'ACC'), undefined);

    const restored = await requestJson('/api/skus/bulk-status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: [accId], is_active: true })
    });
    assert.equal(restored.status, 200);
    assert.equal(restored.data.updated, 1);
  });

  it('12. records restock batches, calculates moving-average cost, and tracks last buy price & supplier', async () => {
    const accList = await requestJson('/api/skus?prefix=ACC');
    const accId = accList.data.items[0].id;

    // Restock 1: 1000 pcs @ Rp 290 from Toko Grosir A
    const r1 = await requestJson('/api/restocks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sku_id: accId,
        qty_in: 1000,
        unit_price: 290,
        supplier_name: 'Toko Grosir A',
        restock_date: '2026-11-15'
      })
    });
    assert.equal(r1.status, 201);
    assert.equal(r1.data.item.stock_qty, 1000);
    assert.equal(r1.data.item.cost_price, 290);
    assert.equal(r1.data.item.last_buy_price, 290);
    assert.equal(r1.data.item.last_supplier, 'Toko Grosir A');

    // Restock 2: remaining 200 pcs + 700 pcs @ Rp 350 from Toko Grosir B => avg = (200*290 + 700*350)/900 = 337
    const r2 = await requestJson('/api/restocks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sku_id: accId,
        current_stock_override: 200,
        qty_in: 700,
        unit_price: 350,
        supplier_name: 'Toko Grosir B',
        restock_date: '2026-12-14'
      })
    });
    assert.equal(r2.status, 201);
    assert.equal(r2.data.item.stock_qty, 900);
    assert.equal(r2.data.item.cost_price, 337);
    assert.equal(r2.data.item.last_buy_price, 350);
    assert.equal(r2.data.item.last_supplier, 'Toko Grosir B');

    const logsRes = await requestJson('/api/restocks');
    assert.equal(logsRes.status, 200);
    assert.equal(logsRes.data.total, 2);
    assert.deepEqual(logsRes.data.suppliers, ['Toko Grosir A', 'Toko Grosir B']);

    const mirror = JSON.parse(fs.readFileSync(path.join(tempDataDir, 'master-sku.json'), 'utf8'));
    assert.equal(mirror.by_sku['ACC-001'].stock_qty, 900);
    assert.equal(mirror.by_sku['ACC-001'].cost_price, 337);
    assert.equal(mirror.by_sku['ACC-001'].last_buy_price, 350);
    assert.equal(mirror.by_sku['ACC-001'].last_supplier, 'Toko Grosir B');
  });

  it('13. attaches at most 5 recent restock logs per SKU in listSkus', async () => {
    const accList = await requestJson('/api/skus?prefix=ACC');
    const accId = accList.data.items[0].id;

    // Add 4 more batches (total 6 for ACC-001)
    for (let i = 1; i <= 4; i++) {
      await requestJson('/api/restocks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sku_id: accId,
          qty_in: 100 * i,
          unit_price: 300 + i * 10,
          supplier_name: `Supplier ${i}`,
          restock_date: `2026-12-1${4 + i}`
        })
      });
    }

    const res = await requestJson('/api/skus?prefix=ACC');
    assert.equal(res.status, 200);
    const recent = res.data.items[0].recent_restocks;
    assert.equal(recent.length, 5);
    assert.equal(recent[0].supplier_name, 'Supplier 4');
    assert.equal(recent[0].unit_price, 340);
    assert.equal(recent[4].supplier_name, 'Toko Grosir B');
  });

  it('14. stores and exports offline_price and wholesale_price alongside online sell_price', async () => {
    const created = await requestJson('/api/skus', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sku: 'OFF-001',
        product_name: 'Produk Harga Beda',
        sell_price: 15000,
        offline_price: 12000,
        wholesale_price: 10500
      })
    });
    assert.equal(created.status, 201);
    assert.equal(created.data.item.sell_price, 15000);
    assert.equal(created.data.item.offline_price, 12000);
    assert.equal(created.data.item.wholesale_price, 10500);

    const csvRes = await requestJson('/api/export/csv?prefix=OFF');
    assert.equal(csvRes.status, 200);
    assert.match(csvRes.data, /Harga Offline/);
    assert.match(csvRes.data, /12000/);
    assert.match(csvRes.data, /10500/);

    const mirror = JSON.parse(fs.readFileSync(path.join(tempDataDir, 'master-sku.json'), 'utf8'));
    assert.equal(mirror.by_sku['OFF-001'].offline_price, 12000);
    assert.equal(mirror.by_sku['OFF-001'].wholesale_price, 10500);
  });

  it('15. syncs offline invoice sale, deducts stock (allowing negative), stays idempotent on update, and restores stock on delete', async () => {
    // OFF-001 starts with stock_qty = 0
    const sync1 = await requestJson('/api/sales/sync-invoice', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        invoice_no: 'INV-20261214-001',
        sale_date: '2026-12-14',
        channel: 'offline',
        buyer_name: 'Budi',
        items: [
          { sku: 'OFF-001', product_name: 'Produk Harga Beda', qty: 2, unit_price: 12000 },
          { sku: '', product_name: 'Ongkos Packing Manual', qty: 1, unit_price: 3000 }
        ]
      })
    });
    assert.equal(sync1.status, 201);
    assert.equal(sync1.data.action, 'created');
    assert.equal(sync1.data.negative_stock_warnings.length, 1);
    assert.equal(sync1.data.negative_stock_warnings[0].sku, 'OFF-001');
    assert.equal(sync1.data.negative_stock_warnings[0].new_stock, -2);

    let offItem = await requestJson('/api/skus/OFF-001');
    assert.equal(offItem.data.stock_qty, -2);

    // Re-sync same invoice with qty 5 -> stock should become -5 (not -7)
    const sync2 = await requestJson('/api/sales/sync-invoice', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        invoice_no: 'INV-20261214-001',
        sale_date: '2026-12-14',
        channel: 'offline',
        buyer_name: 'Budi',
        items: [
          { sku: 'OFF-001', product_name: 'Produk Harga Beda', qty: 5, unit_price: 12000 }
        ]
      })
    });
    assert.equal(sync2.status, 200);
    assert.equal(sync2.data.action, 'updated');
    offItem = await requestJson('/api/skus/OFF-001');
    assert.equal(offItem.data.stock_qty, -5);

    // Sales report summary
    const salesList = await requestJson('/api/sales');
    assert.equal(salesList.status, 200);
    assert.equal(salesList.data.summary.total_orders, 1);
    assert.equal(salesList.data.summary.total_qty, 5);
    assert.equal(salesList.data.summary.total_revenue, 60000);

    // Restock on negative stock (-5 + 10 = 5)
    const restockNeg = await requestJson('/api/restocks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sku_id: offItem.data.id,
        qty_in: 10,
        unit_price: 8000,
        supplier_name: 'Supplier Test'
      })
    });
    assert.equal(restockNeg.status, 201);
    assert.equal(restockNeg.data.item.stock_qty, 5);

    // Delete sale by invoice_no -> restores 5 qty back (5 + 5 = 10)
    const delRes = await requestJson('/api/sales/by-invoice/INV-20261214-001', {
      method: 'DELETE'
    });
    assert.equal(delRes.status, 200);
    offItem = await requestJson('/api/skus/OFF-001');
    assert.equal(offItem.data.stock_qty, 10);
  });

  it('16. configures Shopee OAuth sign, and deducts stock idempotently on Shopee orders', async () => {
    const saved = await requestJson('/api/shopee/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        partner_id: '2012345',
        partner_key: 'shpk_test_1234567890abcdef',
        env: 'live',
        auto_sync_stock: true,
        auto_deduct_stock: true
      })
    });
    assert.equal(saved.status, 200);
    assert.equal(saved.data.configured, true);
    assert.equal(saved.data.partner_key_masked, 'shpk****cdef');

    const auth = await requestJson('/api/shopee/auth-url');
    assert.equal(auth.status, 200);
    const expectedSign = generateShopeeSign(
      'shpk_test_1234567890abcdef',
      `2012345/api/v2/shop/auth_partner${auth.data.timestamp}`
    );
    assert.equal(auth.data.sign, expectedSign);
    assert.match(auth.data.url, /partner_id=2012345/);

    // Deduct stock once for OFF-001 (stock was 10 -> 7)
    const o1 = upsertShopeeOrder(
      {
        order_sn: '261215ABC123',
        order_status: 'READY_TO_SHIP',
        buyer_username: 'rina_shop',
        total_amount: 45000,
        shipping_carrier: 'SPX Express',
        tracking_number: 'SPXID12345',
        create_time: 1797300000,
        update_time: 1797300100,
        items: [{ sku: 'OFF-001', item_name: 'Produk Harga Beda', qty: 3, price: 15000 }]
      },
      { autoDeductStock: true }
    );
    assert.equal(o1.is_new, true);
    assert.equal(o1.stock_deducted_now, true);

    let offItem = await requestJson('/api/skus/OFF-001');
    assert.equal(offItem.data.stock_qty, 7);

    // Re-upsert same order -> should NOT deduct stock a second time
    const o2 = upsertShopeeOrder(
      {
        order_sn: '261215ABC123',
        order_status: 'SHIPPED',
        buyer_username: 'rina_shop',
        total_amount: 45000,
        shipping_carrier: 'SPX Express',
        tracking_number: 'SPXID12345',
        create_time: 1797300000,
        update_time: 1797300200,
        items: [{ sku: 'OFF-001', item_name: 'Produk Harga Beda', qty: 3, price: 15000 }]
      },
      { autoDeductStock: true }
    );
    assert.equal(o2.is_new, false);
    assert.equal(o2.stock_deducted_now, false);

    offItem = await requestJson('/api/skus/OFF-001');
    assert.equal(offItem.data.stock_qty, 7);

    const ordersRes = await requestJson('/api/shopee/orders');
    assert.equal(ordersRes.status, 200);
    assert.equal(ordersRes.data.total, 1);
    assert.equal(ordersRes.data.items[0].order_sn, '261215ABC123');
    assert.equal(ordersRes.data.items[0].stock_deducted, true);

    const invalidCallback = await requestJson('/api/shopee/callback-manual', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ callback_url: 'https://example.com/' })
    });
    assert.equal(invalidCallback.status, 400);
  });

  it('17. exports multi-column .xlsx workbook and bulk-update template', async () => {
    const xlsxRes = await fetch(`${baseUrl}/api/export/xlsx?prefix=OFF`);
    assert.equal(xlsxRes.status, 200);
    assert.match(xlsxRes.headers.get('content-type') || '', /spreadsheetml\.sheet/);

    const buf = Buffer.from(await xlsxRes.arrayBuffer());
    const wb = XLSX.read(buf, { type: 'buffer' });
    assert.equal(wb.SheetNames[0], 'Master SKU');
    const rows = XLSX.utils.sheet_to_json(wb.Sheets['Master SKU']);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].SKU, 'OFF-001');
    assert.equal(rows[0]['Harga Offline'], 12000);

    const ejsExport = new ExcelJS.Workbook();
    await ejsExport.xlsx.load(buf);
    const exportSheet = ejsExport.getWorksheet('Master SKU');
    const exportDv = exportSheet.dataValidations.model['C2'] || exportSheet.dataValidations.model['C2:C1000'];
    assert.ok(exportDv);
    assert.equal(exportDv.type, 'list');
    assert.deepEqual(exportDv.formulae, ['"tunggal,induk,varian"']);

    const tplRes = await fetch(`${baseUrl}/api/export/template-xlsx`);
    assert.equal(tplRes.status, 200);
    const tplBuf = Buffer.from(await tplRes.arrayBuffer());
    const tplWb = XLSX.read(tplBuf, { type: 'buffer' });
    assert.deepEqual(tplWb.SheetNames, ['Template Bulk Update', 'Panduan Kolom']);

    const ejsTpl = new ExcelJS.Workbook();
    await ejsTpl.xlsx.load(tplBuf);
    const tplSheet = ejsTpl.getWorksheet('Template Bulk Update');
    const tplDv = tplSheet.dataValidations.model['C2'] || tplSheet.dataValidations.model['C2:C1000'];
    assert.ok(tplDv);
    assert.equal(tplDv.type, 'list');
    assert.deepEqual(tplDv.formulae, ['"tunggal,induk,varian"']);
  });

  it('18. supports min_stock alerts, stock_filter, inline PATCH quick update, stock opname, and operational KPIs', async () => {
    const lowRes = await fetch(`${baseUrl}/api/skus`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sku: 'KPI-LOW',
        product_name: 'Produk Stok Menipis',
        stock_qty: 3,
        min_stock: 5,
        sell_price: 10000
      })
    });
    assert.equal(lowRes.status, 201);
    const lowBody = await lowRes.json();
    const lowId = lowBody.item.id;
    assert.equal(lowBody.item.min_stock, 5);

    const outRes = await fetch(`${baseUrl}/api/skus`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sku: 'KPI-OUT',
        product_name: 'Produk Stok Habis',
        stock_qty: 0,
        min_stock: 5
      })
    });
    assert.equal(outRes.status, 201);

    // Filter low & out
    const listLow = await (await fetch(`${baseUrl}/api/skus?stock_filter=low`)).json();
    assert.ok(listLow.items.some((x) => x.sku === 'KPI-LOW'));
    assert.ok(!listLow.items.some((x) => x.sku === 'KPI-OUT'));

    const listOut = await (await fetch(`${baseUrl}/api/skus?stock_filter=out`)).json();
    assert.ok(listOut.items.some((x) => x.sku === 'KPI-OUT'));

    // Operational stats
    const stats = await (await fetch(`${baseUrl}/api/skus/stats`)).json();
    assert.ok(stats.low_stock_count >= 1);
    assert.ok(stats.out_of_stock_count >= 1);
    assert.equal(typeof stats.pending_orders_count, 'number');
    assert.equal(typeof stats.today_sales_total, 'number');

    // Inline PATCH quick update
    const quickRes = await fetch(`${baseUrl}/api/skus/${lowId}/quick`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sell_price: 12500, offline_price: 11000, stock_qty: 4 })
    });
    assert.equal(quickRes.status, 200);
    const quickBody = await quickRes.json();
    assert.equal(quickBody.item.sell_price, 12500);
    assert.equal(quickBody.item.offline_price, 11000);
    assert.equal(quickBody.item.stock_qty, 4);

    // Stock Opname POST + GET
    const opRes = await fetch(`${baseUrl}/api/opnames`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sku_id: lowId,
        physical_stock: 15,
        notes: 'Hitung ulang rak A1'
      })
    });
    assert.equal(opRes.status, 201);
    const opBody = await opRes.json();
    assert.equal(opBody.item.stock_qty, 15);
    assert.equal(opBody.opname.system_stock, 4);
    assert.equal(opBody.opname.physical_stock, 15);
    assert.equal(opBody.opname.diff_qty, 11);

    const opList = await (await fetch(`${baseUrl}/api/opnames`)).json();
    assert.ok(opList.items.some((o) => o.sku === 'KPI-LOW' && o.diff_qty === 11));
  });

  it('18. encodes Code128B and generates 80x100mm & 100x150mm custom thermal shipping label PDFs', async () => {
    const pattern = encodeCode128B('SPXID049281726384');
    assert.ok(pattern.startsWith('211214'), 'Code128B must start with Start-B pattern');
    assert.ok(pattern.endsWith('2331112'), 'Code128B must end with Stop pattern');

    const sampleOrders = [
      {
        order_sn: '261216ABC001',
        shipping_carrier: 'SPX Express',
        tracking_number: 'SPXID049281726384',
        cod: true,
        total_amount: 75000,
        recipient_name: 'Budi Santoso',
        recipient_phone: '081234567890',
        recipient_address: 'Jl. Soekarno Hatta No. 10, Lowokwaru, Kota Malang',
        sort_code: 'MLG-01-A',
        deliver_area: 'LOWOKWARU',
        message_to_seller: 'Tolong packing bubble wrap',
        items: [
          { sku: 'OFF-001', item_name: 'Produk Harga Beda', packing_alias: 'ALIAS-OFF-1', qty: 2 },
          { sku: 'KPI-LOW', item_name: 'Produk Low', packing_alias: 'ALIAS-LOW', qty: 1 }
        ]
      },
      {
        order_sn: '261216ABC002',
        shipping_carrier: 'SPX Express',
        tracking_number: 'SPXID049281726399',
        cod: false,
        total_amount: 50000,
        recipient_name: 'Siti',
        items: [{ sku: 'OFF-001', item_name: 'Produk Harga Beda', qty: 1 }]
      }
    ];

    const buf80 = await generateShippingLabelPdfBuffer(sampleOrders, { paperSize: '80x100' });
    const txt80 = buf80.toString('latin1');
    assert.ok(txt80.startsWith('%PDF-'));
    assert.ok(txt80.includes('226.77'), 'Expected 80mm width (226.77pt)');
    const pages80 = txt80.match(/\/Type\s*\/Page\b/g) || [];
    assert.ok(pages80.length >= 2, `Expected >=2 pages for 2 orders, got ${pages80.length}`);

    const buf100 = await generateShippingLabelPdfBuffer([sampleOrders[0]], { paperSize: '100x150' });
    const txt100 = buf100.toString('latin1');
    assert.ok(txt100.startsWith('%PDF-'));
    assert.ok(txt100.includes('283.46'), 'Expected 100mm width (283.46pt)');
  });

  it('19. POST /api/shopee/shipping-label/custom generates PDF from local shopee_orders', async () => {
    upsertShopeeOrder(
      {
        order_sn: '261216LOCAL01',
        order_status: 'READY_TO_SHIP',
        buyer_username: 'pembeli_lokal',
        total_amount: 42000,
        shipping_carrier: 'SPX Express',
        tracking_number: 'SPXID9988776655',
        create_time: Math.floor(Date.now() / 1000),
        update_time: Math.floor(Date.now() / 1000),
        items: [{ sku: 'OFF-001', item_name: 'Produk Harga Beda', model_name: 'Hitam', qty: 3, price: 14000 }]
      },
      { autoDeductStock: false }
    );

    const res = await fetch(`${baseUrl}/api/shopee/shipping-label/custom`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        order_sns: ['261216LOCAL01'],
        paper_size: '80x100',
        use_local_only: true
      })
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'application/pdf');
    const buf = Buffer.from(await res.arrayBuffer());
    const txt = buf.toString('latin1');
    assert.ok(txt.startsWith('%PDF-'));
    assert.ok(txt.includes('226.77'));
  });

  it('19. aggregates unified sales report (Shopee + Offline), excludes cancelled Shopee orders, and counts today Shopee in KPI', async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    upsertShopeeOrder(
      {
        order_sn: 'SP-REPORT-OK',
        order_status: 'READY_TO_SHIP',
        buyer_username: 'pembeli_shopee_1',
        total_amount: 50000,
        shipping_carrier: 'SPX',
        create_time: nowSec,
        update_time: nowSec,
        items: [{ sku: 'KPI-LOW', item_name: 'Produk Stok Menipis', qty: 2, price: 25000 }]
      },
      { autoDeductStock: false }
    );
    upsertShopeeOrder(
      {
        order_sn: 'SP-REPORT-CANCEL',
        order_status: 'CANCELLED',
        buyer_username: 'batal_user',
        total_amount: 99000,
        shipping_carrier: 'SPX',
        create_time: nowSec,
        update_time: nowSec,
        items: [{ sku: 'KPI-LOW', item_name: 'Produk Stok Menipis', qty: 5, price: 19800 }]
      },
      { autoDeductStock: false }
    );

    const repAll = await (await fetch(`${baseUrl}/api/sales/report`)).json();
    assert.equal(repAll.ok, true);
    assert.ok(repAll.items.some((x) => x.invoice_no === 'SP-REPORT-OK' && x.source === 'shopee'));
    assert.ok(!repAll.items.some((x) => x.invoice_no === 'SP-REPORT-CANCEL'));
    assert.ok(repAll.summary.shopee_revenue >= 50000);
    assert.ok(repAll.top_products.some((tp) => tp.sku === 'KPI-LOW' && tp.total_qty >= 2));

    const repShopee = await (await fetch(`${baseUrl}/api/sales/report?channel=shopee`)).json();
    assert.ok(repShopee.items.every((x) => x.source === 'shopee'));

    const repOff = await (await fetch(`${baseUrl}/api/sales/report?channel=offline`)).json();
    assert.ok(repOff.items.every((x) => x.source === 'offline'));

    const stats = await (await fetch(`${baseUrl}/api/skus/stats`)).json();
    assert.ok(stats.today_sales_total >= 50000);
  });

  it('20. GET/PUT /api/shopee/shipping-label/config persists BigSeller-style options and applies them to custom PDF', async () => {
    const get1 = await requestJson('/api/shopee/shipping-label/config');
    assert.equal(get1.status, 200);
    assert.equal(get1.data.config.paper_size, '80x100');
    assert.equal(get1.data.config.show_fragile, true);
    assert.equal(get1.data.config.show_shopee_badge, true);

    const putRes = await requestJson('/api/shopee/shipping-label/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        item_display_mode: 'sku_product',
        logo_mode: 'marketplace',
        show_fragile: true,
        fragile_text: 'PECAH BELAH',
        fragile_message: 'Hati-hati!\nBarang mudah pecah',
        custom_note: 'Wajib video unboxing!'
      })
    });
    assert.equal(putRes.status, 200);
    assert.equal(putRes.data.config.item_display_mode, 'sku_product');
    assert.equal(putRes.data.config.logo_mode, 'marketplace');
    assert.equal(putRes.data.config.fragile_text, 'PECAH BELAH');
    assert.equal(putRes.data.config.fragile_message, 'Hati-hati!\nBarang mudah pecah');
    assert.equal(putRes.data.config.custom_note, 'Wajib video unboxing!');

    const pdfRes = await fetch(`${baseUrl}/api/shopee/shipping-label/custom`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        order_sns: ['261216LOCAL01'],
        use_local_only: true
      })
    });
    assert.equal(pdfRes.status, 200);
    const pdfBuf = Buffer.from(await pdfRes.arrayBuffer());
    assert.ok(pdfBuf.toString('latin1').startsWith('%PDF-'));
  });
});
