// Guardrails: plain code that checks the model's output against the source reviews.
// None of these call the model. The rule is "the model proposes, code verifies":
// - every quote must be an exact substring of the review it cites
// - counts are computed by code from the review IDs, never taken from the model
// - a theme with no verified quote is dropped, not shown
// - organiser and attendee reviews are analysed in separate runs
// See docs/failure-modes.md for the reasoning behind each check.

export const MIN_REVIEWS_HARD = 10; // below this we refuse to produce themes
export const MIN_REVIEWS_SOFT = 30; // below this we show themes with a warning
export const MIN_THEME_REVIEWS = 2; // one review is an anecdote, not a theme
export const MAX_QUOTES = 3;
export const OVERLAP_WARN = 0.5; // Jaccard overlap between two themes' review sets

// Normalise only what does not change meaning: Unicode form, curly vs straight
// quotes and dashes, and runs of whitespace. Case and wording must match exactly.
export function normaliseForMatch(s) {
  return (s || "")
    .normalize("NFKC")
    .replace(/[\u2018\u2019\u201B\u2032]/g, "'")
    .replace(/[\u201C\u201D\u201F\u2033]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\u2026/g, "...")
    .replace(/\s+/g, " ")
    .trim();
}

export function reviewText(review) {
  return review.title ? `${review.title}\n${review.text}` : review.text;
}

// Strip surrounding quote marks or ellipses a model sometimes adds around a quote.
function trimQuote(q) {
  return normaliseForMatch(q).replace(/^["'\s.]+|["'\s.]+$/g, "");
}

export function isVerbatim(quote, review) {
  const q = trimQuote(quote);
  if (q.length < 8) return false; // too short to count as evidence
  return normaliseForMatch(reviewText(review)).includes(q);
}

export function jaccard(a, b) {
  const A = new Set(a);
  const B = new Set(b);
  const inter = [...A].filter((x) => B.has(x)).length;
  const union = new Set([...A, ...B]).size;
  return union === 0 ? 0 : inter / union;
}

export function sampleSizeStatus(n) {
  if (n < MIN_REVIEWS_HARD) return { ok: false, level: "blocked", message: `Only ${n} usable reviews. At least ${MIN_REVIEWS_HARD} are needed before themes are shown.` };
  if (n < MIN_REVIEWS_SOFT) return { ok: true, level: "warning", message: `Only ${n} usable reviews. Treat counts as anecdotes, not proportions.` };
  return { ok: true, level: "ok", message: "" };
}

// Apply every check to the model's raw output.
// raw: { themes: [...], sarcasm_flags: [...], off_topic_ids: [...] } with local IDs (R1, R2, ...)
// idMap: Map(localId -> review)
export function applyGuardrails(raw, idMap) {
  const log = {
    unknown_review_ids: 0,
    quotes_total: 0,
    quotes_verbatim: 0,
    quotes_dropped_not_verbatim: [],
    quotes_dropped_wrong_theme: 0,
    churn_total: 0,
    churn_verbatim: 0,
    themes_proposed: raw.themes.length,
    themes_dropped: [],
  };

  const n = idMap.size;
  const themes = [];
  for (const t of raw.themes) {
    const ids = [...new Set(t.review_ids)].filter((id) => {
      if (idMap.has(id)) return true;
      log.unknown_review_ids++;
      return false;
    });
    const idSet = new Set(ids);

    const quotes = [];
    for (const q of t.quotes) {
      log.quotes_total++;
      const review = idMap.get(q.review_id);
      if (!review || !isVerbatim(q.text, review)) {
        log.quotes_dropped_not_verbatim.push({ theme: t.name, review_id: q.review_id, text: q.text });
        continue;
      }
      log.quotes_verbatim++;
      if (!idSet.has(q.review_id)) {
        // The quote is real but its review was not counted in the theme: don't show it,
        // because the count and the evidence would disagree.
        log.quotes_dropped_wrong_theme++;
        continue;
      }
      if (quotes.length < MAX_QUOTES && !quotes.some((x) => x.review_id === q.review_id)) {
        quotes.push({ review_id: review.id, text: trimQuote(q.text), rating: review.rating, high_rating: review.rating >= 4 });
      }
    }

    const churn = [];
    for (const c of t.churn_signals) {
      log.churn_total++;
      const review = idMap.get(c.review_id);
      if (review && isVerbatim(c.text, review) && idSet.has(c.review_id)) {
        log.churn_verbatim++;
        if (!churn.some((x) => x.review_id === review.id)) churn.push({ review_id: review.id, text: trimQuote(c.text) });
      }
    }

    if (ids.length < MIN_THEME_REVIEWS) {
      log.themes_dropped.push({ name: t.name, reason: `fewer than ${MIN_THEME_REVIEWS} valid reviews` });
      continue;
    }
    if (quotes.length === 0) {
      log.themes_dropped.push({ name: t.name, reason: "no verified quote" });
      continue;
    }

    const reviews = ids.map((id) => idMap.get(id));
    const ratings = reviews.map((r) => r.rating).filter((r) => typeof r === "number");
    themes.push({
      name: t.name,
      description: t.description,
      count: ids.length, // computed here, never taken from the model
      sample_size: n,
      share: ids.length / n,
      review_ids: reviews.map((r) => r.id),
      avg_rating: ratings.length ? ratings.reduce((a, b) => a + b, 0) / ratings.length : null,
      high_rating_count: reviews.filter((r) => r.rating >= 4).length,
      quotes,
      churn_signals: churn,
      churn_count: churn.length,
      roadmap_item: t.roadmap_item,
      overlaps: [],
    });
  }

  // Flag pairs of themes that mostly cover the same reviews.
  for (let i = 0; i < themes.length; i++) {
    for (let j = i + 1; j < themes.length; j++) {
      const o = jaccard(themes[i].review_ids, themes[j].review_ids);
      if (o >= OVERLAP_WARN) {
        themes[i].overlaps.push({ with: themes[j].name, jaccard: o });
        themes[j].overlaps.push({ with: themes[i].name, jaccard: o });
      }
    }
  }

  themes.sort((a, b) => b.count - a.count);

  const sarcasm = (raw.sarcasm_flags || [])
    .filter((f) => idMap.has(f.review_id))
    .map((f) => ({ review_id: idMap.get(f.review_id).id, reason: f.reason }));
  const offTopic = (raw.off_topic_ids || []).filter((id) => idMap.has(id)).map((id) => idMap.get(id).id);

  return { themes, sarcasm_flags: sarcasm, off_topic_ids: offTopic, guardrail_log: log };
}
