# v1.3: the circle, and data to mid-December (2026-12-22)

- **New opening view: a circular origin → destination plot.** Districts sit around a ring,
  grouped by governorate. Each arrow starts wide on the solid part of the ring, where people
  left, narrows, and ends in a pointed head at the pale part, where they arrived. It opens
  with the 25 largest routes; Top 50 and All show the rest. Hover a route or place to isolate
  it, click a governorate name to open it. The map is one click away under **View**.
- On phones and small windows the circle shows governorates only, so it stays readable.
- **Data:** West Coast Escalation to 15 December (IOM dataset of 16 December) and Rapid
  Displacement Tracking to 19 December 2026.
- The app now opens on the whole recorded period instead of the last four weeks, and dates
  shown are those that have data.
- The source note says the figures count recorded displacements, not people currently displaced.

# v1.2: easier to read, week-by-week playback (2026-12-22)

- **Headline panel.** People displaced in large type, then "of every 10 people": how many
  stayed in their own governorate and how many moved to another. Main origin and main
  destination sit below it.
- **Timeline under the map.** Weekly columns replace the small trend chart. Click a week (or
  use ← / →) to show only that week; ▶ plays the weeks in order. While single weeks are
  shown, colour and width scales stay fixed to the busiest week, so weeks are comparable.
  A last week that had not ended when the data was built is striped.
- **Arrow colours mean something.** The three largest origins over the whole dataset have a
  fixed colour and all others are grey, so changing the period never repaints an area. The
  colours were checked for colour-blind separation in light and dark.
- **Flat arrows** with a clear rim replace the glossy ones, and they draw themselves in when
  the selection changes. The default is now Top 10. Top destinations carry name + number tags.
- **From → to diagram** covers all movement: smaller places are grouped as "Other" instead
  of being left out, and district arrivals now match the arrivals list.
- Areas with no arrivals are blank instead of pale blue. District view frames the districts
  where people arrived. The header shows the date the data was built, not the end of a week
  that had not finished.

# v1.1: visual and interaction overhaul (2026-10-03)

This is a separate copy of the app. The original v1.0 folder was not touched. The data
pipeline (`scripts/refresh_dtm.py` → `data/data.json`) is unchanged, so both versions read
the same `data.json`.

## Arrows: rebuilt from scratch (`src/arrows.ts`)

**What was wrong in v1.0:** arrows were deck.gl `ArcLayer` arcs (raised into 3D) with a
separate billboard arrowhead icon. The head pointed along the straight line between the
two places, not along the curve, and the arc's apparent shape changed with zoom. So when
you zoomed in, heads came loose from the arcs and pointed the wrong way.

**v1.1:** every arrow is redrawn each frame in screen space, on a 2D canvas over the map:
- **Bends consistently.** Each route is a smooth curve whose bend is a fixed share of its
  on-screen length, so it keeps the same shape at every zoom. A→B and B→A bow to opposite
  sides, so return flows never sit on top of each other.
- **Head and body are one shape.** The arrowhead is built into the same outline as the
  body, so it always follows the curve. Short arrows shrink their head so it never takes
  over the whole arrow.
- **3D look:**
  - a soft ground shadow along a flatter curve; the ends touch the ground and the middle
    lifts off. The higher an arrow floats, the softer its shadow;
  - a slim tail that widens toward the head, with a colour gradient from tail to head;
  - a glossy highlight on the side facing the light and a darker core shade, so each
    arrow reads as a rounded tube;
  - a lit facet on the arrowhead and a crisp rim.
- **Same widths everywhere.** Width is in pixels, proportional to √households, on one
  scale shared by routes and within-area loops. Arrows grow gently as you zoom in (capped)
  instead of turning into blobs or hairlines. The legend draws its sample arrows with the
  same geometry and current zoom.
- **Direction cue.** Soft light pulses travel toward the head. Pause them with the ⏸
  button; they're off automatically if the system has *reduce motion* turned on.
- **Within-area movement** is a circular arrow drawn in the same style.
- **Deep zoom works.** Long routes whose two ends are both off-screen still render as
  they cross the view.
- **Labels** are drawn on the same canvas, in sync with the map. Overlapping labels are
  dropped by importance instead of being nudged off their places. The top destinations
  also show their arrival totals.

## Consistent zoom and pan
- One camera model: the country fit sets the zoom range (about one level out, up to
  zoom 11 in), and panning stays near the country. Every programmatic move (fit, drill,
  back) uses the same fly-to.
- The frame hugs the mainland; offshore islets no longer push the country off-centre.
  Fitting also leaves room for the floating controls.
- Scroll zoom is calmer (about 0.4 levels per wheel notch). Double-click zoom is off,
  because a single click drills in and the two clashed.
- Resizing the window re-frames the map, unless you have moved it yourself.

## Map controls (all on the map, in one style)
- **Top-left:** breadcrumb with a back button (Yemen › Taiz districts).
- **Top-right:** zoom in, zoom out, fit to view; pause/play animation.
- **Bottom-left:** a compact one-line legend: arrivals colour scale with its values,
  arrow-width samples with values, the within-area symbol, and "showing N of M routes".
  It collapses to a "Legend" button on phones.
- **Bottom-right:** **Arrows: Top 10 / Top 20 / All.** You choose how many routes to draw.

## Interaction rules
- **Hover an arrow:** it lights up and glows, the others fade, and a tooltip shows the
  route, households, indicative people and share of all movement.
- **Click an arrow:** it stays highlighted. Click it again, or press **Esc**, to release
  it. On touchscreens a tap also opens the details.
- **Click an area:** drills into its districts. In district view, clicking a neighbouring
  governorate switches to it. **Esc** or **‹** goes back.
- **Linked panels:**
  - Top movements (Sankey) ↔ map arrows: hovering one highlights the other.
  - Arrivals list ↔ map areas: hovering a row highlights the area and fades routes that
    don't touch it; clicking a row drills in.
- **Keyboard:** `+` / `−` zoom, `0` fit, `Esc` release the highlight or go back.
- Map clicks are now detected from pointer events, so they behave the same with mouse,
  pen and touch, and never fire at the end of a drag. In v1.0, deck's click recogniser
  did not fire reliably.

## Side panel
- KPIs: households, indicative people, **top destination**, and conflict share (or the
  number of areas receiving people).
- "Arrivals by governorate/district" is now a ranked, clickable list instead of a static
  chart.
- The trend chart shades the selected period and labels the peak. The selected date range
  is shown next to the Period control.

## Other
- District view: a land base under the drilled governorate, so districts without data
  aren't holes, plus a crisp outline. Inflows from other governorates are drawn slimmer
  and lighter than the district-to-district routes.
- Light/dark choice is remembered. On narrow screens the map comes first and the side
  panel follows below it.
- `?debug` in the URL exposes internals for automated screenshots. It has no effect
  otherwise.

## Files changed
`index.html`, `src/main.ts`, `src/styles.css`, `src/charts.ts`, `src/data.ts`,
`src/types.ts`, `src/arrows.ts` (new), `package.json` (version 1.1.0), `.gitignore`.
`src/sankey.ts` has minor styling tweaks only.

The data, fonts, pipeline scripts and docs are unchanged copies.

## Run
```
npm install
npm run dev      # http://localhost:5173
npm run build    # static site in dist/
```
