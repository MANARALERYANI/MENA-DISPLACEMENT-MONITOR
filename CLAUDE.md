# CLAUDE.md — context for continuing this project in Claude Code

## What this is
A static dashboard of IOM DTM internal displacement in Yemen, built with Vite + TypeScript +
deck.gl (no map tiles, no CDN, no chart library). Two datasets, switched in the header.
`legacy/index.v0.html` is the old single-file version, kept for reference only.

## File map
- `index.html` — page skeleton; `src/main.ts` — state, camera, layers, panels, timeline.
- `src/arrows.ts` — arrows, loops and place names on a 2D canvas over the map.
- `src/circle.ts` — the opening view: circular origin → destination plot (plain SVG, no deck.gl).
- `src/charts.ts` (timeline, ten-people figure, arrivals list), `src/sankey.ts`, `src/data.ts`
  (loading, aggregation, colour tokens), `src/styles.css` (all colours at the top).
- `data/data.json` — `{ generated, countries:{<label>:<payload>}, pending, default, shared }`.
  `sync-data.mjs` copies it to `public/` before dev/build.
- `scripts/refresh_dtm.py` — builds `data/data.json` from the DTM workbooks.

## Data schema (per country payload)
Common: `country, iso, metric_type ("flow"|"stock"), unit, hh_to_people,
weeks:[{i,start,end,label}], perweek:[…], gov:{pc:{name,lat,lon}},
geo:<ADM1 FeatureCollection, properties.pc/name>`.

`perweek[i]` = `{ i, total, dest:{gov_pc:value}, flows:[{o,d,hh}],
reasons:{label:value} }`.  (`hh` is the value in that country's `unit`.)

**Yemen only** adds district drill-down:
- `perweek[i].dflows:[{og,od,dg,dd,hh}]` — origin/dest gov+district pcodes.
- `dcent:{dist_pc:{name,lat,lon,g}}` — district centroids.
- `adm2:<FeatureCollection>` — every district (props `pc`, `name`, `g` = gov pcode).
  Unmatched districts get `pc` = `"x"+shapeID`. The app builds `dgeo[gov]` from this on
  load (for govs in `dbbox`) and draws other govs' districts dashed as context.
- `dbbox:{gov_pc:[minx,miny,maxx,maxy]}` — its keys are the drillable govs (zoom is computed
  from the districts with arrivals, see `fitGov`).
- `people_basis:"reported"|"estimate"` — West Coast Escalation reports individuals
  (IOM: HH × 6); RDT records households only, so people are estimated.
- When both datasets share geography, `geo`/`adm2` live once in top-level `shared`.

**Boundaries:** ADM2 is coverage-simplified (`GEO_TOL`) and governorates are the union
of their districts, so gov and district borders always coincide. Don't simplify
features one by one — that is what made borders misalign.

## How the app renders (src/main.ts)
- `state.view` = `circle` (default) or `map`. The circle is drawn over the map by `drawCircle()`; use
  `showCircle()` before touching map-only behaviour. Places on the ring come from `planCircle()`, computed
  over the whole dataset so they keep their position; under 520px it groups by governorate only.
- `data_to` (per dataset) is the last date with data; it marks the last week as unfinished.
- `state.period` = 0 (all) or last N weeks; `state.week` = one week picked on the timeline,
  which overrides the period. Always go through `shownWeeks()`.
- `render()` → `buildGov`/`buildDist` (arrow scene) → `mapLayers()` → `updatePanels()` →
  `updateChrome()`.
- Origin colours come from `mainOrigins()`: top 3 over the whole dataset, others grey. Keep
  it independent of the period so areas are never repainted.
- In single-week mode, scales come from `weekMax()` so weeks can be compared.
- `?debug` exposes `window.__dm` for screenshots.

## TODО (in priority order)
1. **Stock mode for API countries.** They are `metric_type:"stock"` (present IDPs,
   monthly rounds, individuals). Summing across rounds is WRONG. Build:
   - a period control that, for stock, selects a reporting round (default latest)
     instead of "last N weeks", and shows the round list;
   - KPIs/bar/flow off the selected round's snapshot; trend = stock over rounds;
   - then enable these countries in the dropdown (currently gated to "pending" in
     `init()` by `metric_type!=='stock'`).
2. **Reason labels** differ by source ("Conflict Reasons" in Yemen vs "Conflict" in
   the API, and compound "Conflict; Insecurity" strings). Normalize for the
   conflict KPI.
3. **District drill for API countries** needs ADM2 data — the DTM API is admin1
   only; would require the admin2 endpoint or a COD admin2 join. Optional.
4. **UNICEF branding** option (swap the placeholder blue/orange for UNICEF cyan +
   logo). Palette tokens live at the top of `index.html`.
5. **Returnees / onward-movement layers** — the Yemen Excel has `Returnees` and
   `WhoLeft` sheets not yet surfaced.

## Dev workflow
- View: `npm install`, then `npm run dev` → http://localhost:5173. `npm run build` type-checks and builds.
- Refresh data: `cd scripts && python refresh_dtm.py` (needs the key + deps in README).
- Charts are hand-built SVG/HTML strings; colours are CSS custom properties with light/dark
  values at the top of `src/styles.css`.

## Gotchas
- geoBoundaries files are Git-LFS; fetch the **media** endpoint
  (`media.githubusercontent.com/media/...`) to get real GeoJSON, not the pointer.
- Yemen district names are matched to ADM2 by normalized name within each gov
  (spatial join assigns ADM2→gov first). Unmatched districts fall back to the gov
  centroid — refine the match if new districts appear.
- Never commit `.env` / `dtm_key.txt` (already gitignored). Rotate the key if leaked.
