/**
 * `next-intl/server` in the SPA (vite.config.ts alias). The page bodies call these exactly as under Next.
 */

import { currentIntl, translator } from '../intl';

export async function getTranslations(arg?: string | { locale?: string; namespace?: string }) {
  return translator(arg);
}

export async function getLocale(): Promise<string> {
  return currentIntl().locale;
}

export async function getMessages() {
  return currentIntl().messages;
}

/** Next needs it for static rendering; the SPA knows its locale from the boot. */
export function setRequestLocale(_locale: string): void {}
