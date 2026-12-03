# Open by URL (/open)

Stage 2, step 2 of `anno-merge.md`. Studio opens an IIIF manifest or collection by URL, in the
signed-in user's own private projects. No project has to be made first.

## URLs

| anno | Studio | Result |
|---|---|---|
| `/item?manifest=X&canvas=Y` | `/open?manifest=X&canvas=Y` | personal project -> source for X -> canvas Y (first canvas if `canvas` is absent or unknown) |
| (top page, Collection URL) | `/open?collection=C` | project for C -> one source per listed manifest |

`canvas` is the manifest's own canvas id (stored as `canvases.iiif_canvas_id`), the same value anno uses.
A redirect rule `/item` -> `/open` (query kept) is all the cutover needs.
Signed out: the page asks to sign in and comes back (`/login?next=`).

## Rules

- One personal project per user (`projects.personal_of`, migration 0033), private, created on first use.
  `getOrCreatePersonalProject(userId)` is pure storage, so the import script can call it.
- One project per (user, collection URL) (`projects.collection_url`), private, titled by the collection label.
- Sources are de-duplicated by `source_url` within a project (`ensureSourcesByUrl`, one INSERT per missing
  source, nothing for existing ones).
- Canvases are never written up front. The browser measures images (size, hash), so it registers them
  the first time a source is opened: `/open?manifest` does it before redirecting, and a collection's source
  does it when its page is first opened by an editor (`LoadSourceCanvases`). Both use
  `lib/register-canvases.ts`, the same path as "コマを追加". Canvas id stays `sha256(iiif_canvas_id || image_url)`.
- "コマを追加" accepts a collection URL: `POST /api/v1/projects/{id}/collection` adds the listed manifests as
  empty sources of that project.
- Collections are flattened by `flattenIiifCollection` (`inference/iiif.ts`): v2 `manifests[]` /
  `collections[]` / `members[]`, v3 `items[type=Manifest|Collection]`; depth 3, 30 sub-collections,
  2000 manifests. A cut or an unreadable sub-collection is reported as `truncated`.

## API

`POST /api/v1/open` (session only): `{manifest, canvas?}` -> `{project, source, canvasId, canvasFound, needsCanvases}`;
`{collection}` -> `{project, sources, created, truncated}`. Idempotent.
