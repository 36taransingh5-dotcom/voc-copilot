// Analyse a product's saved reviews, one segment at a time.
// Usage: npm run analyse -- eventbrite [--sample 100]
import fs from "node:fs";
import path from "node:path";
import { loadProducts, loadReviews, analysisPath, productAudiences } from "../lib/reviews.js";
import { analyseSegment, MODEL, hasKey, KEY_NAME } from "../lib/analyse.js";

const args = process.argv.slice(2);
const product = args.find((a) => !a.startsWith("--"));
const sIdx = args.indexOf("--sample");
const sampleSize = sIdx >= 0 ? Number(args[sIdx + 1]) : 100;

const products = loadProducts();
if (!product || !products[product]) {
  console.error(`Usage: npm run analyse -- <product> [--sample 100]\nKnown products: ${Object.keys(products).join(", ")}`);
  process.exit(1);
}
if (!hasKey()) {
  console.error(`${KEY_NAME} is not set. Copy .env.example to .env and add your key.`);
  process.exit(1);
}

const reviews = loadReviews(product);
if (reviews.length === 0) {
  console.error(`No reviews saved for ${product}. Run: npm run ingest -- ${product}`);
  process.exit(1);
}

// Segments come from the reviews themselves, so uploaded CSVs work too.
const segments = [...new Set(reviews.map((r) => r.segment))];
const out = { product, name: products[product].name, model: MODEL, run_at: new Date().toISOString(), segments: {} };
for (const segment of segments) {
  const appName = [...new Set(reviews.filter((r) => r.segment === segment).map((r) => r.app))].join(" + ");
  console.log(`Analysing ${product} / ${segment} (${appName})...`);
  const result = await analyseSegment(reviews, { product, segment, appName, sampleSize, audiences: productAudiences(product) });
  out.segments[segment] = result;
  const g = result.guardrail_log;
  console.log(
    `  ${result.sample_size} reviews, ${result.themes.length} themes shown` +
      (g ? `, quotes verbatim ${g.quotes_verbatim}/${g.quotes_total}, themes dropped ${g.themes_dropped.length}` : ` (${result.status.message})`),
  );
}
fs.mkdirSync(path.dirname(analysisPath(product)), { recursive: true });
fs.writeFileSync(analysisPath(product), JSON.stringify(out, null, 2));
console.log(`Saved ${analysisPath(product)}`);
