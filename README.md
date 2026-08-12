# MSI product scraper

Small Playwright scraper for one MSI product page.

Page:
https://us-store.msi.com/Motherboards/Intel-Platform-Motherboard/INTEL-Z890/MAG-Z890-TOMAHAWK-WIFI

It opens the page, grabs the product info from the DOM, cleans it up a bit, and saves everything to `output/product.json`.

## Run

```bash
npm install
npx playwright install chromium
npm run scrape
```

After that you should see `output/product.json`.

If Chromium install fails on older macOS, just install Google Chrome and run `npm run scrape` anyway — the script will try system Chrome as a fallback.

Optional local preview:

```bash
npm start
```

Then open http://127.0.0.1:3000

## What’s in the JSON

- `url`, `item_id`, `title`, `brand`
- `product_category` + `category_tree` from breadcrumbs
- `description`
- `price` / `sale_price` as numbers (or `null`)
- `availability`: `in_stock` | `out_of_stock` | `pre_order` | `null`
- `image_url` + `additional_image_urls`
- `specs` as `{ name, value }`
- `star_rating`, `review_count`
- `gtin`, `mpn` (null if the page doesn’t show them)
- `scraped_at` in ISO format

Empty values are `null`. Lists stay as `[]` when nothing is found. Nothing is hardcoded except the target URL.

## Project structure

```text
msi-product-scraper/
  package.json
  src/scrape.js
  output/product.json
```

There’s also a tiny optional preview under `public/` + `src/server.js`.
