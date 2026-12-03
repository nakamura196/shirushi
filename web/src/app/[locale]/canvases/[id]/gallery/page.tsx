import '@/server/next-context';
import { setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';

import { HttpError, requireCanvas } from '@/auth';
import { galleryView } from '@/lib/views/gallery';
import { GalleryPageBody } from './body';

export default async function GalleryPage({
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
  // Same function as GET /api/ui/canvases/{id}/gallery; the body is shared with the SPA (body.tsx).
  const view = await galleryView(access);
  return GalleryPageBody({ view, locale, searchParams: await searchParams });
}
