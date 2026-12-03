# Place-point review (`workflow = 'geo'`) — design

Status: steps 1–4 implemented and checked on the local server in Chrome (2026-11-19). Rows written measured (2026-11-19, see "Rows written"). The production migration and deploy remain. Branch `geo-review`.

A screen in Shirushi for checking the map point of each place name, one item at a time.
The first use is the shrines and temples of the 鎌倉遺文 place-name list
(a separate geocoding repository, notes in `docs/notes/geocoding.md`, sections 2026-11-19 and 2026-11-20).
The model to copy is the 校異 review (`docs/notes/koui-review.md`): the work-in-progress claim,
"continue from where you left off", the progress page, and the save check that refuses stale writes.

## Why

- The reviewer at the 史料学協創センター judged 50 points by hand (2026-11-19): 34 of 50 were right.
  Their main request: shrines and temples should sit on the building, not on the 大字 point,
  and this needs **a procedure to check and fix each item on a map**.
- `geolod_shrines.py` now finds building points in GeoLOD for 467 of the 755 shrines and temples (decided).
  The rest need a person: 20 with several same-name candidates (multiple), 23 with only a partial-name match,
  244 with no match, 1 with no current point. The decided ones still need a quick look
  (高山寺 matched a different temple 7.9 km away).
- Without a screen, the reviewer works in a spreadsheet: they cannot see the candidates on a map,
  cannot place a point by clicking, and two people can fix the same row without knowing.

## What the reviewer sees

One item per screen. Left: the text. Right: the map.

```
┌──────────────── header: 巻 5 · 12 / 72 · progress bar · [one-line help] ────────────────┐
│ 東大寺                         auto: decided       │                                     │
│ 現奈良県奈良市雑司町に所在。…   (identification)   │      MapLibre + 地理院タイル         │
│ terms: 東大寺 · 大華嚴寺 · …                        │                                     │
│                                                   │   ○ current point (C)               │
│ Candidates                                        │   ① ② GeoLOD candidates             │
│  ① 東大寺  nrct-poi  1.13 km from C   [select]     │   ★ the chosen point                │
│  ② 東大寺  nihu-placename  0.84 km     [select]     │                                     │
│                                                   │  [標準] [淡色] [写真]  [fit all]     │
│ ✓ Accept ①     ⌖ Place on map     – No point      │                                     │
│ □ point is the former site (移転前の地点)           │                                     │
│ note: [                              ]             │                                     │
│                                    [← prev] [next →]                                     │
└──────────────────────────────────────────────────────────────────────────────────────────┘
```

- **Map.** MapLibre GL JS with 地理院タイル raster layers: 標準地図 (`std`), 淡色地図 (`pale`, default,
  markers stand out), 写真 (`seamlessphoto`, to see the building itself). Attribution 「地理院タイル」 always shown.
  On open, the map fits the C point and all candidates (with a minimum zoom so a single point is not shown at street level by accident).
- **Markers.** Grey circle = current point (method C, the 大字 / town point). Numbered pins = GeoLOD candidates,
  same numbers as the list. Star = the chosen point. Hovering a list row highlights its pin and the reverse,
  as the koui screen does between lines and boxes.
- **Wikidata is not shown.** The paper uses the Wikidata points as the independent check for these 755 items
  (median 0.067 km). If the reviewer can see them, the reviewed points and the check are no longer independent
  (the same trap the note of 2026-11-19 records). The distance to Wikidata is computed after the review, outside the screen.

### Actions (the buttons do not move, as in koui)

| action | key | result |
|---|---|---|
| Accept the selected candidate | Space (or 1–6 to select, then Space) | point = candidate, source = `geolod:<dict>/<id>` |
| Place on map | P, then click; the star can be dragged | point = clicked lat/lon, source = `manual` |
| Keep the current point | K | point = C point, source = `c_point` (for items that really are an area) |
| No point | N | point empty (answer Q3 of 2026-11-19: leave blank, fix later) |
| Undo (back to unchecked) | U | point back to the automatic one, state back to `imported` |
| Former site flag | F | `site = 'former'` (answer Q2: place at the historical location for now) |

The first button always says what Space will do ("✓ Accept ①", or "✓ Keep current point" when there are no candidates),
so the decided items can be done in one key each. After a save, the screen moves to the next item.
Each saved item gets a red seal like koui (確 = accepted as is, 直 = changed, 無 = no point).

### Entry page (copy of KouiHome)

- Overall: checked / total, accepted as is, changed, no point, today (everyone), you (today, this week, total).
- Per volume (巻 5–10): a card with its count; a 済 seal when done.
- **Filter by automatic status**: all · decided · multiple · partial · none. A reviewer can do the fast decided
  ones in one sitting and the hard ones in another.
- "Continue" picks the next free unchecked item in the order volume → item id, within the current filter.
- **A volume card opens that volume's item list** (number, name, automatic result, checked or not; added 2026-11-19
  before inviting reviewers). Without it a reviewer could not reopen one temple, or start from a chosen volume.
  "Continue in this volume" and the item screen's prev/next stay inside the volume (`?grp=`); a finished volume
  returns to the entry page with the same volume open. Opening an item from the list takes its claim as usual.

## Data

### Why not reuse canvases and chars

The koui review fit the existing model: a page image is a canvas, a line is a char with a box.
Here there is no image, and the coordinates are lat/lon, not pixels. Putting lat/lon into `x1..y2`
would break search, export and every place that assumes pixel coordinates. So this workflow gets its own tables.
The ideas are copied, not the tables: `auto_*` keeps what the machine said, `provenance` says who decided, and the
state lives on the row itself so nothing is stored in the browser.

### Tables (one migration)

```sql
-- one row per place item
CREATE TABLE geo_items (
  id          TEXT PRIMARY KEY,            -- uuid
  project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  item_key    TEXT NOT NULL,               -- 'v5-0001', stable id from the source list
  grp         TEXT NOT NULL,               -- 'v5' (volume); the unit of the per-volume cards
  seq         INTEGER NOT NULL,            -- order inside the project
  name        TEXT NOT NULL,
  detail      TEXT,                        -- identification text (unpublished; project must be private)
  terms       TEXT,                        -- JSON array
  c_lat REAL, c_lon REAL,                  -- current point (method C)
  candidates  TEXT,                        -- JSON array [{n, body, dict, id, lat, lon, from_point_km}]
  auto_status TEXT,                        -- decided | multiple | partial | none | no_point
  auto_lat REAL, auto_lon REAL, auto_source TEXT,   -- what the script chose
  lat REAL, lon REAL, source TEXT,         -- current value; source = geolod:<dict>/<id> | manual | c_point | NULL
  site        TEXT,                        -- NULL | 'former'
  note        TEXT,
  provenance  TEXT NOT NULL DEFAULT 'imported',     -- imported | fixed
  revision    INTEGER NOT NULL DEFAULT 0,
  updated_by  TEXT, updated_at TEXT,
  UNIQUE (project_id, item_key)
);
CREATE INDEX idx_geo_items_order ON geo_items (project_id, seq);
CREATE INDEX idx_geo_items_prov  ON geo_items (project_id, provenance, auto_status);

-- work-in-progress claim, one per item (koui claims are per page)
CREATE TABLE geo_claims (
  item_id    TEXT PRIMARY KEY REFERENCES geo_items(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL, user_id TEXT NOT NULL, claimed_at TEXT NOT NULL
);
CREATE INDEX idx_geo_claims_project ON geo_claims (project_id, claimed_at);
```

- **Claims per item, not per page.** One item takes seconds to a minute, so a claim is the natural unit.
  Same rules as koui: taken on open and refreshed every 5 minutes while active, expire after 30 minutes,
  "Continue" and "next" take the claim in one statement (`INSERT … ON CONFLICT DO UPDATE … WHERE expired or mine`) before opening.
- **No tally table.** The project has 755 rows, so the entry page counts `geo_items` directly
  (about 755 rows read per view). The koui tally (0030) was needed for 126,478 rows; here it would be extra writes for nothing.
  Revisit if a project grows past about 20,000 items.
- **Same limit as koui:** the person and day of a check are the last updater and time of the row.

### Writes

- Import: 755 rows × (1 + 3 indexes) ≈ 3,000 rows, once.
- One review: the item update (1 + indexes ≈ 3) + the claim (≈ 2) ≈ 5 rows. All 755 ≈ 4,000 rows.
  Far below the free tier. To be measured on the local database before the production import.

## API (Hono, `/api/v1`)

| method | path | |
|---|---|---|
| POST | `/projects/{id}/geo-items` | bulk import JSONL (owner only). Upsert by `item_key`; rows already `fixed` keep `lat/lon/source/site/note` and only refresh `auto_*` and `candidates` |
| GET | `/projects/{id}/geo-items?status=&grp=` | list (entry page, prev/next) |
| GET | `/geo-items/{id}` | one item |
| PATCH | `/geo-items/{id}` | save. Body has `expect: {revision}`; a different revision → 409 with the current value and who changed it, nothing written. Saves of one item are queued in the screen, as in koui |
| POST | `/geo-items/{id}/claim`, DELETE same | take / release the claim |
| POST | `/projects/{id}/geo-next?status=&grp=` | pick and claim the next free unchecked item |
| GET | `/projects/{id}/geo-export` | JSONL: `item_key, lat, lon, source, site, note, auto_status, auto_source, changed, updated_by, updated_at` |

## Input and output

- **In:** a small script in `kamakura-ibun-geo` (`scripts/make_studio_geo.py`) reads
  `data/work/geolod_shrines.jsonl` and adds the C point from `data/work/vol{v}_C_trace.jsonl`
  (the jsonl has `from_point_km` but not the C point itself). It numbers the candidates and writes the import JSONL.
  It does not copy `wikidata_km` / `c_point_wikidata_km` (see "Wikidata is not shown").
- **Out:** the export JSONL goes to `kamakura-ibun-geo/data/work/geo_review.jsonl`.
  `export_kml.py` then prefers a reviewed point over the automatic one, and keeps `source` as provenance
  (a GeoLOD ID, or "manual"). The distance to Wikidata for the reviewed points is computed there, for the paper.
- **The data is unpublished** (`kamakura-ibun-geo/README.md`: the original list and everything with the
  identification text stays private). The project must be private, members by invitation only, and the
  workflow must not appear in any public listing or feed (check `jsonapi-feed` and the search page).

## Front end

- Route: a `geo` project opens its own entry page and item screen, as `koui` does
  (`web/src/app/[locale]/projects/[id]/geo/GeoHome.tsx`, `web/src/app/[locale]/geo-items/[id]/GeoClient.tsx`,
  `GeoMap.tsx`), registered in the SPA router `web/src/spa/routes.tsx` next to the koui pages
  (the app is a Vite SPA now; the `app/[locale]` folders only hold the components). Other projects do not change.
- `projects.workflow` gets the value `'geo'` (0022 added the column; no new column needed).
- Package: `maplibre-gl` (BSD-3-Clause, no install scripts, MapLibre organisation). Pin an exact version
  published at least 7 days earlier (6.17.0 as of today; 6.19.0 came out on 2026-11-17).
  Load it only on the item screen (dynamic import), so other pages do not carry it.
- Tiles: `https://cyberjapandata.gsi.go.jp/xyz/{pale|std|seamlessphoto}/{z}/{x}/{y}.{png|jpg}`.
  They return `Access-Control-Allow-Origin: *` (checked 2026-11-19), so WebGL can draw them.
  The current CSP (`web/public/_headers`) only sets `frame-ancestors`, so no change is needed.

## Rejected

- **Reuse canvases / chars** — see "Why not reuse". 
- **Leaflet** — lighter, but the user asked for MapLibre, and MapLibre can later show vector tiles
  (地理院 vector tiles, historical boundary data) without a second library.
- **Claims per volume** — one person would hold 72–223 items for 30 minutes; others could not help with the same volume.
- **Showing Wikidata as a fourth marker** — breaks the independence of the evaluation.
- **Editing in a shared spreadsheet** — no map, no claims, no record of who changed what.

## Decisions (2026-11-19, with the user)

1. "Continue" goes in volume → item order, within the status filter. Hard items are not put first by default.
2. No GeoLOD search on the screen in the first version. Items that need another name get a note and go back to the script.
3. Reviewers: start with the reviewer at the 史料学協創センター. Adding other reviewers or the maintainer later is only an invitation.

## Rows written (measured 2026-11-19)

Measured with `web/scripts/geo-rows-written.ts` (the real storage code on a fresh local D1, summing
`meta.rows_written`; usage in the file header), with the full import file (755 items):

| Operation | Rows written |
|---|---|
| Import, first time | 3,775 (755 x 5: the row, the primary key, the `(project_id, item_key)` key, 2 indexes) |
| Import again (nothing or 20 items reviewed) | 2,265 (755 x 3) |
| "Continue" (pick + claim) | about 3 per item |
| Open the item (claim again), and every 5 minutes while open | about 2 |
| Save | 2 |
| Stale save (refused), progress page, item list | 0 |

One review is about 7–10 rows, so all 755 items are about 5,000–8,000 rows, spread over days.
With the first import the whole job stays under 15,000 rows: about 15% of one day of the D1 free quota
(100,000 rows a day for the account), and far less of a monthly quota. No batching or chunking by day is needed.
Re-importing writes every row again (2,265), so do it only when the script output has changed.

The measurement also found 2 items (v9-0235, v10-0439) whose C point was the source's "no coordinate"
mark 999.9; the import refused the whole file. `make_studio_geo.py` now writes those as no C point.

## Steps

1. Import script in `kamakura-ibun-geo` and a sample of 30 items (10 decided, 10 multiple/partial, 10 none).
2. Migration, storage and API with tests (claims, 409, import that keeps reviewed rows).
3. Item screen with the map; check on the local server with the sample (Chrome).
4. Entry page and export.
5. Measure rows written on the local database; then the production migration (the user runs it) and the deploy.
