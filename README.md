# MSI product scraper

Playwright scraper for one MSI US Store product page.

https://us-store.msi.com/Motherboards/Intel-Platform-Motherboard/INTEL-Z890/MAG-Z890-TOMAHAWK-WIFI

Opens the live page, pulls the fields from the DOM, normalizes them, and writes `output/product.json`.

## Run

```bash
npm install
npx playwright install chromium
npm run scrape
```

That should create / overwrite `output/product.json`.

If Chromium install fails (happens on some older macOS versions), install Google Chrome and run `npm run scrape` anyway — the script falls back to system Chrome.

## What I looked at on the page

No JSON-LD on this product page, so everything comes from the HTML:

- breadcrumbs → title + category path
- `#prices-wrapper` / `#prices-new` → price + stock text
- `input[name="product_id"]` → item id
- `#description-list` → feature bullets
- `img.product-detail-thumb-bto` (+ `popup_img`) → gallery
- DETAIL SPECIFICATION table → specs / mpn
- `#average-rating-info` → rating like `4.7 (3)`

There’s also a cookie banner (`#ccc-notify-accept`) that can sit on top, so the scraper tries to dismiss it before reading.

## Output

Fields match the task schema. Missing values are `null`, list fields stay as `[]`.
Prices like `$259.99` become numbers. Availability is mapped to `in_stock` / `out_of_stock` / `pre_order`.

Only the target URL is hardcoded.

## Structure

```text
msi-product-scraper/
  package.json
  src/scrape.js
  output/product.json
```
