function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function money(value) {
  if (value == null) return "—";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(value);
}

function availabilityLabel(value) {
  if (value === "in_stock") return "In stock";
  if (value === "out_of_stock") return "Out of stock";
  if (value === "pre_order") return "Pre-order";
  return "Unknown";
}

function formatDate(iso) {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString();
}

function firstDescriptionLine(text) {
  if (!text) return "Scraped product preview from output/product.json";
  return text.split("\n").map((line) => line.trim()).filter(Boolean)[0];
}

function render(product) {
  const scrapedAt = document.getElementById("scraped-at");
  const app = document.getElementById("app");

  scrapedAt.textContent = `scraped_at · ${formatDate(product.scraped_at)}`;

  const images = [product.image_url, ...(product.additional_image_urls || [])]
    .filter(Boolean)
    .filter((url, index, list) => list.indexOf(url) === index);

  const mainImage = images[0] || "";
  const title = escapeHtml(product.title || "Untitled product");
  const brand = escapeHtml(product.brand || "MSI");
  const category = escapeHtml(product.product_category || "Product");
  const lead = escapeHtml(firstDescriptionLine(product.description));
  const productUrl = escapeHtml(product.url || "#");

  app.innerHTML = `
    <section class="visual">
      <img id="main-image" src="${escapeHtml(mainImage)}" alt="${title}" />
      <div class="thumbs" id="thumbs"></div>
    </section>

    <section class="copy">
      <p class="eyebrow">${brand} · ${category}</p>
      <h1>${title}</h1>
      <p class="lead">${lead}</p>

      <div class="row">
        <span class="price">${money(product.sale_price ?? product.price)}</span>
        <span class="badge ok">${availabilityLabel(product.availability)}</span>
      </div>

      <div class="actions">
        <a class="primary" href="${productUrl}" target="_blank" rel="noreferrer">Open source page</a>
        <a href="/output/product.json" target="_blank" rel="noreferrer">View JSON</a>
      </div>

      <dl class="facts">
        <div>
          <dt>Item ID</dt>
          <dd>${escapeHtml(product.item_id ?? "—")}</dd>
        </div>
        <div>
          <dt>MPN</dt>
          <dd>${escapeHtml(product.mpn ?? "—")}</dd>
        </div>
        <div>
          <dt>Rating</dt>
          <dd>${escapeHtml(product.star_rating ?? "—")} (${escapeHtml(product.review_count ?? 0)} reviews)</dd>
        </div>
        <div>
          <dt>Specs</dt>
          <dd>${(product.specs || []).length} fields extracted</dd>
        </div>
      </dl>
    </section>
  `;

  const thumbs = document.getElementById("thumbs");
  const main = document.getElementById("main-image");

  images.forEach((url, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = index === 0 ? "active" : "";
    const img = document.createElement("img");
    img.src = url;
    img.alt = "";
    button.appendChild(img);
    button.addEventListener("click", () => {
      main.src = url;
      thumbs.querySelectorAll("button").forEach((node) => {
        node.classList.toggle("active", node === button);
      });
    });
    thumbs.appendChild(button);
  });
}

async function boot() {
  const app = document.getElementById("app");

  try {
    const response = await fetch("/output/product.json", { cache: "no-store" });
    if (!response.ok) {
      throw new Error(`Failed to load product.json (${response.status})`);
    }
    const product = await response.json();
    render(product);
  } catch (error) {
    app.innerHTML = `<p class="error">${escapeHtml(error.message)}. Run <code>npm run scrape</code> first.</p>`;
  }
}

boot();
