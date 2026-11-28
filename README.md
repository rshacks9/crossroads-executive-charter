# Crossroads Executive & Charter: public website

The public face of the airline: home page with live stats, a live flight map, fleet (with livery
renders), route network filtered by division/base/aircraft, divisions and services with sample
itineraries, career and ranks, a how-to-fly walkthrough, the pilot handbook and SOPs, an about page,
and news/NOTAMs plus vAMSYS events. Light and dark themes.

Data-driven pages (all generated in the browser from `snapshot.json`, logic in `site/src/explore.ts`,
tests in `explore.test.ts` and `pages.test.tsx`): an interactive route explorer (`#/routes`, click an
airport for its great circles), a page per destination (`#/airport/KASE`, runways from `crew.json`), a
page per aircraft type with a planning-range ring (`#/fleet/C750`), a page per route with SimBrief and
vAMSYS links (`#/route/CRX101`), a charter planning tool (`#/plan`), pilot resources with generated
briefing cards and a schedule CSV (`#/resources`), network stats (`#/stats`), site search (Ctrl+K or
Cmd+K) and a 404 page. Its data comes from vAMSYS, so the site updates itself as pilots
fly. Joining, booking and PIREPs stay in vAMSYS. This site links there and never duplicates them.

```
vAMSYS Operations API ──(ops:read, scheduled job)──> sync/ ──> site/public/data/snapshot.json ──> static site
        secrets stay here ┘                       allowlisted public fields only
```

## Layout

| Path | What it is |
| --- | --- |
| `site.config.json` | Airline name, tagline, join/login/Discord links, `show_pilot_names`, the weekly group flight, the flights flown by automation |
| `sync/crossroads_sync/` | Builds the snapshot. `snapshot.py` is the allowlist; `fetch.py` makes the GET calls |
| `sync/vamsys/` | Kimi's read-only vAMSYS client, vendored unchanged from `va-website/infrastructure/vamsys` |
| `site/` | Vite + React + TypeScript static site; Leaflet map on OpenStreetMap tiles |
| `site/src/content.ts` | Editorial content vAMSYS doesn't hold: aircraft roles and planning figures, sample itineraries, SOPs, news. No statistics or member claims |
| `sync/crossroads_sync/crew.py` | Builds `crew.json` for the Crew Tools page (see below) |
| `sync/kimi_tools/` | Kimi's Jumpseat calculation modules (weather, fuel, performance, approach), vendored unchanged |
| `.github/workflows/sync-deploy.yml` | Test → pull vAMSYS → build → deploy to GitHub Pages, on a schedule |
| `site/src/html-facts.ts` | The page title and descriptions, written from the snapshot's counts. `site/vite.config.ts` fills them into `site/index.html` at build time and the app uses the same functions, so no count is typed by hand |
| `.github/workflows/screenshots.yml` | Screenshots and page checks at phone, desktop and wide-monitor sizes, plus the link-preview card. Never deploys (see below) |
| `site/tools/shots.mjs` | The capture script that job runs |
| `brand/` | Logo, rank, tour and link-preview artwork, with the scripts that draw it |

## Crew Tools (`#/crew`)

A ready-made briefing for every route and aircraft type, rebuilt by the same scheduled job. Its cron
asks for every 20 minutes, but GitHub delays and drops scheduled runs; in November 2026 they came
about every 6 hours, plus one per push to main:

- **Weather**: live METAR and TAF from aviationweather.gov for every airport in the network, parsed
  with Kimi's `weather.parse_metar`, plus flight category.
- **Runway winds**: head/tail/crosswind for every runway end (`weather.calculate_crosswind`), using
  OurAirports runway data (public domain, `sync/tools/build_runways.py` rebuilds `runways.json`).
  The preferred runway is the one with the best headwind and least tailwind/crosswind.
- **Fuel estimate**: phase-by-phase fuel from Kimi's `fuel_core.calculate_trip` with the planning
  profiles in `fuel_profiles.json`. These are estimates; pilots dispatch with SimBrief.
- **Approach card**: 3° glide path gates at 10/5/3/1 nm, Vapp and descent rate from Kimi's
  `approach.build_briefing`. London City (EGLC) uses its published 5.5° path with gates at 5/3/1 nm
  and a steep-approach note (`STEEP_APPROACH` in `crew.py`; add an airport only after checking its chart).

If the weather service is down the job still deploys (`crew=no-weather` in the log) and the page
shows briefings without weather. Set `CROSSROADS_NO_WEATHER=1` to skip the fetch. For flight
simulation only.

## Run it locally

```bash
cd sync
python -B -m unittest discover -s tests -t .
python -B tools/build_preview.py
CROSSROADS_NO_WEATHER=1 python -B -m crossroads_sync --preview --config ../site.config.json --output ../site/public/data/snapshot.json

cd ../site
npm install
npm test
npm run dev        # http://localhost:5180
```

`tools/build_preview.py` rebuilds the schedule preview from `vamsys-data/v2/routes-v2.csv` (and
`charters-v2.csv` once it exists); the second command writes the committed snapshot from it. Use
`--sample` instead of `--preview` for fictional test data with flights and statistics. Live data
locally: set `VAMSYS_CLIENT_ID` and `VAMSYS_CLIENT_SECRET` in your shell (never in a file here), then
run the command without `--preview`. Re-run the `--preview` command before committing, so the
committed snapshot is the preview.

## Screenshots and page checks

`.github/workflows/screenshots.yml` builds the site from the schedule preview and never deploys. It
runs the site and sync unit tests (the same ones as the deploy workflow), then captures every page at
phone (390 px), desktop (1366 px) and wide-monitor (2560 px) widths, the main pages in dark mode too,
and records sideways overflow (against the configured width, so a phone that widens its window to fit
a page still counts), console errors, failed requests, broken images and axe accessibility findings.
The result is the `screenshots` artifact (page slices, overview sheets, `report.json`, `summary.md`)
and the run summary.

- Run it by pushing a branch named `shots/<anything>`, or from the Actions tab (Run workflow). Give
  the `url` input the live address to check what is deployed instead of a fresh build.
- Layout and accessibility findings are reported, not failed on. The job fails when a unit test
  fails, when a capture errors or when the page head is wrong: a placeholder left unfilled, a count
  that differs from the data, or a title or description that changes once the app has loaded.
- A second job renders the link-preview card and uploads it as the `share-image` artifact.
  `brand/README.md` says how to change the card.

## Go live (one-time)

1. **vAMSYS client.** On the **new** airline, once its subscription is active (a trial airline has no
   API access): Orwell → Settings → API → API v3 → New Client, grant type *Client Credentials*, scope
   `ops:read` only. Any client of the first airline no longer works.
2. **Repository.** Push this folder to its own GitHub repository. A public repo gets unlimited free
   Actions minutes. A private one gets 2,000 free minutes a month, which runs every 20 min would
   exceed, so change the cron to hourly (`7 * * * *`) there.
3. **Secrets.** Repository → Settings → Secrets and variables → Actions → **Secrets** tab: add
   `VAMSYS_CLIENT_ID` and `VAMSYS_CLIENT_SECRET`, `OWNER_PILOTS` (the founder's own pilot ID on the
   new airline, and optionally the username vAMSYS uses for him, comma-separated) and, once a pilot
   asks to be listed on the leaderboard, `LEADERBOARD_OPT_IN` (pilot IDs, comma-separated). Never
   store these as variables: variables are printed in the public run log. A secret cannot be read
   back, so keep the current lists somewhere private and re-enter a whole list to change it. After
   editing either secret, run the workflow by hand (Actions → Sync vAMSYS and deploy site → Run
   workflow): an edit alone starts no run. Without `OWNER_PILOTS`, live mode shows no flights and no
   statistics.
   Live mode then runs only when the repository **variable** `LIVE_SYNC` is `1` (Variables tab). Set
   it only after the airline in Orwell has been read back and matches the published schedule; until
   then the site shows the schedule preview whatever secrets exist.
4. **Pages.** Repository → Settings → Pages → Source: *GitHub Actions*. Run the workflow once from the
   Actions tab. Add a custom domain there if you have one.
5. **Links.** Fill `pilot_login_url` and `discord_url` in `site.config.json` (https only).
   `discord_url` stays `null` until the Crossroads Discord exists: while it is null nothing about
   Discord shows, and once it holds the invite link a "Join the Discord" link appears on the Fly with
   us page and in the footer.
   `pilot_login_url` stays `null` until the new airline's login link (`https://vamsys.io/login/<slug>`,
   the "login/register link modifier" in Orwell → Pilot Registration) has been read back; while it is
   null, the login and rules links are hidden.
   `join_url` says whether pilot registration is open. Set it to `https://vamsys.io/register/<slug>`
   only once that page shows the vAMSYS sign-up form in a private window; every "Register on vAMSYS"
   button and the footer link then go straight to it. While it is unset the join buttons read "How to
   join" and open the Fly with us page (`#/pilots`, also `#/join`), which says registration isn't
   open yet.
6. **Group flight.** `group_flight` holds the weekly group flight's weekday, UTC start time and window
   end (`{"weekday": "Sunday", "utc": "20:00", "window_end_utc": "21:30"}`) and, once the first
   Sunday event exists in vAMSYS, the date of the first one (`"first": "YYYY-MM-DD"`, a date on that
   weekday; a date on another weekday is ignored). `"automation": true` marks it as flown by the
   founder's automation, so the copy carries the label. The News page shows it under its own
   heading, above the vAMSYS events, in UTC and Indianapolis time (15:00 in winter, 16:00 in summer).
   Remove the entry to show no group flight.
7. **Flights flown by automation.** `automation_flights` lists the founder's own flights that his
   automation tools flew while he monitored them, by vAMSYS record: `{"booking_id": 1234567}` (a
   fictional example) for the booking the flight was flown from, `{"pirep_id": 7654321}` for its PIREP,
   or both in one entry.
   A booking id labels the flight on the live board while it is in the air and its PIREP in the
   latest flights; vAMSYS can leave a PIREP's booking empty, so add the `pirep_id` as well once the
   PIREP is filed. For the label to show in the air, push the entry to `main` before take-off.
   Callsigns and dates are never matched, because every pilot who flies a route uses its callsign;
   an entry with only those labels nothing. `note` is free text for people reading the list. Every
   listed flight carries a "Flown by automation" label, and the Live page always says that some of
   the founder's own flights are flown this way. The list starts empty on the new airline. The
   snapshot gets only a yes or no per flight, but this file is in the public repository, so every
   id and note in it is public.

## Privacy and safety

- Only fields named in `snapshot.py` reach the site. Internal remarks and notes, pilot IDs, SimBrief
  settings and NOTAMs are never copied. Tests check this.
- Pilot usernames on the live map are **off** unless `show_pilot_names` is exactly `true`. Turn it
  on only if your pilots have agreed to it.
- Hidden fleets, hidden aircraft and hidden routes stay hidden. Only accepted PIREPs appear.
- Rich text from vAMSYS is reduced to plain text, and only `https://` image/link URLs are kept.
- The founder's own flights stay off the live board and the latest flights unless they are listed
  under `automation_flights` (then they carry the label), a flight without a pilot identity counts
  as his, and vAMSYS flight statistics appear only while other pilots' accepted PIREPs in the last
  30 days outnumber his. The leaderboard appears only with at least three other active pilots, and
  names a pilot only by pilot ID, only if the ID is in `LEADERBOARD_OPT_IN`.
- Charter-board routes (tags in `charter_board.tags`) are listed apart from the schedule, only while
  they are open or open within `lookahead_h` hours, with their public remark only.
- If vAMSYS fails, answers oddly or looks half-built, the deploy retries once, then republishes the
  last good live snapshot (under six hours old) or the schedule preview, and logs a warning; it never
  fails on vAMSYS. A bug in our own code still fails the run, and the last deployed site stays up; the
  log names the error's class only, never its message, which could echo data from vAMSYS.
  Optional sections (stats, live map, events, recent flights) are hidden and flagged if their call
  fails.
- Only `main` deploys. A manual "Run workflow" of the deploy workflow on another branch builds and
  tests it, and skips the deploy job.

## Not yet verified against a live vAMSYS airline

These were built from the published OpenAPI document (v3.0.0) with no real credentials yet. Check
them on the first live run:

- Units: PIREP `flight_length` treated as seconds, route `flight_length` as `HH:MM[:SS]`, distances as nm.
- `page[size]=100` is accepted (override with `CROSSROADS_PAGE_SIZE` if vAMSYS rejects it).
- Route `departure_time` timezone (shown without a zone).
- Empty `service_days` shown as "Daily".
- Automation labels: live flights match on the flight map's `bookingId`, PIREPs on `id` and on
  `booking_id`, each a whole number.

## Map tiles

The map uses OpenStreetMap's standard tile server, which is free with attribution for light use. If
traffic grows, switch the URL in `site/src/LiveMap.tsx` to a hosted provider (MapTiler, Stadia,
Thunderforest) with your own key.
