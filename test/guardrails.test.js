// Tests for the guardrails. They use made-up review text on purpose: they test the
// checking code, not the model, so they run without an API key.
import test from "node:test";
import assert from "node:assert/strict";
import { applyGuardrails, isVerbatim, sampleSizeStatus, jaccard } from "../src/lib/guardrails.js";
import { detectLanguage, parseCsv, reviewsFromRows } from "../src/lib/reviews.js";
import { selectSample } from "../src/lib/analyse.js";

const r = (id, text, rating = 1, extra = {}) => ({ id, text, rating, title: "", segment: "organiser", lang: "en", date: "2026-12-01", ...extra });

test("exact quotes pass, paraphrases and invented quotes fail", () => {
  const rev = r("a", "The scanner app crashed at the door and 40 people waited outside.");
  assert.equal(isVerbatim("scanner app crashed at the door", rev), true);
  assert.equal(isVerbatim("The scanner crashed at the door", rev), false); // word dropped
  assert.equal(isVerbatim("the scanner app crashed at the door", rev), false); // case changed
  assert.equal(isVerbatim("support never replied to my emails", rev), false); // invented
});

test("curly quotes, extra spaces and wrapping quote marks are tolerated", () => {
  const rev = r("a", "I can’t  find   my tickets anywhere");
  assert.equal(isVerbatim('"I can\'t find my tickets"', rev), true);
});

test("very short quotes are not accepted as evidence", () => {
  assert.equal(isVerbatim("bad", r("a", "bad app")), false);
});

test("counts come from review IDs, not the model, and unknown IDs are dropped", () => {
  const idMap = new Map([
    ["R1", r("x1", "Refund never arrived after the event was cancelled")],
    ["R2", r("x2", "Still waiting on my refund three weeks later")],
    ["R3", r("x3", "Great app")],
  ]);
  const raw = {
    themes: [
      {
        name: "Refunds",
        description: "",
        audience: "attendee",
        review_ids: ["R1", "R2", "R2", "R99"],
        quotes: [{ review_id: "R1", text: "Refund never arrived after the event was cancelled" }],
        churn_signals: [],
        roadmap_item: { title: "", rationale: "", metric: "" },
      },
    ],
    sarcasm_flags: [],
    off_topic_ids: [],
  };
  const out = applyGuardrails(raw, idMap);
  assert.equal(out.themes[0].count, 2);
  assert.equal(out.themes[0].sample_size, 3);
  assert.equal(out.guardrail_log.unknown_review_ids, 1);
});

test("a theme whose only quote is hallucinated is dropped", () => {
  const idMap = new Map([
    ["R1", r("x1", "Check-in is slow")],
    ["R2", r("x2", "Check-in took ages")],
  ]);
  const raw = {
    themes: [
      {
        name: "Slow check-in",
        description: "",
        audience: "organiser",
        review_ids: ["R1", "R2"],
        quotes: [{ review_id: "R1", text: "the check-in queue was a disaster" }],
        churn_signals: [],
        roadmap_item: { title: "", rationale: "", metric: "" },
      },
    ],
    sarcasm_flags: [],
    off_topic_ids: [],
  };
  const out = applyGuardrails(raw, idMap);
  assert.equal(out.themes.length, 0);
  assert.equal(out.guardrail_log.themes_dropped[0].reason, "no verified quote");
  assert.equal(out.guardrail_log.quotes_dropped_not_verbatim.length, 1);
});

test("a real quote from a review outside the theme is not shown", () => {
  const idMap = new Map([
    ["R1", r("x1", "Fees are far too high for small events")],
    ["R2", r("x2", "The fees keep going up every year")],
    ["R3", r("x3", "Login keeps failing on my phone")],
  ]);
  const raw = {
    themes: [
      {
        name: "Fees",
        description: "",
        audience: "organiser",
        review_ids: ["R1", "R2"],
        quotes: [
          { review_id: "R3", text: "Login keeps failing on my phone" },
          { review_id: "R2", text: "The fees keep going up every year" },
        ],
        churn_signals: [],
        roadmap_item: { title: "", rationale: "", metric: "" },
      },
    ],
    sarcasm_flags: [],
    off_topic_ids: [],
  };
  const out = applyGuardrails(raw, idMap);
  assert.deepEqual(out.themes[0].quotes.map((q) => q.review_id), ["x2"]);
  assert.equal(out.guardrail_log.quotes_dropped_wrong_theme, 1);
});

test("single-review themes are dropped and overlapping themes are flagged", () => {
  const idMap = new Map(["R1", "R2", "R3"].map((k, i) => [k, r(`x${i}`, `Payment failed again at checkout number ${i}`)]));
  const theme = (name, ids) => ({
    name,
    description: "",
    audience: "attendee",
    review_ids: ids,
    quotes: [{ review_id: ids[0], text: "Payment failed again at checkout" }],
    churn_signals: [],
    roadmap_item: { title: "", rationale: "", metric: "" },
  });
  const out = applyGuardrails({ themes: [theme("A", ["R1", "R2", "R3"]), theme("B", ["R1", "R2"]), theme("C", ["R3"])], sarcasm_flags: [], off_topic_ids: [] }, idMap);
  assert.deepEqual(out.themes.map((t) => t.name), ["A", "B"]);
  assert.ok(out.themes[0].overlaps.length === 1 && out.themes[0].overlaps[0].jaccard >= 0.5);
});

test("high-rating reviews quoted as pain are marked for a sarcasm/mixed check", () => {
  const idMap = new Map([
    ["R1", r("x1", "Oh great, another update that logs me out every day", 5)],
    ["R2", r("x2", "Logs me out every single time I open it", 1)],
  ]);
  const raw = {
    themes: [
      {
        name: "Logged out",
        description: "",
        audience: "attendee",
        review_ids: ["R1", "R2"],
        quotes: [{ review_id: "R1", text: "another update that logs me out every day" }],
        churn_signals: [],
        roadmap_item: { title: "", rationale: "", metric: "" },
      },
    ],
    sarcasm_flags: [{ review_id: "R1", reason: "5 stars but complaint" }],
    off_topic_ids: [],
  };
  const out = applyGuardrails(raw, idMap);
  assert.equal(out.themes[0].quotes[0].high_rating, true);
  assert.equal(out.themes[0].high_rating_count, 1);
  assert.equal(out.sarcasm_flags[0].review_id, "x1");
});

test("too few reviews blocks or warns", () => {
  assert.equal(sampleSizeStatus(5).ok, false);
  assert.equal(sampleSizeStatus(20).level, "warning");
  assert.equal(sampleSizeStatus(50).level, "ok");
});

test("segments are analysed separately and non-English reviews are counted, not silently dropped", () => {
  const reviews = [
    r("o1", "Scanner broke", 1, { segment: "organiser" }),
    r("a1", "Ticket missing", 1, { segment: "attendee" }),
    r("o2", "Muy fácil", 5, { segment: "organiser", lang: "non-en" }),
  ];
  const { sample, exclusions } = selectSample(reviews, { segment: "organiser", sampleSize: 100 });
  assert.deepEqual(sample.map((x) => x.id), ["o1"]);
  assert.equal(exclusions.non_english, 1);
});

test("language check", () => {
  assert.equal(detectLanguage("Muy fácil"), "non-en");
  assert.equal(detectLanguage("Continues charging membership even after cancellation."), "en");
  assert.equal(detectLanguage("𝓖𝓻𝓮𝓪𝓽 𝓮𝓿𝓮𝓷𝓽 𝓯𝓲𝓷𝓭𝓮𝓻!"), "en");
  assert.equal(detectLanguage("イベントが見つからない"), "non-en");
});

test("CSV parsing handles quotes, commas and newlines", () => {
  const rows = parseCsv('id,rating,text\n1,2,"Too many fees, honestly"\n2,1,"Line one\nline ""two"""\n');
  assert.equal(rows.length, 2);
  assert.equal(rows[1].text, 'Line one\nline "two"');
  const reviews = reviewsFromRows(rows, { product: "test", source: "csv" });
  assert.equal(reviews[0].id, "csv:1");
  assert.equal(reviews[0].rating, 2);
});

test("jaccard", () => {
  assert.equal(jaccard(["a", "b"], ["b", "c"]), 1 / 3);
});
