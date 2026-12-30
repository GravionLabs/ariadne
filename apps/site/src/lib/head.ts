import { publishedUrl } from './pages';

interface HeadTag {
  tag: string;
  attrs?: Record<string, string | boolean | undefined>;
}

/**
 * The `head` of the page at `url` with the published address as canonical link and `og:url`. The 404
 * page is served at any address, so it has neither.
 */
export function publishedHead<T extends HeadTag>(head: T[], url: string, base: string): T[] {
  const published = publishedUrl(url, base);
  const notFound = published.endsWith('/404');
  return head.flatMap((entry) => {
    const canonical = entry.tag === 'link' && entry.attrs?.['rel'] === 'canonical';
    const ogUrl = entry.tag === 'meta' && entry.attrs?.['property'] === 'og:url';
    if (!canonical && !ogUrl) return [entry];
    if (notFound) return [];
    return [{ ...entry, attrs: { ...entry.attrs, [canonical ? 'href' : 'content']: published } }];
  });
}
