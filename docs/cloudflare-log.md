# Hosting on Cloudflare: build log

A running log of hosting the copilot on Cloudflare's free tier, kept as it happened. Every point where I got stuck, slowed down or had to make a call is written down, with how it was resolved. This is the raw material for a Cloudflare PM case study: where does a new developer lose time?

Times are UK time, 18–19 Dec 2026.

| Time | Step | What happened | Stuck? | Resolution |
|---|---|---|---|---|
| 23:59 | Starting point | Wrangler (Cloudflare's CLI) not installed; no saved Cloudflare sign-in on this machine. Latest Wrangler on npm: 4.176.0. | No | Install it as a project dev dependency, not globally. |
| 23:59 | Deciding what to host | The app is a Node server: it serves the dashboard, a JSON API, and calls the model with a secret key. A hosted copy can't run new analyses without putting the key on Cloudflare, and anyone who reached the site could spend it. | Decision | Host a read-only copy: the dashboard plus the saved reviews and analyses, no "Run analysis" or "Import". |
| 23:59 | Privacy rule | The saved data holds real App Store review text, which Taran decided must stay out of anything public. So the site can't just be a public URL. | Decision | Waiting on Taran: how to keep it private. |
| 00:00 | Privacy decision | Taran: "just make it all public with everything, its just a project". | No | Public site, review text included. Docs updated to match. |
| 00:01 | Installing Wrangler | `npm install -D wrangler` filled the disk. Wrangler pulls in `workerd`, Cloudflare's local runtime (279 MB of `node_modules` in total for this project), and the Mac had only a few hundred MB free. The install died silently; every later command failed because the shell couldn't even create its output file. | **Yes, ~6 min** | Taran freed space (2.1 GB free), and re-running the install finished cleanly over the partial one. Lesson for Cloudflare: a deploy tool for static files downloads a full local runtime first, with no size warning. A "deploy only" install, or a size warning, would have avoided this. |
| 00:07 | Making the app static | The dashboard calls a local JSON API. Static hosting has no server. | Small | `scripts/build-static.js` writes the API responses as `.json` files into `dist/`, and the page reads those when `window.VOC_STATIC` is set. "Run analysis" and "Import" are hidden on the hosted copy. Output: 8 files, 977 KB. Tested locally as plain files: no errors. |
| 00:07 | Choosing the product | Cloudflare has Pages and Workers, both able to host static files. Current Cloudflare docs point new projects at Workers with static assets. | Decision | Workers static assets: a 6-line `wrangler.jsonc` with no Worker code. |
| 00:08 | First Wrangler command | `wrangler whoami` opens with a large warning box telling me to use `cf`, "Cloudflare's recommended default CLI", before saying I'm not signed in. As a newcomer it's unclear which tool to use; the box says to use both "alongside" each other. | **Yes, confusing** | Stayed with Wrangler, which the Workers static-assets docs use. Didn't install `cf`. |
| 00:08 | Signing in | Not signed in. Wrangler offers `wrangler login` (browser sign-in) or `wrangler deploy --temporary` (a temporary preview account). | Waiting | `--temporary` isn't real hosting, so Taran signs in himself with `wrangler login`. Signing in grants Wrangler access to his Cloudflare account, so it's his step, not mine. |
| 00:10 | Signing in | Taran ran `npx wrangler login`. The browser sign-in worked first time, but the permission request lists about 30 scopes, including `billing:write`, email sending, containers and AI, for a tool that only needed to upload static files. There's no way to ask for less at sign-in. | **Concern** | Approved as is. A "deploy static files only" scope set would make the first sign-in far less alarming. |
| 00:11 | First deploy | `npm run deploy` built and uploaded 8 files in about 6 seconds. It warned "You need to register a workers.dev subdomain", then registered one itself and printed "Success!". The account subdomain became `voc-copilot`, the same as the project name, so the URL repeats itself: `voc-copilot.voc-copilot.workers.dev`. I ran the deploy with `CI=true`, which may have skipped a prompt to choose the name. | Small | Kept it. Taran can rename the account subdomain in the Cloudflare dashboard (Workers → Subdomain); the project name stays. |
| 00:12 | Site not reachable | Every request failed with a TLS handshake error (`curl` exit 35). DNS already resolved to Cloudflare. Wrangler's message said "It may take a few minutes for DNS records to update", but DNS was fine; the certificate for the new subdomain wasn't ready yet. | **Yes, ~2 min** | Waited. It came up about 105 seconds after the deploy. A message that names the real wait ("issuing a certificate, usually 1–2 minutes") would stop people debugging DNS. |
| 00:13 | Live and checked | All files return 200 with the right content types. In the browser: the Organiser deep link, the read-only label, "All 24 quotes checked", a quote opening its review, and no console errors. | No | Done. |

## Summary

About 14 minutes from "host it on Cloudflare" to a checked live site, at no cost. Most of it was lost in two places:

1. **The install filled the disk (~6 min).** Deploying 1 MB of static files needed about 280 MB of tooling, with no warning about size.
2. **The site wasn't reachable at first (~2 min).** The message blamed DNS; the wait was for a certificate.

Three smaller frictions a Cloudflare PM might care about:

- The first Wrangler command opens by recommending a different CLI (`cf`), before it says what's wrong.
- The sign-in asks for about 30 permissions, including billing, to upload static files.
- The automatic subdomain repeated the project name, giving a stuttering URL.

What worked well: no Worker code needed (a 6-line config), the upload itself took seconds, and redeploying is one command (`npm run deploy`).
