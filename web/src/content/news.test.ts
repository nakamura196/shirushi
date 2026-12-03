import { describe, expect, it } from 'vitest';

import { NEWS, allNews, findNews, latestNews, newsExcerpt } from './news';

describe('NEWS', () => {
  it('has unique ids that are safe in a URL (/news/<id>)', () => {
    const ids = NEWS.map((n) => n.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
  });

  it('has ISO dates and a title in both languages', () => {
    for (const n of NEWS) {
      expect(n.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(n.ja.title.trim()).not.toBe('');
      expect(n.en.title.trim()).not.toBe('');
    }
  });

  it('finds an item by id, and nothing for an unknown id', () => {
    expect(findNews(NEWS[0].id)).toBe(NEWS[0]);
    expect(findNews('no-such-news')).toBeUndefined();
  });

  it('lists newest first and limits the top page', () => {
    const dates = allNews().map((n) => n.date);
    expect(dates).toEqual([...dates].sort().reverse());
    expect(latestNews(1)).toHaveLength(Math.min(1, NEWS.length));
  });
});

describe('newsExcerpt', () => {
  it('takes the first paragraph without Markdown marks', () => {
    expect(newsExcerpt('Moved to **a.example** and [read](https://x).\n\n## More\n\nRest.')).toBe(
      'Moved to a.example and read.',
    );
  });

  it('skips headings and lists before the first paragraph', () => {
    expect(newsExcerpt('## Head\n\n- item\n\nText\nwrapped.')).toBe('Text wrapped.');
  });

  it('is empty without a body', () => {
    expect(newsExcerpt(undefined)).toBe('');
    expect(newsExcerpt('## Only a heading')).toBe('');
  });
});
