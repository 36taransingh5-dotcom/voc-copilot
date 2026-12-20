# Data sources: what we pull, what we don't, and why

Checked 18 Dec 2026. Every insight in the dashboard cites a stored review (source, date, rating, store review ID, link), so the source rules matter as much as the model.

## Used: App Store customer-reviews RSS feed

- **What:** `https://itunes.apple.com/{country}/rss/customerreviews/page={n}/id={appId}/sortby=mostrecent/json`. Apple publishes this feed. It returns up to 10 pages of 50 recent reviews per app per country.
- **Apps:** Eventbrite (attendee, id 487922291), Eventbrite Organiser (id 368260521), Meetup (id 375990038, one app for both attendees and organisers). Countries: GB and US.
- **What we got on 18 Dec 2026:** 1,013 Eventbrite reviews (500 attendee US, 417 organiser US, 96 organiser GB) and 550 Meetup reviews (500 US, 50 GB). The GB attendee feed for Eventbrite returned no reviews on the day; that is recorded, not worked around.
- **How:** 36 requests in total, one per second, with a plain User-Agent. We don't store reviewer names: we don't need them.
- **Decision (Taran, 18 Dec 2026): keep the App Store reviews and cite the source.** Every review in this project came from Apple's public App Store customer-reviews RSS feed. They were fetched on 18 Dec 2026 at about 23:08 UK time (the save times in `data/reviews/*.json`), in 36 requests (24 for Eventbrite, 12 for Meetup).
- **Note on robots.txt and terms.** `itunes.apple.com/robots.txt` disallows `/*/rss/*` for crawlers. Section F of the Apple Media Services Terms (usage rules) bars using automated processes to scrape, analyse or monitor Apple's content. We read a feed Apple publishes, once, at low volume, for private research, and judged that acceptable. Running it at scale or on a schedule would need a fresh look.
- **Data handling, updated 19 Dec 2026.** Taran decided the hosted demo can be fully public, review text included ("just make it all public with everything, its just a project"). Earlier the rule was to keep review text out of anything public. What remains true: the reviews came from Apple's feed under the terms noted above, no reviewer names are stored, and running the ingest at scale or on a schedule would need a fresh look at Apple's terms.

## Not used: Google Play

- There is no public API for reviews of apps you don't own. The official Google Play Developer API only returns reviews for your own apps.
- Libraries such as `google-play-scraper` read reviews by calling `play.google.com/_/PlayStoreUi/data/batchexecute`. Google Play's `robots.txt` disallows `/_` and `/store/getreviews`.
- Google's Terms of Service ("Don't abuse our services") list using automated means to access content in violation of the machine-readable instructions on the pages (robots.txt) as abuse.
- **Decision:** not scraped. If Taran wants Play reviews, he can copy a sample by hand into a CSV and import it (`npm run import`, or the dashboard's Import button), with the source labelled as a manual sample.

## Not used: Trustpilot

- The brief names it as an example of a site whose terms forbid scraping. Not touched.

## Fallback: CSV or paste

- `npm run import -- <product> <file.csv> --segment organiser --source "my label"`, or the Import button in the dashboard.
- Columns: `text` (required), and optionally `id, date, rating, segment, source, link, title`. Pasted text without a header is split into one review per blank-line-separated block.
- Use it for Hive's own feedback, society interview notes, or a hand-copied Play sample. The dashboard shows whatever source label you give, so manual samples stay distinguishable.

## Adding any company: App Store search

- **What:** "Add a company" in the local dashboard calls Apple's public iTunes Search API (`https://itunes.apple.com/search?term=…&entity=software&country=gb`) to list a company's iPhone apps, then reads their reviews from the same RSS feed as above.
- **Volume:** one search per click, then up to 10 feed pages per app per country (UK and US), one request a second. Adding a company is a deliberate local action, not a crawler or a schedule, which keeps it inside the low-volume use judged acceptable above.
- **Not done:** opening this to anyone on the hosted site. That would mean fetching from Apple on strangers' behalf, at whatever volume they choose, so the robots.txt and terms note above would need a fresh look first.

## Revolut

Added from the dashboard on 20 Dec 2026: the personal app (App Store id 932493382) and Revolut Business (id 1436969262) as two audiences, "personal" and "business". For the Split-bill teardown, filter the reviews with the dashboard's search box ("split"), or import a CSV of just those reviews as its own product.
