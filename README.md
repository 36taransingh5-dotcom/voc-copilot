# Voice of customer copilot

Public app reviews in, cited product decisions out.

A small web app that pulls public App Store reviews for a product, clusters the pain points with an LLM, and shows each theme with a count ("17 of 100 reviews"), verbatim quotes you can click through to, churn signals and a suggested roadmap item. Plain code checks every quote and count against the source before anything is shown.

Built first for **Eventbrite** and **Meetup** (both owned by Bending Spoons). Any other company with an iPhone app can be added from the local dashboard: type its name, tick its apps, and it fetches and analyses their reviews. **Revolut** was the first one added that way.

> **Live demo:** [voc-copilot.voc-copilot.workers.dev](https://voc-copilot.voc-copilot.workers.dev), a read-only copy on Cloudflare's free tier (no new analyses there; run it locally for that).
>
> Status, 19 Dec 2026: working on real reviews, evaluated against 50 hand-labelled reviews, hosted read-only. No user testing yet (see the end).
>
> **Data source:** all reviews come from Apple's public App Store customer-reviews RSS feed, fetched on 18 Dec 2026 in 36 requests (1,013 Eventbrite, 550 Meetup). Apple's robots.txt disallows `/rss/` for crawlers, and its media terms restrict automated analysis. We read the feed once, at low volume. The demo shows the review text publicly: Taran's call, as a non-commercial portfolio project. Details: [docs/data-sources.md](docs/data-sources.md).

![Dashboard, Eventbrite Organiser app: problems ranked on the left, the top problem's detail on the right](docs/screenshots/organiser-desktop.png)

*Eventbrite Organiser app. Problems ranked by how many reviews raise them on the left; the selected problem, with checked quotes and a suggested fix, on the right.*

---

## 1. The problem

Product teams have thousands of public reviews and no time to read them. The usual shortcuts fail in predictable ways:

- **Skimming** finds the loudest reviews, not the most common problem.
- **Star averages** hide *why*, and miss a 5-star review that is really a complaint.
- **"Ask an AI to summarise"** produces confident, uncited claims like "users dislike onboarding". You can't check them, size them or take them to a roadmap meeting.

The goal is the opposite of that last one: **every claim has a count with a denominator and quotes a reader can verify in one click**, and organiser and attendee feedback is kept apart because they are different customers with different problems.

## 2. What it found (real runs, 18 Dec 2026)

100 newest English reviews per audience, `gpt-6.3-astra`. Counts are reviews the model assigned to the theme. The eval shows it under-assigns by about 1 in 5, so **treat these as lower bounds**. App-store reviewers skew towards strong opinions, so these show where to look, not how big a problem is.

**Eventbrite Organiser app** (reviews from Jun 2024 to Dec 2026)

| Theme | Count | Churn signals |
|---|---|---|
| I can't edit my event or change ticket settings from the app | 17 of 100 | 1 |
| I can't find my events or see them all at a glance | 11 of 100 | 1 |
| I can't find or share a working link to my event | 10 of 100 | 0 |
| Creating an event is confusing or sends me out of the app | 9 of 100 | 2 |
| I can't get past automated help or reach someone who can resolve my issue | 9 of 100 | 2 |

**Eventbrite attendee app** (reviews from Oct to Dec 2026; most are positive, so pain themes are small): *I can't find or open my tickets in the app* (7 of 100), *Too many ads and sales pitches around checkout* (5 of 100), then six themes of 2 reviews each, including fake events and unanswered scam reports.

**Meetup** (one app for both audiences; reviews from Sep to Dec 2026)

| Theme | Count | Churn signals |
|---|---|---|
| The subscription costs too much for what Meetup offers | 20 of 100 | 4 |
| Meetup keeps pushing me to sign up or pay while I'm trying to use the app | 16 of 100 | 3 |
| I was signed up or charged without agreeing to a paid subscription | 9 of 100 | 1 |
| I can't log in or get back into my account | 9 of 100 | 2 |
| I cancelled but Meetup still charged me | 8 of 100 | 7 |

**Revolut** (added from the dashboard on 20 Dec 2026, Business and Personal apps analysed separately)

| Theme (Revolut Business app, reviews from Jul to Dec 2026) | Count | Churn signals |
|---|---|---|
| Support says it can't do anything or won't take a disputed decision further | 9 of 100 | 5 |
| Account restrictions and holds leave businesses without access to their money | 8 of 100 | 1 |
| Business payments get stopped, returned or blocked | 5 of 100 | 1 |

The personal app is the opposite case: its 100 newest reviews all date from 18 Dec 2026, and 94 of them give 5★, so only one weak signal came out (2 reviews about registration and verification). Sampling the newest reviews favours whatever the app's review prompt collects; analysing the newest *low-rated* reviews would be the next thing to try for highly rated apps.

**Read as a PM:** for Eventbrite organisers, the mobile app is a viewer, not a tool. Editing, sharing and creating events push people to a desktop, which is a real problem for a student society committee running an event from a phone. That points to the Hive prototype. For Meetup, the monetisation itself is the top complaint, and the billing trust issues (charged without agreeing, charged after cancelling) carry the most churn signals per theme. Both are hypotheses to test with users, not conclusions.

## 3. The AI workflow

```
 Inputs                    Processing                                Outputs                   Human review
 ─────────                 ──────────                                ───────                   ────────────
 App Store RSS feed ──┐    1. Normalise: one review shape, store     Themes with:              Dashboard: click any
 (per app, per country)│      ID, date, rating, link. No names.      • count of N reviews      quote to see the
                       ├─▶ 2. Split by audience (organiser app vs ─▶ • 2-3 verbatim quotes ──▶ full review.
 CSV / paste upload ───┘      attendee app); flag non-English.       • churn signals           Guardrail panel shows
 (manual samples,          3. LLM proposes themes as strict JSON:    • roadmap item + metric   what was dropped.
  interview notes)            names, review IDs, quotes, churn,      • audience tag            Evals: hand labels vs
                              roadmap item. No counts.               • warnings (overlap,      model, per theme.
                           4. Code verifies: exact-substring quote     high-rating quotes,
                              check, counts from IDs, drop uncited     small sample)
                              themes, overlap check, sample size.
```

- **Inputs.** Reviews with source, date, rating, store review ID and link. Sources and their terms are covered in [docs/data-sources.md](docs/data-sources.md). In short: the App Store customer-reviews RSS feed was read once (36 requests, 18 Dec 2026), Google Play isn't scraped (Google's robots.txt and terms forbid it), Trustpilot isn't touched, and anything else comes in as CSV or paste.
- **Processing.** One LLM call per audience. The model gets the reviews with short IDs (R1…R100) and a written rubric. It must return JSON matching a strict schema, and it is told **not** to state counts. See [src/lib/analyse.js](src/lib/analyse.js).
- **Guardrails.** Plain code, no model: [src/lib/guardrails.js](src/lib/guardrails.js), with 13 unit tests. Why each exists is in [docs/failure-modes.md](docs/failure-modes.md).
- **Outputs.** A dashboard: a ranked list of problems, and one problem's evidence at a time (more below).

**The dashboard.** One screen answers one question: *what are the biggest problems, and can I trust them?* Everything else is a click away.

- **The finding first.** The page opens on its top finding in one sentence, worked out by code from the counts ("17% of recent reviews say 'I can't edit my event or change ticket settings from the app'"), then the next one.
- **A ranked list.** Problems are listed by how many reviews raise them, each with "17 of 100", a bar, and how many say they're leaving, if any. That's all a row shows.
- **Weak signals kept apart.** A problem raised by fewer than 3 of the 100 reviews isn't ranked: it's listed under "Weak signals" and its detail says it's too few to act on yet. Today that's 6 of the 8 Eventbrite attendee problems (2 reviews each).
- **One problem at a time.** Selecting a problem opens its detail beside the list: the count, then the suggested fix with a metric (labelled "AI draft", since no person has reviewed these yet), then a short description, quotes checked word for word, and why some reviewers are leaving. The up and down arrow keys move through the list.
- **Reviews only when you ask.** "Read the review" under a quote, or "See the 17 reviews", swaps the detail panel to those reviews with the cited one highlighted. Browsing every review is a separate tab.
- **Trust in one line.** "All 24 quotes checked word for word against their reviews", with "How we check" for the details and anything the checks dropped. Model, dates, sample size, and why only the newest 100 reviews per audience are analysed sit under "About this run".
- **Audiences kept apart.** A switcher moves between the Attendee and Organiser apps (Meetup has one app, so it gets a line of text instead of a switcher), with "Why separate?" for the reason: pooling them blended 4 of 8 themes in the eval. The URL names the product and audience (`#eventbrite/organiser`, `#meetup`), so a shared link opens the same view; Eventbrite opens on the Organiser app by default.
- **Phones.** The list is the page, and a problem opens as a sheet.

| Phone: the ranked list | Phone: a problem opened |
|---|---|
| ![The ranked problem list on a phone](docs/screenshots/organiser-phone-list.jpg) | ![A problem's detail sheet on a phone](docs/screenshots/organiser-phone-detail.jpg) |

**How the design got here.** The first version was a plain two-column page with every review on screen ([before](docs/screenshots/before-organiser-desktop.jpg)). The second borrowed the calm, editorial look of Chattermill, a customer-feedback analytics company (serif headings, warm off-white, one soft blue accent), but it stacked a headline, summary cards, a trust strip and long theme cards on top of each other, and it was overwhelming. The current version keeps that look and cuts the screen down to a list and one detail panel. Chattermill's brand isn't used, and there's no open-ended chat box: it would let the model answer without the quote checks.

- **Human review.** The tool doesn't make decisions; it makes evidence fast to check. A PM reads the quotes, clicks through to full reviews, and decides. The guardrail panel shows what was dropped, so nothing disappears silently.

**Model choice.** The brief asked for Claude via the Anthropic SDK. Taran chose to run on an OpenAI key, so the analysis code supports both behind one switch (`VOC_PROVIDER`), with the same prompt, schema and guardrails. Every number in this README and in `evals/` comes from `gpt-6.3-astra`. The Claude path is wired up but hasn't been run.

## 4. Evals

The main deliverable. Full write-up: [evals/EVALS.md](evals/EVALS.md). Rubric: [evals/rubric.md](evals/rubric.md). Per-theme sheet: [evals/eval-sheet.csv](evals/eval-sheet.csv).

**Good output** (a real theme from the eval runs): "I can't get a link to share my event: 3 of 50 reviews", with the 3 reviews one click away and exact quotes. It matched the hand labels exactly. **Bad output:** "users dislike the app".

On 50 hand-labelled Eventbrite Organiser reviews, 3 runs:

| | Result |
|---|---|
| Quotes that exist word for word in the source | **69 / 69** |
| Themes that match a labelled problem | **24 / 24** |
| Counts within ±2 of labels | **22 / 24** (mean error 1.13 reviews) |
| Precision / recall of review assignment | **97% / 78%** |
| Churn signals: genuine / "I'm leaving" reviews caught | **100% / 3 of 3** |
| Labelled problems (≥ 3 reviews) found | **7 of 10**: fees, bugs and discovery missed every run |
| Pooling organisers and attendees in one run | **4 of 8 themes mixed audiences**, which is why they're split |
| Prompt v2 (no theme limit) | Found 1 more problem, but overlapping themes rose from 2 to 16 per 3 runs and count error doubled. **Rejected.** |

**Caveat that matters:** the labels were made by the AI session that built the tool (before any model run), not by a human. They need Taran's review before these numbers go in an application.

## 5. Failure modes

Full table with what happened in each run: [docs/failure-modes.md](docs/failure-modes.md).

| Failure mode | Guardrail |
|---|---|
| Hallucinated quotes | Exact-substring check of every quote against its review; failing quotes dropped and listed |
| Wrong counts | Model never states counts; code counts unique valid review IDs; evals measure the gap |
| Uncited themes | Fewer than 2 valid reviews or no verified quote means the theme is not shown |
| Mixing organiser and attendee feedback | Separate runs per app; audience tag where one app serves both |
| Sarcasm / rating disagrees with text | Model flag, plus a code badge on any quote from a 4-5★ review |
| Non-English reviews | Language check; flagged reviews left out and counted on screen |
| Too few reviews | Under 10: no themes. Under 30: warning that counts are anecdotes |
| Overlapping themes | Jaccard overlap between themes; flagged at ≥ 0.5 |

## 6. Metrics

**Quality metrics** (measured, above): quote verbatim rate, count error, precision and recall per theme, theme overlap, audience purity, churn precision and recall.

**Product metrics this would be judged on in real use** (not yet measured, because there are no users yet):

- *Time to a cited insight:* minutes from "which reviews?" to a theme with quotes. The baseline would be a PM reading 100 reviews by hand.
- *Trust:* share of shown themes a PM accepts without edits after clicking through to the reviews.
- *Decision follow-through:* share of suggested roadmap items that turn into a tested prototype or a ticket.

**Run cost:** about 5,000 to 8,600 input tokens and 3,200 to 4,500 output tokens per 100-review audience, taking 58 to 77 seconds (live runs). No price per run is given, because I haven't confirmed the model's pricing.

## 7. Run it

Needs Node 22.9 or newer (for `--env-file-if-exists`; built on Node 24). No build step.

```bash
cd voc-copilot
npm install
cp .env.example .env      # then add OPENAI_API_KEY (or ANTHROPIC_API_KEY); .env is git-ignored
npm start                 # http://localhost:8787
```

| Command | What it does |
|---|---|
| `npm run ingest -- eventbrite` | Pull App Store reviews (products live in `config/products.json`) |
| `npm run import -- revolut file.csv --segment mixed` | Load a CSV (`text` column required) |
| `npm run analyse -- eventbrite` | Run the LLM and guardrails, save to `data/analyses/` |
| `npm run eval -- --runs 3` | Run evals; add `--rescore` to re-score saved runs for free |
| `npm run models` | List model IDs your key can use |
| `npm run build:static` | Build the read-only copy into `dist/` |
| `npm run deploy` | Build it and deploy to Cloudflare (needs `npx wrangler login` once) |
| `npm test` | Unit tests: guardrails, and the "Add a company" checks |

**Adding a company:** in the local dashboard, press **Add a company** and type a name. It searches the App Store (Apple's public search API) and lists the matching iPhone apps. Tick up to 4. If the company has a separate app for each kind of user, name the audiences (for example "personal, business") and set each app's audience, so they're analysed apart, the same way Eventbrite's attendee and organiser apps are. It then saves the company to `config/products.json`, fetches up to 500 of the newest reviews per app from the UK and US stores (one request a second, about 20 seconds per app), and runs one model call per audience. The button is hidden on the hosted copy, which has no model key. To publish a company you've added, run `npm run deploy`.

**Stack choices, and why:**
- Plain Node.js and vanilla JavaScript, no framework and no build step. There are fewer moving parts to debug, and it's easy to move to Cloudflare later.
- JSON files instead of a database. The data is a few MB, and the files are easy to read and diff.
- Node's built-in `http` module for the server.
- Strict JSON schema output from the model, so a malformed reply fails loudly instead of half-rendering.

## 8. User testing

**Not done yet.** These are placeholders to fill in from real sessions. Don't fill them with guesses.

| Who | Task | What they did | Quote | Change made |
|---|---|---|---|---|
| Society committee member 1 | _TBD_ | _TBD_ | _TBD_ | _TBD_ |
| Society committee member 2 | _TBD_ | _TBD_ | _TBD_ | _TBD_ |
| Society committee member 3 | _TBD_ | _TBD_ | _TBD_ | _TBD_ |

Suggested test: show a committee member the Eventbrite Organiser themes and ask, "Which of these have you hit? What's missing?" Then compare their answers to the model's top 5.

## 9. Next

1. Taran re-labels 20 of the 50 eval reviews blind, and reports agreement.
2. Fix the two eval findings: split the sarcasm flag, and add an "uncategorised complaints" pass for the missed fees and bug reviews.
3. Prototype a fix for the top organiser theme in Hive, and test it with society committees.
4. ~~Host on Cloudflare's free tier.~~ Done: a read-only copy on Workers static assets. Every point where I got stuck is in [docs/cloudflare-log.md](docs/cloudflare-log.md), the raw material for a Cloudflare case study.

## Repo map

```
config/products.json       products, their App Store IDs and audiences (including companies added from the dashboard)
src/cli/                   ingest, import, analyse, models commands
src/lib/reviews.js         review shape, language check, CSV parsing
src/lib/ingest.js          App Store search and review feed (used by the CLI and "Add a company")
src/lib/companies.js       checks on what "Add a company" sends
src/lib/analyse.js         prompt, schema, model call (OpenAI or Anthropic)
src/lib/guardrails.js      every check on the model's output
src/server.js              local server and JSON API
public/                    dashboard (HTML, CSS, JS)
scripts/build-static.js    builds the read-only copy for Cloudflare
wrangler.jsonc             Cloudflare deploy config
data/                      saved reviews and analyses
evals/                     rubric, labels, runner, results, write-up
docs/                      data sources, failure modes, screenshots
test/                      unit tests
```
