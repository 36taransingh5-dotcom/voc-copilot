// Pull public App Store reviews for a product from Apple's customer-reviews RSS feed.
// Usage: npm run ingest -- eventbrite [--pages 10]
// The fetching itself lives in src/lib/ingest.js, shared with "Add a company" in the dashboard.
import { loadProducts } from "../lib/reviews.js";
import { ingestProduct, FEED_MAX_PAGES } from "../lib/ingest.js";

const args = process.argv.slice(2);
const product = args.find((a) => !a.startsWith("--"));
const pagesArg = args.indexOf("--pages");
const maxPages = pagesArg >= 0 ? Number(args[pagesArg + 1]) : FEED_MAX_PAGES;

const products = loadProducts();
if (!product || !products[product]) {
  console.error(`Usage: npm run ingest -- <product>\nKnown products: ${Object.keys(products).join(", ")}`);
  process.exit(1);
}

const { fetched, requests, total } = await ingestProduct(product, products[product], { maxPages });
console.log(`\n${product}: ${fetched} reviews fetched in ${requests} requests, ${total} unique reviews saved.`);
