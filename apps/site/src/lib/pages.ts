/** Which files of `docs` are pages of the site, at which address each one is, and what describes it. */

import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { gfm } from 'micromark-extension-gfm';
import type { MarkdownNode as Node } from './markdown';

/**
 * The pages, relative to `docs`: the guide, the file format, self-hosting and the home page. The
 * decisions, the other specs and the examples stay on GitHub.
 */
export const PAGE_PATTERN = [
  'index.md',
  'self-hosting.md',
  'specs/diagram-format.md',
  'guide/**/*.md',
];

/**
 * The id of the page of a file (`guide/viewer.md` gives `guide/viewer`). `docs/index.md` is the home
 * page, and `guide/README.md`, which GitHub shows for the folder, is the home of the guide.
 */
export function pageId(entry: string): string {
  return entry.replace(/\.md$/, '').replace(/^guide\/README$/, 'guide/index');
}

/** The path of the page of a file below the `base`: `/`, `/guide/`, `/guide/viewer`. */
export function routeOf(entry: string): string {
  return `/${pageId(entry).replace(/(^|\/)index$/, '$1')}`;
}

/** The pages that stay a folder with an `index.html`: the home page and the home of the guide. */
export const FOLDER_PAGES: readonly string[] = ['', 'guide'];

/**
 * The address of a page as GitHub Pages serves it with 200 and without a redirect: a trailing slash
 * for the pages of `FOLDER_PAGES`, neither a slash nor `.html` for the others. `url` is the absolute
 * address as Astro or Starlight derive it, `base` the path of the site (`/ariadne/`).
 */
export function publishedUrl(url: string, base: string): string {
  const { origin, pathname } = new URL(url);
  const root = base.replace(/\/$/, '');
  const route = pathname
    .slice(root.length)
    .replace(/(\/index)?(\.html)?\/?$/, '')
    .replace(/^\//, '');
  const folder = FOLDER_PAGES.includes(route) && route !== '' ? '/' : '';
  return `${origin}${root}/${route}${folder}`;
}

/** The longest description of a page: about what a search result shows. */
export const DESCRIPTION_LENGTH = 160;

const textOf = (node: Node): string => {
  if (node.type === 'text' || node.type === 'inlineCode') return node.value ?? '';
  if (node.type === 'break') return ' ';
  // Images, HTML and footnote marks are no prose.
  if (node.type === 'html' || node.type === 'footnoteReference') return '';
  return (node.children ?? []).map(textOf).join('');
};

const shorten = (text: string): string => {
  if (text.length <= DESCRIPTION_LENGTH) return text;
  const cut = text.slice(0, DESCRIPTION_LENGTH);
  const space = cut.lastIndexOf(' ');
  return `${cut.slice(0, space > 0 ? space : -1).replace(/[\s.,;:–—(-]+$/, '')}…`;
};

/**
 * The description of a page without one in its front matter: its first paragraph as plain text,
 * shortened at a word boundary. Paragraphs of lists, quotes and tables, and those of only images, do
 * not count.
 */
export function descriptionOf(markdown: string): string | undefined {
  const tree = fromMarkdown(markdown.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, ''), {
    extensions: [gfm()],
    mdastExtensions: [gfmFromMarkdown()],
  });
  for (const node of tree.children) {
    if (node.type !== 'paragraph') continue;
    const text = textOf(node).replace(/\s+/g, ' ').trim();
    if (text) return shorten(text);
  }
  return undefined;
}

/**
 * The description of the page with the id `id`: the one of its front matter, else the one of its
 * first paragraph. The home page gets none from its text, so that it keeps the one of the site.
 */
export function pageDescription(id: string, frontMatter: unknown, markdown: string): unknown {
  return frontMatter ?? (id === 'index' ? undefined : descriptionOf(markdown));
}

/** The title of a page without one in its front matter: its first `# ` heading. */
export function titleOf(markdown: string): string | undefined {
  return /^#\s+(.+?)\s*$/m.exec(markdown)?.[1]?.replaceAll('`', '');
}
