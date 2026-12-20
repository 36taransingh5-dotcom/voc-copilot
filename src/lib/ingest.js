// App Store access: search for apps by name, and pull an app's public reviews from Apple's
// customer-reviews RSS feed. Used by the ingest CLI and by "Add a company" in the dashboard.
//
// Why only the App Store? See docs/data-sources.md. In short: Google Play has no
// public reviews API for apps you don't own, and the libraries that read Play
// reviews call URLs that Google's robots.txt disallows, which Google's Terms of
// Service treat as abuse. Trustpilot's terms forbid scraping. Anything else can
// come in through CSV or paste (npm run import, or the dashboard).
import { saveReviews, loadReviews, detectLanguage } from "./reviews.js";

const USER_AGENT = "voc-copilot/0.1 (personal research prototype)";
export const FEED_MAX_PAGES = 10; // the feed stops at 10 pages of 50
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Apple's public iTunes Search API: iPhone apps matching a name, in one country's store.
export async function searchApps(term, { country = "gb", limit = 10 } = {}) {
  const url = `https://itunes.apple.com/search?${new URLSearchParams({ term, entity: "software", country, limit: String(limit) })}`;
  const res = await fetch(url, { headers: { "User-Agent": USER_AGENT } });
  if (!res.ok) throw new Error(`App Store search failed (${res.status})`);
  const body = await res.json();
  return (body.results ?? []).map((a) => ({
    id: String(a.trackId),
    name: a.trackName,
    seller: a.sellerName,
    genre: a.primaryGenreName,
    icon: a.artworkUrl60,
    rating_count: a.userRatingCount ?? 0,
    rating: a.averageUserRating ?? null,
  }));
}

async function fetchPage(country, appId, page) {
  const url = `https://itunes.apple.com/${country}/rss/customerreviews/page=${page}/id=${appId}/sortby=mostrecent/json`;
  const res = await fetch(url, { headers: { "User-Agent": USER_AGENT } });
  if (!res.ok) throw new Error(`${res.status} for ${url}`);
  const body = await res.json();
  const entries = body?.feed?.entry;
  if (!entries) return [];
  // Older feeds put app metadata in the first entry; real reviews carry a rating.
  return (Array.isArray(entries) ? entries : [entries]).filter((e) => e["im:rating"]);
}

// Fetch every app of a product (as configured in config/products.json) and merge into its saved reviews.
export async function ingestProduct(product, cfg, { maxPages = FEED_MAX_PAGES, log = console.log } = {}) {
  const existing = new Map(loadReviews(product).map((r) => [r.id, r]));
  let fetched = 0;
  let requests = 0;

  for (const app of cfg.apps) {
    if (app.store !== "appstore") continue;
    for (const country of cfg.countries) {
      for (let page = 1; page <= maxPages; page++) {
        let entries;
        try {
          entries = await fetchPage(country, app.id, page);
          requests++;
        } catch (err) {
          log(`  stopped ${app.name} ${country} at page ${page}: ${err.message}`);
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
        log(`  ${app.name} ${country} page ${page}: ${entries.length} reviews`);
        await sleep(1000); // be polite: one request a second
      }
    }
  }

  const total = saveReviews(product, [...existing.values()], {
    sources: cfg.apps.map((a) => `${a.store}:${a.id} (${a.segment})`),
  });
  return { fetched, requests, total };
}
