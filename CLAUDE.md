# CLAUDE.md — context for continuing this project in Claude Code

## What this is
A static dashboard of IOM DTM internal displacement in Yemen, built with Vite + TypeScript +
deck.gl (no map tiles, no CDN, no chart library). Two datasets, switched in the header.
`legacy/index.v0.html` is the old single-file version, kept for reference only.

## Start every session here
GitHub `main` is the single source of truth. Work happens in more than one place (a local
clone and temporary cloud copies), so sync **before** changing or redeploying anything:
1. `git status` — if there is uncommitted work, stop and sort it out first.
2. `git fetch origin`, then `git pull --ff-only origin main`.
3. Push finished work the same day. A cloud copy is deleted when its session ends.

Files that exist only on one computer because git ignores them: `.env`, `scripts/dtm_key.txt`,
`node_modules/`, `dist/`. The key is not needed for the current datasets.

## Publishing — pushing to `main` redeploys the website
`.github/workflows/deploy.yml` builds the app and publishes it to GitHub Pages on **every push
to `main`** (or by hand: Actions → Deploy to GitHub Pages → Run workflow). There is no
`gh-pages` branch and no deploy script.
- To push without redeploying (docs only, for example), put `[skip ci]` in the message of the
  last commit pushed. The change then goes live with the next normal push.
- Before a push that redeploys: sync, run `npm run build`, and check the app in the browser.
- The repo is public. Never commit keys, passwords or private information.

## File map
- `index.html` — page skeleton; `src/main.ts` — state, camera, layers, panels, timeline.
- `src/arrows.ts` — arrows, loops and place names on a 2D canvas over the map.
- `src/circle.ts` — the opening view: circular origin → destination plot (plain SVG, no deck.gl).
- `src/charts.ts` (timeline, ten-people figure, arrivals list), `src/sankey.ts`, `src/data.ts`
  (loading, aggregation, colour tokens), `src/styles.css` (all colours at the top).
- `data/data.json` — `{ generated, countries:{<label>:<payload>}, pending, default, shared }`.
  `sync-data.mjs` copies it to `public/` before dev/build.
- `scripts/refresh_dtm.py` — builds `data/data.json` from the DTM workbooks in `scripts/`.
- `CHANGES.md` — what changed in each version. `DESIGN.md` — the original September 2026 plan,
  kept as history; where it differs from this file, this file is right.

## Decisions to keep
- **Scope: Yemen, from 1 January 2026 with no end date** (`START_YEAR`). The DTM API has no 2026 data for Yemen and only serves present
  IDP stock, so both datasets come from workbooks. `MENA_API_COUNTRIES` is empty on purpose.
- **Values are households in both datasets.** People = households × `hh_to_people`.
- Figures count recorded displacements, not people currently displaced. Keep that source note.
- The app opens on the circle, the whole recorded period, West Coast Escalation, light theme.
- Areas with no arrivals are blank, not pale blue. Colours are checked for colour-blind
  separation in light and dark; re-check if you change them.

## Data schema (per dataset payload)
Common: `country, label, subtitle, iso, metric_type ("flow"|"stock"), unit, hh_to_people,
weeks:[{i,start,end,label}], perweek:[…], gov:{pc:{name,lat,lon}},
geo:<ADM1 FeatureCollection, properties.pc/name>`.

`perweek[i]` = `{ i, total, dest:{gov_pc:value}, flows:[{o,d,hh}],
reasons:{label:value} }`.  (`hh` is the value in that dataset's `unit`.)

**Yemen only** adds district drill-down:
- `perweek[i].dflows:[{og,od,dg,dd,hh}]` — origin/dest gov+district pcodes.
- `dcent:{dist_pc:{name,lat,lon,g}}` — district centroids.
- `adm2:<FeatureCollection>` — every district (props `pc`, `name`, `g` = gov pcode).
  Unmatched districts get `pc` = `"x"+shapeID`. The app builds `dgeo[gov]` from this on
  load (for govs in `dbbox`) and draws other govs' districts dashed as context.
- `dbbox:{gov_pc:[minx,miny,maxx,maxy]}` — its keys are the drillable govs (zoom is computed
  from the districts with arrivals, see `fitGov`).
- `people_basis:"reported"|"estimate"` — the West Coast Escalation workbook also gives
  individuals, so `hh_to_people` is its individuals ÷ households (6.0 so far); RDT records
  households only, so people are estimated at × 6.
- When both datasets share geography, `geo`/`adm2` live once in top-level `shared`.

**Boundaries:** ADM2 is coverage-simplified (`GEO_TOL`) and governorates are the union
of their districts, so gov and district borders always coincide. Don't simplify
features one by one — that is what made borders misalign.

## How the app renders (src/main.ts)
- `state.view` = `circle` (default) or `map`. The circle is drawn over the map by `drawCircle()`; use
  `showCircle()` before touching map-only behaviour. Places on the ring come from `planCircle()`, computed
  over the whole dataset so they keep their position; under 520px it groups by governorate only.
- Weeks run Sunday–Saturday; the first is cut to start on 1 January 2026 (`week_grid()`).
- `data_to` (per dataset) is the last date with data; it marks the last week as unfinished.
- `state.period` = 0 (all) or last N weeks; `state.week` = one week picked on the timeline,
  which overrides the period. Always go through `shownWeeks()`.
- `render()` → `buildGov`/`buildDist` (arrow scene) → `mapLayers()` → `updatePanels()` →
  `updateChrome()`.
- Origin colours come from `mainOrigins()`: top 3 over the whole dataset, others grey. Keep
  it independent of the period so areas are never repainted.
- In single-week mode, scales come from `weekMax()` so weeks can be compared.
- `?debug` exposes `window.__dm` for screenshots.

## TODO (in priority order)
1. **Returnees / onward-movement layers** — the RDT workbook has `Returnees` and `WhoLeft`
   sheets that are not used yet.
2. **UNICEF logo.** The palette is in place; `.brand-mark` in `src/styles.css` is a placeholder.
3. **API countries, only if they come back into scope.** They are `metric_type:"stock"`
   (present IDPs per round, individuals); summing across rounds is WRONG. The app already picks
   one round, latest by default, but no current dataset uses this, so test it first. Reason
   labels differ by source ("Conflict; Insecurity"), and there is no district data.

## Dev workflow
- View: `npm install`, then `npm run dev` → http://localhost:5173. `npm run build` type-checks and builds.
- Refresh data: put the newest workbooks in `scripts/`, then `python scripts/refresh_dtm.py`.
  No key needed. Steps and checks are in README.
- Charts are hand-built SVG/HTML strings; colours are CSS custom properties with light/dark
  values at the top of `src/styles.css`.

## Gotchas
- geoBoundaries files are Git-LFS; fetch the **media** endpoint
  (`media.githubusercontent.com/media/...`) to get real GeoJSON, not the pointer.
- Yemen district names are matched to ADM2 by normalized name within each gov
  (spatial join assigns ADM2→gov first). Unmatched districts fall back to the gov
  centroid — refine the match if new districts appear.
- **"Newest workbook" means newest file time, not the date in the name.** A fresh clone gives
  every workbook nearly the same time, so an old one can win. Check the file names the script
  prints; if one is wrong, move the older workbooks of that kind *and year* out of `scripts/`.
- **Keep each year's last workbook in `scripts/`.** The RDT workbook holds one calendar year, so
  once 2027 data arrives, 2026 is read from the newest workbook that covers it (`load_timeline()`).
- DTM renames the escalation workbook; `ESC_FILES` lists the names the script recognises.
- `public/data/data.json` is a tracked copy of `data/data.json`, made by `npm run dev`/`build`.
  Commit both together.
- Never commit `.env` / `dtm_key.txt` (already gitignored). Rotate the key if leaked.
