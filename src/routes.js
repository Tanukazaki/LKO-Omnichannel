import { Router } from 'express';
import multer from 'multer';
import {
  listSkus,
  getStats,
  getSkuById,
  getSkuByCode,
  checkDuplicate,
  suggestNextCode,
  createSku,
  updateSku,
  deleteSku,
  bulkUpsertSkus,
  bulkSetActive,
  recordRestock,
  listRestockLogs,
  getSuppliers,
  deleteRestockLog,
  quickUpdateSku,
  recordStockOpname,
  listStockOpnames,
  syncSaleFromInvoice,
  listSalesOrders,
  deleteSaleOrder,
  deleteSaleByInvoiceNo,
  getUnifiedSalesReport,
  listShopeeOrders,
  getJsonMirrorData,
  normalizeSku
} from './db.js';
import {
  getShopeeConfig,
  getPublicShopeeConfig,
  saveShopeeConfig,
  buildShopeeAuthUrl,
  exchangeShopeeCode,
  syncShopeeProductsAndImages,
  pushStockToShopee,
  syncShopeeOrders,
  restartShopeeAutoSync,
  startShopeeBackfill,
  getShopeeBackfillState,
  fetchShopeeShippingDataForOrders,
  downloadOfficialShopeeShippingDocument
} from './shopee.js';
import {
  generateShippingLabelPdfBuffer,
  getShippingLabelConfig,
  saveShippingLabelConfig
} from './shippingLabelPdf.js';
import {
  parseUploadedFile,
  buildImportPreview,
  generateCsvExport,
  generateTemplateCsv,
  generateXlsxExport,
  generateTemplateXlsx
} from './importer.js';
import {
  getNotionConfig,
  getPublicNotionConfig,
  saveNotionConfig,
  testNotionConnection,
  setupNotionSchema,
  beautifyNotionDatabase,
  pushToNotion,
  pullFromNotion,
  getSyncProgress
} from './notion.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }
});

function asyncHandler(fn) {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

export function createApiRouter() {
  const router = Router();

  router.get('/health', (req, res) => {
    res.json({
      ok: true,
      service: 'program-master-sku',
      timestamp: new Date().toISOString()
    });
  });

  // --- SKU Endpoints ---
  router.get('/skus', (req, res) => {
    const items = listSkus({
      q: req.query.q,
      prefix: req.query.prefix,
      category: req.query.category,
      sku_type: req.query.sku_type,
      sync_status: req.query.sync_status,
      status: req.query.status,
      stock_filter: req.query.stock_filter,
      active_only: req.query.active_only,
      sort: req.query.sort,
      order: req.query.order
    });
    res.json({ total: items.length, items });
  });

  router.get('/skus/stats', (req, res) => {
    res.json(getStats({ status: req.query.status }));
  });

  router.get('/skus/check', (req, res) => {
    const { sku = '', exclude_id } = req.query;
    const result = checkDuplicate(sku, exclude_id);
    res.json({
      sku: normalizeSku(sku),
      exists: result.exists,
      existing: result.existing
    });
  });

  router.get('/skus/next-code', (req, res) => {
    const prefix = req.query.prefix || 'LKG';
    res.json({
      prefix: String(prefix).trim().toUpperCase(),
      next_code: suggestNextCode(prefix)
    });
  });

  router.get('/skus/:idOrSku', (req, res) => {
    const param = req.params.idOrSku;
    let item = null;
    if (/^\d+$/.test(param)) {
      item = getSkuById(Number(param));
    }
    if (!item) {
      item = getSkuByCode(param);
    }
    if (!item) {
      return res.status(404).json({ error: 'Data SKU tidak ditemukan.' });
    }
    res.json(item);
  });

  router.post(
    '/skus',
    asyncHandler(async (req, res) => {
      const created = createSku(req.body);
      const cfg = getNotionConfig();
      let notionSync = null;

      if (cfg.auto_sync && cfg.api_key && cfg.database_id) {
        try {
          notionSync = await pushToNotion({ onlyPending: true });
        } catch (err) {
          notionSync = { error: err.message };
        }
      }

      res.status(201).json({
        item: getSkuById(created.id),
        notion_sync: notionSync
      });
    })
  );

  router.put(
    '/skus/:id',
    asyncHandler(async (req, res) => {
      const updated = updateSku(req.params.id, req.body);
      const cfg = getNotionConfig();
      let notionSync = null;

      if (cfg.auto_sync && cfg.api_key && cfg.database_id) {
        try {
          notionSync = await pushToNotion({ onlyPending: true });
        } catch (err) {
          notionSync = { error: err.message };
        }
      }

      const freshItem = getSkuById(updated.id);
      let shopeeStockSync = null;
      if (req.body?.stock_qty !== undefined && freshItem?.shopee_item_id) {
        const spCfg = getShopeeConfig();
        if (spCfg.auto_sync_stock && spCfg.access_token && spCfg.shop_id) {
          try {
            shopeeStockSync = await pushStockToShopee(freshItem);
          } catch (err) {
            shopeeStockSync = { error: err.message };
          }
        }
      }

      res.json({
        item: freshItem,
        notion_sync: notionSync,
        shopee_stock_sync: shopeeStockSync
      });
    })
  );

  router.post('/skus/bulk-status', (req, res) => {
    const { ids, is_active } = req.body || {};
    const result = bulkSetActive(ids, Boolean(is_active));
    res.json({ ok: true, ...result });
  });

  router.delete('/skus/:id', (req, res) => {
    const deleted = deleteSku(req.params.id);
    res.json({ ok: true, deleted });
  });

  router.patch(
    '/skus/:id/quick',
    asyncHandler(async (req, res) => {
      const updated = quickUpdateSku(req.params.id, req.body || {});
      let shopeeStockSync = null;
      if (req.body?.stock_qty !== undefined && updated?.shopee_item_id) {
        const spCfg = getShopeeConfig();
        if (spCfg.auto_sync_stock && spCfg.access_token && spCfg.shop_id) {
          try {
            shopeeStockSync = await pushStockToShopee(updated);
          } catch (err) {
            shopeeStockSync = { error: err.message };
          }
        }
      }
      res.json({ ok: true, item: updated, shopee_stock_sync: shopeeStockSync });
    })
  );

  // --- Stock Opname Endpoints ---
  router.get('/opnames', (req, res) => {
    const items = listStockOpnames({ q: req.query.q, limit: req.query.limit });
    res.json({ ok: true, items });
  });

  router.post(
    '/opnames',
    asyncHandler(async (req, res) => {
      const result = recordStockOpname(req.body || {});
      let shopeeStockSync = null;
      if (result.item?.shopee_item_id) {
        const spCfg = getShopeeConfig();
        if (spCfg.auto_sync_stock && spCfg.access_token && spCfg.shop_id) {
          try {
            shopeeStockSync = await pushStockToShopee(result.item);
          } catch (err) {
            shopeeStockSync = { error: err.message };
          }
        }
      }
      res.status(201).json({ ok: true, ...result, shopee_stock_sync: shopeeStockSync });
    })
  );

  // --- Restock / Barang Masuk Endpoints ---
  router.get('/restocks', (req, res) => {
    const items = listRestockLogs({
      sku_id: req.query.sku_id,
      q: req.query.q,
      supplier: req.query.supplier,
      limit: req.query.limit
    });
    const suppliers = getSuppliers();
    res.json({ total: items.length, items, suppliers });
  });

  router.post(
    '/restocks',
    asyncHandler(async (req, res) => {
      const result = recordRestock(req.body);
      let shopeeStockSync = null;
      if (result.item?.shopee_item_id) {
        const spCfg = getShopeeConfig();
        if (spCfg.auto_sync_stock && spCfg.access_token && spCfg.shop_id) {
          try {
            shopeeStockSync = await pushStockToShopee(result.item);
          } catch (err) {
            shopeeStockSync = { error: err.message };
          }
        }
      }
      res.status(201).json({ ok: true, ...result, shopee_stock_sync: shopeeStockSync });
    })
  );

  router.delete('/restocks/:id', (req, res) => {
    const deleted = deleteRestockLog(req.params.id);
    res.json({ ok: true, deleted });
  });

  // --- Sales / Penjualan Offline & Laporan Endpoints ---
  router.get('/sales', (req, res) => {
    const result = listSalesOrders({
      q: req.query.q,
      date_from: req.query.date_from,
      date_to: req.query.date_to,
      channel: req.query.channel,
      limit: req.query.limit
    });
    res.json({ ok: true, ...result });
  });

  router.get('/sales/report', (req, res) => {
    const result = getUnifiedSalesReport({
      q: req.query.q,
      date_from: req.query.date_from,
      date_to: req.query.date_to,
      channel: req.query.channel,
      limit: req.query.limit
    });
    res.json({ ok: true, ...result });
  });

  router.post('/sales/sync-invoice', (req, res) => {
    const result = syncSaleFromInvoice(req.body || {});
    res.status(result.action === 'created' ? 201 : 200).json({ ok: true, ...result });
  });

  router.delete('/sales/by-invoice/:invoiceNo', (req, res) => {
    const invoiceNo = decodeURIComponent(req.params.invoiceNo || '');
    const deleted = deleteSaleByInvoiceNo(invoiceNo, { restoreStock: true });
    res.json({ ok: true, deleted });
  });

  router.delete('/sales/:id', (req, res) => {
    const deleted = deleteSaleOrder(req.params.id, { restoreStock: true });
    res.json({ ok: true, deleted });
  });

  // --- Import Excel / CSV Shopee ---
  router.post('/import/preview', upload.single('file'), (req, res) => {
    if (!req.file) {
      return res.status(400).json({ error: 'File Excel atau CSV wajib diunggah.' });
    }

    const parsed = parseUploadedFile(req.file.buffer, req.file.originalname);
    let mapping = parsed.suggestedMapping;

    if (req.body?.mapping) {
      try {
        const customMap =
          typeof req.body.mapping === 'string' ? JSON.parse(req.body.mapping) : req.body.mapping;
        mapping = { ...mapping, ...customMap };
      } catch {
        // ignore invalid custom mapping JSON
      }
    }

    const existingSkus = new Set(listSkus().map((item) => item.sku_normalized));
    const preview = buildImportPreview(parsed.rawRows, mapping, existingSkus);

    res.json({
      fileName: parsed.fileName,
      headers: parsed.headers,
      mapping,
      rawRows: parsed.rawRows,
      summary: preview.summary,
      rows: preview.rows
    });
  });

  router.post('/import/commit', (req, res) => {
    const { rows, duplicate_strategy = 'skip' } = req.body || {};
    if (!Array.isArray(rows) || rows.length === 0) {
      return res.status(400).json({ error: 'Tidak ada data baris untuk di-import.' });
    }

    const validRows = rows.filter(
      (r) => r && r.status !== 'error' && r.status !== 'duplicate_file' && r.sku && r.product_name
    );

    const result = bulkUpsertSkus(validRows, duplicate_strategy);
    res.json({
      ok: true,
      ...result
    });
  });

  // --- Export Endpoints ---
  router.get('/export/json', (req, res) => {
    const data = getJsonMirrorData();
    if (req.query.download === '1') {
      res.setHeader('Content-Disposition', 'attachment; filename="master-sku.json"');
    }
    res.json(data);
  });

  router.get('/export/csv', (req, res) => {
    const items = listSkus({
      q: req.query.q,
      prefix: req.query.prefix,
      category: req.query.category,
      sku_type: req.query.sku_type,
      sync_status: req.query.sync_status,
      status: req.query.status
    });
    const csv = generateCsvExport(items);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="master-sku.csv"');
    res.send(csv);
  });

  router.get(
    '/export/xlsx',
    asyncHandler(async (req, res) => {
      const items = listSkus({
        q: req.query.q,
        prefix: req.query.prefix,
        category: req.query.category,
        sku_type: req.query.sku_type,
        sync_status: req.query.sync_status,
        status: req.query.status,
        sort: req.query.sort,
        order: req.query.order
      });
      const buffer = await generateXlsxExport(items);
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader('Content-Disposition', 'attachment; filename="master-sku.xlsx"');
      res.send(buffer);
    })
  );

  router.get(
    '/export/template-xlsx',
    asyncHandler(async (req, res) => {
      const buffer = await generateTemplateXlsx();
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="template-bulk-update-sku.xlsx"'
      );
      res.send(buffer);
    })
  );

  router.get('/export/template', (req, res) => {
    const csv = generateTemplateCsv();
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="template-import-sku-shopee.csv"');
    res.send(csv);
  });

  // --- Notion Integration Endpoints ---
  router.get('/notion/progress', (req, res) => {
    res.json(getSyncProgress());
  });

  router.get('/notion/config', (req, res) => {
    res.json(getPublicNotionConfig());
  });

  router.post('/notion/config', (req, res) => {
    const { api_key, database_id, auto_sync } = req.body || {};
    const saved = saveNotionConfig({ api_key, database_id, auto_sync });
    res.json(saved);
  });

  router.post(
    '/notion/test',
    asyncHandler(async (req, res) => {
      const result = await testNotionConnection();
      res.json(result);
    })
  );

  router.post(
    '/notion/setup-schema',
    asyncHandler(async (req, res) => {
      const result = await setupNotionSchema();
      res.json(result);
    })
  );

  router.post(
    '/notion/beautify',
    asyncHandler(async (req, res) => {
      const result = await beautifyNotionDatabase();
      res.json(result);
    })
  );

  router.post(
    '/notion/push',
    asyncHandler(async (req, res) => {
      const onlyPending = req.body?.only_pending !== false;
      const result = await pushToNotion({ onlyPending });
      res.json(result);
    })
  );

  router.post(
    '/notion/pull',
    asyncHandler(async (req, res) => {
      const result = await pullFromNotion();
      res.json(result);
    })
  );

  // --- Shopee Open Platform v2 Integration Endpoints ---
  router.get('/shopee/config', (req, res) => {
    res.json(getPublicShopeeConfig());
  });

  router.post('/shopee/config', (req, res) => {
    const saved = saveShopeeConfig(req.body || {});
    restartShopeeAutoSync();
    res.json(saved);
  });

  router.get('/shopee/auth-url', (req, res) => {
    const result = buildShopeeAuthUrl();
    res.json(result);
  });

  router.get('/shopee/callback', async (req, res) => {
    const { code, shop_id } = req.query;
    if (!code || !shop_id) {
      return res.redirect('/?shopee_error=' + encodeURIComponent('Parameter code atau shop_id tidak ditemukan.'));
    }
    try {
      await exchangeShopeeCode(code, shop_id);
      restartShopeeAutoSync();
      res.redirect('/?shopee=connected');
    } catch (err) {
      res.redirect('/?shopee_error=' + encodeURIComponent(err.message));
    }
  });

  router.post(
    '/shopee/callback-manual',
    asyncHandler(async (req, res) => {
      const raw = String(req.body?.callback_url || '').trim();
      if (!raw) {
        return res.status(400).json({ error: 'Tempel link hasil redirect dari Shopee terlebih dahulu.' });
      }

      let code = '';
      let shopId = '';
      try {
        const parsed = new URL(raw);
        code = parsed.searchParams.get('code') || '';
        shopId = parsed.searchParams.get('shop_id') || '';
      } catch {
        const queryPart = raw.includes('?') ? raw.split('?')[1] : raw;
        const params = new URLSearchParams(queryPart);
        code = params.get('code') || '';
        shopId = params.get('shop_id') || '';
      }

      if (!code || !shopId) {
        return res.status(400).json({
          error: 'Link callback tidak mengandung parameter code dan shop_id. Pastikan Anda menyalin URL lengkap setelah klik Confirm Authorization di Shopee.'
        });
      }

      const config = await exchangeShopeeCode(code, shopId);
      restartShopeeAutoSync();
      res.json({ ok: true, config });
    })
  );

  router.post(
    '/shopee/sync-products',
    asyncHandler(async (req, res) => {
      const pullStockIfZero = req.body?.pull_stock_if_zero !== false;
      const result = await syncShopeeProductsAndImages({ pullStockIfZero });
      res.json({ ok: true, ...result });
    })
  );

  router.post(
    '/shopee/sync-orders',
    asyncHandler(async (req, res) => {
      const days = Number(req.body?.days || 14);
      const result = await syncShopeeOrders({ days });
      res.json({ ok: true, ...result });
    })
  );

  router.post('/shopee/backfill-orders', (req, res) => {
    const days = Number(req.body?.days || 30);
    const state = startShopeeBackfill({ days });
    res.json({ ok: true, state });
  });

  router.get('/shopee/backfill-progress', (req, res) => {
    res.json({ ok: true, ...getShopeeBackfillState() });
  });

  router.post(
    '/shopee/push-stock/:id',
    asyncHandler(async (req, res) => {
      const item = getSkuById(req.params.id);
      if (!item) {
        return res.status(404).json({ error: 'Data SKU tidak ditemukan.' });
      }
      const result = await pushStockToShopee(item);
      res.json(result);
    })
  );

  router.get('/shopee/orders', (req, res) => {
    const items = listShopeeOrders({
      q: req.query.q,
      status: req.query.status,
      limit: req.query.limit
    });
    res.json({ total: items.length, items });
  });

  router.get('/shopee/shipping-label/config', (req, res) => {
    res.json({ ok: true, config: getShippingLabelConfig() });
  });

  router.put('/shopee/shipping-label/config', (req, res) => {
    const config = saveShippingLabelConfig(req.body || {});
    res.json({ ok: true, config });
  });

  router.post(
    '/shopee/shipping-label/custom',
    asyncHandler(async (req, res) => {
      const { order_sns = [], paper_size = '80x100', use_local_only = false } = req.body || {};
      const cleanSns = [...new Set((Array.isArray(order_sns) ? order_sns : []).map((s) => String(s || '').trim()).filter(Boolean))];
      if (cleanSns.length === 0) {
        return res.status(400).json({ error: 'Pilih minimal 1 nomor pesanan Shopee.' });
      }

      const loadFromLocal = () => {
        const allLocal = listShopeeOrders({ limit: 500 });
        const bySn = new Map(allLocal.map((o) => [o.order_sn, o]));
        return cleanSns
          .map((sn) => bySn.get(sn))
          .filter(Boolean)
          .map((o) => ({
            order_sn: o.order_sn,
            order_status: o.order_status || '',
            shipping_carrier: o.shipping_carrier || 'SPX Express',
            tracking_number: o.tracking_number || '',
            cod: false,
            total_amount: Number(o.total_amount || 0),
            buyer_username: o.buyer_username || '',
            recipient_name: o.buyer_username || '',
            recipient_phone: '',
            recipient_address: '',
            message_to_seller: '',
            sort_code: '',
            deliver_area: '',
            items: (o.items || []).map((it) => {
              const skuCode = normalizeSku(it.sku);
              const masterSku = skuCode ? getSkuByCode(skuCode) : null;
              return {
                sku: skuCode,
                item_name: it.item_name || '',
                model_name: it.model_name || '',
                packing_alias: masterSku?.packing_alias || '',
                qty: Number(it.qty || 1),
                price: Number(it.price || 0)
              };
            })
          }));
      };

      let ordersData = [];
      const cfg = getShopeeConfig();
      if (!use_local_only && cfg.access_token && cfg.shop_id) {
        try {
          ordersData = await fetchShopeeShippingDataForOrders(cleanSns);
        } catch {
          ordersData = loadFromLocal();
        }
      } else {
        ordersData = loadFromLocal();
      }

      if (ordersData.length === 0) {
        return res.status(404).json({ error: 'Data pesanan tidak ditemukan untuk dicetak.' });
      }

      const savedCfg = getShippingLabelConfig();
      const pdfBuffer = await generateShippingLabelPdfBuffer(ordersData, {
        ...savedCfg,
        paper_size: paper_size === '100x150' ? '100x150' : paper_size === '80x100' ? '80x100' : savedCfg.paper_size
      });

      const fileTag = cleanSns.length === 1 ? cleanSns[0] : `batch-${cleanSns.length}`;
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="resi-custom-${fileTag}.pdf"`);
      res.send(pdfBuffer);
    })
  );

  router.post(
    '/shopee/shipping-label/official',
    asyncHandler(async (req, res) => {
      const { order_sns = [], document_type = 'THERMAL_AIR_WAYBILL' } = req.body || {};
      const cleanSns = [...new Set((Array.isArray(order_sns) ? order_sns : []).map((s) => String(s || '').trim()).filter(Boolean))];
      if (cleanSns.length === 0) {
        return res.status(400).json({ error: 'Pilih minimal 1 nomor pesanan Shopee.' });
      }

      const result = await downloadOfficialShopeeShippingDocument(cleanSns, {
        documentType: document_type
      });

      const fileTag = cleanSns.length === 1 ? cleanSns[0] : `batch-${cleanSns.length}`;
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `inline; filename="resi-resmi-shopee-${fileTag}.pdf"`
      );
      res.send(result.buffer);
    })
  );

  return router;
}
