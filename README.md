# MENA Displacement Monitor

An interactive dashboard of internal displacement in Yemen since 1 January 2026, built on **IOM DTM**
data. It opens on a headline in plain numbers and a circular plot of who went where. A flow
map (governorate → district) is one click away, and a timeline plays the movement week by week.

Live site: https://manaraleryani.github.io/MENA-DISPLACEMENT-MONITOR/

Two datasets, switched in the header, both counted in households:

- **West Coast Escalation** (opens first): recorded daily.
- **Rapid Displacement Tracking (RDT)**: published weekly.

Other MENA countries are out of scope for now: the DTM API gives present displaced population
per round, not weekly movement, and has little or no 2026 data for them.

Built with Vite + TypeScript + deck.gl, no map tiles or external services. The only
runtime input is `data/data.json`.

## Before you change or redeploy anything
GitHub's `main` branch is the master copy. Sync first, every time:
```
git status                       # should show nothing uncommitted
git pull --ff-only origin main
```

## Project structure
```
mena-displacement-monitor/
├── index.html, src/      The app (Vite + TypeScript); reads data/data.json
├── data/
│   └── data.json         Current data (both Yemen datasets)
├── scripts/
│   ├── refresh_dtm.py    Reads the workbooks → writes data/data.json
│   └── … .xlsx           IOM DTM source workbooks (West Coast Escalation and RDT)
├── .github/workflows/    Publishes the site on every push to main
├── reference/            The static poster (PNG/PDF) for context
├── .env.example          Only for the DTM API, which is not used at the moment
├── .gitignore            Ignores .env, dtm_key.txt, caches
├── CHANGES.md            What changed in each version
├── README.md
└── CLAUDE.md             Architecture + TODOs for continuing in Claude Code
```

## Run it locally
Needs Node.js. From the project folder:
```
npm install      # once
npm run dev      # http://localhost:5173, reloads on save
```
`npm run build` makes the deployable `dist/`; `npm run preview` serves it locally.
**View** switches between the circle and the map. Click a governorate to see its districts;
press Esc or the back arrow to return. Click a week on the timeline to show only that week.

## Refresh the data
Both datasets are built from IOM DTM **workbooks** that you download by hand. No API key is
needed.

1. Sync from GitHub (see above).
2. Install the Python packages, once: `pip install pandas geopandas shapely openpyxl requests`
   (shapely 2.1 or newer).
3. From [dtm.iom.int/datasets](https://dtm.iom.int/datasets?f%5B0%5D=dataset_country%3A85&f%5B1%5D=dataset_published_date_1%3A2026)
   (Yemen; change the year filter when needed), download the latest of each into `scripts/`:
   - *"Rapid Displacement Tracking (RDT) Dataset … District Level.xlsx"*
   - *"Emergency Displacement Tracker … .xlsx"*, the West Coast Escalation data (earlier issues
     were called "Displacement Caused by Escalation in the West Coast" or "… in Western Yemen")

   Keep the last workbook of each year in `scripts/`. The RDT workbook covers one calendar year,
   so once there is 2027 data, 2026 is still read from its own workbook.
4. Build the data. This needs internet access, to fetch the boundaries from geoBoundaries:
   ```
   python scripts/refresh_dtm.py
   ```
5. **Check the file names it prints.** The script takes the file with the newest *file
   time*, not the newest date in its name, and after a fresh clone all workbooks have nearly
   the same time. If it picked an old one, move the older workbooks of that kind and year out
   of `scripts/` and run it again.
6. Run `npm run dev` and check the end date and totals of both datasets, then `npm run build`.
7. Commit the new workbooks, `data/data.json` and `public/data/data.json`. Pushing to `main`
   publishes them.

## Publishing
`.github/workflows/deploy.yml` builds the app and publishes it to GitHub Pages on every push
to `main`. The **Actions** tab shows each deploy. There is no `gh-pages` branch or deploy
script.

To push something without redeploying, such as a documentation change, add `[skip ci]` to the
message of the last commit you push. It goes live with the next normal push.

This repository is public: never commit keys, passwords or private information. `.env` and
`dtm_key.txt` are gitignored.

## Data & method notes
- **Households vs people**: both datasets are counted in *households*. For West Coast
  Escalation, people are as published by IOM (about 6 per household). RDT records households
  only, so people are an estimate (× 6, an assumed average household size).
- **What is counted**: recorded displacements, not people currently displaced. Someone
  displaced twice may be counted twice. Weeks can be added together.
- **Unfinished weeks**: a last week that had not ended when the data was built is striped.
- **Source**: IOM DTM — West Coast Escalation and Rapid Displacement Tracking datasets. Boundaries:
  geoBoundaries (gbOpen). Prepared for UNICEF.
