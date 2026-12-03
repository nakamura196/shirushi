'use client';

/**
 * Side panel for the selected note (notes, migrations/0032): body text, label/value fields, tags.
 *
 * Body:
 * - `plain` notes: a textarea.
 * - `html` notes (anno's CKEditor output): a small contenteditable with bold / italic / link. On save the
 *   HTML goes through the allow-list in domain/noteHtml.ts (the server does it again). No CKEditor.
 * - Read-only viewers get the HTML rendered from the allow-listed tree as React elements
 *   (no dangerouslySetInnerHTML).
 * body_format is never changed here.
 *
 * Fields: labels are suggested from the project's `note` fields (projects.fields.note); values live in the
 * note's own label/value list and are matched by label, the same rule as the other levels.
 */

import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { fieldName, type FieldDef } from '@/domain/fields';
import { parseNoteHtml, safeHref, sanitizeNoteHtml, serializeNoteHtml, type NoteHtmlNode } from '@/domain/noteHtml';
import type { NoteMetadataItem } from '@/domain/notes';
import type { NoteAnnotation } from '@/storage/types';
import { quadRotation } from './noteGeometry';
import type { NotePropsPatch } from './useNotes';

export interface NoteLabels {
  toolRect: string;
  toolPolygon: string;
  hintRect: string;
  hintPolygon: string;
  layer: string;
  panel: string;
  shapeRect: string;
  /** `{n}` = number of points */
  shapePolygon: string;
  /** `{deg}` */
  rotation: string;
  body: string;
  bodyPlaceholder: string;
  formatHtml: string;
  formatPlain: string;
  formatHint: string;
  bold: string;
  italic: string;
  link: string;
  linkPrompt: string;
  save: string;
  saved: string;
  metadata: string;
  label: string;
  value: string;
  addRow: string;
  removeRow: string;
  tags: string;
  tagPlaceholder: string;
  /** `{tag}` */
  removeTag: string;
  delete: string;
  empty: string;
  fieldsHint: string;
}

const inputCls =
  'w-full rounded-md border border-neutral-300 px-2 py-1 text-sm dark:border-neutral-700 dark:bg-neutral-950 disabled:opacity-60';
const smallBtn =
  'rounded border border-neutral-300 px-2 py-0.5 text-xs hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-800';

/** React elements from the allow-listed tree. */
function renderNodes(nodes: NoteHtmlNode[]): ReactNode[] {
  return nodes.map((n, i) => {
    if (n.t === 'text') return <Fragment key={i}>{n.v}</Fragment>;
    if (n.tag === 'br') return <br key={i} />;
    const kids = renderNodes(n.children);
    switch (n.tag) {
      case 'a':
        return (
          <a key={i} href={n.href} target="_blank" rel="noopener noreferrer nofollow" className="text-brand-700 underline dark:text-brand-400">
            {kids}
          </a>
        );
      case 'p':
        return <p key={i} className="mb-1 last:mb-0">{kids}</p>;
      case 'ul':
        return <ul key={i} className="ml-5 list-disc">{kids}</ul>;
      case 'ol':
        return <ol key={i} className="ml-5 list-decimal">{kids}</ol>;
      default: {
        const Tag = n.tag;
        return <Tag key={i}>{kids}</Tag>;
      }
    }
  });
}

export function NoteHtmlView({ html }: { html: string }) {
  const nodes = useMemo(() => parseNoteHtml(html), [html]);
  return <div className="break-words text-sm">{renderNodes(nodes)}</div>;
}

/** The light HTML editor. Uncontrolled: the DOM holds the draft, `read()` returns the sanitised HTML. */
function HtmlEditor({
  initial,
  labels,
  onChange,
  editorRef,
}: {
  initial: string;
  labels: NoteLabels;
  onChange: () => void;
  editorRef: React.RefObject<HTMLDivElement | null>;
}) {
  // Only allow-listed markup produced by our own serialiser reaches innerHTML.
  useEffect(() => {
    if (editorRef.current) editorRef.current.innerHTML = serializeNoteHtml(parseNoteHtml(initial));
  }, [initial, editorRef]);
  const cmd = (name: 'bold' | 'italic') => {
    editorRef.current?.focus();
    document.execCommand(name);
    onChange();
  };
  const link = () => {
    const url = safeHref(window.prompt(labels.linkPrompt, 'https://') ?? undefined);
    if (!url) return;
    editorRef.current?.focus();
    document.execCommand('createLink', false, url);
    onChange();
  };
  return (
    <div>
      <div className="mb-1 flex gap-1">
        {/* onMouseDown + preventDefault keeps the text selection in the editor while clicking. */}
        <button type="button" className={`${smallBtn} font-bold`} title={labels.bold} onMouseDown={(e) => e.preventDefault()} onClick={() => cmd('bold')}>
          B
        </button>
        <button type="button" className={`${smallBtn} italic`} title={labels.italic} onMouseDown={(e) => e.preventDefault()} onClick={() => cmd('italic')}>
          I
        </button>
        <button type="button" className={smallBtn} title={labels.link} onMouseDown={(e) => e.preventDefault()} onClick={link}>
          {labels.link}
        </button>
      </div>
      <div
        ref={editorRef}
        contentEditable
        suppressContentEditableWarning
        role="textbox"
        aria-multiline
        aria-label={labels.body}
        onInput={onChange}
        className={`${inputCls} min-h-[5rem] max-h-[40vh] overflow-y-auto break-words [&_a]:underline [&_ol]:ml-5 [&_ol]:list-decimal [&_ul]:ml-5 [&_ul]:list-disc`}
      />
    </div>
  );
}

function TagEditor({
  tags,
  readOnly,
  labels,
  onSave,
}: {
  tags: string[];
  readOnly: boolean;
  labels: NoteLabels;
  onSave: (tags: string[]) => void;
}) {
  const [draft, setDraft] = useState('');
  const add = () => {
    const t = draft.trim();
    setDraft('');
    if (t && !tags.includes(t)) onSave([...tags, t]);
  };
  return (
    <div className="mt-3">
      <h3 className="text-xs text-neutral-600 dark:text-neutral-400">{labels.tags}</h3>
      <div className="mt-1 flex flex-wrap gap-1">
        {tags.map((t) => (
          <span key={t} className="inline-flex items-center gap-1 rounded-full bg-purple-100 px-2 py-0.5 text-xs text-purple-900 dark:bg-purple-950 dark:text-purple-200">
            {t}
            {!readOnly && (
              <button type="button" aria-label={labels.removeTag.replace('{tag}', t)} onClick={() => onSave(tags.filter((x) => x !== t))}>
                ×
              </button>
            )}
          </span>
        ))}
      </div>
      {!readOnly && (
        <input
          value={draft}
          placeholder={labels.tagPlaceholder}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            // Ignore Enter while an IME is composing (Japanese input).
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault();
              add();
            }
          }}
          onBlur={add}
          className={`${inputCls} mt-1`}
        />
      )}
    </div>
  );
}

function MetadataEditor({
  items,
  defs,
  lang,
  readOnly,
  labels,
  onSave,
  noteId,
}: {
  items: NoteMetadataItem[];
  defs: FieldDef[];
  lang: 'ja' | 'en';
  readOnly: boolean;
  labels: NoteLabels;
  onSave: (items: NoteMetadataItem[]) => void;
  noteId: string;
}) {
  const [rows, setRows] = useState(items);
  // Saved values changed (undo, someone else): take them over.
  const [seen, setSeen] = useState(items);
  if (seen !== items) {
    setSeen(items);
    setRows(items);
  }
  const commit = (next = rows) => {
    const clean = next.map((r) => ({ label: r.label.trim(), value: r.value })).filter((r) => r.label);
    onSave(clean);
  };
  const defOf = (label: string) => defs.find((d) => d.label === label.trim());
  const listId = `note-labels-${noteId}`;

  if (readOnly) {
    if (items.length === 0) return null;
    return (
      <div className="mt-3">
        <h3 className="text-xs text-neutral-600 dark:text-neutral-400">{labels.metadata}</h3>
        <dl className="mt-1 text-sm">
          {items.map((r, i) => {
            const d = defOf(r.label);
            return (
              <div key={i} className="break-words">
                <dt className="inline text-xs text-neutral-500">{d ? fieldName(d, lang) : r.label}: </dt>
                <dd className="inline whitespace-pre-wrap">{r.value}</dd>
              </div>
            );
          })}
        </dl>
      </div>
    );
  }

  return (
    <div className="mt-3">
      <h3 className="text-xs text-neutral-600 dark:text-neutral-400">{labels.metadata}</h3>
      <datalist id={listId}>
        {defs.map((d) => (
          <option key={d.label} value={d.label}>
            {fieldName(d, lang)}
          </option>
        ))}
      </datalist>
      <ul className="mt-1 space-y-1">
        {rows.map((r, i) => {
          const d = defOf(r.label);
          const set = (patch: Partial<NoteMetadataItem>) => setRows((rs) => rs.map((x, j) => (j === i ? { ...x, ...patch } : x)));
          return (
            <li key={i} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto] items-start gap-1">
              <input
                aria-label={labels.label}
                placeholder={labels.label}
                list={listId}
                value={r.label}
                onChange={(e) => set({ label: e.target.value })}
                onBlur={() => commit()}
                className={inputCls}
              />
              {d?.type === 'choice' ? (
                <select
                  aria-label={labels.value}
                  value={r.value}
                  onChange={(e) => {
                    const next = rows.map((x, j) => (j === i ? { ...x, value: e.target.value } : x));
                    setRows(next);
                    commit(next);
                  }}
                  className={inputCls}
                >
                  <option value="" />
                  {/* Keep a value that is not (or no longer) in the options visible. */}
                  {r.value && !d.options.includes(r.value) && <option value={r.value}>{r.value}</option>}
                  {d.options.map((o) => (
                    <option key={o} value={o}>
                      {o}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  aria-label={labels.value}
                  placeholder={d?.default ?? labels.value}
                  value={r.value}
                  onChange={(e) => set({ value: e.target.value })}
                  onBlur={() => commit()}
                  className={inputCls}
                />
              )}
              <button
                type="button"
                className={`${smallBtn} mt-1`}
                aria-label={labels.removeRow}
                title={labels.removeRow}
                onClick={() => {
                  const next = rows.filter((_, j) => j !== i);
                  setRows(next);
                  commit(next);
                }}
              >
                ×
              </button>
            </li>
          );
        })}
      </ul>
      <div className="mt-1 flex flex-wrap gap-1">
        {/* Defined fields not on this note yet: one click adds the row. */}
        {defs
          .filter((d) => !rows.some((r) => r.label.trim() === d.label))
          .map((d) => (
            <button key={d.label} type="button" className={smallBtn} onClick={() => setRows((rs) => [...rs, { label: d.label, value: d.default ?? '' }])}>
              + {fieldName(d, lang)}
            </button>
          ))}
        <button type="button" className={smallBtn} onClick={() => setRows((rs) => [...rs, { label: '', value: '' }])}>
          + {labels.addRow}
        </button>
      </div>
      {defs.length > 0 && <p className="mt-1 text-xs text-neutral-500">{labels.fieldsHint}</p>}
    </div>
  );
}

export function NotePanel({
  note,
  readOnly,
  locked,
  defs,
  lang,
  labels,
  onPatch,
  onDelete,
}: {
  note: NoteAnnotation;
  readOnly: boolean;
  /** Locked in the list sidebar (C5): the text can still be read but not changed. */
  locked: boolean;
  defs: FieldDef[];
  lang: 'ja' | 'en';
  labels: NoteLabels;
  onPatch: (patch: NotePropsPatch) => Promise<void>;
  onDelete: () => void;
}) {
  const ro = readOnly || locked;
  const html = note.bodyFormat === 'html';
  const [plain, setPlain] = useState(note.body);
  const [dirty, setDirty] = useState(false);
  const [saved, setSaved] = useState(false);
  const editorRef = useRef<HTMLDivElement | null>(null);
  // Saved body changed under us (undo, reload): show it.
  const [seenBody, setSeenBody] = useState(note.body);
  if (seenBody !== note.body) {
    setSeenBody(note.body);
    setPlain(note.body);
    setDirty(false);
  }

  const readBody = () => (html ? sanitizeNoteHtml(editorRef.current?.innerHTML ?? '') : plain);
  const saveBody = async () => {
    if (ro || !dirty) return;
    const body = readBody();
    setDirty(false);
    if (body === note.body) return;
    await onPatch({ body });
    setSaved(true);
  };

  const rotation = note.points ? quadRotation(note.points) : null;

  return (
    <section className="-order-1 mb-6 border-b border-neutral-200 pb-4 dark:border-neutral-800">
      <h2 className="flex items-center gap-2 font-semibold text-neutral-900 dark:text-neutral-100">
        <span aria-hidden className="inline-block h-3 w-3 rounded-sm border-2" style={{ borderColor: 'var(--color-anno-note)' }} />
        {labels.panel}
      </h2>
      <p className="mt-1 text-xs text-neutral-500">
        {note.shape === 'polygon' && note.points
          ? labels.shapePolygon.replace('{n}', String(note.points.length))
          : labels.shapeRect}
        {rotation !== null && rotation !== 0 && ` · ${labels.rotation.replace('{deg}', String(rotation))}`}
        {` · ${html ? labels.formatHtml : labels.formatPlain}`}
      </p>

      <div className="mt-3">
        <h3 className="mb-1 text-xs text-neutral-600 dark:text-neutral-400">{labels.body}</h3>
        {ro ? (
          note.body.trim() === '' ? (
            <p className="text-sm text-neutral-400">{labels.empty}</p>
          ) : html ? (
            <NoteHtmlView html={note.body} />
          ) : (
            <p className="whitespace-pre-wrap break-words text-sm">{note.body}</p>
          )
        ) : html ? (
          <div onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && void saveBody()}>
            <HtmlEditor
              initial={note.body}
              labels={labels}
              editorRef={editorRef}
              onChange={() => {
                setDirty(true);
                setSaved(false);
              }}
            />
          </div>
        ) : (
          <textarea
            aria-label={labels.body}
            rows={4}
            value={plain}
            placeholder={labels.bodyPlaceholder}
            onChange={(e) => {
              setPlain(e.target.value);
              setDirty(true);
              setSaved(false);
            }}
            onBlur={() => void saveBody()}
            className={inputCls}
          />
        )}
        {!ro && (
          <div className="mt-1 flex items-center gap-2">
            <button type="button" className={`${smallBtn} shrink-0 disabled:opacity-50`} disabled={!dirty} onClick={() => void saveBody()}>
              {labels.save}
            </button>
            {saved && !dirty && <span className="text-xs text-emerald-700 dark:text-emerald-400">{labels.saved}</span>}
          </div>
        )}
        {!ro && html && <p className="mt-1 text-xs text-neutral-500">{labels.formatHint}</p>}
      </div>

      <MetadataEditor
        key={note.id}
        noteId={note.id}
        items={note.metadata}
        defs={defs}
        lang={lang}
        readOnly={ro}
        labels={labels}
        onSave={(metadata) => void onPatch({ metadata })}
      />
      <TagEditor tags={note.tags} readOnly={ro} labels={labels} onSave={(tags) => void onPatch({ tags })} />

      {!ro && (
        <button type="button" onClick={onDelete} className="mt-4 text-sm text-red-600 hover:underline dark:text-red-400">
          {labels.delete}
        </button>
      )}
    </section>
  );
}
