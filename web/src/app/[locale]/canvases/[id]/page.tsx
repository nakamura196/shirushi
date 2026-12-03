import '@/server/next-context';
import { setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';

import { HttpError, requireCanvas } from '@/auth';
import { canvasView } from '@/lib/views/canvas';
import { CanvasPageBody } from './body';

export default async function CanvasPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale, id } = await params;
  setRequestLocale(locale);

  let access;
  try {
    access = await requireCanvas(id, 'viewer');
  } catch (e) {
    if (e instanceof HttpError) notFound();
    throw e;
  }
  // API (GET /api/ui/canvases/{id}) と同じ関数を通す。画面にだけある読み取りを作らない。
  const [view, sp] = await Promise.all([canvasView(access), searchParams]);
  // 表示は SPA と共通 (body.tsx)。
  return CanvasPageBody({ view, locale, searchParams: sp });
}
