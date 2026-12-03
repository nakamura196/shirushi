'use client';

/**
 * State and saving of the note layer (notes, migrations/0032) in the canvas editor.
 *
 * Same save model as chars / kaos in EditorClient: every operation is sent to /api/v1 right away,
 * one note at a time, and an inverse operation is pushed on the editor's undo stack (C1).
 * Geometry changes are applied on screen first (optimistic) and rolled back if the save fails.
 *
 * Note writes do not bump the canvas revision on the server, so this hook does not bump it either
 * (bumping it locally would make the editor think someone else changed the canvas).
 */

import { useCallback, useEffect, useRef, useState } from 'react';

import type { NoteGeom, Selection } from '@/editor/CanvasStage';
import type { UndoStep } from '@/editor/undoStack';
import { api } from '@/lib/client';
import type { NoteMetadataItem } from '@/domain/notes';
import type { NoteAnnotation } from '@/storage/types';

/** Fields the side panel can change (sent as-is to PATCH /notes/{id}). */
export interface NotePropsPatch {
  body?: string;
  metadata?: NoteMetadataItem[];
  tags?: string[];
}

const geomBody = (g: NoteGeom) => (g.shape === 'rect' ? { shape: 'rect', b: g.b } : { shape: 'polygon', points: g.points });
const geomOf = (n: NoteAnnotation): NoteGeom =>
  n.shape === 'polygon' && n.points ? { shape: 'polygon', points: n.points } : { shape: 'rect', b: n.b };

/** Re-create a deleted note as it was (undo of delete, redo of create). The id changes. */
async function restoreNote(canvasId: string, snap: NoteAnnotation): Promise<NoteAnnotation> {
  const { note } = await api.post<{ note: NoteAnnotation }>(`/canvases/${canvasId}/notes`, {
    ...geomBody(geomOf(snap)),
    body: snap.body,
    bodyFormat: snap.bodyFormat,
    metadata: snap.metadata,
    tags: snap.tags,
    provenance: snap.provenance,
    ...(snap.sourceRef ? { sourceRef: snap.sourceRef } : {}),
  });
  return note;
}

export function useNotes({
  canvasId,
  pushUndo,
  setSelection,
  guard,
}: {
  canvasId: string;
  pushUndo: (step: UndoStep) => void;
  setSelection: (s: Selection | null | ((cur: Selection | null) => Selection | null)) => void;
  /** Runs an async action and shows its error (EditorClient's `guard`). */
  guard: (fn: () => Promise<void>) => Promise<void>;
}) {
  const [notes, setNotes] = useState<NoteAnnotation[]>([]);
  const notesRef = useRef(notes);
  useEffect(() => {
    notesRef.current = notes;
  }, [notes]);

  // Switching canvas: drop the previous canvas' notes during render (same pattern as EditorClient's
  // prevCanvasId), then fetch in the effect.
  const [loadedFor, setLoadedFor] = useState(canvasId);
  if (loadedFor !== canvasId) {
    setLoadedFor(canvasId);
    setNotes([]);
  }

  const reload = useCallback(async () => {
    const r = await api.get<{ notes: NoteAnnotation[] }>(`/canvases/${canvasId}/notes`);
    setNotes(r.notes);
  }, [canvasId]);

  useEffect(() => {
    let alive = true;
    api
      .get<{ notes: NoteAnnotation[] }>(`/canvases/${canvasId}/notes`)
      .then((r) => {
        if (alive) setNotes(r.notes);
      })
      .catch(() => {
        // The note layer is optional: a failed fetch leaves it empty instead of breaking the editor.
      });
    return () => {
      alive = false;
    };
  }, [canvasId]);

  const upsert = useCallback((n: NoteAnnotation) => {
    setNotes((ns) => (ns.some((x) => x.id === n.id) ? ns.map((x) => (x.id === n.id ? n : x)) : [...ns, n]));
  }, []);
  const removeLocal = useCallback((id: string) => setNotes((ns) => ns.filter((x) => x.id !== id)), []);

  const create = (g: NoteGeom) =>
    guard(async () => {
      const { note } = await api.post<{ note: NoteAnnotation }>(`/canvases/${canvasId}/notes`, geomBody(g));
      upsert(note);
      setSelection({ kind: 'note', id: note.id });
      const ref = { current: note };
      pushUndo({
        undo: async () => {
          await api.del(`/notes/${ref.current.id}`);
          removeLocal(ref.current.id);
          setSelection((s) => (s?.kind === 'note' && s.id === ref.current.id ? null : s));
        },
        redo: async () => {
          ref.current = await restoreNote(canvasId, ref.current);
          upsert(ref.current);
          setSelection({ kind: 'note', id: ref.current.id });
        },
      });
    });

  const changeGeometry = (id: string, g: NoteGeom) =>
    guard(async () => {
      const before = notesRef.current.find((n) => n.id === id);
      if (!before) return;
      // Optimistic: show the new shape now (see onMoved in EditorClient for why).
      setNotes((ns) =>
        ns.map((n) =>
          n.id === id
            ? g.shape === 'rect'
              ? { ...n, shape: 'rect', points: null, b: g.b }
              : { ...n, shape: 'polygon', points: g.points }
            : n,
        ),
      );
      try {
        const { note } = await api.patch<{ note: NoteAnnotation }>(`/notes/${id}`, geomBody(g));
        upsert(note);
      } catch (e) {
        upsert(before);
        throw e;
      }
      const prev = geomOf(before);
      pushUndo({
        undo: async () => {
          upsert((await api.patch<{ note: NoteAnnotation }>(`/notes/${id}`, geomBody(prev))).note);
          setSelection({ kind: 'note', id });
        },
        redo: async () => {
          upsert((await api.patch<{ note: NoteAnnotation }>(`/notes/${id}`, geomBody(g))).note);
          setSelection({ kind: 'note', id });
        },
      });
    });

  /** Text, metadata or tags from the side panel. Does nothing when the values are unchanged. */
  const patchProps = (id: string, patch: NotePropsPatch) =>
    guard(async () => {
      const before = notesRef.current.find((n) => n.id === id);
      if (!before) return;
      const changed = (Object.keys(patch) as (keyof NotePropsPatch)[]).filter(
        (k) => JSON.stringify(patch[k]) !== JSON.stringify(before[k]),
      );
      if (changed.length === 0) return;
      const body = Object.fromEntries(changed.map((k) => [k, patch[k]]));
      const prev = Object.fromEntries(changed.map((k) => [k, before[k]]));
      const { note } = await api.patch<{ note: NoteAnnotation }>(`/notes/${id}`, body);
      upsert(note);
      pushUndo({
        undo: async () => {
          upsert((await api.patch<{ note: NoteAnnotation }>(`/notes/${id}`, prev)).note);
          setSelection({ kind: 'note', id });
        },
        redo: async () => {
          upsert((await api.patch<{ note: NoteAnnotation }>(`/notes/${id}`, body)).note);
          setSelection({ kind: 'note', id });
        },
      });
    });

  const remove = (id: string) =>
    guard(async () => {
      const snap = notesRef.current.find((n) => n.id === id);
      await api.del(`/notes/${id}`);
      removeLocal(id);
      setSelection((s) => (s?.kind === 'note' && s.id === id ? null : s));
      if (!snap) return;
      const ref = { current: snap };
      pushUndo({
        undo: async () => {
          ref.current = await restoreNote(canvasId, ref.current);
          upsert(ref.current);
          setSelection({ kind: 'note', id: ref.current.id });
        },
        redo: async () => {
          await api.del(`/notes/${ref.current.id}`);
          removeLocal(ref.current.id);
          setSelection((s) => (s?.kind === 'note' && s.id === ref.current.id ? null : s));
        },
      });
    });

  return { notes, reload, create, changeGeometry, patchProps, remove };
}
