/** Bundled by scripts/build-static-docs.mjs for Node: the docs page body as an HTML string. */
import { renderToStaticMarkup } from 'react-dom/server';

import { DocPageBody } from '@/app/[locale]/docs/[slug]/body';
import { DOCS } from '@/content/docs.generated';
import { setLocale } from './routing';

export { DOCS };

export function render(slug: string, locale: string): string {
  setLocale(locale);
  return renderToStaticMarkup(DocPageBody({ slug, locale }));
}
