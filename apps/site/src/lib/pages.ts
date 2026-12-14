/** Which files of `docs` are pages of the site, and at which address each one is. */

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

/** The title of a page without one in its front matter: its first `# ` heading. */
export function titleOf(markdown: string): string | undefined {
  return /^#\s+(.+?)\s*$/m.exec(markdown)?.[1]?.replaceAll('`', '');
}
