const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

// Only the URL is fixed. Everything else is read from the page.
const PRODUCT_URL =
  'https://us-store.msi.com/Motherboards/Intel-Platform-Motherboard/INTEL-Z890/MAG-Z890-TOMAHAWK-WIFI';

const OUTPUT_PATH = path.join(__dirname, '..', 'output', 'product.json');

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// "$259.99" -> 259.99
function normalizePrice(value) {
  if (value == null) return null;

  const raw = String(value).trim();
  if (!raw) return null;

  let cleaned = raw.replace(/[^0-9,.\-]/g, '');
  if (!cleaned || cleaned === '-' || cleaned === '.' || cleaned === ',') {
    return null;
  }

  // handle both 1,299.99 and 1.299,99
  if (cleaned.includes(',') && cleaned.includes('.')) {
    if (cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')) {
      cleaned = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      cleaned = cleaned.replace(/,/g, '');
    }
  } else if (cleaned.includes(',')) {
    const parts = cleaned.split(',');
    cleaned =
      parts.length === 2 && parts[1].length <= 2
        ? cleaned.replace(',', '.')
        : cleaned.replace(/,/g, '');
  }

  const num = Number.parseFloat(cleaned);
  return Number.isFinite(num) ? num : null;
}

function emptyToNull(value) {
  if (value == null) return null;

  const trimmed = String(value)
    .replace(/\u00a0/g, ' ')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return trimmed ? trimmed : null;
}

function uniqueStrings(values) {
  const seen = new Set();
  const result = [];

  for (const value of values) {
    const normalized = emptyToNull(value);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    result.push(normalized);
  }

  return result;
}

function sortGalleryUrls(urls) {
  return [...urls].sort((a, b) => {
    const numA = Number((a.match(/-(\d+)-\d+x\d+\./) || [])[1] || 0);
    const numB = Number((b.match(/-(\d+)-\d+x\d+\./) || [])[1] || 0);
    return numA - numB;
  });
}

function mapAvailability(text) {
  const value = emptyToNull(text);
  if (!value) return null;

  const lower = value.toLowerCase();

  if (/pre[-\s]?order|coming soon/.test(lower)) return 'pre_order';
  if (/out of stock|sold out|unavailable|not available/.test(lower)) {
    return 'out_of_stock';
  }
  if (/in stock|add to cart|ready to ship/.test(lower)) return 'in_stock';

  return null;
}

async function dismissCookieBanner(page) {
  const candidates = [
    '#ccc-notify-accept',
    'button:has-text("Accept all cookies")',
    'button:has-text("Accept All")',
    'button:has-text("I Accept")',
  ];

  for (const selector of candidates) {
    const button = page.locator(selector).first();
    if (!(await button.count())) continue;

    try {
      await button.click({ timeout: 2000 });
      await sleep(300);
      return;
    } catch {
      // cookie popup is optional
    }
  }
}

async function launchBrowser() {
  // Prefer Playwright Chromium. If it is missing (older macOS etc),
  // fall back to the Chrome installed on the machine.
  try {
    return await chromium.launch({ headless: true });
  } catch (error) {
    console.warn('Playwright Chromium not found, trying system Chrome...');
    try {
      return await chromium.launch({ headless: true, channel: 'chrome' });
    } catch {
      throw new Error(
        `Could not launch a browser. Run "npx playwright install chromium" or install Google Chrome.\n${error.message}`
      );
    }
  }
}

// Runs inside the browser page.
function extractProductFromPage() {
  const textOf = (el) => {
    if (!el) return null;
    return (el.textContent || '').replace(/\u00a0/g, ' ').trim() || null;
  };

  const absUrl = (href) => {
    if (!href) return null;
    try {
      return new URL(href, window.location.href).toString();
    } catch {
      return null;
    }
  };

  const breadcrumbItems = [
    ...document.querySelectorAll('ol.breadcrumb li.breadcrumb-item'),
  ];

  const activeCrumb = breadcrumbItems.find((li) =>
    li.classList.contains('active')
  );

  const titleFromBreadcrumb = textOf(activeCrumb);
  const titleFromDocument = document.title
    ? document.title
        .replace(/\s*[-|].*MSI.*$/i, '')
        .replace(/^MSI\s+/i, '')
        .trim()
    : null;

  const title = titleFromBreadcrumb || titleFromDocument || null;

  // skip Home + the product itself
  const category_tree = [];
  for (const li of breadcrumbItems) {
    if (li.classList.contains('active')) continue;

    const link = li.querySelector('a');
    const name = textOf(link) || textOf(li);
    if (!name || /^home$/i.test(name)) continue;

    category_tree.push({
      name,
      url: link ? absUrl(link.getAttribute('href')) : null,
    });
  }

  const product_category = category_tree.length
    ? category_tree.map((item) => item.name).join(' > ')
    : null;

  let description = null;
  const descRoot = document.querySelector('#description-list');
  if (descRoot) {
    const clone = descRoot.cloneNode(true);
    clone
      .querySelectorAll(
        'style, script, #description-list-average-rating, .stars-container'
      )
      .forEach((node) => node.remove());

    const lines = [...clone.querySelectorAll('li')]
      .map((li) => textOf(li))
      .filter(Boolean);

    description = lines.length ? lines.join('\n') : textOf(clone);
  }

  if (!description) {
    const meta = document.querySelector('meta[name="description"]');
    description = meta ? (meta.getAttribute('content') || '').trim() : null;
  }

  const priceBox = document.querySelector('#prices-wrapper');
  const priceText =
    textOf(document.querySelector('#prices-new')) ||
    textOf(priceBox && priceBox.querySelector('.prices-new, .price-new'));

  const oldPriceText = textOf(
    priceBox && priceBox.querySelector('.price-old, .prices-old, .old-price')
  );

  // if both old + new prices exist, old = regular, new = sale
  let price = priceText;
  let sale_price = null;
  if (oldPriceText && priceText) {
    price = oldPriceText;
    sale_price = priceText;
  }

  const availabilityText =
    textOf(
      priceBox &&
        [...priceBox.querySelectorAll('span')].find((span) => {
          const t = textOf(span) || '';
          return /stock|pre[-\s]?order|sold out/i.test(t);
        })
    ) || textOf(document.querySelector('#button-cart'));

  const thumbs = [
    ...document.querySelectorAll(
      'img.product-detail-thumb-bto, #thumbnails img, .thumbnails img'
    ),
  ];

  const pickImageUrl = (img) =>
    img.getAttribute('popup_img') ||
    img.getAttribute('src') ||
    img.currentSrc ||
    null;

  const selected = document.querySelector(
    'img.product-detail-thumb-bto.selected'
  );
  let image_url = selected ? pickImageUrl(selected) : null;

  const imageUrls = [];
  for (const img of thumbs) {
    const url = pickImageUrl(img);
    if (!url || imageUrls.includes(url)) continue;
    imageUrls.push(url);
  }

  if (!image_url && imageUrls.length) image_url = imageUrls[0];

  const additional_image_urls = imageUrls.filter((url) => url !== image_url);

  const specs = [];
  const tables = [...document.querySelectorAll('table')];
  const table =
    tables.find((t) => {
      const wrap = t.closest('.row') || t.parentElement;
      return /DETAIL SPECIFICATION|specification/i.test(
        (wrap && wrap.textContent) || ''
      );
    }) || tables.find((t) => t.querySelector('th'));

  if (table) {
    for (const row of table.querySelectorAll('tr')) {
      const cells = [...row.querySelectorAll('th, td')];
      if (cells.length < 2) continue;

      const name = textOf(cells[0]);
      const value = textOf(cells[1]);
      if (!name) continue;

      specs.push({ name, value: value || null });
    }
  }

  let star_rating = null;
  let review_count = null;
  const ratingInfo = textOf(document.querySelector('#average-rating-info'));
  if (ratingInfo) {
    const match = ratingInfo.match(/([\d.]+)\s*\(\s*(\d+)\s*\)/);
    if (match) {
      star_rating = Number.parseFloat(match[1]);
      review_count = Number.parseInt(match[2], 10);
      if (!Number.isFinite(star_rating)) star_rating = null;
      if (!Number.isFinite(review_count)) review_count = null;
    }
  }

  const productIdInput = document.querySelector('input[name="product_id"]');
  const item_id = productIdInput
    ? productIdInput.getAttribute('value') || productIdInput.value || null
    : null;

  let gtin = null;
  let mpn = null;
  for (const spec of specs) {
    const key = (spec.name || '').toLowerCase();
    if (!gtin && /(gtin|upc|ean|barcode)/.test(key)) gtin = spec.value;
    if (!mpn && /(manufacturer\s*number|mpn|part\s*number)/.test(key)) {
      mpn = spec.value;
    }
  }

  let brand = null;
  const keywords = document.querySelector('meta[name="keywords"]');
  const keywordText = keywords ? keywords.getAttribute('content') || '' : '';
  if (/\bMSI\b/i.test(document.title || '') || /^\s*msi\b/i.test(keywordText)) {
    brand = 'MSI';
  } else if (/msi/i.test(window.location.hostname)) {
    brand = 'MSI';
  }

  return {
    url: window.location.href,
    item_id: item_id || null,
    title,
    brand,
    product_category,
    category_tree,
    description,
    price,
    sale_price,
    availability: availabilityText,
    image_url,
    additional_image_urls,
    specs,
    star_rating,
    review_count,
    gtin,
    mpn,
  };
}

function normalizeProduct(raw) {
  const price = normalizePrice(raw.price);
  let sale_price = normalizePrice(raw.sale_price);

  if (price != null && sale_price != null && price === sale_price) {
    sale_price = null;
  }

  const image_url = emptyToNull(raw.image_url);
  const additional_image_urls = sortGalleryUrls(
    uniqueStrings(raw.additional_image_urls || []).filter(
      (url) => url !== image_url
    )
  );

  const specs = Array.isArray(raw.specs)
    ? raw.specs
        .map((spec) => ({
          name: emptyToNull(spec && spec.name),
          value: emptyToNull(spec && spec.value),
        }))
        .filter((spec) => spec.name)
    : [];

  const category_tree = Array.isArray(raw.category_tree)
    ? raw.category_tree
        .map((item) => ({
          name: emptyToNull(item && item.name),
          url: emptyToNull(item && item.url),
        }))
        .filter((item) => item.name)
    : [];

  return {
    url: emptyToNull(raw.url) || PRODUCT_URL,
    item_id: emptyToNull(raw.item_id),
    title: emptyToNull(raw.title),
    brand: emptyToNull(raw.brand),
    product_category: emptyToNull(raw.product_category),
    category_tree,
    description: emptyToNull(raw.description),
    price,
    sale_price,
    availability: mapAvailability(raw.availability),
    image_url,
    additional_image_urls,
    specs,
    star_rating:
      typeof raw.star_rating === 'number' && Number.isFinite(raw.star_rating)
        ? raw.star_rating
        : null,
    review_count:
      typeof raw.review_count === 'number' && Number.isFinite(raw.review_count)
        ? raw.review_count
        : null,
    gtin: emptyToNull(raw.gtin),
    mpn: emptyToNull(raw.mpn),
    scraped_at: new Date().toISOString(),
  };
}

function assertUsefulResult(product) {
  const missing = [];

  if (!product.title) missing.push('title');
  if (!product.brand) missing.push('brand');
  if (product.price == null && product.sale_price == null) {
    missing.push('price/sale_price');
  }
  if (!product.availability) missing.push('availability');
  if (!product.image_url) missing.push('image_url');
  if (!product.specs.length) missing.push('specs');

  if (missing.length) {
    throw new Error(
      `Scrape finished, but some expected fields are missing: ${missing.join(', ')}`
    );
  }
}

async function scrapeProduct(url) {
  const browser = await launchBrowser();

  try {
    const context = await browser.newContext({
      locale: 'en-US',
      viewport: { width: 1440, height: 900 },
      userAgent:
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    });

    const page = await context.newPage();
    page.setDefaultTimeout(45000);

    const response = await page.goto(url, { waitUntil: 'domcontentloaded' });
    if (!response || response.status() >= 400) {
      throw new Error(
        `Failed to open product page (status ${response && response.status()})`
      );
    }

    await page.waitForSelector('#prices-new, input[name="product_id"]', {
      timeout: 30000,
    });

    await dismissCookieBanner(page);

    // specs are lower on the page
    await page.waitForSelector('table tr th', { timeout: 10000 }).catch(() => {});

    const raw = await page.evaluate(extractProductFromPage);
    const product = normalizeProduct(raw);
    assertUsefulResult(product);
    return product;
  } finally {
    await browser.close();
  }
}

async function main() {
  console.log('Scraping:', PRODUCT_URL);

  const product = await scrapeProduct(PRODUCT_URL);

  fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
  fs.writeFileSync(OUTPUT_PATH, `${JSON.stringify(product, null, 2)}\n`, 'utf8');

  console.log('Saved:', OUTPUT_PATH);
  console.log(
    JSON.stringify(
      {
        title: product.title,
        price: product.price,
        sale_price: product.sale_price,
        availability: product.availability,
        specs: product.specs.length,
        images: (product.image_url ? 1 : 0) + product.additional_image_urls.length,
      },
      null,
      2
    )
  );
}

main().catch((error) => {
  console.error('Scrape failed:', error.message || error);
  process.exit(1);
});
