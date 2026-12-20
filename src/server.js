// A small local server: serves the dashboard and a JSON API.
// Usage: npm start   (then open http://localhost:8787)
// Built on Node's own http module so there is no framework to learn.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { ROOT, DATA_DIR, loadProducts, saveProducts, productAudiences, loadReviews, saveReviews, analysisPath, parseCsv, reviewsFromRows } from "./lib/reviews.js";
import { searchApps, ingestProduct } from "./lib/ingest.js";
import { companyConfig } from "./lib/companies.js";
import { analyseSegment, MODEL, hasKey, KEY_NAME } from "./lib/analyse.js";

const PORT = Number(process.env.PORT || 8787);
const PUBLIC = path.join(ROOT, "public");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png" };
const SLUG = /^[a-z0-9-]{1,40}$/; // product names double as file names, so keep them safe

function send(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

async function readBody(req, limit = 5_000_000) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw new Error("Upload too large (5 MB max).");
    chunks.push(c);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}

function listProducts() {
  const config = loadProducts();
  const onDisk = fs.existsSync(path.join(DATA_DIR, "reviews"))
    ? fs.readdirSync(path.join(DATA_DIR, "reviews")).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5))
    : [];
  const slugs = [...new Set([...Object.keys(config), ...onDisk])];
  return slugs.map((slug) => ({
    slug,
    name: config[slug]?.name ?? slug,
    review_count: loadReviews(slug).length,
    has_analysis: fs.existsSync(analysisPath(slug)),
  }));
}

// Pasted text with no CSV header: one review per blank-line-separated block.
function rowsFromUpload(text) {
  const firstLine = text.split(/\r?\n/, 1)[0].toLowerCase();
  if (/(^|,)\s*"?(text|review|content)"?\s*(,|$)/.test(firstLine)) return parseCsv(text);
  return text.split(/\n\s*\n/).map((t) => ({ text: t.trim() })).filter((r) => r.text);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const parts = url.pathname.split("/").filter(Boolean);
  try {
    if (parts[0] === "api") {
      if (req.method === "GET" && parts[1] === "products") {
        return send(res, 200, { products: listProducts(), model: MODEL, has_key: hasKey(), key_name: KEY_NAME });
      }
      if (req.method === "GET" && parts[1] === "app-search") {
        const q = (url.searchParams.get("q") || "").trim().slice(0, 80);
        if (!q) return send(res, 400, { error: "Type an app or company name." });
        return send(res, 200, { apps: await searchApps(q, { country: url.searchParams.get("country") || "gb" }) });
      }
      if (req.method === "POST" && parts[1] === "companies") {
        const body = await readBody(req, 100_000);
        if (!SLUG.test(body.slug || "")) return send(res, 400, { error: "The short name must be lowercase letters, numbers and dashes." });
        let cfg;
        try { cfg = companyConfig(body); } catch (err) { return send(res, 400, { error: err.message }); }
        const config = loadProducts();
        if (loadReviews(body.slug).length) return send(res, 409, { error: `"${body.slug}" already has reviews. Pick it from the Product list, or use another short name.` });
        config[body.slug] = cfg;
        saveProducts(config);
        const out = await ingestProduct(body.slug, cfg, { log: (line) => console.log(line) });
        return send(res, 200, { product: body.slug, ...out });
      }
      const product = parts[2];
      if (product && !SLUG.test(product)) return send(res, 400, { error: "Product names are lowercase letters, numbers and dashes." });

      if (req.method === "GET" && parts[1] === "reviews" && product) {
        return send(res, 200, { reviews: loadReviews(product) });
      }
      if (req.method === "GET" && parts[1] === "analysis" && product) {
        const p = analysisPath(product);
        if (!fs.existsSync(p)) return send(res, 404, { error: "No analysis yet." });
        return send(res, 200, JSON.parse(fs.readFileSync(p, "utf8")));
      }
      if (req.method === "POST" && parts[1] === "import") {
        const body = await readBody(req);
        if (!SLUG.test(body.product || "")) return send(res, 400, { error: "Give the product a short name: lowercase letters, numbers and dashes." });
        const rows = rowsFromUpload(String(body.text || ""));
        const source = String(body.source || "upload").slice(0, 60);
        const incoming = reviewsFromRows(rows, { product: body.product, source, segment: body.segment || "mixed" });
        if (incoming.length === 0) return send(res, 400, { error: "No reviews found. Paste a CSV with a 'text' column, or reviews separated by blank lines." });
        const merged = new Map(loadReviews(body.product).map((r) => [r.id, r]));
        for (const r of incoming) merged.set(r.id, r);
        const total = saveReviews(body.product, [...merged.values()]);
        return send(res, 200, { imported: incoming.length, total });
      }
      if (req.method === "POST" && parts[1] === "analyse" && product) {
        if (!hasKey()) return send(res, 400, { error: `No API key. Add ${KEY_NAME} to .env and restart the server.` });
        const body = await readBody(req);
        const sampleSize = Math.min(Math.max(Number(body.sample_size) || 100, 1), 300);
        const reviews = loadReviews(product);
        const segments = [...new Set(reviews.map((r) => r.segment))];
        const out = { product, name: loadProducts()[product]?.name ?? product, model: MODEL, run_at: new Date().toISOString(), segments: {} };
        for (const segment of segments) {
          const appName = [...new Set(reviews.filter((r) => r.segment === segment).map((r) => r.app))].join(" + ");
          out.segments[segment] = await analyseSegment(reviews, { product, segment, appName, sampleSize, audiences: productAudiences(product) });
        }
        fs.mkdirSync(path.dirname(analysisPath(product)), { recursive: true });
        fs.writeFileSync(analysisPath(product), JSON.stringify(out, null, 2));
        return send(res, 200, out);
      }
      return send(res, 404, { error: "Not found" });
    }

    // Static files
    const rel = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
    const file = path.resolve(PUBLIC, rel);
    if (!file.startsWith(PUBLIC) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404);
      return res.end("Not found");
    }
    res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  } catch (err) {
    console.error(err);
    send(res, 500, { error: err.message });
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`VoC copilot running at http://localhost:${PORT}`);
  console.log(hasKey() ? `Analyses use ${MODEL}.` : `No ${KEY_NAME} found: the dashboard works, but new analyses are disabled.`);
});
