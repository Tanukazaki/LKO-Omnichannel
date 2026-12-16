const state = {
  items: [],
  allSkusForSelect: [],
  restocks: [],
  shopeeOrders: [],
  suppliers: [],
  activeTab: 'skus',
  stats: null,
  notionConfig: null,
  shopeeConfig: null,
  selectedIds: new Set(),
  selectedOrderSns: new Set(),
  shopeeOrders: [],
  groupByParent: localStorage.getItem('master-sku-group') === '1',
  collapsedGroups: new Set(),
  importRawRows: [],
  importHeaders: [],
  importMapping: {},
  importPreviewRows: []
};

const MAPPING_LABELS = {
  sku: 'Nomor SKU *',
  product_name: 'Nama Produk *',
  variant_name: 'Varian',
  parent_sku: 'SKU Induk',
  sku_type: 'Tipe SKU',
  category: 'Kategori',
  packing_alias: 'Alias Packing',
  sell_price: 'Harga Jual (Online)',
  offline_price: 'Harga Offline',
  wholesale_price: 'Harga Grosir',
  cost_price: 'Harga Modal',
  notes: 'Catatan'
};

const $ = (id) => document.getElementById(id);

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatRupiah(val) {
  if (val === null || val === undefined || val === '') return '—';
  return 'Rp ' + Number(val).toLocaleString('id-ID');
}

function showToast(message, type = 'info') {
  const container = $('toast-container');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => el.remove(), 3500);
}

async function api(url, options = {}) {
  const res = await fetch(url, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request gagal (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

function openModal(id) {
  $(id).classList.remove('hidden');
}

function closeModal(id) {
  $(id).classList.add('hidden');
}

function updateThemeToggleLabel() {
  const btn = $('btn-theme-toggle');
  if (!btn) return;
  const isDark = document.documentElement.dataset.theme === 'dark';
  btn.textContent = isDark ? 'Terang' : 'Gelap';
}

function toggleTheme() {
  const isDark = document.documentElement.dataset.theme === 'dark';
  const nextTheme = isDark ? 'light' : 'dark';
  document.documentElement.dataset.theme = nextTheme;
  localStorage.setItem('master-sku-theme', nextTheme);
  updateThemeToggleLabel();
}

async function copyText(text, label) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(`${label} "${text}" disalin`, 'success');
  } catch {
    showToast('Gagal menyalin ke clipboard', 'error');
  }
}

function hasActiveFilters() {
  return Boolean(
    $('search-input').value.trim() ||
      $('filter-prefix').value ||
      $('filter-category').value ||
      $('filter-type').value ||
      $('filter-sync').value ||
      $('filter-stock').value ||
      $('filter-status').value !== 'active'
  );
}

// --- Data Loading ---
async function loadDashboard() {
  const q = $('search-input').value.trim();
  const status = $('filter-status').value || 'active';
  const stockFilter = $('filter-stock').value;
  const prefix = $('filter-prefix').value;
  const category = $('filter-category').value;
  const skuType = $('filter-type').value;
  const syncStatus = $('filter-sync').value;
  const sortVal = $('filter-sort').value || 'updated_at:desc';
  const [sort, order] = sortVal.split(':');

  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (status) params.set('status', status);
  if (stockFilter) params.set('stock_filter', stockFilter);
  if (prefix) params.set('prefix', prefix);
  if (category) params.set('category', category);
  if (skuType) params.set('sku_type', skuType);
  if (syncStatus) params.set('sync_status', syncStatus);
  if (sort) params.set('sort', sort);
  if (order) params.set('order', order);

  const exportCsvParams = new URLSearchParams(params);
  $('btn-export-csv').href = `/api/export/csv?${exportCsvParams.toString()}`;
  $('btn-export-xlsx').href = `/api/export/xlsx?${exportCsvParams.toString()}`;

  const [listData, stats] = await Promise.all([
    api(`/api/skus?${params.toString()}`),
    api(`/api/skus/stats?status=${encodeURIComponent(status)}`)
  ]);

  state.items = listData.items || [];
  state.stats = stats;
  state.selectedIds.clear();
  updateBulkBar();

  renderStats(stats);
  renderPrefixOptions(stats.prefixes || [], prefix);
  renderCategoryOptions(stats.categories || [], category);
  renderTable(state.items, hasActiveFilters());
}

function renderStats(stats) {
  $('stat-total').textContent = Number(stats.active ?? stats.total ?? 0).toLocaleString('id-ID');
  $('stat-low-stock').textContent = Number(stats.low_stock_count || 0).toLocaleString('id-ID');
  $('stat-out-stock').textContent = Number(stats.out_of_stock_count || 0).toLocaleString('id-ID');
  $('stat-pending-orders').textContent = Number(stats.pending_orders_count || 0).toLocaleString('id-ID');
  $('stat-today-sales').textContent = formatRupiah(stats.today_sales_total || 0);
  $('stat-today-meta').textContent = `${Number(stats.today_sales_count || 0)} transaksi`;
}

function renderPrefixOptions(prefixes, currentSelected) {
  const select = $('filter-prefix');
  select.innerHTML = '<option value="">Semua Awalan SKU</option>';
  for (const p of prefixes) {
    const opt = document.createElement('option');
    opt.value = p.prefix;
    opt.textContent = `${p.prefix} (${p.count})`;
    if (p.prefix === currentSelected) opt.selected = true;
    select.appendChild(opt);
  }
}

function renderCategoryOptions(categories, currentSelected) {
  const select = $('filter-category');
  select.innerHTML = '<option value="">Semua Kategori</option>';
  const datalist = $('category-datalist');
  datalist.innerHTML = '';

  for (const cat of categories) {
    const opt = document.createElement('option');
    opt.value = cat;
    opt.textContent = cat;
    if (cat === currentSelected) opt.selected = true;
    select.appendChild(opt);

    const dOpt = document.createElement('option');
    dOpt.value = cat;
    datalist.appendChild(dOpt);
  }
}

function updateBulkBar() {
  const bar = $('bulk-action-bar');
  const count = state.selectedIds.size;
  if (count === 0) {
    bar.classList.add('hidden');
  } else {
    bar.classList.remove('hidden');
    $('bulk-selected-count').textContent = `${count} SKU dipilih`;
  }
  const selectAll = $('select-all-skus');
  if (selectAll) {
    selectAll.checked = state.items.length > 0 && state.items.every((x) => state.selectedIds.has(x.id));
  }
}

function renderSupplierDropdown(item) {
  const logs = Array.isArray(item.recent_restocks) ? item.recent_restocks : [];
  if (logs.length === 0) {
    return item.last_supplier
      ? `<div class="supplier-tag" data-full-text="${escapeHtml(item.last_supplier)}${item.last_restock_at ? ` (${escapeHtml(item.last_restock_at)})` : ''}">${escapeHtml(item.last_supplier)}</div>`
      : '';
  }

  const label = item.last_supplier ? escapeHtml(item.last_supplier) : 'Riwayat Beli';
  const rowsHtml = logs
    .map(
      (l) => `
      <div class="supplier-log-item">
        <div>
          <div><strong>${escapeHtml(l.supplier_name || 'Tanpa Supplier')}</strong></div>
          <div class="supplier-log-meta">${escapeHtml(l.restock_date)} · +${Number(l.qty_in).toLocaleString('id-ID')} pcs</div>
        </div>
        <div class="num"><strong>${formatRupiah(l.unit_price)}</strong></div>
      </div>
    `
    )
    .join('');

  return `
    <details class="supplier-dropdown">
      <summary class="supplier-dropdown-summary" data-full-text="${label} (${logs.length})">
        ${label} (${logs.length}) ▾
      </summary>
      <div class="supplier-log-list">${rowsHtml}</div>
    </details>
  `;
}

function renderRowHtml(item, isChild = false) {
  const parentHtml = item.parent_sku
    ? `<div class="variant-sub">Induk: ${escapeHtml(item.parent_sku)}</div>`
    : '';
  const variantHtml = item.variant_name
    ? `<div class="variant-sub" data-full-text="${escapeHtml(item.variant_name)}">${escapeHtml(item.variant_name)}</div>`
    : '';

  const hasSell = item.sell_price !== null && item.sell_price !== undefined;
  const hasOffline = item.offline_price !== null && item.offline_price !== undefined;
  const hasWholesale = item.wholesale_price !== null && item.wholesale_price !== undefined;
  const priceStackHtml = `<div class="cost-stack">
    <span class="cost-main inline-editable" data-inline-field="sell_price" data-id="${item.id}" data-val="${item.sell_price ?? ''}" title="Klik untuk ubah cepat Harga Online">Online: ${hasSell ? formatRupiah(item.sell_price) : '—'}</span>
    <span class="cost-sub inline-editable" data-inline-field="offline_price" data-id="${item.id}" data-val="${item.offline_price ?? ''}" title="Klik untuk ubah cepat Harga Offline">Offline: <strong>${hasOffline ? formatRupiah(item.offline_price) : '—'}</strong></span>
    ${hasWholesale ? `<span class="cost-sub">Grosir: ${formatRupiah(item.wholesale_price)}</span>` : ''}
  </div>`;

  const stockNum = Number(item.stock_qty || 0);
  const minStock = Number(item.min_stock ?? 5);
  const stockClass = stockNum <= 0 ? 'stock-out' : stockNum <= minStock ? 'stock-low' : '';
  const stockBadgeHtml =
    stockNum <= 0
      ? '<span class="stock-badge stock-badge-out">Habis</span>'
      : stockNum <= minStock
        ? '<span class="stock-badge stock-badge-low">Menipis</span>'
        : '';

  const costLastHtml =
    item.last_buy_price !== null && item.last_buy_price !== undefined
      ? `<div class="cost-sub">Beli akhir: ${formatRupiah(item.last_buy_price)}</div>`
      : '';
  const supplierHtml = renderSupplierDropdown(item);

  const checkedAttr = state.selectedIds.has(item.id) ? 'checked' : '';
  const rowClasses = [isChild ? 'group-child-row' : '', !item.is_active ? 'row-archived' : ''].filter(Boolean).join(' ');
  const archiveBtn = item.is_active
    ? `<button class="btn btn-ghost btn-sm" data-archive="${item.id}" data-sku="${escapeHtml(item.sku)}" type="button">Arsipkan</button>`
    : `<button class="btn btn-secondary btn-sm" data-restore="${item.id}" data-sku="${escapeHtml(item.sku)}" type="button">Aktifkan</button>`;

  const thumbHtml = item.image_url
    ? `<img src="${escapeHtml(item.image_url)}" alt="${escapeHtml(item.sku)}" class="sku-thumb" data-preview-img="${escapeHtml(item.image_url)}" data-preview-title="${escapeHtml(item.sku + ' — ' + item.product_name)}" loading="lazy" />`
    : '';
  const shopeeBadge = item.shopee_item_id
    ? `<span class="badge badge-shopee" title="Terhubung ke Shopee Item ID: ${escapeHtml(item.shopee_item_id)}">Shopee</span>`
    : '';

  return `
    <tr class="${rowClasses}">
      <td class="check-col">
        <input type="checkbox" class="sku-checkbox" data-select-id="${item.id}" ${checkedAttr} aria-label="Pilih ${escapeHtml(item.sku)}" />
      </td>
      <td>
        <span class="code-chip">
          ${escapeHtml(item.sku)}
          <button class="copy-btn" data-copy="${escapeHtml(item.sku)}" data-label="SKU" title="Salin SKU">Salin</button>
        </span>
      </td>
      <td>
        <span class="badge badge-${escapeHtml(item.sku_type)}">${escapeHtml(item.sku_type)}</span>
        ${shopeeBadge}
        ${parentHtml}
      </td>
      <td>
        <div class="product-cell-wrap">
          ${thumbHtml}
          <div class="product-text-wrap">
            <div class="product-title" data-full-text="${escapeHtml(item.product_name)}">${escapeHtml(item.product_name)}</div>
            ${variantHtml}
          </div>
        </div>
      </td>
      <td class="num">
        <strong class="inline-editable ${stockClass}" data-inline-field="stock_qty" data-id="${item.id}" data-val="${stockNum}" title="Klik untuk ubah cepat stok">${stockNum.toLocaleString('id-ID')}</strong>${stockBadgeHtml}
      </td>
      <td class="num">${priceStackHtml}</td>
      <td class="num">
        <div class="cost-stack">
          <span class="cost-main">${formatRupiah(item.cost_price)}</span>
          ${costLastHtml}
          ${supplierHtml}
        </div>
      </td>
      <td>
        <span class="badge badge-${escapeHtml(item.sync_status)}" title="${escapeHtml(item.sync_error || '')}">
          ${escapeHtml(item.sync_status)}
        </span>
      </td>
      <td class="actions-col">
        <button class="btn btn-secondary btn-sm" data-restock="${item.id}" type="button">+ Restok</button>
        ${archiveBtn}
        <button class="btn btn-ghost btn-sm" data-edit="${item.id}" type="button">Edit</button>
        <button class="btn btn-danger-ghost" data-delete="${item.id}" data-sku="${escapeHtml(item.sku)}" type="button">Hapus</button>
      </td>
    </tr>
  `;
}

function updateGroupToggleButton() {
  const btn = $('btn-toggle-group');
  if (!btn) return;
  btn.textContent = state.groupByParent ? 'Mode Grup: ON' : 'Mode Grup: OFF';
  btn.classList.toggle('btn-primary', state.groupByParent);
  btn.classList.toggle('btn-secondary', !state.groupByParent);
}

function renderTable(items, hasFilter) {
  const emptyEl = $('empty-state');
  const tableWrap = $('table-wrapper');
  const tbody = $('sku-tbody');

  if (items.length === 0 && !hasFilter && (state.stats?.total || 0) === 0) {
    emptyEl.classList.remove('hidden');
    tableWrap.classList.add('hidden');
    return;
  }

  emptyEl.classList.add('hidden');
  tableWrap.classList.remove('hidden');

  if (items.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="9" style="text-align:center; padding: 32px; color: var(--muted);">
          Tidak ada SKU yang cocok dengan filter pencarian.
        </td>
      </tr>
    `;
    return;
  }

  if (!state.groupByParent) {
    tbody.innerHTML = items.map((item) => renderRowHtml(item, false)).join('');
    return;
  }

  const groupsMap = new Map();
  for (const item of items) {
    const key = item.parent_sku || item.sku;
    if (!groupsMap.has(key)) groupsMap.set(key, []);
    groupsMap.get(key).push(item);
  }

  const htmlParts = [];
  for (const [groupKey, groupItems] of groupsMap.entries()) {
    if (groupItems.length === 1) {
      htmlParts.push(renderRowHtml(groupItems[0], false));
      continue;
    }

    const isCollapsed = state.collapsedGroups.has(groupKey);
    const parentRow = groupItems.find((x) => x.sku === groupKey) || groupItems[0];
    const arrow = isCollapsed ? '▶' : '▼';

    htmlParts.push(`
      <tr class="group-header-row" data-group-toggle="${escapeHtml(groupKey)}">
        <td colspan="9">
          <button type="button" class="group-toggle-btn">
            <span>${arrow}</span>
            <span class="code-chip">${escapeHtml(groupKey)}</span>
            <span class="truncate-cell" data-full-text="${escapeHtml(parentRow.product_name)}">${escapeHtml(parentRow.product_name)}</span>
            <span class="group-count-badge">${groupItems.length} SKU</span>
          </button>
        </td>
      </tr>
    `);

    if (!isCollapsed) {
      for (const child of groupItems) {
        htmlParts.push(renderRowHtml(child, true));
      }
    }
  }

  tbody.innerHTML = htmlParts.join('');
}

// --- Add / Edit SKU Modal ---
function openAddSkuModal() {
  $('modal-sku-title').textContent = 'Tambah SKU Baru';
  $('sku-id').value = '';
  $('form-sku').reset();
  $('field-stock-qty').value = '0';
  $('field-min-stock').value = '5';
  $('sku-cost-summary').classList.add('hidden');
  $('field-active').checked = true;
  $('wrap-save-another').classList.remove('hidden');
  $('sku-dup-hint').textContent = '';
  $('sku-dup-hint').className = 'field-hint';
  openModal('modal-sku');
  $('field-sku').focus();
}

function openEditSkuModal(id) {
  const item = state.items.find((x) => x.id === Number(id));
  if (!item) return;

  $('modal-sku-title').textContent = `Edit SKU: ${item.sku}`;
  $('sku-id').value = item.id;
  $('field-sku').value = item.sku;
  $('field-sku-type').value = item.sku_type;
  $('field-parent-sku').value = item.parent_sku || '';
  $('field-product-name').value = item.product_name;
  $('field-variant-name').value = item.variant_name || '';
  $('field-category').value = item.category || '';
  $('field-packing-alias').value = item.packing_alias || '';
  $('field-sell-price').value = item.sell_price ?? '';
  $('field-offline-price').value = item.offline_price ?? '';
  $('field-wholesale-price').value = item.wholesale_price ?? '';
  $('field-cost-price').value = item.cost_price ?? '';
  $('field-stock-qty').value = item.stock_qty ?? 0;
  $('field-min-stock').value = item.min_stock ?? 5;
  $('field-notes').value = item.notes || '';
  $('field-active').checked = Boolean(item.is_active);
  $('wrap-save-another').classList.add('hidden');
  $('sku-dup-hint').textContent = '';
  $('sku-dup-hint').className = 'field-hint';

  const summaryEl = $('sku-cost-summary');
  if (item.last_buy_price !== null || item.last_supplier || (item.recent_restocks && item.recent_restocks.length > 0)) {
    const logs = item.recent_restocks || [];
    const logsListHtml =
      logs.length > 0
        ? `<div class="supplier-log-list" style="margin-top:8px;">${logs
            .map(
              (l) => `
              <div class="supplier-log-item">
                <div><strong>${escapeHtml(l.supplier_name || 'Tanpa Supplier')}</strong> <span class="supplier-log-meta">(${escapeHtml(l.restock_date)} · +${Number(l.qty_in).toLocaleString('id-ID')} pcs)</span></div>
                <div class="num"><strong>${formatRupiah(l.unit_price)}</strong></div>
              </div>
            `
            )
            .join('')}</div>`
        : '';

    summaryEl.innerHTML = `
      <div class="calc-preview-grid">
        <div><strong>HPP Rata-Rata:</strong> ${formatRupiah(item.cost_price)}</div>
        <div><strong>Harga Beli Terakhir:</strong> ${formatRupiah(item.last_buy_price)}</div>
        <div><strong>Supplier Terakhir:</strong> ${escapeHtml(item.last_supplier || '—')}${item.last_restock_at ? ` (${escapeHtml(item.last_restock_at)})` : ''}</div>
      </div>
      ${logsListHtml}
    `;
    summaryEl.classList.remove('hidden');
  } else {
    summaryEl.classList.add('hidden');
  }

  openModal('modal-sku');
  $('field-product-name').focus();
}

let dupCheckTimer = null;
async function checkSkuDuplicateLive() {
  const sku = $('field-sku').value.trim();
  const excludeId = $('sku-id').value;
  const hint = $('sku-dup-hint');

  if (!sku) {
    hint.textContent = '';
    hint.className = 'field-hint';
    return;
  }

  try {
    const params = new URLSearchParams({ sku });
    if (excludeId) params.set('exclude_id', excludeId);
    const res = await api(`/api/skus/check?${params.toString()}`);
    if (res.exists) {
      hint.textContent = `Duplikat! SKU ${res.sku} sudah dipakai oleh "${res.existing.product_name}".`;
      hint.className = 'field-hint hint-error';
    } else {
      hint.textContent = `SKU ${res.sku} tersedia.`;
      hint.className = 'field-hint hint-ok';
    }
  } catch {
    hint.textContent = '';
  }
}

async function handleAutoSkuCode() {
  const current = $('field-sku').value.trim();
  const prefixMatch = current.match(/^([A-Za-z0-9]+)/);
  const prefix = prefixMatch ? prefixMatch[1] : 'LKG';
  try {
    const res = await api(`/api/skus/next-code?prefix=${encodeURIComponent(prefix)}`);
    $('field-sku').value = res.next_code;
    await checkSkuDuplicateLive();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function handleSaveSku(e) {
  e.preventDefault();
  const id = $('sku-id').value;
  const payload = {
    sku: $('field-sku').value.trim().toUpperCase(),
    sku_type: $('field-sku-type').value,
    parent_sku: $('field-parent-sku').value.trim().toUpperCase(),
    product_name: $('field-product-name').value.trim(),
    variant_name: $('field-variant-name').value.trim(),
    category: $('field-category').value.trim(),
    packing_alias: $('field-packing-alias').value.trim(),
    sell_price: $('field-sell-price').value === '' ? null : Number($('field-sell-price').value),
    offline_price: $('field-offline-price').value === '' ? null : Number($('field-offline-price').value),
    wholesale_price: $('field-wholesale-price').value === '' ? null : Number($('field-wholesale-price').value),
    cost_price: $('field-cost-price').value === '' ? null : Number($('field-cost-price').value),
    stock_qty: $('field-stock-qty').value === '' ? 0 : Number($('field-stock-qty').value),
    min_stock: $('field-min-stock').value === '' ? 5 : Number($('field-min-stock').value),
    notes: $('field-notes').value.trim(),
    is_active: $('field-active').checked
  };

  try {
    if (id) {
      const res = await api(`/api/skus/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (res.shopee_stock_sync?.ok) {
        showToast(`SKU ${payload.sku} diperbarui & stok Shopee ikut ter-update (${res.shopee_stock_sync.stock})`, 'success');
      } else if (res.shopee_stock_sync?.error) {
        showToast(`SKU ${payload.sku} diperbarui (gagal sync stok Shopee: ${res.shopee_stock_sync.error})`, 'error');
      } else {
        showToast(`SKU ${payload.sku} berhasil diperbarui`, 'success');
      }
      closeModal('modal-sku');
    } else {
      await api('/api/skus', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      showToast(`SKU ${payload.sku} berhasil ditambahkan`, 'success');

      if ($('field-save-another').checked) {
        $('field-sku').value = '';
        $('field-variant-name').value = '';
        $('field-packing-alias').value = '';
        $('sku-dup-hint').textContent = '';
        $('field-sku').focus();
      } else {
        closeModal('modal-sku');
      }
    }
    await loadDashboard();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function handleDeleteSku(id, skuCode) {
  if (!confirm(`Hapus SKU "${skuCode}" dari database lokal?`)) return;
  try {
    await api(`/api/skus/${id}`, { method: 'DELETE' });
    showToast(`SKU ${skuCode} dihapus`, 'success');
    await loadDashboard();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function handleToggleActiveSku(id, skuCode, isActive) {
  try {
    await api(`/api/skus/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ is_active: isActive })
    });
    showToast(
      isActive ? `SKU ${skuCode} diaktifkan kembali` : `SKU ${skuCode} diarsipkan`,
      'success'
    );
    await loadDashboard();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function handleBulkSetActive(isActive) {
  const ids = [...state.selectedIds];
  if (ids.length === 0) return;
  const label = isActive ? 'mengaktifkan kembali' : 'mengarsipkan';
  if (!confirm(`Yakin ingin ${label} ${ids.length} SKU terpilih?`)) return;

  try {
    const res = await api('/api/skus/bulk-status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids, is_active: isActive })
    });
    showToast(
      isActive ? `${res.updated} SKU diaktifkan kembali` : `${res.updated} SKU diarsipkan`,
      'success'
    );
    await loadDashboard();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// --- Tabs, Restock / Barang Masuk & Offline Catalog ---
function switchTab(tabName) {
  state.activeTab = tabName;
  $('nav-tab-skus').classList.toggle('active', tabName === 'skus');
  $('nav-tab-restocks').classList.toggle('active', tabName === 'restocks');
  $('nav-tab-offline').classList.toggle('active', tabName === 'offline');
  $('nav-tab-orders').classList.toggle('active', tabName === 'orders');
  $('nav-tab-sales').classList.toggle('active', tabName === 'sales');
  $('tab-skus').classList.toggle('hidden', tabName !== 'skus');
  $('tab-restocks').classList.toggle('hidden', tabName !== 'restocks');
  $('tab-offline').classList.toggle('hidden', tabName !== 'offline');
  $('tab-orders').classList.toggle('hidden', tabName !== 'orders');
  $('tab-sales').classList.toggle('hidden', tabName !== 'sales');

  if (tabName === 'restocks') {
    loadRestocks();
  } else if (tabName === 'offline') {
    loadOfflineCatalog();
  } else if (tabName === 'orders') {
    loadShopeeOrders();
  } else if (tabName === 'sales') {
    loadSales();
  }
}

async function loadOfflineCatalog() {
  const q = $('offline-search').value.trim();
  const params = new URLSearchParams({ status: 'active', sort: 'product_name', order: 'asc' });
  if (q) params.set('q', q);

  const data = await api(`/api/skus?${params.toString()}`);
  const rows = data.items || [];
  const tbody = $('offline-tbody');

  if (rows.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="5" style="text-align:center; padding: 32px; color: var(--muted);">
          Tidak ada produk aktif yang cocok.
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = rows
    .map(
      (item) => `
      <tr>
        <td><span class="code-chip">${escapeHtml(item.sku)}</span></td>
        <td>
          <div class="product-title" data-full-text="${escapeHtml(item.product_name)}">${escapeHtml(item.product_name)}</div>
          ${item.variant_name ? `<div class="variant-sub" data-full-text="${escapeHtml(item.variant_name)}">${escapeHtml(item.variant_name)}</div>` : ''}
        </td>
        <td class="num">
        <strong class="inline-editable ${stockClass}" data-inline-field="stock_qty" data-id="${item.id}" data-val="${stockNum}" title="Klik untuk ubah cepat stok">${stockNum.toLocaleString('id-ID')}</strong>${stockBadgeHtml}
      </td>
        <td class="num"><strong>${formatRupiah(item.offline_price)}</strong></td>
        <td class="num">${formatRupiah(item.wholesale_price)}</td>
      </tr>
    `
    )
    .join('');
}

async function loadRestocks() {
  const q = $('restock-search').value.trim();
  const supplier = $('restock-filter-supplier').value;
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (supplier) params.set('supplier', supplier);

  const data = await api(`/api/restocks?${params.toString()}`);
  state.restocks = data.items || [];
  state.suppliers = data.suppliers || [];

  renderSupplierOptions(state.suppliers, supplier);
  renderRestocksTable(state.restocks);
}

function renderSupplierOptions(suppliers, currentSelected) {
  const select = $('restock-filter-supplier');
  select.innerHTML = '<option value="">Semua Supplier</option>';
  const datalist = $('supplier-datalist');
  datalist.innerHTML = '';

  for (const sup of suppliers) {
    const opt = document.createElement('option');
    opt.value = sup;
    opt.textContent = sup;
    if (sup === currentSelected) opt.selected = true;
    select.appendChild(opt);

    const dOpt = document.createElement('option');
    dOpt.value = sup;
    datalist.appendChild(dOpt);
  }
}

function renderRestocksTable(rows) {
  const emptyEl = $('restock-empty-state');
  const wrapEl = $('restock-table-wrapper');
  const tbody = $('restock-tbody');

  if (rows.length === 0) {
    emptyEl.classList.remove('hidden');
    wrapEl.classList.add('hidden');
    return;
  }

  emptyEl.classList.add('hidden');
  wrapEl.classList.remove('hidden');

  tbody.innerHTML = rows
    .map(
      (r) => `
      <tr>
        <td>${escapeHtml(r.restock_date)}</td>
        <td>
          <div><span class="code-chip">${escapeHtml(r.sku)}</span></div>
          <div class="variant-sub" data-full-text="${escapeHtml(r.product_name)}">${escapeHtml(r.product_name)}</div>
        </td>
        <td>${r.supplier_name ? `<div class="truncate-sm" data-full-text="${escapeHtml(r.supplier_name)}">${escapeHtml(r.supplier_name)}</div>` : '<span style="color:var(--muted)">—</span>'}</td>
        <td class="num"><strong>+${Number(r.qty_in).toLocaleString('id-ID')}</strong></td>
        <td class="num">${formatRupiah(r.unit_price)}</td>
        <td class="num">${formatRupiah(r.total_cost)}</td>
        <td class="num">${Number(r.prev_stock).toLocaleString('id-ID')} → <strong>${Number(r.new_stock).toLocaleString('id-ID')}</strong></td>
        <td class="num">${formatRupiah(r.prev_avg_cost)} → <strong>${formatRupiah(r.new_avg_cost)}</strong></td>
        <td class="actions-col">
          <button class="btn btn-danger-ghost" data-delete-restock="${r.id}" type="button">Hapus</button>
        </td>
      </tr>
    `
    )
    .join('');
}

function populateRestockSkuSelect(filterText = '', preselectId = null) {
  const select = $('restock-sku-id');
  const q = filterText.trim().toLowerCase();
  const list = state.allSkusForSelect.filter(
    (s) =>
      !q ||
      s.sku.toLowerCase().includes(q) ||
      s.product_name.toLowerCase().includes(q) ||
      (s.packing_alias && s.packing_alias.toLowerCase().includes(q))
  );

  select.innerHTML = list
    .slice(0, 150)
    .map((s) => {
      const selected = preselectId && Number(preselectId) === s.id ? 'selected' : '';
      return `<option value="${s.id}" ${selected}>${escapeHtml(s.sku)} — ${escapeHtml(s.product_name)} (Stok: ${s.stock_qty || 0})</option>`;
    })
    .join('');

  if (select.options.length === 0) {
    select.innerHTML = '<option value="">Tidak ada SKU yang cocok</option>';
  }
}

function syncRestockSelectedSkuDefaults() {
  const skuId = Number($('restock-sku-id').value);
  const item = state.allSkusForSelect.find((s) => s.id === skuId);
  if (item) {
    $('restock-prev-stock').value = item.stock_qty ?? 0;
    if (item.last_supplier && !$('restock-supplier').value) {
      $('restock-supplier').value = item.last_supplier;
    }
  }
  updateRestockCalcPreview();
}

function updateRestockCalcPreview() {
  const skuId = Number($('restock-sku-id').value);
  const item = state.allSkusForSelect.find((s) => s.id === skuId);
  const prevStock = Math.max(0, Number($('restock-prev-stock').value || 0));
  const qty = Math.max(0, Number($('restock-qty').value || 0));
  const unitPrice = Number($('restock-unit-price').value);
  const box = $('restock-calc-preview');

  if (!item || qty <= 0 || $('restock-unit-price').value === '' || !Number.isFinite(unitPrice) || unitPrice < 0) {
    box.textContent = 'Isi Qty Masuk & Harga Beli untuk melihat simulasi HPP Rata-Rata Tertimbang baru.';
    return;
  }

  const prevAvg = item.cost_price !== null && item.cost_price !== undefined ? Number(item.cost_price) : null;
  const newStock = prevStock + qty;
  const newAvg =
    prevStock > 0 && prevAvg !== null
      ? Math.round((prevStock * prevAvg + qty * unitPrice) / newStock)
      : Math.round(unitPrice);
  const totalCost = qty * Math.round(unitPrice);

  box.innerHTML = `
    <div class="calc-preview-grid">
      <div><strong>Total Kulakan:</strong> ${formatRupiah(totalCost)}</div>
      <div><strong>Stok Baru:</strong> ${prevStock.toLocaleString('id-ID')} → <strong>${newStock.toLocaleString('id-ID')} pcs</strong></div>
      <div><strong>HPP Rata-Rata Baru:</strong> ${formatRupiah(prevAvg)} → <strong>${formatRupiah(newAvg)} / pcs</strong></div>
      <div><strong>Harga Beli Terakhir:</strong> ${formatRupiah(unitPrice)} / pcs</div>
    </div>
  `;
}

async function openRestockModal(preselectSkuId = null) {
  const data = await api('/api/skus?status=active&sort=sku&order=asc');
  state.allSkusForSelect = data.items || [];
  if (state.suppliers.length === 0) {
    const rData = await api('/api/restocks?limit=1');
    state.suppliers = rData.suppliers || [];
    renderSupplierOptions(state.suppliers, '');
  }

  $('form-restock').reset();
  $('restock-sku-search').value = '';
  $('restock-date').value = new Date().toISOString().slice(0, 10);

  populateRestockSkuSelect('', preselectSkuId);
  if (preselectSkuId) {
    $('restock-sku-id').value = String(preselectSkuId);
  }
  syncRestockSelectedSkuDefaults();
  openModal('modal-restock');
  $('restock-qty').focus();
}

async function handleSaveRestock(e) {
  e.preventDefault();
  const payload = {
    sku_id: Number($('restock-sku-id').value),
    current_stock_override: $('restock-prev-stock').value,
    qty_in: Number($('restock-qty').value),
    unit_price: Number($('restock-unit-price').value),
    supplier_name: $('restock-supplier').value.trim(),
    restock_date: $('restock-date').value,
    notes: $('restock-notes').value.trim()
  };

  try {
    const res = await api('/api/restocks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const spMsg = res.shopee_stock_sync?.ok
      ? ` & stok Shopee: ${res.shopee_stock_sync.stock}`
      : res.shopee_stock_sync?.error
        ? ` (sync Shopee gagal: ${res.shopee_stock_sync.error})`
        : '';
    showToast(
      `Restok ${res.item.sku} tersimpan (+${payload.qty_in} pcs, HPP Avg: ${formatRupiah(res.item.cost_price)}${spMsg})`,
      'success'
    );
    closeModal('modal-restock');
    await loadDashboard();
    if (state.activeTab === 'restocks') {
      await loadRestocks();
    }
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// --- Import Modal ---
function openImportModal() {
  $('import-file').value = '';
  $('import-filename').textContent = 'Belum ada file dipilih';
  $('import-mapping-section').classList.add('hidden');
  $('btn-commit-import').disabled = true;
  state.importRawRows = [];
  state.importHeaders = [];
  state.importMapping = {};
  state.importPreviewRows = [];
  openModal('modal-import');
}

async function handleImportFileSelected(e) {
  const file = e.target.files?.[0];
  if (!file) return;

  $('import-filename').textContent = file.name;
  const formData = new FormData();
  formData.append('file', file);

  try {
    const res = await api('/api/import/preview', {
      method: 'POST',
      body: formData
    });

    state.importHeaders = res.headers || [];
    state.importMapping = res.mapping || {};
    state.importRawRows = res.rawRows || [];
    state.importPreviewRows = res.rows || [];

    renderMappingControls();
    renderImportPreview(res.summary, res.rows);
    $('import-mapping-section').classList.remove('hidden');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function renderMappingControls() {
  const grid = $('import-mapping-grid');
  grid.innerHTML = Object.entries(MAPPING_LABELS)
    .map(([field, label]) => {
      const currentVal = state.importMapping[field] || '';
      const options = [
        '<option value="">(Tidak dipetakan)</option>',
        ...state.importHeaders.map(
          (h) => `<option value="${escapeHtml(h)}" ${h === currentVal ? 'selected' : ''}>${escapeHtml(h)}</option>`
        )
      ].join('');
      return `
        <div class="mapping-item">
          <label>${label}</label>
          <select data-map-field="${field}">${options}</select>
        </div>
      `;
    })
    .join('');
}

async function refreshImportPreviewFromMapping() {
  const file = $('import-file').files?.[0];
  if (!file) return;

  const newMap = {};
  document.querySelectorAll('[data-map-field]').forEach((sel) => {
    newMap[sel.dataset.mapField] = sel.value;
  });

  const formData = new FormData();
  formData.append('file', file);
  formData.append('mapping', JSON.stringify(newMap));

  try {
    const res = await api('/api/import/preview', {
      method: 'POST',
      body: formData
    });
    state.importMapping = res.mapping || newMap;
    state.importPreviewRows = res.rows || [];
    renderImportPreview(res.summary, res.rows);
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function renderImportPreview(summary, rows) {
  $('import-summary').innerHTML = `
    <span class="badge badge-tunggal">Total Baris: ${summary.total}</span>
    <span class="badge badge-synced">Valid Baru: ${summary.valid}</span>
    <span class="badge badge-pending">Duplikat DB: ${summary.duplicate_db}</span>
    <span class="badge badge-error">Duplikat File: ${summary.duplicate_file}</span>
    <span class="badge badge-error">Error: ${summary.error}</span>
  `;

  const strategy = $('import-dup-strategy').value;
  const actionableCount =
    strategy === 'update' ? summary.valid + summary.duplicate_db : summary.valid;
  $('btn-commit-import').disabled = actionableCount === 0;
  $('btn-commit-import').textContent = `Import Sekarang (${actionableCount} SKU)`;

  const previewSlice = rows.slice(0, 100);
  $('import-preview-tbody').innerHTML = previewSlice
    .map((r) => {
      const badgeClass =
        r.status === 'valid'
          ? 'badge-synced'
          : r.status === 'duplicate_db'
            ? 'badge-pending'
            : 'badge-error';
      const statusText = r.reason ? `${r.status} (${r.reason})` : 'valid';
      return `
        <tr>
          <td>${r.rowNumber}</td>
          <td><span class="badge ${badgeClass}">${escapeHtml(statusText)}</span></td>
          <td><code>${escapeHtml(r.sku)}</code></td>
          <td class="truncate-cell" data-full-text="${escapeHtml(r.product_name)}">${escapeHtml(r.product_name)}</td>
          <td class="truncate-cell" data-full-text="${escapeHtml(r.variant_name || '—')}">${escapeHtml(r.variant_name || '—')}</td>
          <td class="num">${formatRupiah(r.sell_price)}</td>
        </tr>
      `;
    })
    .join('');
}

async function handleCommitImport() {
  const strategy = $('import-dup-strategy').value;
  try {
    const res = await api('/api/import/commit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rows: state.importPreviewRows,
        duplicate_strategy: strategy
      })
    });
    showToast(
      `Import selesai: ${res.inserted} ditambah, ${res.updated} diupdate, ${res.skipped} dilewati`,
      'success'
    );
    closeModal('modal-import');
    await loadDashboard();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// --- Notion Modal ---
async function loadNotionConfig() {
  try {
    const cfg = await api('/api/notion/config');
    state.notionConfig = cfg;

    const pill = $('btn-notion-status');
    const txt = $('notion-status-text');
    if (cfg.configured) {
      pill.classList.remove('status-disconnected');
      pill.classList.add('status-connected');
      txt.textContent = 'Notion: Terhubung';
    } else {
      pill.classList.add('status-disconnected');
      pill.classList.remove('status-connected');
      txt.textContent = 'Notion: Belum Terhubung';
    }

    $('notion-db-id').value = cfg.database_id || '';
    $('notion-auto-sync').checked = Boolean(cfg.auto_sync);
    $('notion-key-hint').textContent = cfg.api_key_masked
      ? `Token tersimpan: ${cfg.api_key_masked} (kosongkan jika tidak ingin mengganti)`
      : 'Belum ada token tersimpan.';
    $('notion-last-sync').textContent = cfg.last_sync_at
      ? `Sync terakhir: ${new Date(cfg.last_sync_at).toLocaleString('id-ID')}`
      : '';
  } catch {
    // ignore initial load error
  }
}

function showNotionResult(message, ok = true) {
  const box = $('notion-result-box');
  box.textContent = message;
  box.className = `result-box ${ok ? 'ok' : 'err'}`;
  box.classList.remove('hidden');
}

async function handleSaveNotionConfig(e) {
  e.preventDefault();
  try {
    const payload = {
      api_key: $('notion-api-key').value.trim(),
      database_id: $('notion-db-id').value.trim(),
      auto_sync: $('notion-auto-sync').checked
    };
    await api('/api/notion/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    $('notion-api-key').value = '';
    await loadNotionConfig();
    showNotionResult('Konfigurasi Notion berhasil disimpan.', true);
    showToast('Konfigurasi Notion disimpan', 'success');
  } catch (err) {
    showNotionResult(err.message, false);
  }
}

async function handleTestNotion() {
  try {
    const res = await api('/api/notion/test', { method: 'POST' });
    const missingMsg =
      res.missing_properties.length > 0
        ? ` Kolom belum ada (${res.missing_properties.length}): ${res.missing_properties.join(', ')}. Klik "Auto-Setup Kolom Database".`
        : ' Semua kolom Master SKU sudah lengkap.';
    showNotionResult(`Terhubung ke "${res.database_title}" (kolom utama: ${res.title_property}).${missingMsg}`, true);
  } catch (err) {
    showNotionResult(`Gagal terhubung: ${err.message}`, false);
  }
}

async function handleSetupNotionSchema() {
  try {
    const res = await api('/api/notion/setup-schema', { method: 'POST' });
    showNotionResult(res.message, true);
    showToast('Schema Notion siap', 'success');
  } catch (err) {
    showNotionResult(`Gagal setup kolom: ${err.message}`, false);
  }
}

async function handleBeautifyNotion() {
  try {
    const res = await api('/api/notion/beautify', { method: 'POST' });
    showNotionResult(res.message, true);
    showToast('Cover & Icon Notion diperbarui', 'success');
  } catch (err) {
    showNotionResult(`Gagal mempercantik Notion: ${err.message}`, false);
  }
}

async function handleNotionPush() {
  const pushBtn = $('btn-notion-push');
  const pullBtn = $('btn-notion-pull');
  pushBtn.disabled = true;
  pullBtn.disabled = true;

  let pollTimer = null;
  try {
    showNotionResult('Menyiapkan sinkronisasi & mengirim data ke Notion...', true);
    pollTimer = setInterval(async () => {
      try {
        const prog = await api('/api/notion/progress');
        if (prog.running && prog.total > 0) {
          showNotionResult(
            `Sedang mengirim ke Notion: ${prog.processed} / ${prog.total} (${prog.created} dibuat, ${prog.updated} diperbarui, ${prog.failed} gagal)...`,
            true
          );
        }
      } catch {
        // ignore polling errors
      }
    }, 1200);

    const res = await api('/api/notion/push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ only_pending: true })
    });
    const errorDetail = res.failed > 0 && res.first_error ? ` Error pertama: ${res.first_error}` : '';
    showNotionResult(
      `Push selesai: ${res.created} dibuat, ${res.updated} diperbarui, ${res.failed} gagal.${errorDetail}`,
      res.failed === 0
    );
    await Promise.all([loadDashboard(), loadNotionConfig()]);
  } catch (err) {
    showNotionResult(`Push gagal: ${err.message}`, false);
  } finally {
    if (pollTimer) clearInterval(pollTimer);
    pushBtn.disabled = false;
    pullBtn.disabled = false;
  }
}

async function handleNotionPull() {
  try {
    showNotionResult('Sedang menarik data dari Notion...', true);
    const res = await api('/api/notion/pull', { method: 'POST' });
    showNotionResult(
      `Pull selesai dari ${res.total_notion} halaman Notion: ${res.inserted} ditambah, ${res.updated} diperbarui.`,
      true
    );
    await Promise.all([loadDashboard(), loadNotionConfig()]);
  } catch (err) {
    showNotionResult(`Pull gagal: ${err.message}`, false);
  }
}

// --- Shopee Integration & Orders ---
async function loadShopeeConfig() {
  try {
    const cfg = await api('/api/shopee/config');
    state.shopeeConfig = cfg;

    const pill = $('btn-shopee-status');
    const txt = $('shopee-status-text');
    if (cfg.connected) {
      pill.classList.remove('status-disconnected');
      pill.classList.add('status-connected');
      txt.textContent = cfg.shop_name ? `Shopee: ${cfg.shop_name}` : `Shopee: Terhubung (${cfg.shop_id})`;
    } else {
      pill.classList.add('status-disconnected');
      pill.classList.remove('status-connected');
      txt.textContent = 'Shopee: Belum Terhubung';
    }

    $('shopee-partner-id').value = cfg.partner_id || '';
    $('shopee-env').value = cfg.env || 'live';
    $('shopee-redirect-url').value = cfg.redirect_url || 'https://example.com';
    $('shopee-auto-sync-stock').checked = Boolean(cfg.auto_sync_stock);
    $('shopee-auto-deduct-stock').checked = Boolean(cfg.auto_deduct_stock);
    $('shopee-auto-sync-orders').checked = cfg.auto_sync_orders !== false;
    $('shopee-auto-sync-interval').value = String(cfg.auto_sync_interval_min || 2);
    state.shopeeConnected = Boolean(cfg.connected);
    $('shopee-key-hint').textContent = cfg.partner_key_masked
      ? `Partner Key tersimpan: ${cfg.partner_key_masked} (kosongkan jika tidak ingin mengganti)`
      : 'Belum ada Partner Key tersimpan.';

    const infoEl = $('shopee-shop-info');
    if (cfg.connected) {
      const autoText = cfg.auto_sync_orders !== false
        ? ` · Auto-sync aktif setiap ${cfg.auto_sync_interval_min || 2} menit`
        : ' · Auto-sync nonaktif';
      const lastSync = cfg.last_order_sync_at
        ? ` · Terakhir: ${new Date(cfg.last_order_sync_at).toLocaleTimeString('id-ID')}`
        : '';
      infoEl.textContent = `Terhubung ke: ${cfg.shop_name || 'Toko Shopee'} (Shop ID: ${cfg.shop_id})${autoText}${lastSync}`;
    } else {
      infoEl.textContent = 'Status: Belum terhubung ke toko Shopee.';
    }
  } catch {
    // ignore initial load error
  }
}

function showShopeeResult(message, ok = true) {
  const box = $('shopee-result-box');
  box.textContent = message;
  box.className = `result-box ${ok ? 'ok' : 'err'}`;
  box.classList.remove('hidden');
}

async function handleSaveShopeeConfig(e) {
  e.preventDefault();
  try {
    const payload = {
      partner_id: $('shopee-partner-id').value.trim(),
      partner_key: $('shopee-partner-key').value.trim(),
      env: $('shopee-env').value,
      redirect_url: $('shopee-redirect-url').value.trim(),
      auto_sync_stock: $('shopee-auto-sync-stock').checked,
      auto_deduct_stock: $('shopee-auto-deduct-stock').checked,
      auto_sync_orders: $('shopee-auto-sync-orders').checked,
      auto_sync_interval_min: Number($('shopee-auto-sync-interval').value || 2)
    };
    await api('/api/shopee/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    $('shopee-partner-key').value = '';
    await loadShopeeConfig();
    showShopeeResult('Konfigurasi Shopee berhasil disimpan.', true);
    showToast('Konfigurasi Shopee disimpan', 'success');
  } catch (err) {
    showShopeeResult(err.message, false);
  }
}

async function handleConnectShopeeOAuth() {
  try {
    const res = await api('/api/shopee/auth-url');
    if (res.url) {
      window.open(res.url, '_blank');
      showShopeeResult(
        'Tab otorisasi Shopee dibuka. Setelah klik Confirm Authorization dan diarahkan ke example.com/?code=...&shop_id=..., salin URL-nya lalu tempel di kotak "Tempel Link Callback" di atas.',
        true
      );
    }
  } catch (err) {
    showShopeeResult(err.message, false);
  }
}

async function handleFinishShopeeManualOAuth() {
  const callbackUrl = $('shopee-callback-url').value.trim();
  if (!callbackUrl) {
    showShopeeResult('Tempel URL lengkap hasil redirect dari Shopee terlebih dahulu.', false);
    return;
  }

  const btn = $('btn-shopee-finish-oauth');
  btn.disabled = true;
  try {
    showShopeeResult('Menukar kode otorisasi dengan token toko Shopee...', true);
    const res = await api('/api/shopee/callback-manual', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ callback_url: callbackUrl })
    });
    $('shopee-callback-url').value = '';
    await loadShopeeConfig();
    const shopLabel = res.config?.shop_name || res.config?.shop_id || 'Toko Shopee';
    showShopeeResult(`Berhasil terhubung ke ${shopLabel}! Sekarang Anda bisa Sync Produk & Tarik Pesanan.`, true);
    showToast(`Terhubung ke ${shopLabel}`, 'success');
  } catch (err) {
    showShopeeResult(`Gagal menghubungkan: ${err.message}`, false);
  } finally {
    btn.disabled = false;
  }
}

async function handleSyncShopeeProducts() {
  const btn = $('btn-shopee-sync-products');
  btn.disabled = true;
  try {
    showShopeeResult('Sedang mengambil daftar produk, foto & mapping SKU dari Shopee...', true);
    const res = await api('/api/shopee/sync-products', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pull_stock_if_zero: true })
    });
    showShopeeResult(
      `Sync produk selesai: ${res.total_shopee_items} item Shopee dicek, ${res.matched} SKU ter-mapping, ${res.images_updated} foto diperbarui (${res.unmatched} belum cocok SKU).`,
      true
    );
    await Promise.all([loadDashboard(), loadShopeeConfig()]);
  } catch (err) {
    showShopeeResult(`Gagal sync produk: ${err.message}`, false);
  } finally {
    btn.disabled = false;
  }
}

async function handleSyncShopeeOrders(fromOrdersTab = false) {
  const days = Number($('order-sync-days')?.value || 14);
  const btn = fromOrdersTab ? $('btn-sync-orders') : $('btn-shopee-sync-orders');
  if (btn) btn.disabled = true;
  try {
    if (!fromOrdersTab) showShopeeResult('Sedang menarik pesanan dari Shopee...', true);
    const res = await api('/api/shopee/sync-orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ days })
    });
    const msg = `Sync pesanan selesai: ${res.total_fetched} pesanan (${res.new_orders} baru, ${res.updated_orders} diperbarui, ${res.stock_deducted_orders} potong stok).`;
    if (!fromOrdersTab) showShopeeResult(msg, true);
    showToast(msg, 'success');
    await Promise.all([loadDashboard(), loadShopeeOrders(), loadShopeeConfig()]);
  } catch (err) {
    if (!fromOrdersTab) showShopeeResult(`Gagal tarik pesanan: ${err.message}`, false);
    showToast(err.message, 'error');
  } finally {
    if (btn) btn.disabled = false;
  }
}

function updateOrderSelectionBar() {
  const count = state.selectedOrderSns.size;
  const countEl = $('orders-selected-count');
  const btnCustom = $('btn-print-custom-batch');
  const btnOfficial = $('btn-print-official-batch');
  const selectAll = $('orders-select-all');
  if (countEl) countEl.textContent = `${count} pesanan dipilih`;
  if (btnCustom) btnCustom.disabled = count === 0;
  if (btnOfficial) btnOfficial.disabled = count === 0;
  if (selectAll) {
    const visible = state.shopeeOrders || [];
    selectAll.checked = visible.length > 0 && visible.every((o) => state.selectedOrderSns.has(o.order_sn));
  }
}

async function downloadShopeeLabel(mode, orderSns) {
  const cleanSns = [...new Set((orderSns || []).filter(Boolean))];
  if (cleanSns.length === 0) {
    showToast('Pilih minimal 1 pesanan Shopee.', 'error');
    return;
  }
  const isCustom = mode === 'custom';
  const paperSize = $('order-label-paper')?.value || '80x100';
  const endpoint = isCustom ? '/api/shopee/shipping-label/custom' : '/api/shopee/shipping-label/official';
  const body = isCustom ? { order_sns: cleanSns, paper_size: paperSize } : { order_sns: cleanSns };

  showToast(
    isCustom
      ? `Membuka Resi Custom (${cleanSns.length} pesanan)...`
      : `Membuka Resi Resmi Shopee (${cleanSns.length} pesanan)...`,
    'info'
  );

  // Open new tab synchronously on click so browser popup blocker allows it
  const printTab = window.open('about:blank', '_blank');

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.error || `Gagal cetak resi (${res.status})`);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    if (printTab && !printTab.closed) {
      printTab.location.href = url;
    } else {
      window.open(url, '_blank');
    }
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    showToast(isCustom ? 'Resi Custom siap cetak di tab baru' : 'Resi Resmi Shopee siap cetak di tab baru', 'success');
  } catch (err) {
    if (printTab && !printTab.closed) printTab.close();
    showToast(err.message, 'error');
  }
}

async function loadShopeeOrders() {
  const q = $('order-search').value.trim();
  const status = $('order-filter-status').value;
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (status) params.set('status', status);

  const data = await api(`/api/shopee/orders?${params.toString()}`);
  const rows = data.items || [];
  state.shopeeOrders = rows;

  const emptyEl = $('orders-empty-state');
  const wrapEl = $('orders-table-wrapper');
  const tbody = $('orders-tbody');

  if (rows.length === 0) {
    emptyEl.classList.remove('hidden');
    wrapEl.classList.add('hidden');
    updateOrderSelectionBar();
    return;
  }

  emptyEl.classList.add('hidden');
  wrapEl.classList.remove('hidden');

  tbody.innerHTML = rows
    .map((o) => {
      const dateStr = o.create_time
        ? new Date(o.create_time * 1000).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' })
        : '—';
      const itemsHtml = (o.items || [])
        .map((it) => {
          const fullDetail =
            [it.sku, it.item_name, it.model_name ? `(${it.model_name})` : ''].filter(Boolean).join(' — ') +
            ` × ${it.qty}`;
          if (it.sku) {
            return `<span class="code-chip order-sku-chip" data-always-tooltip="1" data-full-text="${escapeHtml(fullDetail)}">${escapeHtml(it.sku)} &times; ${it.qty}</span>`;
          }
          return `<span class="truncate-cell" data-full-text="${escapeHtml(fullDetail)}">${escapeHtml(it.item_name)} &times; ${it.qty}</span>`;
        })
        .join('');
      const stockBadge = o.stock_deducted
        ? '<span class="badge badge-synced">Terpotong</span>'
        : '<span class="badge badge-pending">Belum</span>';
      const checkedAttr = state.selectedOrderSns.has(o.order_sn) ? 'checked' : '';

      return `
        <tr>
          <td class="check-col"><input class="order-checkbox" type="checkbox" data-order-sn="${escapeHtml(o.order_sn)}" ${checkedAttr} aria-label="Pilih pesanan ${escapeHtml(o.order_sn)}" /></td>
          <td>
            <div><span class="code-chip">${escapeHtml(o.order_sn)}</span></div>
            <div class="variant-sub">${escapeHtml(dateStr)}</div>
          </td>
          <td><span class="badge badge-induk">${escapeHtml(o.order_status)}</span></td>
          <td><div class="truncate-sm" data-full-text="${escapeHtml(o.buyer_username || '')}">${escapeHtml(o.buyer_username || '—')}</div></td>
          <td><div class="order-sku-list">${itemsHtml || '—'}</div></td>
          <td>
            <div class="truncate-sm" data-full-text="${escapeHtml(o.shipping_carrier || '')}">${escapeHtml(o.shipping_carrier || '—')}</div>
            ${o.tracking_number ? `<div class="variant-sub" data-full-text="${escapeHtml(o.tracking_number)}">${escapeHtml(o.tracking_number)}</div>` : ''}
          </td>
          <td class="num"><strong>${formatRupiah(o.total_amount)}</strong></td>
          <td>${stockBadge}</td>
          <td class="actions-col" style="white-space:nowrap;">
            <button class="btn btn-primary btn-sm" type="button" data-print-custom="${escapeHtml(o.order_sn)}" title="Cetak Resi Custom 80x100mm (LKO + Alias Packing)">Resi Custom</button>
            <button class="btn btn-secondary btn-sm" type="button" data-print-official="${escapeHtml(o.order_sn)}" title="Unduh PDF Resi Resmi Shopee">Resi Resmi</button>
          </td>
        </tr>
      `;
    })
    .join('');

  updateOrderSelectionBar();
}

// --- Event Wiring ---
function initEvents() {
  let searchTimer = null;
  $('search-input').addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(loadDashboard, 180);
  });

  ['filter-status', 'filter-prefix', 'filter-category', 'filter-type', 'filter-sync'].forEach((id) => {
    $(id).addEventListener('change', loadDashboard);
  });

  const savedSort = localStorage.getItem('master-sku-sort');
  if (savedSort && $('filter-sort').querySelector(`option[value="${savedSort}"]`)) {
    $('filter-sort').value = savedSort;
  }

  $('filter-sort').addEventListener('change', () => {
    localStorage.setItem('master-sku-sort', $('filter-sort').value);
    loadDashboard();
  });

  $('btn-reset-filter').addEventListener('click', () => {
    $('search-input').value = '';
    $('filter-status').value = 'active';
    $('filter-stock').value = '';
    $('filter-prefix').value = '';
    $('filter-category').value = '';
    $('filter-type').value = '';
    $('filter-sync').value = '';
    $('filter-sort').value = 'updated_at:desc';
    localStorage.setItem('master-sku-sort', 'updated_at:desc');
    loadDashboard();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === '/' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) {
      e.preventDefault();
      $('search-input').focus();
    } else if (e.key === 'Escape') {
      ['modal-sku', 'modal-import', 'modal-notion', 'modal-restock', 'modal-shopee', 'modal-image-preview', 'modal-opname', 'modal-label-settings'].forEach(closeModal);
    }
  });

  // Navigation Tabs
  $('nav-tab-skus').addEventListener('click', () => switchTab('skus'));
  $('nav-tab-restocks').addEventListener('click', () => switchTab('restocks'));
  $('nav-tab-offline').addEventListener('click', () => switchTab('offline'));
  $('nav-tab-orders').addEventListener('click', () => switchTab('orders'));
  $('nav-tab-sales').addEventListener('click', () => switchTab('sales'));

  // Sales Report Filters & Actions
  let salesSearchTimer = null;
  $('sales-search').addEventListener('input', () => {
    clearTimeout(salesSearchTimer);
    salesSearchTimer = setTimeout(loadSales, 200);
  });
  $('sales-month-preset').addEventListener('change', (e) => {
    applySalesPreset(e.target.value);
    loadSales();
  });
  $('sales-date-from').addEventListener('change', loadSales);
  $('sales-date-to').addEventListener('change', loadSales);
  $('sales-channel-filter').addEventListener('change', loadSales);
  $('btn-sales-backfill').addEventListener('click', handleStartShopeeBackfill);
  $('btn-sales-refresh').addEventListener('click', loadSales);

  $('sales-tbody').addEventListener('click', async (e) => {
    const delBtn = e.target.closest('[data-delete-sale]');
    if (!delBtn) return;
    if (!confirm('Hapus transaksi penjualan ini dan kembalikan stok SKU?')) return;
    try {
      await api(`/api/sales/${delBtn.dataset.deleteSale}`, { method: 'DELETE' });
      showToast('Transaksi dihapus & stok dikembalikan', 'success');
      await Promise.all([loadSales(), loadDashboard()]);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // Modal triggers & close
  $('btn-theme-toggle').addEventListener('click', toggleTheme);
  $('btn-shopee-status').addEventListener('click', () => {
    $('shopee-result-box').classList.add('hidden');
    loadShopeeConfig();
    openModal('modal-shopee');
  });
  $('btn-open-add').addEventListener('click', openAddSkuModal);
  $('btn-empty-add').addEventListener('click', openAddSkuModal);
  $('btn-open-restock').addEventListener('click', () => openRestockModal());
  $('btn-open-opname').addEventListener('click', () => openOpnameModal());
  $('btn-tab-open-restock').addEventListener('click', () => openRestockModal());
  $('btn-empty-restock').addEventListener('click', () => openRestockModal());
  $('btn-open-import').addEventListener('click', openImportModal);
  $('btn-empty-import').addEventListener('click', openImportModal);

  // Import / Export Dropdown
  const ieDropdown = $('import-export-dropdown');
  const ieToggle = $('btn-import-export-toggle');
  const ieMenu = $('import-export-menu');
  const closeIeMenu = () => {
    ieMenu.classList.add('hidden');
    ieToggle.setAttribute('aria-expanded', 'false');
  };
  ieToggle.addEventListener('click', (e) => {
    e.stopPropagation();
    const isHidden = ieMenu.classList.toggle('hidden');
    ieToggle.setAttribute('aria-expanded', String(!isHidden));
  });
  ieMenu.querySelectorAll('.menu-dropdown-item').forEach((item) => {
    item.addEventListener('click', closeIeMenu);
  });
  document.addEventListener('click', (e) => {
    if (!ieDropdown.contains(e.target)) closeIeMenu();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeIeMenu();
  });
  $('btn-notion-status').addEventListener('click', () => {
    $('notion-result-box').classList.add('hidden');
    loadNotionConfig();
    openModal('modal-notion');
  });

  document.querySelectorAll('[data-close]').forEach((el) => {
    el.addEventListener('click', () => closeModal(el.dataset.close));
  });

  // SKU Form
  $('field-sku').addEventListener('input', () => {
    clearTimeout(dupCheckTimer);
    dupCheckTimer = setTimeout(checkSkuDuplicateLive, 220);
  });
  $('btn-auto-sku').addEventListener('click', handleAutoSkuCode);
  $('form-sku').addEventListener('submit', handleSaveSku);

  // Bulk Select & Actions
  $('select-all-skus').addEventListener('change', (e) => {
    if (e.target.checked) {
      state.items.forEach((x) => state.selectedIds.add(x.id));
    } else {
      state.selectedIds.clear();
    }
    document.querySelectorAll('.sku-checkbox').forEach((cb) => {
      cb.checked = e.target.checked;
    });
    updateBulkBar();
  });

  $('btn-bulk-archive').addEventListener('click', () => handleBulkSetActive(false));
  $('btn-bulk-restore').addEventListener('click', () => handleBulkSetActive(true));
  $('btn-bulk-clear').addEventListener('click', () => {
    state.selectedIds.clear();
    document.querySelectorAll('.sku-checkbox').forEach((cb) => {
      cb.checked = false;
    });
    updateBulkBar();
  });

  // Table Actions
  $('sku-tbody').addEventListener('click', (e) => {
    const cb = e.target.closest('[data-select-id]');
    if (cb) {
      const id = Number(cb.dataset.selectId);
      if (cb.checked) state.selectedIds.add(id);
      else state.selectedIds.delete(id);
      updateBulkBar();
      return;
    }
    const groupRow = e.target.closest('[data-group-toggle]');
    if (groupRow) {
      const key = groupRow.dataset.groupToggle;
      if (state.collapsedGroups.has(key)) {
        state.collapsedGroups.delete(key);
      } else {
        state.collapsedGroups.add(key);
      }
      renderTable(state.items, hasActiveFilters());
      return;
    }
    const previewImg = e.target.closest('[data-preview-img]');
    if (previewImg) {
      $('image-preview-img').src = previewImg.dataset.previewImg;
      $('image-preview-title').textContent = previewImg.dataset.previewTitle || 'Preview Foto Produk';
      openModal('modal-image-preview');
      return;
    }
    const restockBtn = e.target.closest('[data-restock]');
    if (restockBtn) {
      openRestockModal(Number(restockBtn.dataset.restock));
      return;
    }
    const archiveBtn = e.target.closest('[data-archive]');
    if (archiveBtn) {
      handleToggleActiveSku(archiveBtn.dataset.archive, archiveBtn.dataset.sku, false);
      return;
    }
    const restoreBtn = e.target.closest('[data-restore]');
    if (restoreBtn) {
      handleToggleActiveSku(restoreBtn.dataset.restore, restoreBtn.dataset.sku, true);
      return;
    }
    const copyBtn = e.target.closest('[data-copy]');
    if (copyBtn) {
      copyText(copyBtn.dataset.copy, copyBtn.dataset.label || 'Teks');
      return;
    }
    const editBtn = e.target.closest('[data-edit]');
    if (editBtn) {
      openEditSkuModal(editBtn.dataset.edit);
      return;
    }
    const delBtn = e.target.closest('[data-delete]');
    if (delBtn) {
      handleDeleteSku(delBtn.dataset.delete, delBtn.dataset.sku);
      return;
    }
    const inlineEl = e.target.closest('.inline-editable[data-inline-field]');
    if (inlineEl) {
      startInlineEdit(inlineEl);
    }
  });

  // KPI Card Click Actions
  document.querySelectorAll('[data-kpi-action]').forEach((card) => {
    card.addEventListener('click', () => {
      const action = card.dataset.kpiAction;
      if (action === 'all-skus') {
        switchTab('skus');
        $('filter-stock').value = '';
        loadDashboard();
      } else if (action === 'low-stock') {
        switchTab('skus');
        $('filter-stock').value = 'low';
        loadDashboard();
      } else if (action === 'out-stock') {
        switchTab('skus');
        $('filter-stock').value = 'out';
        loadDashboard();
      } else if (action === 'orders') {
        switchTab('orders');
      } else if (action === 'sales') {
        switchTab('sales');
      }
    });
  });

  // Filter Stock
  $('filter-stock').addEventListener('change', loadDashboard);

  // Stock Opname Events
  $('opname-sku-search').addEventListener('input', (e) => {
    populateOpnameSkuSelect(e.target.value);
    updateOpnamePreview();
  });
  $('opname-sku-id').addEventListener('change', updateOpnamePreview);
  $('opname-physical-stock').addEventListener('input', updateOpnamePreview);
  $('form-opname').addEventListener('submit', handleSaveOpname);

  // Restock & Offline Tab Actions
  $('restock-sku-search').addEventListener('input', (e) => {
    populateRestockSkuSelect(e.target.value);
    syncRestockSelectedSkuDefaults();
  });
  $('restock-sku-id').addEventListener('change', syncRestockSelectedSkuDefaults);
  ['restock-prev-stock', 'restock-qty', 'restock-unit-price'].forEach((id) => {
    $(id).addEventListener('input', updateRestockCalcPreview);
  });
  $('form-restock').addEventListener('submit', handleSaveRestock);

  let restockSearchTimer = null;
  $('restock-search').addEventListener('input', () => {
    clearTimeout(restockSearchTimer);
    restockSearchTimer = setTimeout(loadRestocks, 180);
  });
  let offlineSearchTimer = null;
  $('offline-search').addEventListener('input', () => {
    clearTimeout(offlineSearchTimer);
    offlineSearchTimer = setTimeout(loadOfflineCatalog, 180);
  });
  $('restock-filter-supplier').addEventListener('change', loadRestocks);
  $('restock-tbody').addEventListener('click', async (e) => {
    const delBtn = e.target.closest('[data-delete-restock]');
    if (!delBtn) return;
    if (!confirm('Hapus catatan riwayat restok ini?')) return;
    try {
      await api(`/api/restocks/${delBtn.dataset.deleteRestock}`, { method: 'DELETE' });
      showToast('Riwayat restok dihapus', 'success');
      await loadRestocks();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // Import Actions
  $('import-file').addEventListener('change', handleImportFileSelected);
  $('btn-repreview').addEventListener('click', refreshImportPreviewFromMapping);
  $('import-dup-strategy').addEventListener('change', () => {
    if (state.importPreviewRows.length > 0) {
      refreshImportPreviewFromMapping();
    }
  });
  $('btn-commit-import').addEventListener('click', handleCommitImport);

  // Group Toggle
  $('btn-toggle-group').addEventListener('click', () => {
    state.groupByParent = !state.groupByParent;
    localStorage.setItem('master-sku-group', state.groupByParent ? '1' : '0');
    updateGroupToggleButton();
    renderTable(state.items, hasActiveFilters());
  });

  // Notion Actions
  $('form-notion').addEventListener('submit', handleSaveNotionConfig);
  $('btn-notion-test').addEventListener('click', handleTestNotion);
  $('btn-notion-schema').addEventListener('click', handleSetupNotionSchema);
  $('btn-notion-beautify').addEventListener('click', handleBeautifyNotion);
  $('btn-notion-push').addEventListener('click', handleNotionPush);
  $('btn-notion-pull').addEventListener('click', handleNotionPull);

  // Shopee Actions & Orders Tab
  $('form-shopee').addEventListener('submit', handleSaveShopeeConfig);
  $('btn-shopee-connect').addEventListener('click', handleConnectShopeeOAuth);
  $('btn-shopee-finish-oauth').addEventListener('click', handleFinishShopeeManualOAuth);
  $('btn-shopee-sync-products').addEventListener('click', handleSyncShopeeProducts);
  $('btn-shopee-sync-orders').addEventListener('click', () => handleSyncShopeeOrders(false));
  $('btn-sync-orders').addEventListener('click', () => handleSyncShopeeOrders(true));
  $('btn-empty-sync-orders').addEventListener('click', () => handleSyncShopeeOrders(true));

  let orderSearchTimer = null;
  $('order-search').addEventListener('input', () => {
    clearTimeout(orderSearchTimer);
    orderSearchTimer = setTimeout(loadShopeeOrders, 180);
  });
  $('order-filter-status').addEventListener('change', loadShopeeOrders);

  $('orders-select-all').addEventListener('change', (e) => {
    const visible = state.shopeeOrders || [];
    if (e.target.checked) {
      visible.forEach((o) => state.selectedOrderSns.add(o.order_sn));
    } else {
      visible.forEach((o) => state.selectedOrderSns.delete(o.order_sn));
    }
    document.querySelectorAll('.order-checkbox').forEach((cb) => {
      cb.checked = e.target.checked;
    });
    updateOrderSelectionBar();
  });

  $('orders-tbody').addEventListener('change', (e) => {
    const cb = e.target.closest('.order-checkbox');
    if (!cb) return;
    const sn = cb.dataset.orderSn;
    if (cb.checked) state.selectedOrderSns.add(sn);
    else state.selectedOrderSns.delete(sn);
    updateOrderSelectionBar();
  });

  $('orders-tbody').addEventListener('click', (e) => {
    const customBtn = e.target.closest('[data-print-custom]');
    if (customBtn) {
      downloadShopeeLabel('custom', [customBtn.dataset.printCustom]);
      return;
    }
    const officialBtn = e.target.closest('[data-print-official]');
    if (officialBtn) {
      downloadShopeeLabel('official', [officialBtn.dataset.printOfficial]);
    }
  });

  $('btn-print-custom-batch').addEventListener('click', () => {
    downloadShopeeLabel('custom', [...state.selectedOrderSns]);
  });
  $('btn-print-official-batch').addEventListener('click', () => {
    downloadShopeeLabel('official', [...state.selectedOrderSns]);
  });
  $('btn-open-label-settings').addEventListener('click', openLabelSettingsModal);
  $('form-label-settings').addEventListener('submit', handleSaveLabelSettings);

  document.querySelectorAll('input[name="lbl-fragile-radio"]').forEach((r) => {
    r.addEventListener('change', () => {
      const enabled = r.value === '1';
      $('lbl-fragile-inputs').classList.toggle('hidden', !enabled);
      renderLabelTemplatePreview();
    });
  });

  document.querySelectorAll('input[name="lbl-logo-radio"]').forEach((r) => {
    r.addEventListener('change', () => {
      $('lbl-logo-upload-wrap').classList.toggle('hidden', r.value !== 'custom');
      renderLabelTemplatePreview();
    });
  });

  $('lbl-logo-file').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await convertLogoToMonochromePng(file);
      state.labelLogoDataUrl = dataUrl;
      updateLabelLogoThumb();
      renderLabelTemplatePreview();
      showToast('Logo kustom dikonversi hitam-putih', 'success');
    } catch {
      showToast('Gagal membaca file logo', 'error');
    }
  });

  $('lbl-logo-clear').addEventListener('click', () => {
    state.labelLogoDataUrl = '';
    $('lbl-logo-file').value = '';
    updateLabelLogoThumb();
    renderLabelTemplatePreview();
  });

  [
    'lbl-paper-size',
    'lbl-margin-mm',
    'lbl-monogram',
    'lbl-store-name',
    'lbl-store-info',
    'lbl-item-mode',
    'lbl-fragile-text',
    'lbl-fragile-msg',
    'lbl-custom-note',
    'lbl-show-logo',
    'lbl-show-shopee',
    'lbl-show-sender',
    'lbl-show-numbers',
    'lbl-show-variant',
    'lbl-show-buyer-note',
    'lbl-show-custom-note'
  ].forEach((id) => {
    const el = $(id);
    if (!el) return;
    el.addEventListener('input', renderLabelTemplatePreview);
    el.addEventListener('change', renderLabelTemplatePreview);
  });
}

function initFloatingTooltip() {
  if (document.getElementById('floating-tooltip')) return;
  const tooltip = document.createElement('div');
  tooltip.id = 'floating-tooltip';
  tooltip.setAttribute('role', 'tooltip');
  document.body.appendChild(tooltip);

  let activeEl = null;

  const hideTooltip = () => {
    activeEl = null;
    tooltip.classList.remove('visible');
  };

  document.addEventListener('mouseover', (e) => {
    const target = e.target.closest('[data-full-text]');
    if (!target || target === activeEl) return;
    const text = target.dataset.fullText;
    const alwaysShow = target.dataset.alwaysTooltip === '1';
    if (!text || (!alwaysShow && target.scrollWidth <= target.clientWidth)) {
      hideTooltip();
      return;
    }

    activeEl = target;
    tooltip.textContent = text;
    tooltip.classList.add('visible');

    const rect = target.getBoundingClientRect();
    const ttRect = tooltip.getBoundingClientRect();
    const pad = 12;

    let left = rect.left;
    if (left + ttRect.width > window.innerWidth - pad) {
      left = window.innerWidth - ttRect.width - pad;
    }
    if (left < pad) left = pad;

    let top = rect.top - ttRect.height - 8;
    if (top < pad) {
      top = rect.bottom + 8;
    }

    tooltip.style.left = `${Math.round(left)}px`;
    tooltip.style.top = `${Math.round(top)}px`;
  });

  document.addEventListener('mouseout', (e) => {
    if (!activeEl) return;
    const related = e.relatedTarget?.closest?.('[data-full-text]');
    if (related !== activeEl) {
      hideTooltip();
    }
  });

  document.addEventListener('scroll', hideTooltip, true);
}

initEvents();
initFloatingTooltip();
applySalesPreset('month');
updateThemeToggleLabel();
updateGroupToggleButton();
loadDashboard();
loadNotionConfig();
loadShopeeConfig();
loadShippingLabelConfig();

async function loadShippingLabelConfig() {
  try {
    const res = await api('/api/shopee/shipping-label/config');
    if (res.config?.paper_size && $('order-label-paper')) {
      $('order-label-paper').value = res.config.paper_size;
    }
    state.labelConfig = res.config;
  } catch {
    // ignore initial load error
  }
}

function convertLogoToMonochromePng(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const size = 140;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, size, size);
        const scale = Math.min(size / img.width, size / img.height);
        const w = img.width * scale;
        const h = img.height * scale;
        ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
        const imgData = ctx.getImageData(0, 0, size, size);
        const d = imgData.data;
        for (let i = 0; i < d.length; i += 4) {
          const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
          const bw = lum < 165 ? 0 : 255;
          d[i] = bw;
          d[i + 1] = bw;
          d[i + 2] = bw;
          d[i + 3] = 255;
        }
        ctx.putImageData(imgData, 0, 0);
        resolve(canvas.toDataURL('image/png'));
      };
      img.onerror = reject;
      img.src = reader.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function updateLabelLogoThumb() {
  const thumbBox = $('lbl-logo-thumb-box');
  const clearBtn = $('lbl-logo-clear');
  if (!thumbBox) return;
  if (state.labelLogoDataUrl) {
    thumbBox.innerHTML = `<img src="${state.labelLogoDataUrl}" alt="Logo" />`;
    if (clearBtn) clearBtn.classList.remove('hidden');
  } else {
    thumbBox.textContent = '+';
    if (clearBtn) clearBtn.classList.add('hidden');
  }
}

function readLabelFormDraft() {
  const fragileRadio = document.querySelector('input[name="lbl-fragile-radio"]:checked');
  const logoRadio = document.querySelector('input[name="lbl-logo-radio"]:checked');
  return {
    paper_size: $('lbl-paper-size').value,
    margin_mm: Number($('lbl-margin-mm').value) || 3,
    logo_mode: logoRadio ? logoRadio.value : 'custom',
    logo_monogram: ($('lbl-monogram').value || 'LKO').trim().toUpperCase().slice(0, 6),
    logo_data_url: state.labelLogoDataUrl || '',
    store_name: $('lbl-store-name').value.trim() || 'Lapak Kita Official',
    store_info: $('lbl-store-info').value.trim(),
    item_display_mode: $('lbl-item-mode').value,
    show_fragile: fragileRadio ? fragileRadio.value === '1' : true,
    fragile_text: ($('lbl-fragile-text').value || 'FRAGILE').trim().toUpperCase(),
    fragile_message: $('lbl-fragile-msg').value,
    custom_note: $('lbl-custom-note').value,
    show_store_logo: $('lbl-show-logo').checked,
    show_shopee_badge: $('lbl-show-shopee').checked,
    show_sender: $('lbl-show-sender').checked,
    show_item_numbers: $('lbl-show-numbers').checked,
    show_variant: $('lbl-show-variant').checked,
    show_buyer_note: $('lbl-show-buyer-note').checked,
    show_custom_note: $('lbl-show-custom-note').checked
  };
}

function renderLabelTemplatePreview() {
  const previewEl = $('label-template-preview');
  if (!previewEl) return;
  const c = readLabelFormDraft();

  if ($('lbl-fragile-count')) $('lbl-fragile-count').textContent = String((c.fragile_message || '').length);
  if ($('lbl-note-count')) $('lbl-note-count').textContent = String((c.custom_note || '').length);

  const isMarketplace = c.logo_mode === 'marketplace';
  let logoHtml = '';
  if (c.show_store_logo && !isMarketplace) {
    logoHtml = c.logo_data_url
      ? `<img class="lp-logo-img" src="${c.logo_data_url}" alt="Logo" />`
      : `<div class="lp-mono">${escapeHtml(c.logo_monogram || 'LKO')}</div>`;
  }

  const shopeeSvg = `
    <span style="display:inline-flex;align-items:center;gap:3px;font-weight:800;font-size:10px;">
      <svg viewBox="0 0 20 22" width="14" height="15" aria-hidden="true">
        <path d="M6 6C6 3.5 7.8 2 10 2s4 1.5 4 4" stroke="#000" stroke-width="1.8" fill="none"/>
        <rect x="2" y="6" width="16" height="14" rx="2" fill="#000"/>
        <text x="10" y="16.5" text-anchor="middle" fill="#fff" font-size="10" font-weight="800" font-family="Arial,sans-serif">S</text>
      </svg>
      Shopee
    </span>
  `;

  const spxSvg = `
    <span style="display:inline-flex;align-items:center;gap:3px;font-weight:800;font-size:9px;">
      <svg viewBox="0 0 38 16" width="32" height="14" aria-hidden="true">
        <line x1="0" y1="4" x2="5" y2="4" stroke="#000" stroke-width="1.4"/>
        <line x1="1" y1="8" x2="5" y2="8" stroke="#000" stroke-width="1.4"/>
        <line x1="0" y1="12" x2="5" y2="12" stroke="#000" stroke-width="1.4"/>
        <rect x="7" y="1" width="30" height="14" rx="2.5" fill="#000"/>
        <text x="22" y="11" text-anchor="middle" fill="#fff" font-size="9" font-weight="800" font-style="italic" font-family="Arial,sans-serif">SPX</text>
      </svg>
      Hemat
    </span>
  `;

  const shopeeBadgeHtml =
    isMarketplace || c.show_shopee_badge ? shopeeSvg : '';

  const sampleItems = [
    { sku: 'LKG-033', alias: 'LEGGING POLOS', name: 'Legging Wanita Polos', variant: 'Hitam - XL', qty: 2 },
    { sku: '101-001', alias: 'PULPEN SPIRAL', name: 'Ballpoint Spiral Warna', variant: 'Biru', qty: 3 }
  ];

  const isSkuOnly = c.item_display_mode === 'sku_only';
  const rowsHtml = sampleItems
    .map((it, idx) => {
      const prodText = c.item_display_mode === 'sku_alias' && it.alias ? it.alias : it.name;
      const varText = c.show_variant ? it.variant : '-';
      if (isSkuOnly) {
        return `
          <tr>
            ${c.show_item_numbers ? `<td style="width:12px;">${idx + 1}</td>` : ''}
            <td><strong>${escapeHtml(it.sku)}</strong></td>
            ${c.show_variant ? `<td>${escapeHtml(varText)}</td>` : ''}
            <td style="width:20px;text-align:right;"><strong>${it.qty}</strong></td>
          </tr>
        `;
      }
      return `
        <tr>
          ${c.show_item_numbers ? `<td style="width:12px;">${idx + 1}</td>` : ''}
          <td>${escapeHtml(prodText)}</td>
          <td style="width:46px;">${escapeHtml(it.sku)}</td>
          <td style="width:44px;">${escapeHtml(varText)}</td>
          <td style="width:18px;text-align:right;">${it.qty}</td>
        </tr>
      `;
    })
    .join('');

  const fragileSvg = `
    <svg viewBox="0 0 24 28" width="24" height="28" aria-hidden="true">
      <path d="M5 2h14l-1.5 9c-.4 2.5-2.6 4.2-5.5 4.2S6.9 13.5 6.5 11L5 2z" fill="#000"/>
      <path d="M11 3l2.2 4-2 3 1.8 3.5" stroke="#fff" stroke-width="1.5" fill="none"/>
      <rect x="11" y="15" width="2" height="9" fill="#000"/>
      <rect x="7" y="24" width="10" height="2.2" fill="#000"/>
    </svg>
  `;

  const fragileHtml = c.show_fragile
    ? `
      <div class="lbl-fragile-banner">
        <div>${fragileSvg}</div>
        <div class="lbl-fragile-center">
          <strong>${escapeHtml(c.fragile_text || 'FRAGILE')}</strong>
          <span>MUDAH PECAH</span>
        </div>
        <div class="lbl-fragile-msg">${escapeHtml(c.fragile_message || 'Mudah Pecah!\nJangan dilempar!')}</div>
      </div>
    `
    : '';

  previewEl.innerHTML = `
    <div class="lp-frame">
      <div class="lp-head">
        <div class="lp-head-left" style="align-items:center;">
          ${logoHtml}
          ${shopeeBadgeHtml || `<span style="font-weight:800;font-size:9px;">${escapeHtml(c.store_name)}</span>`}
        </div>
        <div>${spxSvg}</div>
      </div>
      <div class="lp-resi-box">No. Resi: SPXID049281726384</div>
      <div class="lp-barcode-bars"></div>
      <div class="lp-two-col">
        <div>
          <div><strong>Penerima:</strong> Budi 08123456789</div>
          <div style="font-size:7px;">Jl. Soekarno Hatta No. 10, Lowokwaru, Kota Malang</div>
        </div>
        <div>
          ${c.show_sender ? `<div><strong>Pengirim:</strong> ${escapeHtml(c.store_name)}</div><div style="font-size:7px;">${escapeHtml(c.store_info || '')}</div>` : ''}
        </div>
      </div>
      <div class="lp-sort-grid">
        <div>MLG-01-A</div>
        <div>LOWOKWARU</div>
      </div>
      <div class="lp-cashless-strip">
        <div>CASHLESS</div>
        <div>Penjual tidak perlu bayar ongkir ke Kurir</div>
      </div>
      <div class="lp-order-row">
        <div>
          <div><strong>No. Pesanan:</strong> 261216UCGHW68</div>
          <div style="font-size:7px;">Total Belanja: Rp 75.000</div>
        </div>
        <div class="lp-mini-barcode"></div>
      </div>
      <div class="lp-zone-divider"></div>
      ${fragileHtml}
      <table class="lp-table" style="font-size:7px;">
        <thead>
          <tr>
            ${c.show_item_numbers ? '<th style="width:12px;">#</th>' : ''}
            ${isSkuOnly ? '' : '<th>Nama Produk</th>'}
            <th>SKU</th>
            ${!isSkuOnly || c.show_variant ? '<th>Variasi</th>' : ''}
            <th style="width:20px;text-align:right;">Qty</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
      <div class="lbl-total-row">
        <span style="font-size:7px;">Total: 2 produk (5 pcs)</span>
        <div class="lbl-total-box"><span>Total</span><span>5</span></div>
      </div>
      ${c.show_buyer_note ? '<div style="font-size:7px;margin-top:3px;">Pesan: Packing rapi ya kak</div>' : ''}
      ${c.show_custom_note && c.custom_note ? `<div style="font-size:7px;margin-top:2px;white-space:pre-line;">${escapeHtml(c.custom_note)}</div>` : ''}
    </div>
  `;
}

async function openLabelSettingsModal() {
  try {
    const res = await api('/api/shopee/shipping-label/config');
    const c = res.config || {};
    state.labelConfig = c;
    state.labelLogoDataUrl = c.logo_data_url || '';

    $('lbl-paper-size').value = c.paper_size || '80x100';
    $('lbl-margin-mm').value = String(c.margin_mm || 3);
    $('lbl-monogram').value = c.logo_monogram || 'LKO';
    $('lbl-store-name').value = c.store_name || '';
    $('lbl-store-info').value = c.store_info || '';
    $('lbl-item-mode').value = c.item_display_mode || 'sku_alias';
    $('lbl-fragile-text').value = c.fragile_text || 'FRAGILE';
    $('lbl-fragile-msg').value = c.fragile_message || '';
    $('lbl-custom-note').value = c.custom_note || '';
    $('lbl-show-logo').checked = c.show_store_logo !== false;
    $('lbl-show-shopee').checked = c.show_shopee_badge !== false;
    $('lbl-show-sender').checked = c.show_sender !== false;
    $('lbl-show-numbers').checked = c.show_item_numbers !== false;
    $('lbl-show-variant').checked = c.show_variant !== false;
    $('lbl-show-buyer-note').checked = c.show_buyer_note !== false;
    $('lbl-show-custom-note').checked = c.show_custom_note !== false;

    const fragileVal = c.show_fragile !== false ? '1' : '0';
    document.querySelectorAll('input[name="lbl-fragile-radio"]').forEach((r) => {
      r.checked = r.value === fragileVal;
    });
    $('lbl-fragile-inputs').classList.toggle('hidden', fragileVal !== '1');

    const logoVal = c.logo_mode === 'marketplace' ? 'marketplace' : 'custom';
    document.querySelectorAll('input[name="lbl-logo-radio"]').forEach((r) => {
      r.checked = r.value === logoVal;
    });
    $('lbl-logo-upload-wrap').classList.toggle('hidden', logoVal !== 'custom');

    updateLabelLogoThumb();
    renderLabelTemplatePreview();
    openModal('modal-label-settings');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function handleSaveLabelSettings(e) {
  e.preventDefault();
  try {
    const payload = readLabelFormDraft();
    const res = await api('/api/shopee/shipping-label/config', {
      method: 'PUT',
      body: JSON.stringify(payload)
    });
    state.labelConfig = res.config;
    if ($('order-label-paper') && res.config?.paper_size) {
      $('order-label-paper').value = res.config.paper_size;
    }
    closeModal('modal-label-settings');
    showToast('Template resi custom disimpan', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// Auto-refresh UI setiap 60 detik saat tab aktif & Shopee terhubung
setInterval(() => {
  if (document.hidden || !state.shopeeConnected) return;
  loadDashboard();
  const ordersTab = $('tab-orders');
  if (ordersTab && !ordersTab.classList.contains('hidden')) {
    loadShopeeOrders();
  }
}, 60000);

// Show OAuth callback toast if redirected from Shopee
const urlParams = new URLSearchParams(window.location.search);
if (urlParams.get('shopee') === 'connected') {
  showToast('Toko Shopee berhasil terhubung!', 'success');
  window.history.replaceState({}, '', '/');
} else if (urlParams.get('shopee_error')) {
  showToast(`Gagal menghubungkan Shopee: ${urlParams.get('shopee_error')}`, 'error');
  window.history.replaceState({}, '', '/');
}

function toLocalIsoDate(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function applySalesPreset(preset) {
  const now = new Date();
  const today = toLocalIsoDate(now);
  if (preset === 'today') {
    $('sales-date-from').value = today;
    $('sales-date-to').value = today;
  } else if (preset === '7d') {
    const start = new Date(now.getTime() - 6 * 86400000);
    $('sales-date-from').value = toLocalIsoDate(start);
    $('sales-date-to').value = today;
  } else if (preset === '30d') {
    const start = new Date(now.getTime() - 29 * 86400000);
    $('sales-date-from').value = toLocalIsoDate(start);
    $('sales-date-to').value = today;
  } else if (preset === 'all') {
    $('sales-date-from').value = '';
    $('sales-date-to').value = '';
  } else {
    const firstDay = new Date(now.getFullYear(), now.getMonth(), 1);
    $('sales-date-from').value = toLocalIsoDate(firstDay);
    $('sales-date-to').value = today;
  }
}

let backfillPollTimer = null;
async function handleStartShopeeBackfill() {
  const btn = $('btn-sales-backfill');
  const banner = $('sales-backfill-banner');
  btn.disabled = true;
  try {
    await api('/api/shopee/backfill-orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ days: 30 })
    });
    banner.className = 'result-box ok';
    banner.classList.remove('hidden');
    banner.textContent = 'Memulai penarikan riwayat pesanan Shopee 30 hari terakhir...';

    if (backfillPollTimer) clearInterval(backfillPollTimer);
    backfillPollTimer = setInterval(async () => {
      try {
        const st = await api('/api/shopee/backfill-progress');
        if (st.running) {
          banner.textContent = `Menarik riwayat Shopee: batch ${st.completed_chunks}/${st.total_chunks} (${st.current_range || '...'}) · ${st.processed_orders}/${st.total_orders_found} pesanan (${st.new_orders} baru)...`;
        } else {
          clearInterval(backfillPollTimer);
          backfillPollTimer = null;
          btn.disabled = false;
          if (st.error) {
            banner.className = 'result-box err';
            banner.textContent = `Gagal tarik riwayat: ${st.error}`;
          } else {
            banner.className = 'result-box ok';
            banner.textContent = `Selesai! ${st.processed_orders} pesanan Shopee ditarik (${st.new_orders} baru, ${st.updated_orders} diperbarui) tanpa mengubah stok.`;
            await Promise.all([loadSales(), loadDashboard()]);
          }
        }
      } catch {
        clearInterval(backfillPollTimer);
        backfillPollTimer = null;
        btn.disabled = false;
      }
    }, 2000);
  } catch (err) {
    btn.disabled = false;
    showToast(err.message, 'error');
  }
}

async function loadSales() {
  try {
    const params = new URLSearchParams();
    const q = $('sales-search').value.trim();
    const dateFrom = $('sales-date-from').value;
    const dateTo = $('sales-date-to').value;
    const channel = $('sales-channel-filter').value;
    if (q) params.set('q', q);
    if (dateFrom) params.set('date_from', dateFrom);
    if (dateTo) params.set('date_to', dateTo);
    if (channel) params.set('channel', channel);

    const data = await api(`/api/sales/report?${params.toString()}`);
    const summary = data.summary || {};
    $('sales-stat-orders').textContent = Number(summary.total_orders || 0).toLocaleString('id-ID');
    $('sales-stat-qty').textContent = Number(summary.total_qty || 0).toLocaleString('id-ID');
    $('sales-stat-revenue').textContent = formatRupiah(summary.total_revenue || 0);
    $('sales-stat-profit').textContent = formatRupiah(summary.total_profit || 0);
    $('sales-stat-breakdown').textContent = `Shopee: ${formatRupiah(summary.shopee_revenue || 0)} · Offline: ${formatRupiah(summary.offline_revenue || 0)}`;

    const topCard = $('sales-top-card');
    const topTbody = $('sales-top-tbody');
    const topProducts = data.top_products || [];
    if (topProducts.length > 0) {
      topCard.classList.remove('hidden');
      topTbody.innerHTML = topProducts
        .map(
          (tp, idx) => `
          <tr>
            <td>${idx + 1}</td>
            <td>${tp.sku ? `<span class="code-chip">${escapeHtml(tp.sku)}</span>` : '<span style="color:var(--muted)">—</span>'}</td>
            <td class="truncate-cell" data-full-text="${escapeHtml(tp.product_name)}">${escapeHtml(tp.product_name)}</td>
            <td class="num"><strong>${Number(tp.total_qty || 0).toLocaleString('id-ID')}</strong></td>
            <td class="num">${formatRupiah(tp.total_revenue || 0)}</td>
          </tr>
        `
        )
        .join('');
    } else {
      topCard.classList.add('hidden');
    }

    const tbody = $('sales-tbody');
    const items = data.items || [];
    if (items.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="8" style="text-align:center; padding: 32px; color: var(--muted);">
            Belum ada catatan penjualan pada periode ini. Klik "Tarik Riwayat 30 Hari" untuk memuat penjualan Shopee bulan ini.
          </td>
        </tr>
      `;
      return;
    }

    tbody.innerHTML = items
      .map((order) => {
        let itemsSummary = '';
        if (order.source === 'shopee') {
          itemsSummary = `<div class="order-sku-list">${(order.items || [])
            .map((it) => {
              const fullDetail =
                [it.sku, it.product_name, it.model_name ? `(${it.model_name})` : ''].filter(Boolean).join(' — ') +
                ` × ${it.qty}`;
              if (it.sku) {
                return `<span class="code-chip order-sku-chip" data-always-tooltip="1" data-full-text="${escapeHtml(fullDetail)}">${escapeHtml(it.sku)} &times; ${it.qty}</span>`;
              }
              return `<span class="truncate-cell" data-full-text="${escapeHtml(fullDetail)}">${escapeHtml(it.product_name)} &times; ${it.qty}</span>`;
            })
            .join('')}</div>`;
        } else {
          itemsSummary = (order.items || [])
            .map((it) => {
              const skuPrefix = it.sku ? `[${escapeHtml(it.sku)}] ` : '';
              const negTag =
                it.new_stock !== null && it.new_stock !== undefined && Number(it.new_stock) < 0
                  ? ` <span class="stock-negative">(stok: ${it.new_stock})</span>`
                  : '';
              const rawText = `${it.sku ? `[${it.sku}] ` : ''}${it.product_name} × ${it.qty}`;
              return `<div class="sales-item-chip" data-full-text="${escapeHtml(rawText)}">${skuPrefix}${escapeHtml(it.product_name)} &times; ${it.qty}${negTag}</div>`;
            })
            .join('');
        }

        const isShopee = order.source === 'shopee';
        const channelBadge = isShopee
          ? '<span class="badge badge-shopee">SHOPEE</span>'
          : `<span class="badge badge-tunggal">${escapeHtml((order.channel || 'offline').toUpperCase())}</span>`;
        const actionCell = isShopee
          ? `<span class="badge badge-synced">${escapeHtml(order.order_status || 'OK')}</span>`
          : `<button class="btn btn-sm btn-danger" type="button" data-delete-sale="${order.id}" title="Hapus &amp; kembalikan stok">Hapus</button>`;

        return `
          <tr>
            <td>${escapeHtml(order.sale_date)}</td>
            <td><strong>${escapeHtml(order.invoice_no)}</strong></td>
            <td>${channelBadge}</td>
            <td><div class="truncate-sm" data-full-text="${escapeHtml(order.buyer_name || '')}">${escapeHtml(order.buyer_name || '—')}</div>${order.buyer_phone ? `<small class="muted-text truncate-sm">${escapeHtml(order.buyer_phone)}</small>` : ''}</td>
            <td>${itemsSummary || '—'}</td>
            <td class="num"><strong>${formatRupiah(order.grand_total)}</strong></td>
            <td class="num">${formatRupiah(order.estimated_profit)}</td>
            <td class="actions-col">${actionCell}</td>
          </tr>
        `;
      })
      .join('');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// --- Inline Quick Edit (Stok, Harga Online, Harga Offline) ---
function startInlineEdit(el) {
  if (el.querySelector('input')) return;
  const id = Number(el.dataset.id);
  const field = el.dataset.inlineField;
  const oldVal = el.dataset.val ?? '';
  if (!id || !field) return;

  const originalHtml = el.innerHTML;
  const input = document.createElement('input');
  input.type = 'number';
  input.className = 'inline-edit-input';
  input.step = '1';
  if (field !== 'stock_qty') input.min = '0';
  input.value = oldVal;

  el.innerHTML = '';
  el.appendChild(input);
  input.focus();
  input.select();

  let done = false;
  const cancel = () => {
    if (done) return;
    done = true;
    el.innerHTML = originalHtml;
  };

  const commit = async () => {
    if (done) return;
    const raw = input.value.trim();
    if (raw === String(oldVal)) {
      cancel();
      return;
    }
    if (field === 'stock_qty' && raw === '') {
      cancel();
      return;
    }
    done = true;
    const nextVal = raw === '' ? null : Number(raw);
    if (nextVal !== null && !Number.isFinite(nextVal)) {
      el.innerHTML = originalHtml;
      showToast('Nilai harus berupa angka valid', 'error');
      return;
    }

    try {
      const res = await api(`/api/skus/${id}/quick`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [field]: nextVal })
      });
      const labelMap = { stock_qty: 'Stok', sell_price: 'Harga Online', offline_price: 'Harga Offline' };
      const label = labelMap[field] || field;
      if (res.shopee_stock_sync?.ok) {
        showToast(`${label} diperbarui & stok Shopee ikut sinkron`, 'success');
      } else {
        showToast(`${label} berhasil diperbarui`, 'success');
      }
      await loadDashboard();
    } catch (err) {
      el.innerHTML = originalHtml;
      showToast(err.message, 'error');
    }
  };

  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      commit();
    } else if (ev.key === 'Escape') {
      ev.preventDefault();
      cancel();
    }
  });
  input.addEventListener('blur', commit);
}

// --- Stock Opname Cepat ---
async function openOpnameModal(preselectId = null) {
  if (state.items.length === 0) {
    await loadDashboard();
  }
  $('opname-sku-search').value = '';
  populateOpnameSkuSelect('', preselectId);
  const d = new Date();
  $('opname-date').value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  $('opname-notes').value = '';
  updateOpnamePreview(true);
  openModal('modal-opname');
  await loadOpnameHistory();
}

function populateOpnameSkuSelect(filterText = '', preselectId = null) {
  const select = $('opname-sku-id');
  const q = String(filterText || '').trim().toLowerCase();
  const list = state.items.filter(
    (s) =>
      s.is_active &&
      (!q || s.sku.toLowerCase().includes(q) || s.product_name.toLowerCase().includes(q))
  );
  if (list.length === 0) {
    select.innerHTML = '<option value="">Tidak ada SKU aktif yang cocok</option>';
    return;
  }
  select.innerHTML = list
    .slice(0, 120)
    .map((s) => {
      const sel = preselectId && Number(preselectId) === s.id ? 'selected' : '';
      return `<option value="${s.id}" ${sel}>${escapeHtml(s.sku)} — ${escapeHtml(s.product_name)} (Sistem: ${s.stock_qty || 0})</option>`;
    })
    .join('');
}

function updateOpnamePreview(syncPhysical = false) {
  const id = Number($('opname-sku-id').value);
  const item = state.items.find((x) => x.id === id);
  const sysStock = item ? Number(item.stock_qty || 0) : 0;
  $('opname-system-stock').textContent = sysStock.toLocaleString('id-ID');

  if (syncPhysical || $('opname-physical-stock').value === '') {
    $('opname-physical-stock').value = String(sysStock);
  }

  const phys = Number($('opname-physical-stock').value || 0);
  const diff = phys - sysStock;
  const diffEl = $('opname-diff-preview');
  diffEl.textContent = diff > 0 ? `+${diff.toLocaleString('id-ID')}` : diff.toLocaleString('id-ID');
  diffEl.className = diff > 0 ? 'diff-pos' : diff < 0 ? 'diff-neg' : '';
}

async function loadOpnameHistory() {
  const tbody = $('opname-history-tbody');
  try {
    const res = await api('/api/opnames?limit=15');
    const items = res.items || [];
    if (items.length === 0) {
      tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;color:var(--muted);padding:16px;">Belum ada riwayat stock opname.</td></tr>';
      return;
    }
    tbody.innerHTML = items
      .map((o) => {
        const diffText = o.diff_qty > 0 ? `+${o.diff_qty}` : String(o.diff_qty);
        const diffCls = o.diff_qty > 0 ? 'diff-pos' : o.diff_qty < 0 ? 'diff-neg' : '';
        return `
          <tr>
            <td>${escapeHtml(o.opname_date)}</td>
            <td><code>${escapeHtml(o.sku)}</code></td>
            <td class="truncate-cell" data-full-text="${escapeHtml(o.product_name)}">${escapeHtml(o.product_name)}</td>
            <td class="num">${Number(o.system_stock).toLocaleString('id-ID')}</td>
            <td class="num"><strong>${Number(o.physical_stock).toLocaleString('id-ID')}</strong></td>
            <td class="num"><strong class="${diffCls}">${escapeHtml(diffText)}</strong></td>
            <td>${o.notes ? `<div class="truncate-cell" data-full-text="${escapeHtml(o.notes)}">${escapeHtml(o.notes)}</div>` : '<span style="color:var(--muted)">—</span>'}</td>
          </tr>
        `;
      })
      .join('');
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="7" style="color:var(--danger);padding:12px;">${escapeHtml(err.message)}</td></tr>`;
  }
}

async function handleSaveOpname(e) {
  e.preventDefault();
  const skuId = Number($('opname-sku-id').value);
  const physicalStock = Number($('opname-physical-stock').value);
  if (!skuId) {
    showToast('Pilih SKU terlebih dahulu', 'error');
    return;
  }
  try {
    await api('/api/opnames', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sku_id: skuId,
        physical_stock: physicalStock,
        opname_date: $('opname-date').value,
        notes: $('opname-notes').value.trim()
      })
    });
    showToast('Stock opname berhasil disimpan', 'success');
    await Promise.all([loadDashboard(), loadOpnameHistory()]);
    populateOpnameSkuSelect($('opname-sku-search').value, skuId);
    updateOpnamePreview(true);
    $('opname-notes').value = '';
  } catch (err) {
    showToast(err.message, 'error');
  }
}
