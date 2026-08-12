# MSI Product Page Scraper

Small Playwright scraper for one MSI US Store product detail page. It opens the live page, pulls the fields from the DOM, normalizes them, and writes `output/product.json`.

**Target page**

https://us-store.msi.com/Motherboards/Intel-Platform-Motherboard/INTEL-Z890/MAG-Z890-TOMAHAWK-WIFI

## Requirements

- Node.js 18+
- npm
- Chromium via Playwright, or Google Chrome installed locally as a fallback

## Setup

```bash
npm install
npx playwright install chromium
```

> Note: on some older macOS versions Playwright cannot download Chromium. In that case install [Google Chrome](https://www.google.com/chrome/) and run the scraper anyway — it will fall back to the system Chrome channel automatically.

## Run

```bash
npm run scrape
```

This overwrites `output/product.json` with the latest data from the page.

## Project layout

```text
msi-product-scraper/
├── package.json
├── README.md
├── src/
│   └── scrape.js
└── output/
    └── product.json
```

## Output schema

The JSON object includes:

| Field | Type | Notes |
| --- | --- | --- |
| `url` | string | Final product page URL |
| `item_id` | string \| null | Store product id when present |
| `title` | string \| null | Product title |
| `brand` | string \| null | Usually `MSI` |
| `product_category` | string \| null | Breadcrumb path joined with ` > ` |
| `category_tree` | array | `{ name, url }` breadcrumb entries |
| `description` | string \| null | Main summary / bullet list |
| `price` | number \| null | Regular price as a number |
| `sale_price` | number \| null | Discounted price when shown |
| `availability` | string \| null | `in_stock`, `out_of_stock`, `pre_order`, or `null` |
| `image_url` | string \| null | Main product image |
| `additional_image_urls` | array | Extra gallery images |
| `specs` | array | `{ name, value }` technical specs |
| `star_rating` | number \| null | Average rating |
| `review_count` | number \| null | Number of reviews |
| `gtin` | string \| null | GTIN/UPC when available |
| `mpn` | string \| null | Manufacturer part number when available |
| `scraped_at` | string | ISO 8601 timestamp |

Missing scalar fields are saved as `null`. List fields use `[]` when nothing is found.

## Notes

- Product values are read from the page at runtime (nothing is hardcoded except the target URL).
- Price strings like `$259.99` are normalized to numbers (`259.99`).
- The scraper runs headless and keeps the implementation intentionally small.
