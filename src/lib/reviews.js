// Shared helpers for loading, saving and normalising reviews.
// Every review, whatever its source, ends up in this one shape:
// { id, product, app, segment, source, country, date, rating, title, text, version, link, lang }
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const DATA_DIR = path.join(ROOT, "data");

export function loadProducts() {
  return JSON.parse(fs.readFileSync(path.join(ROOT, "config/products.json"), "utf8"));
}

// The audiences a product's problems are tagged with. Products without a list get none.
export function productAudiences(product) {
  return loadProducts()[product]?.audiences ?? [];
}

export function saveProducts(config) {
  fs.writeFileSync(path.join(ROOT, "config/products.json"), JSON.stringify(config, null, 2) + "\n");
}

export function reviewsPath(product) {
  return path.join(DATA_DIR, "reviews", `${product}.json`);
}

export function analysisPath(product) {
  return path.join(DATA_DIR, "analyses", `${product}.json`);
}

export function loadReviews(product) {
  const p = reviewsPath(product);
  if (!fs.existsSync(p)) return [];
  return JSON.parse(fs.readFileSync(p, "utf8")).reviews;
}

export function saveReviews(product, reviews, meta = {}) {
  fs.mkdirSync(path.dirname(reviewsPath(product)), { recursive: true });
  const sorted = [...reviews].sort((a, b) => (a.date < b.date ? 1 : -1));
  fs.writeFileSync(
    reviewsPath(product),
    JSON.stringify({ product, saved_at: new Date().toISOString(), ...meta, count: sorted.length, reviews: sorted }, null, 2),
  );
  return sorted.length;
}

// A deliberately simple language check. It is not a real language detector:
// it flags text that is mostly non-Latin script, or Latin text with almost no
// common English words. Flagged reviews are left out of analysis and counted,
// so nothing is silently dropped. See docs/failure-modes.md.
const EN_WORDS = new Set(
  "the a an and or but is are was were be been it this that to of in on for with my i you we they not no can can't cant app have has had do does did so very just get got use when if at as from your".split(" "),
);

// Common function words in the other languages that turned up in the feeds.
const OTHER_WORDS = new Set(
  "el la los las de del que y muy es por para con una un pero no se lo su gracias le les et est pas je une des mais pour avec der die das und ist nicht ich ein eine mit sehr o os uma muito não com para".split(" "),
);

export function detectLanguage(text) {
  // NFKC turns styled Unicode letters (e.g. 𝓖𝓻𝓮𝓪𝓽) back into plain ones.
  const t = (text || "").normalize("NFKC").trim();
  if (!t) return "empty";
  const letters = t.match(/\p{L}/gu) || [];
  const latin = t.match(/[A-Za-z]/g) || [];
  if (letters.length > 0 && latin.length / letters.length < 0.7) return "non-en";
  const words = t.toLowerCase().match(/[\p{L}']+/gu) || [];
  const en = words.filter((w) => EN_WORDS.has(w)).length;
  const other = words.filter((w) => OTHER_WORDS.has(w) && !EN_WORDS.has(w)).length;
  if (other > en && other >= 1) return "non-en"; // e.g. "Muy fácil"
  if (words.length >= 12 && en / words.length < 0.05) return "non-en";
  return "en";
}

// Minimal RFC 4180 CSV parser (quoted fields, escaped quotes, newlines inside quotes).
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') inQuotes = false;
      else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((f) => f !== "")) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f !== "")) rows.push(row);
  if (rows.length === 0) return [];
  const header = rows[0].map((h) => h.trim().toLowerCase());
  return rows.slice(1).map((r) => Object.fromEntries(header.map((h, i) => [h, (r[i] ?? "").trim()])));
}

export function csvEscape(v) {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// Turn CSV rows or pasted lines into reviews. Required: text. Optional: id, date,
// rating, segment, source, link, title. Rows without an id get a stable one.
export function reviewsFromRows(rows, { product, source = "upload", segment = "mixed" }) {
  return rows
    .filter((r) => (r.text || r.review || r.content || "").trim())
    .map((r, i) => {
      const text = (r.text || r.review || r.content).trim();
      const id = r.id ? `${source}:${r.id}` : `${source}:${i + 1}`;
      return {
        id,
        product,
        app: r.app || product,
        segment: ["attendee", "organiser", "mixed"].includes(r.segment) ? r.segment : segment,
        source: r.source || source,
        country: r.country || "",
        date: r.date || "",
        rating: r.rating ? Number(r.rating) : null,
        title: r.title || "",
        text,
        version: r.version || "",
        link: r.link || "",
        lang: detectLanguage(text),
      };
    });
}
