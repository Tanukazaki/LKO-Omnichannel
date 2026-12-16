import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';
import { getDataDir } from './db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ASSETS_LOGOS_DIR = path.resolve(__dirname, '..', 'assets', 'logos');
const pngDimCache = new Map();

function readPngDimensions(filePath) {
  if (pngDimCache.has(filePath)) return pngDimCache.get(filePath);
  try {
    if (!fs.existsSync(filePath)) {
      pngDimCache.set(filePath, null);
      return null;
    }
    const fd = fs.openSync(filePath, 'r');
    const hdr = Buffer.alloc(24);
    fs.readSync(fd, hdr, 0, 24, 0);
    fs.closeSync(fd);
    if (hdr[0] !== 0x89 || hdr[1] !== 0x50) {
      pngDimCache.set(filePath, null);
      return null;
    }
    const dims = { width: hdr.readUInt32BE(16), height: hdr.readUInt32BE(20) };
    pngDimCache.set(filePath, dims);
    return dims;
  } catch {
    pngDimCache.set(filePath, null);
    return null;
  }
}

function resolveCourierLogoPath(upperCarrier) {
  const mapping = [
    [['SPX', 'SHOPEE'], 'spx.png'],
    [['J&T', 'JNT'], 'jnt.png'],
    [['JNE'], 'jne.png'],
    [['SICEPAT'], 'sicepat.png'],
    [['ANTERAJA'], 'anteraja.png'],
    [['GOSEND', 'GOJEK'], 'gosend.png'],
    [['GRAB'], 'grab.png']
  ];
  for (const [keywords, fileName] of mapping) {
    if (keywords.some((k) => upperCarrier.includes(k))) {
      const candidate = path.join(ASSETS_LOGOS_DIR, fileName);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return '';
}

export const MM_TO_PT = 72 / 25.4;

export const LABEL_PAPER_PRESETS = {
  '80x100': {
    id: '80x100',
    label: '80 x 100 mm (Thermal)',
    widthMm: 80,
    heightMm: 100,
    widthPt: Number((80 * MM_TO_PT).toFixed(2)),
    heightPt: Number((100 * MM_TO_PT).toFixed(2))
  },
  '100x150': {
    id: '100x150',
    label: '100 x 150 mm (Resi ID)',
    widthMm: 100,
    heightMm: 150,
    widthPt: Number((100 * MM_TO_PT).toFixed(2)),
    heightPt: Number((150 * MM_TO_PT).toFixed(2))
  }
};

export const VALID_ITEM_MODES = new Set(['sku_only', 'sku_alias', 'sku_product', 'product_only']);
export const VALID_LOGO_MODES = new Set(['marketplace', 'custom']);

export const DEFAULT_LABEL_CONFIG = {
  paper_size: '80x100',
  margin_mm: 3,
  show_store_logo: false,
  logo_mode: 'marketplace',
  logo_monogram: 'LKO',
  logo_data_url: '',
  show_shopee_badge: true,
  store_name: 'Lapak Kita Official',
  store_info: 'Kota Malang | WA: 085330278701',
  show_sender: true,
  show_fragile: true,
  fragile_text: 'FRAGILE',
  fragile_message: 'Mudah Pecah!\nJangan dilempar\natau dibanting!',
  item_display_mode: 'sku_only',
  show_variant: true,
  show_item_numbers: true,
  show_buyer_note: true,
  show_custom_note: true,
  custom_note: 'Wajib video unboxing tanpa jeda untuk klaim komplain.'
};

function getLabelConfigPath() {
  return path.join(getDataDir(), 'shipping-label-config.json');
}

function parseBool(val, fallback) {
  if (typeof val === 'boolean') return val;
  if (val === 1 || val === '1' || val === 'true') return true;
  if (val === 0 || val === '0' || val === 'false') return false;
  return fallback;
}

function sanitizeLabelConfigPatch(patch = {}) {
  const out = {};
  if ('paper_size' in patch) {
    const ps = String(patch.paper_size || '').trim();
    if (LABEL_PAPER_PRESETS[ps]) out.paper_size = ps;
  }
  if ('margin_mm' in patch) {
    const num = Number(patch.margin_mm);
    if (Number.isFinite(num)) {
      out.margin_mm = Math.min(4, Math.max(2, Math.round(num)));
    }
  }
  if ('item_display_mode' in patch) {
    const mode = String(patch.item_display_mode || '').trim();
    if (VALID_ITEM_MODES.has(mode)) out.item_display_mode = mode;
  }
  if ('logo_mode' in patch) {
    const lm = String(patch.logo_mode || '').trim();
    if (VALID_LOGO_MODES.has(lm)) out.logo_mode = lm;
  }
  for (const textKey of [
    'logo_monogram',
    'logo_data_url',
    'store_name',
    'store_info',
    'fragile_text',
    'fragile_message',
    'custom_note'
  ]) {
    if (textKey in patch) {
      let val = String(patch[textKey] ?? '');
      if (textKey === 'fragile_message') {
        val = val.replace(/\r\n/g, '\n').trim().slice(0, 100);
      } else if (textKey === 'custom_note') {
        val = val.replace(/\r\n/g, '\n').trim().slice(0, 300);
      } else {
        val = val.trim();
      }
      if (textKey === 'logo_monogram') {
        val = val.slice(0, 6).toUpperCase() || 'LKO';
      }
      if (textKey === 'fragile_text') {
        val = val.slice(0, 18).toUpperCase() || 'FRAGILE';
      }
      out[textKey] = val;
    }
  }
  for (const boolKey of [
    'show_store_logo',
    'show_shopee_badge',
    'show_sender',
    'show_fragile',
    'show_variant',
    'show_item_numbers',
    'show_buyer_note',
    'show_custom_note'
  ]) {
    if (boolKey in patch) {
      out[boolKey] = parseBool(patch[boolKey], DEFAULT_LABEL_CONFIG[boolKey]);
    }
  }
  return out;
}

export function getShippingLabelConfig() {
  const cfgPath = getLabelConfigPath();
  if (!fs.existsSync(cfgPath)) {
    return { ...DEFAULT_LABEL_CONFIG };
  }
  try {
    const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    return { ...DEFAULT_LABEL_CONFIG, ...sanitizeLabelConfigPatch(raw) };
  } catch {
    return { ...DEFAULT_LABEL_CONFIG };
  }
}

export function saveShippingLabelConfig(patch = {}) {
  const current = getShippingLabelConfig();
  const next = { ...current, ...sanitizeLabelConfigPatch(patch) };
  const cfgPath = getLabelConfigPath();
  fs.mkdirSync(path.dirname(cfgPath), { recursive: true });
  fs.writeFileSync(cfgPath, JSON.stringify(next, null, 2), 'utf8');
  return next;
}

function decodeDataUrlImage(dataUrl) {
  const str = String(dataUrl || '');
  const match = /^data:image\/(png|jpeg|jpg);base64,(.+)$/i.exec(str);
  if (!match) return null;
  try {
    return Buffer.from(match[2], 'base64');
  } catch {
    return null;
  }
}

// Standard Code 128 bar/space width patterns (values 0..106)
const CODE128_PATTERNS = [
  '212222','222122','222221','121223','121322','131222','122213','122312','132212','221213',
  '221312','231212','112232','122132','122231','113222','123122','123221','223211','221132',
  '221231','213212','223112','312131','311222','321122','321221','312212','322112','322211',
  '212123','212321','232121','111323','131123','131321','112313','132113','132311','211313',
  '231113','231311','112133','112331','132131','113123','113321','133121','313121','211331',
  '231131','213113','213311','213131','311123','311321','331121','312113','312311','332111',
  '314111','221411','431111','111224','111422','121124','121421','141122','141221','112214',
  '112412','122114','122411','142112','142211','241211','221114','413111','241112','134111',
  '111242','121142','121241','114212','124112','124211','411212','421112','421211','212141',
  '214121','412121','111143','111341','131141','114113','114311','411113','411311','113141',
  '114131','311141','411131','211412','211214','211232','2331112'
];

export function encodeCode128B(rawText) {
  const text = String(rawText || '').replace(/[^\x20-\x7E]/g, '') || '0';
  const START_B = 104;
  const STOP = 106;

  let checksum = START_B;
  const codes = [START_B];

  for (let i = 0; i < text.length; i++) {
    const val = text.charCodeAt(i) - 32;
    codes.push(val);
    checksum += val * (i + 1);
  }
  codes.push(checksum % 103);
  codes.push(STOP);

  return codes.map((c) => CODE128_PATTERNS[c]).join('');
}

function drawCode128Barcode(doc, text, x, y, maxWidth, height) {
  const pattern = encodeCode128B(text);
  let totalModules = 0;
  for (let i = 0; i < pattern.length; i++) {
    totalModules += Number(pattern[i]);
  }

  const quietModules = 14;
  const modW = Math.min(1.2, maxWidth / (totalModules + quietModules));
  const barcodeW = totalModules * modW;
  let curX = x + (maxWidth - barcodeW) / 2;

  doc.save();
  doc.fillColor('#000000');
  for (let i = 0; i < pattern.length; i++) {
    const w = Number(pattern[i]) * modW;
    if (i % 2 === 0) {
      doc.rect(curX, y, w, height).fill();
    }
    curX += w;
  }
  doc.restore();
}

function drawMonogramBadge(doc, x, y, size, letters = 'LKO') {
  const text = String(letters || 'LKO').slice(0, 6).toUpperCase();
  doc.save();
  doc.lineWidth(1.0).strokeColor('#000000').roundedRect(x, y, size, size, 2).stroke();
  const fontSize = text.length <= 2 ? size * 0.36 : text.length === 3 ? size * 0.28 : size * 0.22;
  doc.fillColor('#000000').font('Helvetica-Bold').fontSize(fontSize);
  const textH = doc.heightOfString(text, { width: size });
  doc.text(text, x, y + (size - textH) / 2 + 0.3, {
    width: size,
    align: 'center',
    lineBreak: false
  });
  doc.restore();
}

/**
 * Draws the official Shopee logo PNG if present, or falls back to crisp vector drawing.
 */
function drawShopeeLogo(doc, x, y, height = 14) {
  const shopeeLogoPath = path.join(ASSETS_LOGOS_DIR, 'shopee.png');
  const dims = readPngDimensions(shopeeLogoPath);
  if (dims && dims.width > 0 && dims.height > 0) {
    const drawW = height * (dims.width / dims.height);
    doc.image(shopeeLogoPath, x, y, { height });
    return drawW;
  }

  const bagW = height * 0.85;
  const bagH = height * 0.72;
  const bagY = y + height * 0.26;
  const handleR = bagW * 0.26;
  const cx = x + bagW / 2;

  doc.save();
  // Bag handle arc
  doc.lineWidth(1.1).strokeColor('#000000');
  doc.moveTo(cx - handleR, bagY)
    .bezierCurveTo(cx - handleR, y, cx + handleR, y, cx + handleR, bagY)
    .stroke();
  // Solid black shopping bag body
  doc.roundedRect(x, bagY, bagW, bagH, 1.5).fill('#000000');
  // White "S" inside bag
  const sFont = Math.max(6, bagH * 0.78);
  doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(sFont);
  doc.text('S', x, bagY + (bagH - sFont) / 2 - 0.5, {
    width: bagW,
    align: 'center',
    lineBreak: false
  });
  // "Shopee" wordmark beside bag
  const wordFont = Math.max(7.5, height * 0.68);
  doc.fillColor('#000000').font('Helvetica-Bold').fontSize(wordFont);
  doc.text('Shopee', x + bagW + 3, y + (height - wordFont) / 2 + 0.5, {
    lineBreak: false
  });
  doc.restore();

  return bagW + 3 + doc.widthOfString('Shopee');
}

/**
 * Draws official courier PNG logo if present (e.g., SPX Express), or falls back to vector badge.
 */
function drawCourierLogo(doc, carrierName, rightX, y, height = 14) {
  const raw = String(carrierName || 'SPX Express').trim();
  const upper = raw.toUpperCase();
  const isSpx = upper.includes('SPX') || upper.includes('SHOPEE');
  const logoPath = resolveCourierLogoPath(upper);
  const dims = logoPath ? readPngDimensions(logoPath) : null;

  doc.save();
  if (logoPath && dims && dims.width > 0 && dims.height > 0) {
    const logoH = height;
    const logoW = logoH * (dims.width / dims.height);
    const tier = isSpx
      ? upper.includes('HEMAT')
        ? 'Hemat'
        : upper.includes('INSTANT')
          ? 'Instant'
          : upper.includes('SAMEDAY')
            ? 'Sameday'
            : ''
      : '';
    const tierFont = Math.max(6.2, height * 0.48);
    doc.font('Helvetica-Bold').fontSize(tierFont);
    const tierW = tier ? doc.widthOfString(tier) + 4 : 0;
    const bx = rightX - logoW - tierW;

    doc.image(logoPath, bx, y, { height: logoH });
    if (tier) {
      doc.fillColor('#000000').text(tier, bx + logoW + 4, y + (logoH - tierFont) / 2 + 0.5, {
        lineBreak: false
      });
    }
    doc.restore();
    return;
  }

  if (isSpx) {
    const tier = upper.includes('HEMAT')
      ? 'Hemat'
      : upper.includes('INSTANT')
        ? 'Instant'
        : upper.includes('SAMEDAY')
          ? 'Sameday'
          : 'Express';

    const badgeW = height * 2.15;
    const tierFont = Math.max(6.2, height * 0.52);
    doc.font('Helvetica-Bold').fontSize(tierFont);
    const tierW = doc.widthOfString(tier);
    const totalW = badgeW + 3 + tierW;
    const bx = rightX - totalW;

    // Speed lines on left + solid black skewed SPX badge
    doc.lineWidth(1.0).strokeColor('#000000');
    doc.moveTo(bx, y + height * 0.3).lineTo(bx + 4, y + height * 0.3).stroke();
    doc.moveTo(bx + 1, y + height * 0.55).lineTo(bx + 4, y + height * 0.55).stroke();
    doc.moveTo(bx, y + height * 0.8).lineTo(bx + 4, y + height * 0.8).stroke();

    const boxX = bx + 5.5;
    const boxW = badgeW - 5.5;
    doc.roundedRect(boxX, y + 1, boxW, height - 2, 2).fill('#000000');

    const spxFont = Math.max(6.5, height * 0.56);
    doc.fillColor('#FFFFFF').font('Helvetica-BoldOblique').fontSize(spxFont);
    doc.text('SPX', boxX, y + (height - spxFont) / 2 - 0.3, {
      width: boxW,
      align: 'center',
      lineBreak: false
    });

    doc.fillColor('#000000').font('Helvetica-Bold').fontSize(tierFont);
    doc.text(tier, bx + badgeW + 3, y + (height - tierFont) / 2 + 0.3, {
      lineBreak: false
    });
  } else {
    const font = Math.max(7, height * 0.6);
    doc.font('Helvetica-Bold').fontSize(font);
    const tw = doc.widthOfString(raw);
    const boxW = tw + 8;
    const bx = rightX - boxW;
    doc.lineWidth(1.0).strokeColor('#000000').roundedRect(bx, y + 1, boxW, height - 2, 2).stroke();
    doc.fillColor('#000000').text(raw, bx + 4, y + (height - font) / 2 + 0.3, {
      lineBreak: false
    });
  }
  doc.restore();
}

function drawFragileBanner(doc, x, y, width, { title = 'FRAGILE', message = '', isCompact = true } = {}) {
  const iconBoxW = isCompact ? 26 : 32;
  const centerW = isCompact ? 60 : 76;
  const msgX = x + iconBoxW + centerW + 5;
  const msgW = Math.max(40, width - iconBoxW - centerW - 7);
  const msgText = String(message || '').trim() || 'Mudah Pecah!\nJangan dilempar!';
  const msgFont = isCompact ? 5.9 : 7.0;

  doc.font('Helvetica-Bold').fontSize(msgFont);
  const msgH = doc.heightOfString(msgText, { width: msgW });
  const bannerH = Math.max(isCompact ? 25 : 31, msgH + 8);

  doc.save();
  doc.lineWidth(0.9).strokeColor('#000000');
  doc.moveTo(x, y).lineTo(x + width, y).stroke();
  doc.moveTo(x, y + bannerH).lineTo(x + width, y + bannerH).stroke();

  const gx = x + 3;
  const gy = y + 3.5;
  const gw = iconBoxW - 6;
  const gh = bannerH - 7;
  const cx = gx + gw / 2;
  const bowlH = gh * 0.56;

  doc.fillColor('#000000');
  doc.moveTo(gx + 2, gy)
    .lineTo(gx + gw - 2, gy)
    .quadraticCurveTo(gx + gw - 1, gy + bowlH, cx, gy + bowlH)
    .quadraticCurveTo(gx + 1, gy + bowlH, gx + 2, gy)
    .fill();
  doc.rect(cx - 1.0, gy + bowlH - 0.5, 2.0, gh * 0.34).fill();
  doc.rect(cx - gw * 0.3, gy + gh - 2, gw * 0.6, 2).fill();
  doc.lineWidth(1.0).strokeColor('#FFFFFF')
    .moveTo(cx - 1.4, gy + 1)
    .lineTo(cx + 1.8, gy + bowlH * 0.4)
    .lineTo(cx - 1.4, gy + bowlH * 0.65)
    .lineTo(cx + 0.9, gy + bowlH - 1.5)
    .stroke();

  const centerX = x + iconBoxW + 1;
  const titleFont = isCompact ? 8.2 : 10.2;
  const subFont = isCompact ? 5.0 : 6.0;
  const centerBlockH = titleFont + subFont + 5;
  const centerTop = y + (bannerH - centerBlockH) / 2;

  doc.lineWidth(0.6).strokeColor('#000000');
  doc.moveTo(centerX, centerTop - 1).lineTo(centerX + centerW - 2, centerTop - 1).stroke();
  doc.font('Helvetica-Bold').fontSize(titleFont).fillColor('#000000');
  doc.text(String(title || 'FRAGILE').slice(0, 18), centerX, centerTop + 0.5, {
    width: centerW - 2,
    align: 'center',
    lineBreak: false
  });
  doc.font('Helvetica-Bold').fontSize(subFont).fillColor('#000000');
  doc.text('MUDAH PECAH', centerX, centerTop + titleFont + 1.5, {
    width: centerW - 2,
    align: 'center',
    lineBreak: false
  });
  doc.moveTo(centerX, centerTop + centerBlockH - 0.5)
    .lineTo(centerX + centerW - 2, centerTop + centerBlockH - 0.5)
    .stroke();

  doc.font('Helvetica-Bold').fontSize(msgFont).fillColor('#000000');
  doc.text(msgText, msgX, y + (bannerH - msgH) / 2, { width: msgW, align: 'left' });

  doc.restore();
  return y + bannerH;
}

function drawHorizontalRule(doc, x, y, width, lineWidth = 0.8, dashed = false) {
  doc.save();
  doc.lineWidth(lineWidth).strokeColor('#000000');
  if (dashed) {
    doc.dash(2, { space: 1.5 });
  }
  doc.moveTo(x, y).lineTo(x + width, y).stroke();
  doc.restore();
}

function formatRupiah(amount) {
  const num = Math.round(Number(amount) || 0);
  return 'Rp ' + num.toLocaleString('id-ID');
}

function formatItemLabel(it, cfg) {
  const mode = cfg.item_display_mode || 'sku_alias';
  const sku = String(it.sku || '').trim();
  const alias = String(it.packing_alias || '').trim();
  const prodName = String(it.item_name || '').trim();
  const variant = cfg.show_variant !== false ? String(it.model_name || '').trim() : '';

  let mainLine = '';
  let subLine = '';

  if (mode === 'product_only') {
    mainLine = prodName || alias || sku || 'Produk';
    if (variant) subLine = `Var: ${variant}`;
  } else if (mode === 'sku_product') {
    const base = prodName || alias || 'Produk';
    mainLine = sku ? `[${sku}] ${base}` : base;
    if (variant) subLine = `Var: ${variant}`;
  } else {
    const base = alias || prodName || 'Produk';
    mainLine = sku ? `[${sku}] ${base}` : base;
    if (variant) subLine = `Var: ${variant}`;
  }

  return { mainLine, subLine };
}

/**
 * Generates a BigSeller Type-1 inspired pure #000000-on-#FFFFFF 203-DPI thermal shipping label PDF
 * with outer border frame, vector Shopee & SPX logos, and clean box padding.
 */
export async function generateShippingLabelPdfBuffer(orders = [], overrides = {}) {
  const storedCfg = getShippingLabelConfig();
  const cfg = {
    ...storedCfg,
    ...(overrides || {})
  };
  if (overrides?.paperSize && !overrides.paper_size) cfg.paper_size = overrides.paperSize;
  if (overrides?.marginMm && !overrides.margin_mm) cfg.margin_mm = overrides.marginMm;
  if (overrides?.storeName && !overrides.store_name) cfg.store_name = overrides.storeName;
  if (overrides?.storeInfo && !overrides.store_info) cfg.store_info = overrides.storeInfo;

  const preset = LABEL_PAPER_PRESETS[cfg.paper_size] || LABEL_PAPER_PRESETS['80x100'];
  const safeMarginMm = Math.min(4, Math.max(2, Number(cfg.margin_mm) || 3));
  const marginPt = safeMarginMm * MM_TO_PT;
  const frameW = preset.widthPt - marginPt * 2;
  const frameH = preset.heightPt - marginPt * 2;
  const isCompact = preset.id === '80x100';

  const pad = isCompact ? 4 : 5.5;
  const innerX = marginPt + pad;
  const innerW = frameW - pad * 2;
  const pageBottom = marginPt + frameH - pad;

  const scale = isCompact
    ? { logoH: 13, mono: 16, small: 5.7, base: 6.5, qty: 7.8, barcodeH: 20, miniBarcodeH: 15, rowPad: 2.0 }
    : { logoH: 17, mono: 22, small: 7.0, base: 8.0, qty: 9.5, barcodeH: 28, miniBarcodeH: 20, rowPad: 2.8 };

  const doc = new PDFDocument({
    size: [preset.widthPt, preset.heightPt],
    margins: { top: marginPt, bottom: marginPt, left: marginPt, right: marginPt },
    autoFirstPage: false,
    info: {
      Title: `Resi Custom Thermal - ${cfg.store_name}`,
      Author: cfg.store_name
    }
  });

  const chunks = [];
  const bufferPromise = new Promise((resolve, reject) => {
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  function startFramedPage() {
    doc.addPage({
      size: [preset.widthPt, preset.heightPt],
      margins: { top: marginPt, bottom: marginPt, left: marginPt, right: marginPt }
    });
    doc.save();
    doc.lineWidth(1.0).strokeColor('#000000').rect(marginPt, marginPt, frameW, frameH).stroke();
    doc.restore();
    doc.fillColor('#000000').strokeColor('#000000');
    return marginPt + pad;
  }

  for (const order of orders) {
    let y = startFramedPage();

    // 1. HEADER: Shopee Logo / Custom Logo on left, Courier Vector Logo on right
    const isMarketplace = cfg.logo_mode === 'marketplace';
    const showLogo = cfg.show_store_logo !== false;
    let leftX = innerX;

    if (showLogo && !isMarketplace) {
      const imgBuf = decodeDataUrlImage(cfg.logo_data_url);
      if (imgBuf) {
        try {
          doc.image(imgBuf, leftX, y, { fit: [scale.mono, scale.mono], align: 'center', valign: 'center' });
        } catch {
          drawMonogramBadge(doc, leftX, y, scale.mono, cfg.logo_monogram || 'LKO');
        }
      } else {
        drawMonogramBadge(doc, leftX, y, scale.mono, cfg.logo_monogram || 'LKO');
      }
      leftX += scale.mono + 4;
    }

    if (isMarketplace || cfg.show_shopee_badge !== false) {
      drawShopeeLogo(doc, leftX, y + (showLogo && !isMarketplace ? 1 : 0), scale.logoH);
    } else if (showLogo && !isMarketplace) {
      doc.font('Helvetica-Bold').fontSize(scale.base + 0.5).fillColor('#000000');
      doc.text(cfg.store_name, leftX, y + 3, { width: innerW * 0.45, lineBreak: false });
    }

    drawCourierLogo(doc, order.shipping_carrier || 'SPX Express', innerX + innerW, y, scale.logoH);

    y += Math.max(scale.logoH, showLogo && !isMarketplace ? scale.mono : scale.logoH) + 3;
    drawHorizontalRule(doc, innerX, y, innerW, 0.7, true);
    y += 3;

    // 2. NO. RESI BORDERED BOX + MAIN CODE128 BARCODE
    const tracking = String(order.tracking_number || order.order_sn || '').trim();
    const resiBoxH = scale.base + 5;
    doc.save();
    doc.lineWidth(0.8).strokeColor('#000000').rect(innerX, y, innerW, resiBoxH).stroke();
    doc.font('Helvetica-Bold').fontSize(scale.base).fillColor('#000000');
    doc.text(`No. Resi: ${tracking}`, innerX + 4, y + 2.5, {
      width: innerW - 8,
      align: 'center',
      lineBreak: false
    });
    doc.restore();
    y += resiBoxH + 3;

    drawCode128Barcode(doc, tracking, innerX, y, innerW, scale.barcodeH);
    y += scale.barcodeH + 3;
    drawHorizontalRule(doc, innerX, y, innerW, 0.7, true);
    y += 3;

    // 3. 2-COLUMN PENERIMA (LEFT) | PENGIRIM (RIGHT)
    const leftColW = innerW * 0.53;
    const rightColX = innerX + leftColW + 4;
    const rightColW = innerW - leftColW - 4;
    const colStartY = y;

    const recName = order.recipient_name || order.buyer_username || '-';
    const recPhone = order.recipient_phone ? ` ${order.recipient_phone}` : '';
    doc.font('Helvetica-Bold').fontSize(scale.small).fillColor('#000000');
    doc.text(`Penerima: ${recName}${recPhone}`, innerX, y, { width: leftColW });
    let ly = y + doc.heightOfString(`Penerima: ${recName}${recPhone}`, { width: leftColW }) + 1;
    if (order.recipient_address) {
      doc.font('Helvetica').fontSize(scale.small - 0.3).fillColor('#000000');
      doc.text(order.recipient_address, innerX, ly, { width: leftColW });
      ly += doc.heightOfString(order.recipient_address, { width: leftColW }) + 1;
    }

    let ry = colStartY;
    if (cfg.show_sender !== false && cfg.store_name) {
      doc.font('Helvetica-Bold').fontSize(scale.small).fillColor('#000000');
      doc.text(`Pengirim: ${cfg.store_name}`, rightColX, ry, { width: rightColW });
      ry += doc.heightOfString(`Pengirim: ${cfg.store_name}`, { width: rightColW }) + 1;
      if (cfg.store_info) {
        doc.font('Helvetica').fontSize(scale.small - 0.3).fillColor('#000000');
        doc.text(cfg.store_info, rightColX, ry, { width: rightColW });
        ry += doc.heightOfString(cfg.store_info, { width: rightColW }) + 1;
      }
    }

    y = Math.max(ly, ry) + 2;

    // 4. 2 SIDE-BY-SIDE SORT CODE & AREA BOXES
    const boxGap = 3;
    const halfW = (innerW - boxGap) / 2;
    const sortBoxH = scale.base + 5;
    const sortLeftText = order.sort_code ? String(order.sort_code) : 'SORTIR';
    const sortRightText = order.deliver_area ? String(order.deliver_area) : 'AREA KIRIM';

    doc.save();
    doc.lineWidth(0.8).strokeColor('#000000');
    doc.rect(innerX, y, halfW, sortBoxH).stroke();
    doc.rect(innerX + halfW + boxGap, y, halfW, sortBoxH).stroke();
    doc.font('Helvetica-Bold').fontSize(scale.base).fillColor('#000000');
    doc.text(sortLeftText, innerX + 3, y + 2.5, { width: halfW - 6, align: 'center', lineBreak: false });
    doc.text(sortRightText, innerX + halfW + boxGap + 3, y + 2.5, {
      width: halfW - 6,
      align: 'center',
      lineBreak: false
    });
    doc.restore();
    y += sortBoxH + 2.5;

    // 5. FULL-WIDTH CASHLESS / COD STRIP
    const stripH = scale.small + 5.5;
    const stripSplit = innerW * 0.34;
    const payLabel = order.cod ? `COD: ${formatRupiah(order.total_amount)}` : 'CASHLESS';
    const payHint = order.cod
      ? 'Tagih pembayaran COD ke Penerima'
      : 'Penjual tidak perlu bayar ongkir ke Kurir';

    doc.save();
    doc.lineWidth(0.8).strokeColor('#000000').rect(innerX, y, innerW, stripH).stroke();
    doc.moveTo(innerX + stripSplit, y).lineTo(innerX + stripSplit, y + stripH).stroke();
    doc.font('Helvetica-Bold').fontSize(scale.small).fillColor('#000000');
    doc.text(payLabel, innerX + 3, y + 2.5, { width: stripSplit - 6, align: 'center', lineBreak: false });
    doc.font('Helvetica-Oblique').fontSize(scale.small - 0.3).fillColor('#000000');
    doc.text(payHint, innerX + stripSplit + 4, y + 2.5, {
      width: innerW - stripSplit - 8,
      align: 'center',
      lineBreak: false
    });
    doc.restore();
    y += stripH + 3;

    // 6. ORDER SN (LEFT) + MINI ORDER BARCODE (RIGHT)
    const orderInfoW = innerW * 0.52;
    const miniBcX = innerX + orderInfoW + 4;
    const miniBcW = innerW - orderInfoW - 4;

    doc.font('Helvetica-Bold').fontSize(scale.small).fillColor('#000000');
    doc.text(`No. Pesanan: ${order.order_sn}`, innerX, y + 2, { width: orderInfoW });
    doc.font('Helvetica').fontSize(scale.small - 0.3).fillColor('#000000');
    doc.text(`Total Belanja: ${formatRupiah(order.total_amount)}`, innerX, y + scale.small + 4, {
      width: orderInfoW
    });
    drawCode128Barcode(doc, order.order_sn, miniBcX, y, miniBcW, scale.miniBarcodeH);

    y += Math.max(scale.miniBarcodeH, scale.small * 2 + 6) + 3;
    drawHorizontalRule(doc, marginPt, y, frameW, 1.1, false);
    y += 4;

    // 7. WAREHOUSE ZONE: FRAGILE BANNER + SHOPEE 5-COLUMN ITEMS TABLE + FOOTER
    if (cfg.show_fragile !== false) {
      y = drawFragileBanner(doc, innerX, y, innerW, {
        title: cfg.fragile_text || 'FRAGILE',
        message: cfg.fragile_message,
        isCompact
      });
      y += 4;
    }

    const isSkuOnly = cfg.item_display_mode === 'sku_only';
    const showNumbers = cfg.show_item_numbers !== false;
    const showVar = cfg.show_variant !== false;
    const colNoW = showNumbers ? (isCompact ? 10 : 14) : 0;
    const colQtyW = isCompact ? 16 : 22;
    const gap = 2.5;

    let colNameW = 0;
    let colSkuW = 0;
    let colVarW = 0;

    if (isSkuOnly) {
      const colCount = (showNumbers ? 1 : 0) + 1 + (showVar ? 1 : 0) + 1;
      const remW = Math.max(70, innerW - colNoW - colQtyW - gap * (colCount - 1));
      colSkuW = showVar ? remW * 0.54 : remW;
      colVarW = showVar ? remW * 0.46 : 0;
    } else {
      const remW = Math.max(80, innerW - colNoW - colQtyW - (showNumbers ? gap * 4 : gap * 3));
      colNameW = remW * 0.48;
      colSkuW = remW * 0.26;
      colVarW = remW * 0.26;
    }

    const xNo = innerX;
    const xName = showNumbers ? xNo + colNoW + gap : innerX;
    const xSku = isSkuOnly ? (showNumbers ? xNo + colNoW + gap : innerX) : xName + colNameW + gap;
    const xVar = xSku + colSkuW + gap;
    const xQty = isSkuOnly && !showVar ? xSku + colSkuW + gap : xVar + colVarW + gap;

    const tblHeaderFont = isCompact ? 6.0 : 7.3;
    const tblRowFont = isCompact ? 5.9 : 7.2;

    const drawItemHeader = () => {
      doc.font('Helvetica-Bold').fontSize(tblHeaderFont).fillColor('#000000');
      if (showNumbers) doc.text('#', xNo, y, { width: colNoW, lineBreak: false });
      if (!isSkuOnly) doc.text('Nama Produk', xName, y, { width: colNameW, lineBreak: false });
      doc.text('SKU', xSku, y, { width: colSkuW, lineBreak: false });
      if (!isSkuOnly || showVar) doc.text('Variasi', xVar, y, { width: colVarW, lineBreak: false });
      doc.text('Qty', xQty, y, { width: colQtyW, align: 'right', lineBreak: false });
      y += tblHeaderFont + 2.5;
      drawHorizontalRule(doc, innerX, y, innerW, 0.7, false);
      y += 2.5;
    };

    drawItemHeader();

    const items = Array.isArray(order.items) ? order.items : [];
    let totalQty = 0;

    for (let idx = 0; idx < items.length; idx++) {
      const it = items[idx];
      const qty = Math.max(1, Number(it.qty) || 1);
      totalQty += qty;

      const prodText =
        cfg.item_display_mode === 'sku_alias' && it.packing_alias
          ? String(it.packing_alias)
          : String(it.item_name || it.packing_alias || 'Produk');
      const skuText = String(it.sku || it.item_name || '-');
      const varText = showVar ? String(it.model_name || '-') : '-';

      doc.font('Helvetica').fontSize(tblRowFont);
      const nameH = isSkuOnly ? 0 : doc.heightOfString(prodText, { width: colNameW });
      const skuH = doc.heightOfString(skuText, { width: colSkuW });
      const varH = !isSkuOnly || showVar ? doc.heightOfString(varText, { width: colVarW }) : 0;
      const rowH = Math.max(nameH, skuH, varH, tblRowFont + 1) + 2.0;

      if (y + rowH > pageBottom - 20) {
        y = startFramedPage();
        doc.font('Helvetica-Bold').fontSize(scale.small).fillColor('#000000');
        doc.text(`LANJUTAN: ${order.order_sn} (${tracking})`, innerX, y, {
          width: innerW,
          lineBreak: false
        });
        y += scale.small + 3;
        drawHorizontalRule(doc, innerX, y, innerW, 0.7, false);
        y += 3;
        drawItemHeader();
      }

      doc.font('Helvetica').fontSize(tblRowFont).fillColor('#000000');
      if (showNumbers) {
        doc.text(`${idx + 1}`, xNo, y, { width: colNoW, lineBreak: false });
      }
      if (!isSkuOnly) {
        doc.text(prodText, xName, y, { width: colNameW });
      }
      doc.font(isSkuOnly ? 'Helvetica-Bold' : 'Helvetica').fontSize(tblRowFont);
      doc.text(skuText, xSku, y, { width: colSkuW });
      doc.font('Helvetica').fontSize(tblRowFont);
      if (!isSkuOnly || showVar) {
        doc.text(varText, xVar, y, { width: colVarW });
      }
      doc.font(isSkuOnly ? 'Helvetica-Bold' : 'Helvetica').fontSize(tblRowFont);
      doc.text(String(qty), xQty, y, { width: colQtyW, align: 'right', lineBreak: false });

      y += rowH;
    }

    // FOOTER: TOTAL + BUYER NOTE + CUSTOM NOTE
    y += 2;
    drawHorizontalRule(doc, innerX, y, innerW, 0.6, true);
    y += 3;
    const totalBoxW = isCompact ? 54 : 66;
    const totalBoxH = tblRowFont + 5.5;
    const totalBoxX = innerX + innerW - totalBoxW;
    doc.save();
    doc.lineWidth(0.8).strokeColor('#000000').rect(totalBoxX, y, totalBoxW, totalBoxH).stroke();
    doc.moveTo(totalBoxX + totalBoxW * 0.55, y)
      .lineTo(totalBoxX + totalBoxW * 0.55, y + totalBoxH)
      .stroke();
    doc.font('Helvetica-Bold').fontSize(tblRowFont).fillColor('#000000');
    doc.text('Total', totalBoxX + 2, y + 2.5, {
      width: totalBoxW * 0.55 - 4,
      align: 'center',
      lineBreak: false
    });
    doc.text(String(totalQty), totalBoxX + totalBoxW * 0.55 + 1, y + 2.5, {
      width: totalBoxW * 0.45 - 3,
      align: 'center',
      lineBreak: false
    });
    doc.restore();

    doc.font('Helvetica').fontSize(tblRowFont).fillColor('#000000');
    doc.text(`Total: ${items.length} produk (${totalQty} pcs)`, innerX, y + 2.5, {
      width: innerW - totalBoxW - 6,
      lineBreak: false
    });
    y += totalBoxH + 2.5;

    if (cfg.show_buyer_note !== false && order.message_to_seller) {
      doc.font('Helvetica').fontSize(tblRowFont).fillColor('#000000');
      const buyerNote = `Pesan: ${order.message_to_seller}`;
      doc.text(buyerNote, innerX, y, { width: innerW });
      y += doc.heightOfString(buyerNote, { width: innerW }) + 1.5;
    }

    if (cfg.show_custom_note !== false && cfg.custom_note) {
      doc.font('Helvetica').fontSize(tblRowFont).fillColor('#000000');
      doc.text(cfg.custom_note, innerX, y, { width: innerW });
    }
  }

  doc.end();
  return bufferPromise;
}
