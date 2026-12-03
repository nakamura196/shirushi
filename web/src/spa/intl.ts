/**
 * The SPA's language and messages. One locale per page load: switching language reloads the page
 * (the other locale's messages are a separate chunk), as Next did with a full navigation.
 */

import { createTranslator } from 'use-intl';

import { DEFAULT_LOCALE, LOCALES, type Locale } from '@/i18n/locales';
import { loadMessages } from '@/messages';

type Messages = Awaited<ReturnType<typeof loadMessages>>;

let state: { locale: Locale; messages: Messages } | null = null;

/** `/en/...` → en; anything else is the default locale (localePrefix 'as-needed'). */
export function localeFromPath(pathname: string): Locale {
  const first = pathname.split('/')[1];
  return LOCALES.includes(first as Locale) && first !== DEFAULT_LOCALE ? (first as Locale) : DEFAULT_LOCALE;
}

export async function initIntl(locale: Locale): Promise<void> {
  state = { locale, messages: await loadMessages(locale) };
}

export function currentIntl(): { locale: Locale; messages: Messages } {
  if (!state) throw new Error('initIntl() has not run');
  return state;
}

/** The same call shapes as next-intl's getTranslations: a namespace string, or { locale?, namespace? }. */
export function translator(arg?: string | { locale?: string; namespace?: string }) {
  const { locale, messages } = currentIntl();
  const namespace = typeof arg === 'string' ? arg : arg?.namespace;
  // The namespace is typed per call site under Next (global message types); here it is a plain string.
  return createTranslator({ locale, messages, namespace: namespace as never });
}
