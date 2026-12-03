'use client';

import { useState } from 'react';
import { useRouter } from '@/i18n/routing';
import { api, ApiError } from '@/lib/client';

export function NewProjectForm({
  labels,
}: {
  labels: { placeholder: string; create: string; title: string; note: string; nameLabel: string; failed: string };
}) {
  const router = useRouter();
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (!title.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const { project } = await api.post<{ project: { id: string } }>('/projects', {
        title: title.trim(),
      });
      router.push(`/projects/${project.id}`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : labels.failed);
      setBusy(false);
    }
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <b>{labels.title}</b>
      <p className="kh-note">{labels.note}</p>
      <div>
        <label className="kf-field">
          <span className="vh">{labels.nameLabel}</span>
          <input
            type="text"
            value={title}
            placeholder={labels.placeholder}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        <button type="submit" disabled={busy || !title.trim()} className="kh-go kh-go-s">
          {labels.create}
        </button>
      </div>
      {error && <p className="kp-error">{error}</p>}
    </form>
  );
}
