const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const PRODUCT_URL =
  'https://us-store.msi.com/Motherboards/Intel-Platform-Motherboard/INTEL-Z890/MAG-Z890-TOMAHAWK-WIFI';

const OUTPUT_PATH = path.join(__dirname, '..', 'output', 'product.json');

function cleanText(value) {
  if (value == null) return null;
  const text = String(value)
    .replace(/\u00a0/g, ' ')
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
    .trim();
  return text || null;
}

function unique(list) {
  return [...new Set((list || []).map(cleanText).filter(Boolean))];
}

// "$259.99" -> 259.99
function toPrice(value) {
  if (value == null) return null;
  const cleaned = String(value).replace(/[^0-9.]/g, '');
  if (!cleaned) return null;
  const num = Number.parseFloat(cleaned);
  return Number.isFinite(num) ? num : null;
}

function toAvailability(text) {
  const value = cleanText(text);
  if (!value) return null;

  const lower = value.toLowerCase();
  if (/pre[-\s]?order|coming soon/.test(lower)) return 'pre_order';
  if (/out of stock|sold out|unavailable/.test(lower)) return 'out_of_stock';
  if (/in stock|add to cart/.test(lower)) return 'in_stock';
  return null;
}

async function launchBrowser() {
  try {
    return await chromium.launch({ headless: true });
  } catch (err) {
    // handy fallback when playwright browsers aren't installed
    console.warn('Chromium missing, falling back to system Chrome');
    return chromium.launch({ headless: true, channel: 'chrome' });
  }
}

async function acceptCookies(page) {
  const btn = page.locator('#ccc-notify-accept, button:has-text("Accept all cookies")').first();
  if (await btn.count()) {
    await btn.click({ timeout: 2000 }).catch(() => {});
  }
}

/**
 * DOM extraction.
 * Storefront is OpenCart-like. Useful anchors after inspecting the page:
 * - title: active breadcrumb
 * - price / stock: #prices-wrapper / #prices-new
 * - id: input[name="product_id"]
 * - images: img.product-detail-thumb-bto (+ popup_img)
 * - specs: "DETAIL SPECIFICATION" table
 * - rating: #average-rating-info  e.g. "4.7 (3)"
 */
function readProduct() {
  const text = (el) =>
    el ? (el.textContent || '').replace(/\u00a0/g, ' ').trim() || null : null;

  const abs = (href) => {
    if (!href) return null;
    try {
      return new URL(href, location.href).href;
    } catch {
      return null;
    }
  };

  const crumbs = [...document.querySelectorAll('ol.breadcrumb li.breadcrumb-item')];
  const active = crumbs.find((li) => li.classList.contains('active'));

  const title =
    text(active) ||
    (document.title || '')
      .replace(/\s*[-|].*MSI.*$/i, '')
      .replace(/^MSI\s+/i, '')
      .trim() ||
    null;

  const category_tree = [];
  for (const li of crumbs) {
    if (li.classList.contains('active')) continue;
    const a = li.querySelector('a');
    const name = text(a) || text(li);
    if (!name || /^home$/i.test(name)) continue;
    category_tree.push({ name, url: a ? abs(a.getAttribute('href')) : null });
  }

  // bullet list under #description-list (ignore rating block inside it)
  let description = null;
  const desc = document.querySelector('#description-list');
  if (desc) {
    const clone = desc.cloneNode(true);
    clone
      .querySelectorAll('style, script, #description-list-average-rating, .stars-container')
      .forEach((n) => n.remove());
    const bullets = [...clone.querySelectorAll('li')].map(text).filter(Boolean);
    description = bullets.length ? bullets.join('\n') : text(clone);
  }
  if (!description) {
    description = document.querySelector('meta[name="description"]')?.content?.trim() || null;
  }

  const priceBox = document.querySelector('#prices-wrapper');
  const current =
    text(document.querySelector('#prices-new')) ||
    text(priceBox?.querySelector('.prices-new, .price-new'));
  const was = text(priceBox?.querySelector('.price-old, .prices-old'));

  // if "was" price exists -> current is the sale price
  let price = current;
  let sale_price = null;
  if (was && current) {
    price = was;
    sale_price = current;
  }

  const availability =
    text(
      [...(priceBox?.querySelectorAll('span') || [])].find((span) =>
        /stock|pre[-\s]?order|sold out/i.test(text(span) || '')
      )
    ) || text(document.querySelector('#button-cart'));

  const pickImg = (img) =>
    img.getAttribute('popup_img') || img.getAttribute('src') || img.currentSrc || null;

  const thumbs = [
    ...document.querySelectorAll(
      'img.product-detail-thumb-bto, #thumbnails img, .thumbnails img'
    ),
  ];

  const selected = document.querySelector('img.product-detail-thumb-bto.selected');
  const urls = [];
  for (const img of thumbs) {
    const url = pickImg(img);
    if (url && !urls.includes(url)) urls.push(url);
  }

  let image_url = selected ? pickImg(selected) : null;
  if (!image_url) image_url = urls[0] || null;

  const tables = [...document.querySelectorAll('table')];
  const specTable =
    tables.find((table) =>
      /DETAIL SPECIFICATION|specification/i.test(
        (table.closest('.row') || table.parentElement)?.textContent || ''
      )
    ) || tables.find((table) => table.querySelector('th'));

  const specs = [];
  if (specTable) {
    for (const row of specTable.querySelectorAll('tr')) {
      const cells = [...row.querySelectorAll('th, td')];
      if (cells.length < 2) continue;
      const name = text(cells[0]);
      if (!name) continue;
      specs.push({ name, value: text(cells[1]) });
    }
  }

  let star_rating = null;
  let review_count = null;
  const rating = text(document.querySelector('#average-rating-info'));
  const m = rating && rating.match(/([\d.]+)\s*\(\s*(\d+)\s*\)/);
  if (m) {
    star_rating = Number.parseFloat(m[1]);
    review_count = Number.parseInt(m[2], 10);
  }

  const idInput = document.querySelector('input[name="product_id"]');
  const item_id = idInput?.value || idInput?.getAttribute('value') || null;

  let gtin = null;
  let mpn = null;
  for (const spec of specs) {
    const key = spec.name.toLowerCase();
    if (!gtin && /(gtin|upc|ean|barcode)/.test(key)) gtin = spec.value;
    if (!mpn && /(manufacturer number|mpn|part number)/.test(key)) mpn = spec.value;
  }

  const brand =
    /\bMSI\b/i.test(document.title || '') || /msi/i.test(location.hostname)
      ? 'MSI'
      : null;

  return {
    url: location.href,
    item_id,
    title,
    brand,
    product_category: category_tree.map((c) => c.name).join(' > ') || null,
    category_tree,
    description,
    price,
    sale_price,
    availability,
    image_url,
    additional_image_urls: urls.filter((u) => u !== image_url),
    specs,
    star_rating: Number.isFinite(star_rating) ? star_rating : null,
    review_count: Number.isFinite(review_count) ? review_count : null,
    gtin,
    mpn,
  };
}

function normalize(raw) {
  const price = toPrice(raw.price);
  let sale_price = toPrice(raw.sale_price);
  if (price != null && sale_price === price) sale_price = null;

  const image_url = cleanText(raw.image_url);

  return {
    url: cleanText(raw.url) || PRODUCT_URL,
    item_id: cleanText(raw.item_id),
    title: cleanText(raw.title),
    brand: cleanText(raw.brand),
    product_category: cleanText(raw.product_category),
    category_tree: (raw.category_tree || [])
      .map((item) => ({
        name: cleanText(item.name),
        url: cleanText(item.url),
      }))
      .filter((item) => item.name),
    description: cleanText(raw.description),
    price,
    sale_price,
    availability: toAvailability(raw.availability),
    image_url,
    additional_image_urls: unique(raw.additional_image_urls).filter((u) => u !== image_url),
    specs: (raw.specs || [])
      .map((spec) => ({
        name: cleanText(spec.name),
        value: cleanText(spec.value),
      }))
      .filter((spec) => spec.name),
    star_rating:
      typeof raw.star_rating === 'number' && Number.isFinite(raw.star_rating)
        ? raw.star_rating
        : null,
    review_count:
      typeof raw.review_count === 'number' && Number.isFinite(raw.review_count)
        ? raw.review_count
        : null,
    gtin: cleanText(raw.gtin),
    mpn: cleanText(raw.mpn),
    scraped_at: new Date().toISOString(),
  };
}

function ensureCoreFields(product) {
  const missing = [];
  if (!product.title) missing.push('title');
  if (!product.brand) missing.push('brand');
  if (product.price == null && product.sale_price == null) missing.push('price');
  if (!product.availability) missing.push('availability');
  if (!product.image_url) missing.push('image_url');
  if (!product.specs.length) missing.push('specs');

  if (missing.length) {
    throw new Error(`Missing expected fields: ${missing.join(', ')}`);
  }
}

async function scrape(url) {
  const browser = await launchBrowser();

  try {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
      userAgent:
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      locale: 'en-US',
    });

    const res = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    if (!res || res.status() >= 400) {
      throw new Error(`Page request failed with status ${res && res.status()}`);
    }

    await page.waitForSelector('#prices-new, input[name="product_id"]', {
      timeout: 30000,
    });
    await acceptCookies(page);
    await page.waitForSelector('table tr th', { timeout: 10000 }).catch(() => {});

    const product = normalize(await page.evaluate(readProduct));
    ensureCoreFields(product);
    return product;
  } finally {
    await browser.close();
  }
}

async function main() {
  console.log('Scraping', PRODUCT_URL);
  const product = await scrape(PRODUCT_URL);

  fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
  fs.writeFileSync(OUTPUT_PATH, `${JSON.stringify(product, null, 2)}\n`);

  console.log('Wrote', OUTPUT_PATH);
  console.log({
    title: product.title,
    price: product.price,
    availability: product.availability,
    specs: product.specs.length,
    images: Number(Boolean(product.image_url)) + product.additional_image_urls.length,
  });
}

main().catch((err) => {
  console.error('Scrape failed:', err.message || err);
  process.exit(1);
});
