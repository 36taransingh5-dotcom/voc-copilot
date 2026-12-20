// Dashboard logic. Plain JavaScript, no framework.
// All review text is untrusted, so everything goes through esc() before rendering.
// Layout: a ranked list of problems, and one problem's detail beside it. Reviews appear only when asked for.
const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const stars = (n) => (n ? "★".repeat(n) + "☆".repeat(5 - n) : "no rating");
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const SEGMENT_LABEL = { attendee: "Attendee app", organiser: "Organiser app", mixed: "Single app (mixed audience)" };
// Companies added from the App Store search can name their own audiences ("driver" → "Driver app").
const segmentLabel = (s) => SEGMENT_LABEL[s] ?? `${s.charAt(0).toUpperCase()}${s.slice(1)} app`;
// A problem raised by fewer reviews than this is listed as a weak signal, apart from the ranking.
const MIN_REVIEWS = 3;
const isWeak = (t) => t.count < MIN_REVIEWS;
const leaving = (n) => `${n} ${n === 1 ? "says" : "say"} they're leaving`;

const state = {
  products: [], hasKey: false, product: null, reviews: [], analysis: null, segment: null,
  view: "problems", // "problems" | "reviews"
  theme: 0, // selected problem
  detail: "theme", // "theme" | "reviews" (the selected problem's reviews)
  highlight: null, // review id to highlight in the detail's review list
  howOpen: false,
};

// The hosted copy (built by scripts/build-static.js) has no server: it reads saved JSON files instead.
const STATIC = Boolean(window.VOC_STATIC);

async function api(path, opts) {
  const res = await fetch(STATIC ? `${path}.json` : path, opts);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || res.statusText);
  return body;
}

async function loadProducts(select) {
  const data = await api("/api/products");
  state.products = data.products;
  state.hasKey = data.has_key;
  const sel = $("#product");
  sel.innerHTML = state.products
    .filter((p) => p.review_count > 0)
    .map((p) => `<option value="${esc(p.slug)}">${esc(p.name)} (${p.review_count} reviews${p.has_analysis ? "" : ", not analysed"})</option>`)
    .join("");
  // The URL hash beats whatever the browser remembers (it can restore the product picked on a past visit).
  const wanted = select ? { product: select, segment: null } : readHash();
  if (wanted.product) sel.value = wanted.product;
  const btn = $("#analyseBtn");
  if (STATIC) {
    // Read-only: no model key here, so no new analyses or imports.
    btn.hidden = true;
    $("#importBtn").hidden = true;
    $("#addCompanyBtn").hidden = true;
    $("#staticNote").hidden = false;
  }
  btn.disabled = !state.hasKey;
  btn.title = state.hasKey ? `Runs ${data.model} on the newest reviews in each audience` : `Add ${data.key_name} to .env and restart the server`;
  await loadProduct(sel.value, wanted.segment);
}

// The URL hash says what is on screen: #<product>/<audience> (#eventbrite/organiser), or #<product> for a
// product with one audience (#meetup). A bare audience (#organiser, #attendee) means the first product.
function readHash() {
  const [a, b] = decodeURIComponent(location.hash.slice(1)).split("/");
  if (state.products.some((p) => p.slug === a && p.review_count > 0)) return { product: a, segment: b || null };
  const first = state.products.find((p) => p.review_count > 0)?.slug ?? null;
  if (a in SEGMENT_LABEL && a !== "mixed") return { product: first, segment: a };
  return { product: null, segment: null };
}

function writeHash() {
  if (!state.product) return;
  const hash = segmentsAvailable().length > 1 ? `#${state.product}/${state.segment}` : `#${state.product}`;
  if (location.hash !== hash) history.replaceState(null, "", hash); // replaceState: no history entry, no hashchange
}

// Open on the Organiser app where there is one: its problems are bigger and better evidenced.
const defaultSegment = (segs) => (segs.includes("organiser") ? "organiser" : segs[0]);

function resetSelection() {
  state.theme = 0;
  state.detail = "theme";
  state.highlight = null;
  state.howOpen = false;
}

async function loadProduct(slug, wantedSegment = null) {
  state.product = slug;
  resetSelection();
  if (!slug) return render();
  const [{ reviews }, analysis] = await Promise.all([
    api(`/api/reviews/${slug}`),
    api(`/api/analysis/${slug}`).catch(() => null),
  ]);
  state.reviews = reviews;
  state.analysis = analysis;
  const segs = segmentsAvailable();
  if (segs.includes(wantedSegment)) state.segment = wantedSegment;
  else if (!segs.includes(state.segment)) state.segment = defaultSegment(segs);
  writeHash();
  render();
}

function segmentsAvailable() {
  const fromReviews = [...new Set(state.reviews.map((r) => r.segment))];
  const known = ["attendee", "organiser", "mixed"];
  return [...known.filter((s) => fromReviews.includes(s)), ...fromReviews.filter((s) => !known.includes(s)).sort()];
}

const currentRun = () => state.analysis?.segments?.[state.segment] ?? null;
const productName = () => state.products.find((p) => p.slug === state.product)?.name ?? state.product ?? "";
const byId = () => new Map(state.reviews.map((r) => [r.id, r]));
const isNarrow = () => window.matchMedia("(max-width: 1000px)").matches;

function render() {
  renderSegments();
  renderTrust();
  renderTabs();
  renderProblems();
  renderAbout();
  renderDetail();
  renderAllReviews();
}

function renderSegments() {
  const segs = segmentsAvailable();
  $("#segments").hidden = segs.length < 2; // one option isn't a choice
  $("#segments").innerHTML = segs
    .map((s) => `<button data-seg="${s}" class="${s === state.segment ? "active" : ""}" aria-pressed="${s === state.segment}">${esc(segmentLabel(s))}</button>`)
    .join("");
  const name = esc(productName());
  let why = "";
  if (segs.includes("attendee") && segs.includes("organiser")) {
    why = `<details><summary>Why separate?</summary><p>Attendees and organisers use different ${name} apps and have different problems, so each is analysed on its own. In our eval, pooling them blended 4 of 8 themes.</p></details>`;
  } else if (segs.length > 1) {
    why = `<details><summary>Why separate?</summary><p>${name} has a separate app for each audience. Each is analysed on its own, so one group's problems don't blend into another's.</p></details>`;
  } else if (state.segment === "mixed" && currentRun()?.audiences?.length === 0) {
    why = `One ${name} app for everyone.`;
  } else if (state.segment === "mixed") {
    const who = currentRun()?.audiences?.length ? "all its users" : "organisers and attendees";
    why = `One ${name} app for ${who} alike, so each problem is labelled with its audience.`;
  }
  $("#segmentWhy").innerHTML = why;
}

function renderTabs() {
  document.querySelectorAll(".tabs [data-view]").forEach((b) => {
    const on = b.dataset.view === state.view;
    b.classList.toggle("active", on);
    b.setAttribute("aria-pressed", on);
  });
  $("#problemsView").hidden = state.view !== "problems";
  $("#reviewsView").hidden = state.view !== "reviews";
}

function renderTrust() {
  const el = $("#trust");
  const run = currentRun();
  if (!run) { el.innerHTML = ""; el.className = "trust"; return; }
  if (!run.status.ok) {
    el.className = "trust blocked";
    el.innerHTML = `<span class="tick">!</span><span>${esc(run.status.message)}</span>`;
    return;
  }
  el.className = "trust";
  const g = run.guardrail_log;
  const dropped = g.quotes_dropped_not_verbatim;
  const hidden = g.themes_proposed - run.themes.length;
  const headline = dropped.length
    ? `${g.quotes_verbatim} of ${g.quotes_total} quotes passed the word-for-word check; ${dropped.length} dropped`
    : `All ${g.quotes_verbatim} quotes checked word for word against their reviews`;
  const thisRun = [
    `${hidden} of ${g.themes_proposed} proposed problems hidden`,
    g.unknown_review_ids ? `${plural(g.unknown_review_ids, "unknown review ID")} removed` : null,
    g.quotes_dropped_wrong_theme ? `${plural(g.quotes_dropped_wrong_theme, "real quote")} hidden because its review wasn't counted in the problem` : null,
  ].filter(Boolean).join("; ");
  el.innerHTML = `<span class="tick">✓</span><span class="trust-text">${headline} <button class="link" id="howBtn" aria-expanded="${state.howOpen}">${state.howOpen ? "Hide" : "How we check"}</button></span>
    <div class="how" ${state.howOpen ? "" : "hidden"}>
      <ul>
        <li>The model proposes problems and quotes. Code then matches every quote against its review's text. Quotes that don't match are dropped, and a problem left with no matching quote isn't shown.</li>
        <li>Counts are worked out by code from the review IDs the model cites. The model never writes a number.</li>
        <li>This run: ${thisRun}.</li>
      </ul>
      ${g.themes_dropped.length || dropped.length ? `<div class="dropped">
        ${g.themes_dropped.map((t) => `<div>Hidden problem “${esc(t.name)}”: ${esc(t.reason)}</div>`).join("")}
        ${dropped.map((q) => `<div>Dropped quote for “${esc(q.theme)}”, not found in ${esc(q.review_id)}: “${esc(q.text)}”</div>`).join("")}
      </div>` : ""}
    </div>`;
}

function renderProblems() {
  const run = currentRun();
  const intro = $("#intro");
  const list = $("#problems");
  if (!run || !run.themes.length) {
    intro.innerHTML = `<p class="eyebrow">${esc(productName())}</p>`;
    const msg = !run
      ? state.hasKey ? "No analysis for this audience yet. Press “Run analysis”." : "No analysis yet. Add your API key to .env, restart, then press “Run analysis”."
      : "No problem passed the checks for this audience.";
    list.innerHTML = `<li class="empty">${esc(msg)}</li>`;
    return;
  }
  // Keep each problem's index into run.themes: selection and the detail panel use it.
  const indexed = run.themes.map((t, i) => ({ t, i }));
  const strong = indexed.filter(({ t }) => !isWeak(t));
  const weak = indexed.filter(({ t }) => isWeak(t));
  const segTotal = state.reviews.filter((r) => r.segment === state.segment).length;
  const pct = (t) => Math.round(t.share * 100);
  const [first, second] = strong.map(({ t }) => t);
  const listNote = `${plural(strong.length, "problem")} ranked by how many reviews raise them${weak.length ? `, then ${plural(weak.length, "weak signal")}` : ""}.`;
  intro.innerHTML = `<p class="eyebrow">${esc(run.app)} · newest ${run.sample_size} of ${segTotal} reviews</p>
    ${first
      ? `<h1>${pct(first)}% of recent reviews say “${esc(first.name)}”</h1>
         <p class="lede">${second ? `Next: “${esc(second.name)}” (${pct(second)}%). ` : ""}Below, ${listNote}</p>`
      : `<h1>No problem is raised by ${MIN_REVIEWS} or more reviews</h1><p class="lede">${fiveStarNote(run)}${weak.length ? `${plural(weak.length, "weak signal")} below.` : ""}</p>`}`;
  const max = Math.max(...run.themes.map((t) => t.count));
  const row = ({ t, i }, rank) => `<li><button class="row ${isWeak(t) ? "weak" : ""} ${state.theme === i ? "selected" : ""}" data-theme="${i}" aria-current="${state.theme === i}">
        <span class="rank">${rank}</span>
        <span class="name">${esc(t.name)}</span>
        <span class="count"><strong>${t.count}</strong> of ${t.sample_size}</span>
        <span class="meter"><span class="track"><span style="width:${(t.count / max) * 100}%"></span></span>${t.churn_count ? `<span class="churn">${leaving(t.churn_count)}</span>` : ""}</span>
      </button></li>`;
  list.innerHTML = strong.map((x, n) => row(x, n + 1)).join("")
    + (weak.length ? `<li class="weak-head"><p class="eyebrow">Weak signals, not ranked</p>
        <p class="muted">Each raised by fewer than ${MIN_REVIEWS} of ${run.sample_size} reviews: too few to act on without more evidence.</p></li>
        ${weak.map((x) => row(x, "·")).join("")}` : "");
}

// When nothing clears the bar, the usual reason is that recent reviews are mostly praise. Say so, with the count.
function fiveStarNote(run) {
  const ids = new Set(run.sample_review_ids ?? []);
  const five = state.reviews.filter((r) => ids.has(r.id) && r.rating === 5).length;
  return five ? `${five} of the ${run.sample_size} newest reviews give 5★, so there are few complaints to group. ` : "";
}

function renderAbout() {
  const el = $("#about");
  const run = currentRun();
  if (!run) { el.innerHTML = ""; return; }
  const ex = run.exclusions;
  const items = [
    `${run.sample_size} newest English reviews${run.date_range?.[0] && run.date_range?.[1] ? `, ${run.date_range[0]} to ${run.date_range[1]}` : ""}`,
    `Why only the newest ${run.sample_size}? Each audience is one model call over its newest reviews, so the problems describe the app as it is now. All ${state.reviews.filter((r) => r.segment === state.segment).length} reviews stay searchable under All reviews.`,
    `Problems raised by fewer than ${MIN_REVIEWS} reviews are listed as weak signals and not ranked`,
    ex.non_english ? `${plural(ex.non_english, "non-English review")} left out` : null,
    run.served_by ? `Model ${esc(run.served_by)}, effort ${esc(run.effort)}` : "No model call (too few reviews)",
    `Run ${new Date(run.run_at).toLocaleString()}`,
    "Source: Apple's App Store customer-reviews feed",
    run.sarcasm_flags.length ? `${plural(run.sarcasm_flags.length, "review")} may be sarcastic or have a rating that doesn't match the text. They're tagged in All reviews.` : null,
  ].filter(Boolean);
  el.innerHTML = `<summary>About this run</summary><ul>${items.map((i) => `<li>${i}</li>`).join("")}</ul>`;
}

function reviewItem(r, { highlight, sarcasm } = {}) {
  return `<li class="review ${highlight === r.id ? "highlight" : ""}" id="rev-${cssId(r.id)}">
    <div class="meta"><span class="stars">${stars(r.rating)}</span><span>${esc((r.date || "").slice(0, 10))}</span><span>${esc(r.source)}</span>
      ${r.link ? `<a href="${esc(r.link)}" target="_blank" rel="noopener">${esc(r.id)}</a>` : `<span>${esc(r.id)}</span>`}
      ${r.lang !== "en" ? `<span class="tag warn">non-English, not analysed</span>` : ""}
      ${sarcasm?.has(r.id) ? `<span class="tag warn" title="${esc(sarcasm.get(r.id))}">may be sarcastic</span>` : ""}</div>
    ${r.title ? `<div class="title">${esc(r.title)}</div>` : ""}
    <div class="text">${esc(r.text)}</div></li>`;
}

function renderDetail() {
  const el = $("#detail");
  const run = currentRun();
  const t = run?.themes?.[state.theme];
  if (!t) { el.innerHTML = ""; closeDetail(); return; }
  const reviews = byId();
  const pct = Math.round(t.share * 100);
  const close = `<button class="icon-btn" data-close aria-label="Close">×</button>`;

  if (state.detail === "reviews") {
    const ids = new Set(t.review_ids);
    let list = state.reviews.filter((r) => ids.has(r.id));
    const cited = state.highlight && !ids.has(state.highlight) ? reviews.get(state.highlight) : null;
    el.innerHTML = `<div class="detail-inner">
      <div class="detail-top"><button class="link back" data-back>← Back to the problem</button>${close}</div>
      <h2>${plural(list.length, "review")} counted in “${esc(t.name)}”</h2>
      ${cited ? `<p class="cited-note">The quote you clicked comes from a review the model didn't count in this problem. It's shown first.</p>` : ""}
      <ol class="reviews">${cited ? reviewItem(cited, { highlight: state.highlight }) : ""}${list.map((r) => reviewItem(r, { highlight: state.highlight })).join("")}</ol>
    </div>`;
    return;
  }

  const quote = (q, churn) => {
    const r = reviews.get(q.review_id);
    return `<div class="quote ${churn ? "churn-q" : ""}"><p>“${esc(q.text)}”</p>
      <button class="cite" data-cite="${esc(q.review_id)}">Read the review · ${r ? stars(r.rating) : esc(q.review_id)}${q.high_rating ? " · rated highly, read in full" : ""}</button></div>`;
  };
  const drops = run.guardrail_log.quotes_dropped_not_verbatim.filter((q) => q.theme === t.name).length;
  const facts = [
    isWeak(t) ? `<span class="warn">Only ${plural(t.count, "review")}: too few to act on yet</span>` : "",
    t.avg_rating != null ? `<span>Average ${t.avg_rating.toFixed(1)}★</span>` : "",
    t.churn_count ? `<span class="bad">${t.churn_count === 1 ? "1 reviewer says they" : `${t.churn_count} reviewers say they`} left or are leaving</span>` : "",
    t.high_rating_count ? `<span class="warn" title="Complaints with 4-5 stars can be sarcastic or mixed">${t.high_rating_count} rated 4-5★: worth reading in full</span>` : "",
    ...t.overlaps.map((o) => `<span class="warn" title="Jaccard ${o.jaccard.toFixed(2)}">Shares many reviews with “${esc(o.with)}”</span>`),
    // Older runs have no audiences list; they were all attendee/organiser.
    state.segment === "mixed" && (run.audiences?.length ?? 1) > 0 ? `<span>Audience: ${esc(t.audience)}</span>` : "",
  ].filter(Boolean).join("");
  el.innerHTML = `<div class="detail-inner">
    <div class="detail-top"><p class="eyebrow">${isWeak(t) ? "Weak signal, not ranked" : `Problem ${run.themes.filter((x) => !isWeak(x)).indexOf(t) + 1} of ${run.themes.filter((x) => !isWeak(x)).length}`}</p>${close}</div>
    <h2>${esc(t.name)}</h2>
    <div class="stat"><strong>${t.count}</strong><span>of ${t.sample_size} recent reviews (${pct}%)</span></div>
    <div class="stat-bar"><span style="width:${Math.max(pct, 1)}%"></span></div>
    ${facts ? `<div class="facts">${facts}</div>` : ""}
    <div class="fix"><p class="eyebrow">Suggested fix <span class="ai-tag" title="Written by the model; not yet reviewed by a person">AI draft</span></p>
      <strong>${esc(t.roadmap_item.title)}</strong><p class="rationale">${esc(t.roadmap_item.rationale)}</p>
      <p class="metric">Measure it by: ${esc(t.roadmap_item.metric)}</p></div>
    <p class="desc">${esc(t.description)}</p>
    <div class="section-label"><p class="eyebrow">In their words</p><span class="verified">✓ ${plural(t.quotes.length, "quote")} checked word for word${drops ? ` · ${drops} dropped` : ""}</span></div>
    ${t.quotes.map((q) => quote(q)).join("")}
    ${t.churn_signals.length ? `<div class="section-label"><p class="eyebrow">Why some are leaving</p></div>${t.churn_signals.slice(0, 2).map((q) => quote(q, true)).join("")}` : ""}
    <button class="ghost see-all" data-see>See the ${plural(t.count, "review")} →</button>
  </div>`;
}

function renderAllReviews() {
  const run = currentRun();
  const q = $("#search").value.trim().toLowerCase();
  const rating = $("#ratingFilter").value;
  const sampleOnly = $("#sampleOnly").checked && run;
  const sampleIds = new Set(run?.sample_review_ids ?? []);
  const sarcasm = new Map((run?.sarcasm_flags ?? []).map((f) => [f.review_id, f.reason]));
  let list = state.reviews.filter((r) => r.segment === state.segment);
  if (sampleOnly) list = list.filter((r) => sampleIds.has(r.id));
  if (rating) list = list.filter((r) => String(r.rating) === rating);
  if (q) list = list.filter((r) => `${r.title} ${r.text}`.toLowerCase().includes(q));
  $("#reviewCount").textContent = `(${list.length})`;
  $("#allReviews").innerHTML = list.slice(0, 500).map((r) => reviewItem(r, { sarcasm })).join("") || `<li class="empty">No reviews match.</li>`;
}

const cssId = (id) => id.replace(/[^a-zA-Z0-9_-]/g, "_");

function openDetail() {
  if (!isNarrow()) return;
  $("#detail").classList.add("open");
  $("#backdrop").hidden = false;
}
function closeDetail() {
  $("#detail").classList.remove("open");
  $("#backdrop").hidden = true;
}

function selectTheme(i) {
  state.theme = i;
  state.detail = "theme";
  state.highlight = null;
  renderProblems();
  renderDetail();
  $("#detail").scrollTop = 0;
  openDetail();
}

function showReviews(highlightId) {
  state.detail = "reviews";
  state.highlight = highlightId ?? null;
  renderDetail();
  const panel = $("#detail");
  const el = highlightId && panel.querySelector(`#rev-${cssId(highlightId)}`);
  // Scroll only the detail panel, never the page.
  panel.scrollTo({ top: el ? el.offsetTop - panel.clientHeight / 3 : 0, behavior: el ? "smooth" : "auto" });
}

// Events
$("#product").addEventListener("change", (e) => loadProduct(e.target.value));
$("#segments").addEventListener("click", (e) => {
  const seg = e.target.closest("[data-seg]")?.dataset.seg;
  if (!seg) return;
  state.segment = seg;
  writeHash(); // so a link opens this audience
  resetSelection();
  render();
});
// A hash typed or followed while the page is open.
window.addEventListener("hashchange", () => {
  const { product, segment } = readHash();
  if (product && product !== state.product) {
    $("#product").value = product;
    loadProduct(product, segment);
  } else if (segmentsAvailable().includes(segment) && segment !== state.segment) {
    state.segment = segment;
    writeHash();
    resetSelection();
    render();
  } else writeHash();
});
$(".tabs").addEventListener("click", (e) => {
  const v = e.target.closest("[data-view]")?.dataset.view;
  if (!v) return;
  state.view = v;
  closeDetail();
  renderTabs();
});
$("#trust").addEventListener("click", (e) => {
  if (e.target.id !== "howBtn") return;
  state.howOpen = !state.howOpen;
  renderTrust();
});
$("#problems").addEventListener("click", (e) => {
  const row = e.target.closest("[data-theme]");
  if (row) selectTheme(Number(row.dataset.theme));
});
$("#detail").addEventListener("click", (e) => {
  if (e.target.closest("[data-close]")) return closeDetail();
  const cite = e.target.closest("[data-cite]");
  if (cite) return showReviews(cite.dataset.cite);
  if (e.target.closest("[data-see]")) return showReviews();
  if (e.target.closest("[data-back]")) {
    state.detail = "theme";
    state.highlight = null;
    renderDetail();
    $("#detail").scrollTop = 0;
  }
});
$("#backdrop").addEventListener("click", closeDetail);
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") return closeDetail();
  // Up/down arrows move through the problem list when focus isn't in a field.
  if (state.view !== "problems" || /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName)) return;
  const n = currentRun()?.themes?.length ?? 0;
  if (!n || (e.key !== "ArrowDown" && e.key !== "ArrowUp")) return;
  e.preventDefault();
  selectTheme((state.theme + (e.key === "ArrowDown" ? 1 : n - 1)) % n);
  document.querySelector(`.row[data-theme="${state.theme}"]`)?.focus();
});
["#search", "#ratingFilter", "#sampleOnly"].forEach((s) => $(s).addEventListener("input", renderAllReviews));

$("#analyseBtn").addEventListener("click", async () => {
  const btn = $("#analyseBtn");
  btn.disabled = true;
  btn.textContent = "Analysing… (about a minute per audience)";
  try {
    await api(`/api/analyse/${state.product}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sample_size: 100 }) });
    await loadProducts(state.product);
  } catch (err) {
    alert(`Analysis failed: ${err.message}`);
  } finally {
    btn.disabled = !state.hasKey;
    btn.textContent = "Run analysis";
  }
});

// Add a company: search the App Store, pick its apps, then fetch their reviews and analyse them.
const company = { results: [], picked: new Map() }; // picked: app id -> app
const slugify = (s) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
const parseAudiences = () => [...new Set($("#companyForm").audiences.value.split(",").map((a) => a.trim().toLowerCase()).filter(Boolean))];

function renderAppResults() {
  $("#appResults").innerHTML = company.results.map((a) => `<li><label>
      <input type="checkbox" data-app="${esc(a.id)}" ${company.picked.has(a.id) ? "checked" : ""} />
      ${a.icon ? `<img src="${esc(a.icon)}" alt="" />` : ""}
      <span><span class="app-name">${esc(a.name)}</span><br /><span class="app-meta">${esc(a.seller)} · ${esc(a.genre)} · ${a.rating_count.toLocaleString()} ratings</span></span>
    </label></li>`).join("");
}

function renderPickedApps() {
  const f = $("#companyForm");
  const audiences = parseAudiences();
  $("#companyDetails").hidden = company.picked.size === 0;
  $("#companySubmit").disabled = company.picked.size === 0;
  const options = (sel) => [`<option value="mixed" ${sel === "mixed" ? "selected" : ""}>Everyone</option>`,
    ...audiences.map((a) => `<option value="${esc(a)}" ${sel === a ? "selected" : ""}>${esc(a)}</option>`)].join("");
  $("#pickedApps").innerHTML = [...company.picked.values()].map((a) => {
    if (a.segment !== "mixed" && !audiences.includes(a.segment)) a.segment = "mixed";
    return `<li><span>${esc(a.name)}</span><select data-seg-for="${esc(a.id)}" aria-label="Audience for ${esc(a.name)}">${options(a.segment)}</select></li>`;
  }).join("");
  if (!f.name.value && company.picked.size) {
    const q = $("#appQuery").value.trim();
    f.name.value = q.charAt(0).toUpperCase() + q.slice(1);
    f.slug.value = slugify(f.name.value);
  }
}

async function searchAppStore() {
  const q = $("#appQuery").value.trim();
  if (!q) return;
  $("#companyMsg").textContent = "Searching the App Store…";
  try {
    const { apps } = await api(`/api/app-search?q=${encodeURIComponent(q)}`);
    company.results = apps;
    $("#companyMsg").textContent = apps.length ? "Tick the company's apps (up to 4)." : "No iPhone apps found. Try another name.";
    renderAppResults();
  } catch (err) {
    $("#companyMsg").textContent = `Search failed: ${err.message}`;
  }
}

$("#addCompanyBtn").addEventListener("click", () => {
  company.results = [];
  company.picked.clear();
  $("#companyForm").reset();
  $("#appResults").innerHTML = "";
  $("#companyMsg").textContent = "";
  renderPickedApps();
  $("#companyDialog").showModal();
  $("#appQuery").focus();
});
$("#appSearchBtn").addEventListener("click", searchAppStore);
$("#appQuery").addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  e.preventDefault(); // search, don't submit the form
  searchAppStore();
});
$("#appResults").addEventListener("change", (e) => {
  const id = e.target.dataset.app;
  if (!id) return;
  if (e.target.checked) {
    if (company.picked.size >= 4) { e.target.checked = false; $("#companyMsg").textContent = "Up to 4 apps per company."; return; }
    const a = company.results.find((x) => x.id === id);
    company.picked.set(id, { id, name: a.name, segment: "mixed" });
  } else company.picked.delete(id);
  renderPickedApps();
});
$("#pickedApps").addEventListener("change", (e) => {
  const id = e.target.dataset.segFor;
  if (id && company.picked.has(id)) company.picked.get(id).segment = e.target.value;
});
$("#companyForm").audiences.addEventListener("input", renderPickedApps);
$("#companyForm").name.addEventListener("input", (e) => { $("#companyForm").slug.value = slugify(e.target.value); });
$("#companySubmit").addEventListener("click", async (e) => {
  e.preventDefault();
  const f = $("#companyForm");
  if (!f.reportValidity()) return;
  const btn = $("#companySubmit");
  const msg = $("#companyMsg");
  btn.disabled = true;
  const slug = f.slug.value;
  try {
    msg.textContent = `Fetching reviews for ${company.picked.size === 1 ? "1 app" : `${company.picked.size} apps`}… about ${20 * company.picked.size} seconds.`;
    const added = await api("/api/companies", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: f.name.value, slug, audiences: parseAudiences(), apps: [...company.picked.values()] }),
    });
    if (!added.total) throw new Error("No reviews came back from the App Store for these apps.");
    if (state.hasKey) {
      const segments = new Set([...company.picked.values()].map((a) => a.segment)).size;
      msg.textContent = `Saved ${added.total} reviews. Analysing ${segments === 1 ? "them" : `${segments} audiences`}… about a minute each.`;
      await api(`/api/analyse/${slug}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sample_size: 100 }) });
    }
    history.replaceState(null, "", `#${slug}`);
    await loadProducts(slug);
    $("#companyDialog").close();
  } catch (err) {
    msg.textContent = `Couldn't add it: ${err.message}`;
    btn.disabled = false;
  }
});

$("#importBtn").addEventListener("click", () => {
  $("#importMsg").textContent = "";
  $("#importDialog").showModal();
});
$("#importSubmit").addEventListener("click", async (e) => {
  e.preventDefault();
  const f = $("#importForm");
  if (!f.reportValidity()) return;
  const file = f.file.files[0];
  const text = file ? await file.text() : f.text.value;
  try {
    const out = await api("/api/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ product: f.product.value, segment: f.segment.value, source: f.source.value, text }),
    });
    $("#importMsg").textContent = `Imported ${out.imported} reviews (${out.total} total for ${f.product.value}).`;
    await loadProducts(f.product.value);
  } catch (err) {
    $("#importMsg").textContent = `Import failed: ${err.message}`;
  }
});

loadProducts().catch((err) => {
  $("#problems").innerHTML = `<li class="empty">Could not load: ${esc(err.message)}</li>`;
});
