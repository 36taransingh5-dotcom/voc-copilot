# Evals: is the copilot telling the truth?

**Short version.** On 50 hand-labelled Eventbrite Organiser reviews, every quote the model produced was real (69 of 69), every theme it showed matched a labelled problem (24 of 24), and counts were within ±2 of the labels for 22 of 24 themes. Its weakness is coverage, not honesty. It under-counts by about 1 review in 5, and in all three runs it missed fees, bugs and discovery. A prompt change that removed the theme limit found one of the missing themes but fragmented the rest, so it was rejected.

- Model: `gpt-6.3-astra` (OpenAI Responses API, reasoning effort high, strict JSON schema). Runs on 18 Dec 2026.
- Rubric: [rubric.md](rubric.md). Labels: [labels.json](labels.json). Frozen review text: [eval-reviews.json](eval-reviews.json).
- Per-theme results: [eval-sheet.csv](eval-sheet.csv). Raw runs and summaries: `results/v1/`, `results/v2/`.
- Re-run: `npm run eval -- --runs 3` (calls the API), or `npm run eval -- --rescore` (re-scores saved runs, free).

## Method

1. **Eval set.** The 50 newest English reviews of the Eventbrite Organiser iOS app (US and GB feeds), dated Jun 2025 to Dec 2026. Organisers were chosen because that's the audience for the Hive and Bending Spoons story.
2. **Ground truth.** Each review was read in full and given zero or more of 11 pain-point labels from a written codebook (e.g. "Can't create, edit or manage events in the mobile app"). Each was also marked for churn, rating/text mismatch and off-topic. 11 reviews carry no pain label. Labels were written **before** any model run. They were made by the Claude Code session that built the tool, not by a human, and are pending Taran's review.
3. **Runs.** The full pipeline (prompt, model, guardrails) ran 3 times on the same 50 reviews, to measure accuracy and stability.
4. **Matching.** The model names themes in its own words, so each model theme is matched to the labelled theme whose review set overlaps it most (Jaccard ≥ 0.3).
5. **Scoring.** For each matched theme: count error, precision (share of the model's reviews that carry the label), recall (share of labelled reviews the model found), and whether shown quotes are verbatim and come from labelled reviews. For each run: overlapping theme pairs, churn precision and recall, and sarcasm flags.

## Results: prompt v1 (the shipped prompt)

| Metric | Result | What it means |
|---|---|---|
| Quotes verbatim, before any guardrail | **69 / 69 (100%)** | No hallucinated quotes, even with an exact, un-normalised check |
| Shown quotes from a correctly labelled review | **100%** | Evidence supports the theme it's attached to |
| Themes shown per run | 8, 8, 8 | The prompt asks for 4 to 8; the model always used the maximum |
| Themes matching a labelled problem | **24 / 24** | No vague catch-all themes |
| Count error (mean absolute) | **1.13 reviews** | |
| Counts within ±2 of labels | **22 / 24 themes** | |
| Precision of review assignment | **97%** | When the model says a review is about X, it almost always is |
| Recall of review assignment | **78%** | It misses about 1 in 5 reviews that belong to a theme, so counts are lower bounds |
| Overlapping theme pairs (Jaccard > 0.3) | 2 in 3 runs | Themes are mostly distinct |
| Labelled themes with ≥ 3 reviews found | 7 of 10 in every run | Fees, bugs and discovery never surfaced |
| Churn signals: precision (vs lenient labels) | **100%** | 4 reviews flagged per run, all genuine |
| Churn signals: recall (vs strict labels) | **3 / 3** | Every "I'm leaving" review was caught |
| Rating/text mismatches caught | 1 of 2 in every run | Missed a 5★ review that is a complaint |
| Off-topic review caught ("Bale / Kylla") | 3 / 3 runs | |
| Tokens per run | 3,611 in, ~2,900 out, ~50 s | |

**Stability.** The same 7 labelled themes were found in all 3 runs, with near-identical counts. Navigation was 11, 11, 11 against 11 labelled. Can't edit events in the app was 11, 10, 12 against 14. Support was 5, 5, 7 against 6. Share link was 3, 3, 3 against 3. Login was 3, 3, 3 against 3. Run-to-run variance is small next to the gap from the labels.

**One "duplicate" that isn't.** In every run the model split my "Payment and payout problems" label into two themes: organisers not being paid, and customers failing to check out or being double-charged. That is a better split than my label, which lumps two different problems. It shows up in the sheet as two themes matching one label, but their review sets don't overlap.

## Experiment: what if we don't separate organisers and attendees?

25 organiser and 25 attendee reviews were pooled into one run, labelled "mixed". Of the 8 themes, **4 blended both audiences** (mean purity 77%). Examples: "Eventbrite fees are getting too expensive" (1 organiser, 1 attendee) and "Payment problems stop people buying tickets" (1 and 1). The model's audience tag was right for 6 of 8 themes. This is why the copilot analyses each app separately, and why Meetup's audience tags should be read as hints.

## Experiment: prompt v2, removing the "4 to 8 themes" limit

**Hypothesis.** v1 always produced exactly 8 themes and missed three labelled ones, so the cap might be forcing distinct problems out. v2 replaced "aim for 4 to 8 themes" with "include every distinct problem that at least 2 reviews describe". Nothing else changed.

| Metric | v1 | v2 |
|---|---|---|
| Themes shown per run | 8 | 16.3 |
| Themes matching a labelled problem | 24 / 24 | 37 / 49 |
| Labelled themes (≥ 3 reviews) found | 7 / 10 | 8 / 10 (added discovery) |
| Count error (mean absolute) | 1.13 | 2.37 |
| Counts within ±2 | 22 / 24 | 26 / 37 |
| Precision / recall | 97% / 78% | 99% / 63% |
| Overlapping theme pairs per 3 runs | 2 | 16 |
| Output tokens per run | ~2,900 | ~5,400 |

**Result: rejected.** v2 found discovery but still missed fees and bugs. It split the biggest problems into near-duplicates, e.g. "I can't edit my events in the app" plus "I have to go back to a computer to manage my events", and support into 2 or 3 themes. That doubles the count error and makes each theme look smaller than it is. For a PM, fragmented themes are worse than a missing small one, because they hide the size of the top problem. v1 stays the default (`VOC_PROMPT=v2` reproduces the experiment).

Caveat: v2 was tested on the same 50 reviews used to find v1's weakness, so even a v2 win would have needed a held-out set to confirm.

## Limitations

- **Labels are from one non-human labeller.** Before quoting these numbers externally, Taran should re-label at least 20 of the 50 reviews blind and report agreement.
- **One audience, one app, 50 reviews.** The Meetup and attendee analyses have no labels yet. Their themes passed the quote and count guardrails, but their recall is unmeasured.
- **Matching threshold.** Jaccard ≥ 0.3 is a judgement call; the sheet shows the raw overlap for every theme so it can be re-cut.

## What I'd do next

1. Split the sarcasm flag into "sarcastic" and "rating disagrees with text", since the 5★ complaint was missed every time.
2. Add a second pass for coverage: ask the model which unassigned negative reviews don't fit any theme, and show them as "uncategorised" rather than letting them disappear. This targets the fees and bugs misses without un-capping themes.
3. Label 50 Meetup reviews as a held-out set before any further prompt change.
