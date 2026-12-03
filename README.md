# Shirushi

[日本語](README.ja.md)

Shirushi is a web application for annotating and proofreading images of historical documents.
You register image URLs (or IIIF manifests), **an AI model running in the browser proposes regions**,
people check and correct them, and only approved results are exported as training data.

**The target is not fixed.** What to look for and what to record is set **per project**.
Characters (with readings and reading order), *kaō* (written seals / monograms), faces, seals and
pictorial motifs are only examples of tasks built with those settings. The tool itself is a place
where people confirm whether a box proposed by a detector really is an instance of a class,
and that shape stays the same when the target changes.

- **Images are never stored.** Only the URL, size, hash and a thumbnail are kept.
- **Inference runs in the browser.** Images are not sent to any external server.
- **"No" is kept too.** A rejection is not a deletion; it stays as a hard negative with a reason.
- **The machine's original output is kept.** The pair "the machine said this, a person corrected it to that" becomes training data.
- **Each project defines its own task.** Layers, the list of classes, rejection reasons and detectors are set per project.
- **Japanese and English UI, light and dark themes.**
- **The UI and the CLI use the same API.** Bulk registration goes through REST with an API key.

The production instance runs at https://shirushi.ldas.jp.

## Documentation

| Document | Read it when you want to |
|---|---|
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | set up your own instance on Cloudflare (configuration, secrets, database, deploy, administration) |
| [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) | run the app on your machine and change the code |
| [docs/GUIDE.md](docs/GUIDE.md) | learn how to use the app: projects, images, detection, review, export, CLI |
| [docs/USAGE.md](docs/USAGE.md) | read the detailed user manual (Japanese) |
| [docs/DATA_MODEL.md](docs/DATA_MODEL.md) | understand the data structures and the authorization contract (Japanese) |
| [docs/IMPORT_FORMAT.md](docs/IMPORT_FORMAT.md) | prepare data for the CLI import and read the export format (Japanese) |

Some design notes under `docs/` are still in Japanese. They will be translated as they are revised.

## How it is built

```
web/               Vite + React single-page app (the screens), and the shared domain,
                   storage and API route code. Also contains an older Next.js build (not deployed).
workers/api/       Cloudflare Worker (Hono). Serves /api/* and the built screens (Workers Assets).
workers/img-proxy/ Optional image CORS proxy (Cloudflare Worker).
cli/               Python CLI for bulk import, export and search.
web/migrations/    Database schema (SQLite / libSQL), applied in order.
```

- **Hosting:** one Cloudflare Worker. Page loads are served as static files and do not start the Worker;
  only `/api/*` runs code. This keeps a small instance within the Cloudflare free plan.
- **Database:** [Turso](https://turso.tech) (libSQL). Cloudflare D1 is still supported as a fallback
  when `TURSO_DATABASE_URL` is not set (`web/src/storage/index.ts`).
- **Login:** Google OAuth, and optionally an e-mail sign-in link through Firebase Authentication.
- **Inference:** ONNX models run in a Web Worker with onnxruntime-web. Model weights are downloaded
  from Hugging Face at run time.

### Names and identifiers

The display name is "Shirushi" (しるし, "mark"). It was renamed from "Anno Studio" on 2026-11-16.
The package names, environment variable prefix (`SHIRYO_`), Worker names and database names still use
`shiryo-studio`. The display name can be changed with environment variables, so an institution that
deploys its own instance can use its own name (see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)).

## Design points

### Keeping "no"

`provenance` records where each annotation came from.

| Value | Meaning | Use in retraining |
|---|---|---|
| `auto` | browser inference (unchecked) | — |
| `imported` | added through the CLI or API (unchecked) | — |
| `fixed` | **a person checked or corrected it** | positive example |
| `rejected` | **a person judged "this is not one"** | **hard negative** |

False positives are systematic. For *kaō*, the main causes are *sōmyō* (cursive autograph signatures)
and show-through from the back of the sheet. For face detection, dolls, masks and animal faces are picked up
again and again. Keeping them with a reason, instead of deleting them, is what lets a detector learn them.

Re-running inference or re-importing keeps `fixed` and `rejected` on the server side, so proofreading is never overwritten.

### Searching character shapes across a project

One index on `chars(project_id, text)` returns "every shape of this character".

```
GET /api/v1/projects/{id}/search?text=花
GET /api/v1/projects/{id}/search           # character list, by frequency
```

### The edit history is training data, not only an audit log

`activity` records, append-only, who changed which character and how.
This cannot be added afterwards, so it has been recorded from the first version.

### Image IDs are derived from content

The first 20 hex digits of `sha256(iiif_canvas_id ?? image_url)`. Registering the same image twice points
to the same row, so **re-imports are idempotent**. The TypeScript and Python sides share test vectors
(if only one side changes, imports would duplicate).

### Review stages

```
not started → in progress → awaiting review → approved
                (editor)        (reviewer or owner)
```

An editor can only request a review. Approval needs the reviewer role or higher,
so that a flag you raised yourself can be told apart from one someone else checked.

## Models

| Use | Model |
|---|---|
| Character detection (archival documents, *komonjo*) | `nakamura196/yolov11x-komonjo-char` |
| Character detection (classical books) | `nakamura196/yolov11x-codh-char` |
| Single-character recognition | `nakamura196/metom-komonjo-onnx` and others |
| *Kaō* detection | `nakamura196/yolov5-kao` |

*Kaō* detection is YOLOv5x and has a **different ONNX output layout** from the character detectors
(v5 `[batch,N,6]`, v11 `[batch,5,N]`). `DetectorSpec.layout` selects the post-processing
(`web/src/inference/kao.ts`). Its input is fixed at 1024 px, because YOLOv5's Detect layer bakes the anchor grid
in at export time.

You can serve models from your own location with `NEXT_PUBLIC_MODEL_URL_TEMPLATE` (see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)).

## Development

Run the same checks as CI before you open a pull request:

```sh
./scripts/check.zsh           # types, tests, lint, CLI, contracts
./scripts/check.zsh --build   # adds a production build
```

See [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) for running the app locally,
and [CONTRIBUTING.md](CONTRIBUTING.md) before you open an issue or a pull request.

## Acknowledgements

The inference core (`web/src/inference/`) is ported from
[kuzushiji-web](https://github.com/nakamura196/kuzushiji-web).

## Citation

If you use Shirushi in your research, please cite it.
The details are in [CITATION.cff](CITATION.cff); GitHub's "Cite this repository" button gives the same in APA and BibTeX.

## License

[Apache-2.0](LICENSE).

**Model weights and training datasets are not part of this repository.** They are fetched from their
publishers at run time, so their own terms apply. [NOTICE](NOTICE) lists what to check.
Images are not stored either; when you show a public project to others, write the source and terms of use
of the images in the project's `attribution` field.

Author: Satoru Nakamura (The University of Tokyo)
