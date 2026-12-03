import { redirect } from 'next/navigation';

/** /admin has no page of its own: it opens the project list. */
export default async function AdminPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  redirect(`/${locale}/admin/projects`);
}
