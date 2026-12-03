'use client';

import { useEffect, useRef, useState } from 'react';
import { FaUserCircle } from 'react-icons/fa';

import { Link } from '@/i18n/routing';

/**
 * The signed-in user's avatar with a dropdown — the familiar pattern: click the
 * icon to reveal account settings and sign-out. Kept client-side for the toggle;
 * the log-out action is a server action passed in from the header.
 */
export default function UserMenu({
  name,
  email,
  logout,
  labels,
}: {
  name: string | null;
  email: string | null;
  logout: (formData: FormData) => Promise<void>;
  labels: { account: string; logout: string };
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const item =
    'block w-full px-3 py-2 text-left text-sm text-neutral-700 hover:bg-neutral-100 dark:text-neutral-200 dark:hover:bg-neutral-800';

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        title={email ?? undefined}
        className="flex items-center gap-1.5 rounded-md px-1.5 py-1 text-sm text-neutral-700 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800"
      >
        <FaUserCircle className="text-lg" aria-hidden="true" />
        <span className="hidden max-w-[10rem] truncate sm:inline">{name}</span>
        <span aria-hidden className="text-[0.6rem]">▾</span>
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 mt-1 w-52 overflow-hidden rounded-md border border-neutral-200 bg-white py-1 shadow-lg dark:border-neutral-700 dark:bg-neutral-900"
        >
          {email && (
            <div className="truncate border-b border-neutral-100 px-3 py-2 text-xs text-neutral-500 dark:border-neutral-800">
              {email}
            </div>
          )}
          <Link href="/account" role="menuitem" className={item} onClick={() => setOpen(false)}>
            {labels.account}
          </Link>
          <form action={logout}>
            <button type="submit" role="menuitem" className={item}>
              {labels.logout}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
