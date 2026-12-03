# Bulk import from an IIIF manifest

This guide is for the **project owner**. It walks through registering one item (tens to hundreds of
images) so that when participants open it, **character boxes and reading candidates are already there**.

The "Detect characters" button in the app works on one image at a time. For larger items it is faster
to detect on your own computer and load the results with the CLI (the command-line tool in `cli/`).

The rules for each input format are in [IMPORT_FORMAT.md](IMPORT_FORMAT.md). This guide covers the
order of steps and the places people trip up.

## What you end up with

- One more item in the item list, with thumbnails for every image
- Each image has character boxes, reading order and a reading (the top single-character recognition
  result). They are marked as imported (unchecked), separate from human corrections
- The item's metadata panel shows the manifest's bibliographic fields

## What you need

| Item | Required | Notes |
|---|---|---|
| IIIF manifest URL (Presentation API v2 or v3) | yes | Each canvas needs an IIIF Image API service, so smaller images can be fetched |
| API key | yes | Issue it on the account page (`/account`). Store it in 1Password and pass it with `op read`; the plain value is shown only once |
| Python 3 with onnxruntime, Pillow, numpy | yes | For bulk detection. Models are downloaded on first run |
| Extra metadata as CSV | no | Fields the manifest lacks ([IMPORT_FORMAT.md](IMPORT_FORMAT.md) §4.2) |

**You do not need to provide images.** The app does not store images; it reads them from the IIIF server.

## Overview

```
1. Register the manifest in the app      → the item and its images exist, with metadata
2. Detect on a few images first          → a JSONL file and a write estimate
3. Check the estimate
4. Detect all images
5. Import with the CLI (--dry-run first) → boxes and readings appear on the images from step 1
6. Check in the app
```

Step 1 is done in the app because the metadata and thumbnails go in right away and the source manifest
is recorded. A CLI-only route exists too (see "Registering without the app").

---

## 1. Register the manifest in the app

1. Open the project and choose to add images
2. Paste the manifest URL. The item title is filled from the manifest label
3. Settle the title here and **note it down**: step 5 must use exactly the same title
4. Register. Each image's size is measured, so this takes longer for larger items

The item id is the part after `/sources/` in the item page URL. If the metadata did not come in, you can
load it later: `shiryo-studio metadata --source <item id> --iiif`.

## 2. Detect on a few images first

The tool is `scripts/bulk_detect/detect_manifest.py`. It uses **the same models, thresholds and reading
order** as "Detect characters" in the app. The only difference is that images are fetched from IIIF at
3,000 px on the long side. Detection runs at 1,280 px either way, so boxes are the same; only the crops
used for recognition are smaller.

```sh
python3 -m venv .venv
source .venv/bin/activate
pip install onnxruntime pillow numpy
python3 scripts/bulk_detect/detect_manifest.py --manifest '<manifest URL>' --start 0 --count 3 --out ./work/<item>.jsonl
```

At the end it prints an estimate of rows written. After a trial on a few images it also prints the
estimate for the whole manifest at the same density. A full run on one volume (歴代亀鑑 上) gave:

```
61 images / 5,177 characters (85 per image)
about 26,068 rows written (1 character = 1 + 4 index rows, 1 image ≈ 3 rows)
```

Main options:

| Option | Meaning |
|---|---|
| `--start` / `--count` | Which images to process (0-based; `--count 0` means to the end) |
| `--fetch-size` | Long side in px of the image fetched from IIIF (default 3,000) |
| `--no-recognize` | Boxes only, no readings |
| `--topk 5` | Write the top 5 reading candidates. **The import uses only the first** |
| `--cache-dir` | Where images and models are cached (default: `bulk_detect_cache` next to `--out`) |

## 3. Check the estimate

Production data is in Turso ([TURSO.md](TURSO.md)). Rows written count index entries, not just
characters: about **5 rows per character**. One volume of about 5,000 characters is about 26,000 rows.

Turso's free plan limits rows written per month, so check the usage on the Turso dashboard before a large
import. If an import is large, split it with `--start` / `--count` and spread it over several days.

## 4. Detect all images

If the estimate is fine, run to the end with `--count 0`:

```sh
python3 scripts/bulk_detect/detect_manifest.py --manifest '<manifest URL>' --out ./work/<item>.jsonl
```

The output is one JSON line per image ([IMPORT_FORMAT.md](IMPORT_FORMAT.md) §1). Coordinates are in
full-size pixels and each image is keyed by its IIIF canvas id, so **it matches the images registered in
step 1**.

## 5. Import with the CLI

Install the CLI first if needed (`cd cli && pip install -e .`).

```sh
export SHIRYO_STUDIO_URL=<site URL>
export SHIRYO_API_KEY="$(op read 'op://Personal/shiryo-studio/api_key')"
shiryo-studio projects
shiryo-studio import ./work/<item>.jsonl --project <project id> --title "<title from step 1>" --dry-run
shiryo-studio import ./work/<item>.jsonl --project <project id> --title "<title from step 1>"
unset SHIRYO_API_KEY
```

- `projects` shows the project ids
- `--dry-run` sends nothing and prints counts. Check that the image and character counts match step 4
- When it finishes it prints how many images were new and how many were updated. **"New: 0"** means the
  import landed on the images from step 1

**`--title` must match the title from step 1 exactly.** Otherwise a second item is created with its
own copy of the images, and the characters go there; the item from step 1 stays empty.

## 6. Check in the app

- The item list shows the expected image and character counts
- Open two or three images: boxes sit on the characters, and reading order runs from the right-hand
  column to the left
- The metadata panel shows the bibliographic fields

### Optional: link a report

To attach a PDF (for example, a report comparing detection with an existing transcription), do not
upload it to the app. Share it elsewhere and add its URL as a link in the item's metadata, either in the
metadata panel or with a CSV:

```csv
source_title,link:Report
<title from step 1>,https://drive.google.com/file/d/.../view
```

```sh
shiryo-studio metadata --project <project id> --file report-links.csv --dry-run
shiryo-studio metadata --project <project id> --file report-links.csv
```

Make sure participants can open the shared file; otherwise the link appears but leads nowhere.

---

## Registering without the app

You can skip step 1 and run only the `import` in step 5; the item and its images are created if no item
with that title exists. Two things then need doing by hand:

- **Metadata is not loaded.** Find the item id in the page URL and run
  `shiryo-studio metadata --source <item id> --iiif --manifest '<manifest URL>'`
- **The source manifest is not recorded,** so later `metadata --iiif` runs also need `--manifest`

## Things to know

**Choose the project before step 1.** Items cannot yet be deleted from the app or the API, so a trial
import stays where it lands. To try the steps out, use local development (README) instead.

**Importing twice does not duplicate, and human work is kept.** Importing the same JSONL again replaces
only machine-made boxes. Characters a person has checked or rejected stay. Each run still uses writes.

**The same manifest can go into more than one project.** Since migration 0035, images are matched within
one item (by IIIF canvas id, or image URL), not across the whole database.

**Reading candidates from `--topk` are not imported.** Only the first reading is stored.
