// Score the copilot against hand labels.
// Usage: npm run eval -- [--runs 3] [--no-ablation] [--rescore]
//   --rescore  re-score saved runs in evals/results/ without calling the API
//
// Experiments:
//   A. Main eval: the 50 labelled Eventbrite Organiser reviews, analysed N times.
//   B. Mixing ablation: 25 organiser + 25 attendee reviews pooled into one run, to
//      see what happens if we DON'T separate the audiences.
// Output: evals/results/<prompt version>/ (raw runs, summary.json, eval-sheet.csv) and
//         evals/eval-sheet.csv (all prompt versions combined, one row per theme a user would see).
// Pick the prompt version with VOC_PROMPT=v1|v2.
import fs from "node:fs";
import path from "node:path";
import { ROOT, loadReviews, csvEscape } from "../src/lib/reviews.js";
import { analyseSegment, MODEL, hasKey, KEY_NAME, PROMPT_VERSION } from "../src/lib/analyse.js";
import { jaccard } from "../src/lib/guardrails.js";

const args = process.argv.slice(2);
const RUNS = args.includes("--runs") ? Number(args[args.indexOf("--runs") + 1]) : 3;
const RESCORE = args.includes("--rescore");
const ABLATION = !args.includes("--no-ablation");
const MATCH_THRESHOLD = 0.3; // a model theme "matches" a labelled theme if their review sets overlap this much (Jaccard)

const EVAL_DIR = path.join(ROOT, "evals");
const RESULTS = path.join(EVAL_DIR, "results", PROMPT_VERSION);
fs.mkdirSync(RESULTS, { recursive: true });
const labels = JSON.parse(fs.readFileSync(path.join(EVAL_DIR, "labels.json"), "utf8"));
const evalReviews = JSON.parse(fs.readFileSync(path.join(EVAL_DIR, "eval-reviews.json"), "utf8")).reviews;

if (!RESCORE && !hasKey()) {
  console.error(`${KEY_NAME} is not set. Add it to .env, or use --rescore to score saved runs.`);
  process.exit(1);
}

const gtThemes = Object.entries(labels.themes).map(([id, ids]) => ({ id, name: labels.codebook[id].name, ids }));
const churnStrict = new Set(labels.churn_strict);
const churnLenient = new Set([...labels.churn_strict, ...labels.churn_lenient_extra]);
const mismatch = new Set(labels.rating_text_mismatch);
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const pct = (x) => (x == null ? "n/a" : `${Math.round(x * 100)}%`);

async function getRun(name, reviews, opts) {
  const file = path.join(RESULTS, `${name}.json`);
  if (RESCORE) {
    if (!fs.existsSync(file)) return null;
    return JSON.parse(fs.readFileSync(file, "utf8"));
  }
  console.log(`Running ${name}...`);
  const result = await analyseSegment(reviews, opts);
  fs.writeFileSync(file, JSON.stringify(result, null, 2));
  return result;
}

// Raw, un-normalised containment: stricter than the guardrail, reported for transparency.
const byId = new Map(evalReviews.map((r) => [r.id, r]));
function strictVerbatim(quote, reviewId) {
  const r = byId.get(reviewId);
  return Boolean(r) && `${r.title}\n${r.text}`.includes(quote);
}

function scoreRun(run, runName) {
  const rows = [];
  const raw = run.raw;
  const localToReal = run.local_ids;
  // What the model proposed, before guardrails
  const rawQuotes = raw.themes.flatMap((t) => t.quotes.map((q) => ({ ...q, real: localToReal[q.review_id] })));

  const matchedGt = new Map(); // gt id -> model theme names
  for (const t of run.themes) {
    let best = { gt: null, j: 0 };
    for (const g of gtThemes) {
      const j = jaccard(t.review_ids, g.ids);
      if (j > best.j) best = { gt: g, j };
    }
    const matched = best.j >= MATCH_THRESHOLD ? best.gt : null;
    if (matched) matchedGt.set(matched.id, [...(matchedGt.get(matched.id) || []), t.name]);
    const gtSet = new Set(matched?.ids ?? []);
    const tp = t.review_ids.filter((id) => gtSet.has(id)).length;
    const others = run.themes.filter((o) => o !== t);
    const maxOverlap = others.length ? Math.max(...others.map((o) => jaccard(t.review_ids, o.review_ids))) : 0;
    const quotesInGt = t.quotes.filter((q) => gtSet.has(q.review_id)).length;
    const quotesStrict = t.quotes.filter((q) => strictVerbatim(q.text, q.review_id)).length;
    const churnIds = t.churn_signals.map((c) => c.review_id);
    rows.push({
      prompt_version: run.prompt_version,
      experiment: "A_main",
      run: runName,
      segment: run.segment,
      theme: t.name,
      model_count: t.count,
      sample_size: t.sample_size,
      matched_label: matched ? `${matched.id} ${matched.name}` : "none",
      label_count: matched ? matched.ids.length : "",
      count_error: matched ? t.count - matched.ids.length : "",
      jaccard_with_label: best.j.toFixed(2),
      precision: matched ? (tp / t.count).toFixed(2) : "",
      recall: matched ? (tp / matched.ids.length).toFixed(2) : "",
      quotes_shown: t.quotes.length,
      quotes_verbatim_after_normalising: t.quotes.length, // guaranteed by the guardrail
      quotes_verbatim_strict: quotesStrict,
      quotes_from_labelled_reviews: matched ? quotesInGt : "",
      max_overlap_other_theme: maxOverlap.toFixed(2),
      churn_signals: churnIds.length,
      churn_in_lenient_labels: churnIds.filter((id) => churnLenient.has(id)).length,
      rubric_has_count: "yes",
      rubric_two_plus_quotes: t.quotes.length >= 2 ? "yes" : "no",
      rubric_metric_present: t.roadmap_item?.metric?.trim() ? "yes" : "no",
      rubric_count_within_2: matched ? (Math.abs(t.count - matched.ids.length) <= 2 ? "yes" : "no") : "n/a",
      audience_label: t.audience,
      segment_purity: "",
    });
  }

  // Run-level metrics
  const allChurn = new Set(run.themes.flatMap((t) => t.churn_signals.map((c) => c.review_id)));
  const sarcasmIds = new Set(run.sarcasm_flags.map((f) => f.review_id));
  const bigGt = gtThemes.filter((g) => g.ids.length >= 3);
  const matchedRows = rows.filter((r) => r.matched_label !== "none");
  const g = run.guardrail_log;
  const summary = {
    run: runName,
    themes_proposed: g.themes_proposed,
    themes_shown: run.themes.length,
    themes_dropped: g.themes_dropped,
    themes_matched_to_label: matchedRows.length,
    labelled_themes_3plus_covered: `${bigGt.filter((x) => matchedGt.has(x.id)).length}/${bigGt.length}`,
    labelled_themes_covered_ids: [...matchedGt.keys()],
    duplicate_themes: [...matchedGt.entries()].filter(([, v]) => v.length > 1).map(([k, v]) => ({ label: k, themes: v })),
    mean_abs_count_error: mean(matchedRows.map((r) => Math.abs(r.count_error))),
    counts_within_2: matchedRows.length ? matchedRows.filter((r) => Math.abs(r.count_error) <= 2).length / matchedRows.length : null,
    mean_precision: mean(matchedRows.map((r) => Number(r.precision))),
    mean_recall: mean(matchedRows.map((r) => Number(r.recall))),
    raw_quotes_proposed: rawQuotes.length,
    raw_quotes_verbatim_after_normalising: g.quotes_verbatim,
    raw_quotes_verbatim_strict: rawQuotes.filter((q) => q.real && strictVerbatim(q.text, q.real)).length,
    raw_quotes_dropped: g.quotes_dropped_not_verbatim,
    real_quotes_hidden_wrong_theme: g.quotes_dropped_wrong_theme,
    shown_quotes: rows.reduce((a, r) => a + r.quotes_shown, 0),
    shown_quotes_from_labelled_reviews: matchedRows.reduce((a, r) => a + r.quotes_from_labelled_reviews, 0),
    shown_quotes_in_matched_themes: matchedRows.reduce((a, r) => a + r.quotes_shown, 0),
    theme_pairs_overlap_over_0_3: (() => {
      let n = 0;
      for (let i = 0; i < run.themes.length; i++) for (let j = i + 1; j < run.themes.length; j++) if (jaccard(run.themes[i].review_ids, run.themes[j].review_ids) > 0.3) n++;
      return n;
    })(),
    churn_flagged: allChurn.size,
    churn_precision_vs_lenient: allChurn.size ? [...allChurn].filter((id) => churnLenient.has(id)).length / allChurn.size : null,
    churn_recall_vs_strict: [...churnStrict].filter((id) => allChurn.has(id)).length / churnStrict.size,
    sarcasm_flagged: sarcasmIds.size,
    sarcasm_flags_matching_labels: [...sarcasmIds].filter((id) => mismatch.has(id)).length,
    labelled_mismatches_caught: `${[...mismatch].filter((id) => sarcasmIds.has(id)).length}/${mismatch.size}`,
    input_tokens: run.usage?.input_tokens,
    output_tokens: run.usage?.output_tokens,
    seconds: run.seconds,
  };
  return { rows, summary };
}

// ---------- Experiment A ----------
const allRows = [];
const runSummaries = [];
for (let i = 1; i <= RUNS; i++) {
  const run = await getRun(`A-run${i}`, evalReviews, { product: "eventbrite", segment: "organiser", appName: "Eventbrite Organiser", sampleSize: 50 });
  if (!run) continue;
  const { rows, summary } = scoreRun(run, `A-run${i}`);
  allRows.push(...rows);
  runSummaries.push(summary);
}

// Stability: how often each labelled theme was found across runs
const stability = gtThemes.map((g) => ({
  label: `${g.id} ${g.name}`,
  label_count: g.ids.length,
  found_in_runs: runSummaries.filter((s) => s.labelled_themes_covered_ids.includes(g.id)).length,
  model_counts: allRows.filter((r) => r.matched_label.startsWith(`${g.id} `)).map((r) => r.model_count),
}));

// ---------- Experiment B: mixing ablation ----------
let ablation = null;
if (ABLATION) {
  const eb = loadReviews("eventbrite");
  const newest = (seg) => eb.filter((r) => r.segment === seg && r.lang === "en").sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 25);
  const pooled = [...newest("organiser"), ...newest("attendee")];
  const segOf = new Map(pooled.map((r) => [r.id, r.segment]));
  const asMixed = pooled.map((r) => ({ ...r, segment: "mixed" }));
  const run = await getRun("B-mixed", asMixed, { product: "eventbrite", segment: "mixed", appName: "Eventbrite + Eventbrite Organiser (pooled on purpose)", sampleSize: 50 });
  if (run) {
    const themes = run.themes.map((t) => {
      const org = t.review_ids.filter((id) => segOf.get(id) === "organiser").length;
      const att = t.count - org;
      const purity = Math.max(org, att) / t.count;
      const truth = org === t.count ? "organiser" : att === t.count ? "attendee" : "both";
      allRows.push({
        prompt_version: run.prompt_version, experiment: "B_mixing_ablation", run: "B-mixed", segment: "pooled", theme: t.name, model_count: t.count, sample_size: t.sample_size,
        matched_label: "", label_count: "", count_error: "", jaccard_with_label: "", precision: "", recall: "",
        quotes_shown: t.quotes.length, quotes_verbatim_after_normalising: t.quotes.length, quotes_verbatim_strict: "", quotes_from_labelled_reviews: "",
        max_overlap_other_theme: "", churn_signals: t.churn_signals.length, churn_in_lenient_labels: "",
        rubric_has_count: "yes", rubric_two_plus_quotes: t.quotes.length >= 2 ? "yes" : "no", rubric_metric_present: t.roadmap_item?.metric?.trim() ? "yes" : "no", rubric_count_within_2: "n/a",
        audience_label: `${t.audience} (actual: ${org} organiser, ${att} attendee)`, segment_purity: purity.toFixed(2),
      });
      return { name: t.name, count: t.count, organiser: org, attendee: att, purity, model_audience: t.audience, actual: truth };
    });
    ablation = {
      pooled_reviews: pooled.length,
      themes: themes,
      mixed_themes: themes.filter((t) => t.purity < 1).length,
      mean_purity: mean(themes.map((t) => t.purity)),
      audience_label_correct: themes.filter((t) => t.model_audience === t.actual).length,
    };
  }
}

// ---------- Write outputs ----------
const cols = Object.keys(allRows[0] ?? {});
const sheet = (rows) => [cols.join(","), ...rows.map((r) => cols.map((c) => csvEscape(r[c])).join(","))].join("\n") + "\n";
fs.writeFileSync(path.join(RESULTS, "eval-sheet.csv"), sheet(allRows));
// Combine every prompt version's sheet into evals/eval-sheet.csv
const versions = fs.readdirSync(path.join(EVAL_DIR, "results")).filter((v) => fs.existsSync(path.join(EVAL_DIR, "results", v, "eval-sheet.csv"))).sort();
const combined = versions.flatMap((v, i) => {
  const lines = fs.readFileSync(path.join(EVAL_DIR, "results", v, "eval-sheet.csv"), "utf8").trimEnd().split("\n");
  return i === 0 ? lines : lines.slice(1);
});
fs.writeFileSync(path.join(EVAL_DIR, "eval-sheet.csv"), combined.join("\n") + "\n");

const agg = (k) => mean(runSummaries.map((s) => s[k]).filter((x) => x != null));
const summary = {
  model: MODEL,
  prompt_version: PROMPT_VERSION,
  scored_at: new Date().toISOString(),
  match_threshold_jaccard: MATCH_THRESHOLD,
  runs: runSummaries.length,
  headline: {
    raw_quote_verbatim_rate: runSummaries.reduce((a, s) => a + s.raw_quotes_verbatim_after_normalising, 0) / runSummaries.reduce((a, s) => a + s.raw_quotes_proposed, 0),
    raw_quote_verbatim_rate_strict: runSummaries.reduce((a, s) => a + s.raw_quotes_verbatim_strict, 0) / runSummaries.reduce((a, s) => a + s.raw_quotes_proposed, 0),
    shown_quote_verbatim_rate: 1,
    shown_quotes_from_labelled_reviews: runSummaries.reduce((a, s) => a + s.shown_quotes_from_labelled_reviews, 0) / runSummaries.reduce((a, s) => a + s.shown_quotes_in_matched_themes, 0),
    themes_shown_per_run: agg("themes_shown"),
    themes_matched_share: runSummaries.reduce((a, s) => a + s.themes_matched_to_label, 0) / runSummaries.reduce((a, s) => a + s.themes_shown, 0),
    mean_abs_count_error: agg("mean_abs_count_error"),
    counts_within_2: agg("counts_within_2"),
    mean_precision: agg("mean_precision"),
    mean_recall: agg("mean_recall"),
    overlapping_theme_pairs_per_run: agg("theme_pairs_overlap_over_0_3"),
    churn_precision_vs_lenient: agg("churn_precision_vs_lenient"),
    churn_recall_vs_strict: agg("churn_recall_vs_strict"),
  },
  per_run: runSummaries,
  stability,
  mixing_ablation: ablation,
};
fs.writeFileSync(path.join(RESULTS, "summary.json"), JSON.stringify(summary, null, 2));

const h = summary.headline;
console.log(`\nScored ${summary.runs} runs of ${MODEL}`);
console.log(`Raw quotes verbatim (before guardrail): ${pct(h.raw_quote_verbatim_rate)} (strict, no normalising: ${pct(h.raw_quote_verbatim_rate_strict)})`);
console.log(`Themes shown per run: ${h.themes_shown_per_run?.toFixed(1)}, matched to a label: ${pct(h.themes_matched_share)}`);
console.log(`Count error (mean abs): ${h.mean_abs_count_error?.toFixed(2)}, within ±2: ${pct(h.counts_within_2)}`);
console.log(`Assignment precision ${pct(h.mean_precision)}, recall ${pct(h.mean_recall)}`);
console.log(`Shown quotes from labelled reviews: ${pct(h.shown_quotes_from_labelled_reviews)}`);
console.log(`Overlapping theme pairs per run: ${h.overlapping_theme_pairs_per_run}`);
console.log(`Churn precision (lenient) ${pct(h.churn_precision_vs_lenient)}, recall (strict) ${pct(h.churn_recall_vs_strict)}`);
for (const s of stability) console.log(`  ${s.label} [${s.label_count}]: found ${s.found_in_runs}/${summary.runs}, counts ${JSON.stringify(s.model_counts)}`);
if (ablation) console.log(`Mixing ablation: ${ablation.mixed_themes}/${ablation.themes.length} themes mix audiences, mean purity ${pct(ablation.mean_purity)}, audience label right ${ablation.audience_label_correct}/${ablation.themes.length}`);
