# Rubric: what good output looks like

The copilot's job is to turn reviews into something a product team can act on and defend in a meeting. So the bar is: **could a PM put this theme on a slide, and would it survive someone asking "says who?"**

Each theme the dashboard shows is judged on six criteria. R1 to R4 are checked by code on every run (and enforced in `src/lib/guardrails.js` where possible). R5 and R6 need ground-truth labels, so they are only measured in the eval (`evals/run-eval.js`).

| # | Criterion | Good | Bad | How it's checked |
|---|---|---|---|---|
| R1 | **Has a count with a denominator** | "3 of 50 reviews" | "Many users…", "a lot of organisers" | Code computes the count from cited review IDs. The model is told not to state counts. |
| R2 | **Cited with real quotes** | 2 to 3 quotes, each copied exactly from a named review ID | Paraphrases, merged fragments, quotes with no source | Exact-substring check of every quote against its review. Quotes that fail are dropped; a theme left with no verified quote is not shown. |
| R3 | **Specific, in users' terms** | "Can't edit an event's sale end time from the app" | "Users dislike the app", "UX issues" | Prompt rule. Judged by reading in the eval write-up. |
| R4 | **Actionable recommendation with a metric** | "Add 'edit sale dates' to the event screen; metric: share of organiser sessions that end with a desktop hand-off" | "Improve the UX" | Code checks a metric is present. Quality judged by reading. |
| R5 | **Count is accurate** | Within ±2 of the hand-labelled count | Off by a lot, either way | Eval: model count vs labelled count for the matched theme. |
| R6 | **Distinct from other themes** | Each theme covers mostly different reviews | Two themes that are the same complaint in different words | Eval and dashboard: Jaccard overlap of review sets. The dashboard flags pairs ≥ 0.5; the eval counts pairs > 0.3. |

## The example in the brief

- **Bad:** "Users dislike onboarding." No count, no source, not specific, nothing to build.
- **Good:** "5 of 50 reviews say they couldn't finish setup step 1", with the 5 review IDs one click away and 2 to 3 verbatim quotes.

## Extra checks that apply to the whole run, not one theme

- **Audience kept apart:** organiser and attendee reviews are analysed in separate runs, so a theme can't blend them. Where one app serves both (Meetup), each theme is labelled with who it affects. Experiment B in the eval shows what happens without this.
- **Enough data:** fewer than 10 usable reviews and no themes are shown; fewer than 30 and the dashboard warns that counts are anecdotes.
- **Nothing silently dropped:** non-English reviews, dropped quotes and dropped themes are all counted and shown in the guardrail panel.
- **Churn is literal:** a churn signal must quote someone saying they left, are leaving, cancelled or switched. "This is bad" is not churn.

## How themes are matched to labels in the eval

The model names themes in its own words, so names can't be compared. Instead each model theme is matched to the labelled theme whose review set overlaps it most (Jaccard). If the best overlap is below 0.3 the theme counts as "unmatched": either the model found something the labels missed, or it made a vague catch-all. Both are worth reading in `eval-sheet.csv`.
