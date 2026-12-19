// Pull public App Store reviews for a product from Apple's customer-reviews RSS feed.
// Usage: npm run ingest -- eventbrite [--pages 10]
//
// Why only the App Store? See docs/data-sources.md. In short: Google Play has no
// public reviews API for apps you don't own, and the libraries that read Play
// reviews call URLs that Google's robots.txt disallows, which Google's Terms of
// Service treat as abuse. Trustpilot's terms forbid scraping. Anything else can
// come in through CSV or paste (npm run import, or the dashboard).
import { loadProducts, saveReviews, loadReviews, detectLanguage } from "../lib/reviews.js";

const args = process.argv.slice(2);
const product = args.find((a) => !a.startsWith("--"));
const pagesArg = args.indexOf("--pages");
const MAX_PAGES = pagesArg >= 0 ? Number(args[pagesArg + 1]) : 10; // the feed stops at 10 pages of 50

const products = loadProducts();
if (!product || !products[product]) {
  console.error(`Usage: npm run ingest -- <product>\nKnown products: ${Object.keys(products).join(", ")}`);
  process.exit(1);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchPage(country, appId, page) {
  const url = `https://itunes.apple.com/${country}/rss/customerreviews/page=${page}/id=${appId}/sortby=mostrecent/json`;
  const res = await fetch(url, { headers: { "User-Agent": "voc-copilot/0.1 (personal research prototype)" } });
  if (!res.ok) throw new Error(`${res.status} for ${url}`);
  const body = await res.json();
  const entries = body?.feed?.entry;
  if (!entries) return [];
  // Older feeds put app metadata in the first entry; real reviews carry a rating.
  return (Array.isArray(entries) ? entries : [entries]).filter((e) => e["im:rating"]);
}

const cfg = products[product];
const existing = new Map(loadReviews(product).map((r) => [r.id, r]));
let fetched = 0;
let requests = 0;

for (const app of cfg.apps) {
  if (app.store !== "appstore") continue;
  for (const country of cfg.countries) {
    for (let page = 1; page <= MAX_PAGES; page++) {
      let entries;
      try {
        entries = await fetchPage(country, app.id, page);
        requests++;
      } catch (err) {
        console.warn(`  stopped ${app.name} ${country} at page ${page}: ${err.message}`);
        break;
      }
      if (entries.length === 0) break;
      for (const e of entries) {
        const text = e.content?.label ?? "";
        const review = {
          id: `appstore:${country}:${e.id.label}`,
          product,
          app: app.name,
          app_id: app.id,
          segment: app.segment,
          source: `App Store (${country.toUpperCase()})`,
          country,
          date: e.updated.label,
          rating: Number(e["im:rating"].label),
          title: e.title?.label ?? "",
          text,
          version: e["im:version"]?.label ?? "",
          // The App Store has no per-review permalink, so we link to the app's
          // review list and keep Apple's review ID for traceability.
          link: `https://apps.apple.com/${country}/app/id${app.id}?see-all=reviews`,
          lang: detectLanguage(`${e.title?.label ?? ""} ${text}`),
        };
        // Reviewer names are not stored: we don't need them, so we don't keep them.
        existing.set(review.id, review);
        fetched++;
      }
      console.log(`  ${app.name} ${country} page ${page}: ${entries.length} reviews`);
      await sleep(1000); // be polite: one request a second
    }
  }
}

const total = saveReviews(product, [...existing.values()], {
  sources: cfg.apps.map((a) => `${a.store}:${a.id} (${a.segment})`),
});
console.log(`\n${product}: ${fetched} reviews fetched in ${requests} requests, ${total} unique reviews saved.`);
