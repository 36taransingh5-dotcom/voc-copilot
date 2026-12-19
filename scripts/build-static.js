// Builds a read-only copy of the dashboard for static hosting (Cloudflare Workers static assets).
// The page reads the saved reviews and analyses as plain JSON files instead of calling the local
// server, and hides "Run analysis" and "Import": there is no model key on the hosted copy.
// Usage: npm run build:static   (output in dist/)
import fs from "node:fs";
import path from "node:path";
import { ROOT, DATA_DIR, loadProducts, loadReviews, analysisPath } from "../src/lib/reviews.js";

const DIST = path.join(ROOT, "dist");
fs.rmSync(DIST, { recursive: true, force: true });
fs.cpSync(path.join(ROOT, "public"), DIST, { recursive: true });

// Tell the page it is the static copy.
const indexPath = path.join(DIST, "index.html");
const html = fs.readFileSync(indexPath, "utf8");
const marker = '<script type="module" src="app.js"></script>';
if (!html.includes(marker)) throw new Error("index.html no longer loads app.js the expected way");
fs.writeFileSync(indexPath, html.replace(marker, `<script>window.VOC_STATIC = true;</script>\n  ${marker}`));

const config = loadProducts();
const onDisk = fs.readdirSync(path.join(DATA_DIR, "reviews")).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5));
const slugs = [...new Set([...Object.keys(config), ...onDisk])];
const write = (rel, data) => {
  const p = path.join(DIST, "api", rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(data));
};

const products = [];
const models = new Set();
for (const slug of slugs) {
  const reviews = loadReviews(slug);
  if (!reviews.length) continue;
  write(`reviews/${slug}.json`, { reviews });
  const hasAnalysis = fs.existsSync(analysisPath(slug));
  if (hasAnalysis) {
    const analysis = JSON.parse(fs.readFileSync(analysisPath(slug), "utf8"));
    if (analysis.model) models.add(analysis.model);
    write(`analysis/${slug}.json`, analysis);
  }
  products.push({ slug, name: config[slug]?.name ?? slug, review_count: reviews.length, has_analysis: hasAnalysis });
}
write("products.json", { products, model: [...models].join(", "), has_key: false, key_name: null, static: true });

const files = [];
(function walk(dir) {
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f);
    fs.statSync(p).isDirectory() ? walk(p) : files.push([path.relative(DIST, p), fs.statSync(p).size]);
  }
})(DIST);
const kb = (n) => `${(n / 1024).toFixed(0)} KB`;
console.log(`Built dist/ with ${files.length} files, ${kb(files.reduce((a, [, s]) => a + s, 0))} in total:`);
for (const [f, s] of files) console.log(`  ${f}  ${kb(s)}`);
