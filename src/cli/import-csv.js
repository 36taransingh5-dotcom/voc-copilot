// Fallback ingest: load reviews from a CSV you exported or copied by hand.
// Usage: npm run import -- <product> <file.csv> [--segment attendee|organiser|mixed] [--source "Google Play (manual export)"]
// Columns: text (required), and optionally id, date, rating, segment, source, link, title.
import fs from "node:fs";
import { parseCsv, reviewsFromRows, loadReviews, saveReviews } from "../lib/reviews.js";

const args = process.argv.slice(2);
const flag = (name, dflt) => (args.includes(name) ? args[args.indexOf(name) + 1] : dflt);
const [product, file] = args.filter((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--"));
if (!product || !file) {
  console.error('Usage: npm run import -- <product> <file.csv> [--segment organiser] [--source "csv"]');
  process.exit(1);
}
const rows = parseCsv(fs.readFileSync(file, "utf8"));
const incoming = reviewsFromRows(rows, { product, source: flag("--source", "csv"), segment: flag("--segment", "mixed") });
const merged = new Map(loadReviews(product).map((r) => [r.id, r]));
for (const r of incoming) merged.set(r.id, r);
const total = saveReviews(product, [...merged.values()]);
console.log(`${incoming.length} reviews imported into ${product} (${total} total).`);
