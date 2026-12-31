# Using Shirushi

This is a short English guide to the main workflow. The full manual, with the reasoning behind each rule,
is [USAGE.md](USAGE.md) (Japanese).

## The workflow

```
register image URLs
   ↓
detection (boxes are proposed)               ← the machine
   ↓
optional re-check by a generative AI         ← shown as a separate suggestion
   ↓
fix boxes and labels, reject what is wrong   ← editor
   ↓
"request review"                             ← editor
   ↓
look over the whole image and approve        ← reviewer
   ↓
export approved images only = training data
```

## Roles

| Role | Can | Typical use |
|---|---|---|
| `viewer` | view and search | sharing results |
| `editor` | run detection, fix boxes and readings, reject, **request review** | the proofreading itself |
| `reviewer` | everything an editor can, plus **approve and send back** | the second person in a double check |
| `owner` | everything a reviewer can, plus members, visibility and deletion | managing the project |

**An editor cannot approve their own work.** "Approved" means someone else checked it, which is what makes it
usable as a filter for exporting training data.

Site administrators can view every project but cannot edit projects they have no role in
(see [DEPLOYMENT.md](DEPLOYMENT.md#administrators)).

## 1. Create a project and invite people

1. Sign in with Google (or with an e-mail link, if the instance has it).
2. Create a project.
3. Invite collaborators by e-mail address and choose their role. They join the next time they sign in.

## 2. Decide what the project annotates

The tool does not assume a target. On the project page, the owner opens the task settings:

| Setting | Effect |
|---|---|
| **Layers**: characters (box, reading, reading order) and/or regions (box, class) | Tools, toggles, detection buttons, keys and search tabs of an unused layer disappear from the screens. |
| **Region classes**: name (Japanese and English), box colour, one-key shortcut, rejection reasons for that class | With classes, the attribute field becomes a set of class buttons. |
| **Models**: for characters and for regions | The default detector in the editor. |
| **Vocabulary**: what the target is called, field labels, examples, rejection reasons (Japanese required, English optional) | Changes the words on the screens. |

If nothing is set, the project uses both layers, one region class, and the wording for *kaō*.

Examples:

| Project | Layers | Classes | Models |
|---|---|---|---|
| *Kaō* (default) | characters + regions | none (attribute = person's name) | not set |
| Faces and seals | regions only | `face`, `seal` | regions = faces |
| Transcribing *kuzushiji* | characters only | — | characters = classical books |

When classes are set, the attribute field (person's name) is no longer available: one field cannot hold both
"which class" and "whose *kaō*". See [DATA_MODEL.md](DATA_MODEL.md) (Japanese) for the reasons.

## 3. Add images

Use "Add images" and paste image URLs (one per line) or a IIIF manifest URL. Shirushi stores the URL, size,
hash and a thumbnail, never the image itself. If an image server does not allow cross-origin reading (CORS),
the image cannot be added unless the instance has an image proxy for that server
([DEPLOYMENT.md](DEPLOYMENT.md#7-images-and-cors-the-image-proxy-is-optional)).

For many images, use the CLI (below) or the API.

## 4. Detect and correct

1. Open an image and run detection ("Detect characters" or the region detector). It runs in your browser;
   the first run downloads the model.
2. Characters are listed in reading order. Press `Tab` to move to the next one and correct the reading;
   `Enter` confirms and moves on.
3. Adjust boxes with the select tool (`v`). Draw a missing character with `c` and a region with `k`.
4. **Reject instead of deleting** things that are not what the project looks for (frames, stains, false
   detections). Choose a reason. Rejections are kept as hard negatives for retraining.
5. When you have gone through the image, press "Request review".

### Keyboard

| Key | Action |
|---|---|
| `v` / `c` / `k` / `h` | select / draw character / draw region / move the image |
| `Tab` / `Shift`+`Tab` | next / previous character in reading order |
| `Enter` (reading field) | confirm the reading and go to the next character |
| `Delete` / `Backspace` | delete the selected annotation |
| `f` | fit the whole image |
| `Esc` | clear the selection |
| `Ctrl`/`Cmd`+`Z`, `Ctrl`/`Cmd`+`Shift`+`Z` | undo, redo |
| arrow keys | move the selected box by 1 px (10 px with `Shift`) |
| `,` / `.` | previous / next image |
| wheel, `Shift`+drag | zoom, pan |
| a project's one-letter class keys | choose the region class |

## 5. Review

Image states:

```
untouched ──edit──> in_progress ──request──> needs_review ──approve──> approved
                         ↑                          │                     │
                         └──── send back ───────────┘                     │
                         └──── editing an approved image reopens it ──────┘
```

- Touching any annotation moves an image to `in_progress`.
- Editing an `approved` image removes the approval. Nothing is locked, so whoever spots a mistake can fix it.
- Editing an image that is `needs_review` keeps it in review.
- A reviewer who sends an image back gives a reason, which is kept in the history.
- Looking at an image is recorded too, so an image with nothing to fix can be told from one nobody opened. When
  an editor or above has had the image on screen for about 3 seconds, the visit is saved (who, first and last time,
  how often). Reviewers and owners can read it at `GET /api/v1/projects/{id}/views`. Having looked is not the same as having
  finished: press "Mark as done" when an image is done.

Every change is recorded. The history of an image or a project shows who changed what, with before and after
crops for moved boxes.

## 6. Search

Search a project for a character to see every shape of it, or for a phrase with context. Region searches
find, for example, every *kaō* of one person. Filters limit results to checked annotations or approved images.

## 7. Export

On the project page, "Export data" writes JSON Lines (one image per line). Choose the range: approved images only,
all checked annotations, or everything.

Owners can define **export profiles** (one row per character or per region, with chosen columns) and download
them as Excel or JSON. For other systems, `GET /api/v1/projects/{id}/export-profiles/{profile-id}/pages`
returns a profile in [JSON:API](https://jsonapi.org) format. The full API is described at `/api-docs` on each instance.

## Command-line interface

```sh
cd cli
pip install -e .
export SHIRYO_STUDIO_URL=https://<your-instance>
export SHIRYO_API_KEY=<key>          # issued on the "API keys" screen; shown only once
shiryo-studio projects
```

Main commands (`--help` shows examples):

```sh
shiryo-studio import --project <id> --title "<source title>" --format jsonl data.jsonl
shiryo-studio export --project <id> --out ./dataset --approved     # approved images only
shiryo-studio search --project <id> --q 候之間                     # phrase, with context
shiryo-studio search --project <id> --q 花 --verified              # checked shapes only
shiryo-studio search --project <id> --kind kao --q 足利義満          # regions by attribute
shiryo-studio comments --project <id> --pending                    # open requests for help
shiryo-studio notifications --project <id> --unread
```

Input and output formats: [IMPORT_FORMAT.md](IMPORT_FORMAT.md) (Japanese).
Re-importing the same images is safe: image IDs are derived from the image URL or IIIF canvas ID, and
annotations a person has fixed or rejected are kept.
