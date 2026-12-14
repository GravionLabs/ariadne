import { relative, resolve } from 'node:path';
import { visit } from 'unist-util-visit';
import { addDemoLinks } from './demo-links';
import { htmlImages, imageSrc } from './images';
import type { MarkdownFile, MarkdownNode } from './markdown';
import { routeOf } from './pages';
import { repoFilesOnDisk, siteLink, type RepoFiles } from './repo-links';

export interface RemarkSiteOptions {
  /** The top folder of the repository; the pages are below its `docs`. */
  repoRoot: string;
  /** The `base` of the site. */
  base: string;
  /** Replaced in tests. */
  files?: RepoFiles;
}

/**
 * What starlight-links-validator reads from the front matter of a rendered page (the page itself is
 * made from the data of the content collection, which this does not change): `slug`, because it
 * takes the address of a page from its place below `src/content/docs` and these pages are elsewhere,
 * and the hero links with `base`, which the hero adds only when it renders.
 */
function prepareForLinkCheck(frontmatter: Record<string, unknown>, page: string, base: string) {
  frontmatter['slug'] = routeOf(page).slice(1) || '/';
  const hero = frontmatter['hero'] as { actions?: { link: string }[] } | undefined;
  if (!hero?.actions) return;
  const prefix = base.replace(/\/$/, '');
  const actions = hero.actions.map((action) =>
    action.link.startsWith('/') ? { ...action, link: `${prefix}${action.link}` } : action,
  );
  frontmatter['hero'] = { ...hero, actions };
}

/**
 * The remark plugin of the site. The sample tables of the guide get their demo links
 * ({@link addDemoLinks}), every link goes through {@link siteLink}, images of `docs/images` get their
 * address on the site, and the first `# ` heading is dropped, because Starlight renders the title of
 * the page itself.
 */
export function remarkSite({ repoRoot, base, files }: RemarkSiteOptions) {
  const repo = files ?? repoFilesOnDisk(repoRoot);
  const docs = resolve(repoRoot, 'docs');
  return (tree: MarkdownNode, file: MarkdownFile) => {
    if (!file.path) return;
    const page = relative(docs, file.path).replaceAll('\\', '/');
    if (page.startsWith('../')) return;
    const frontmatter = file.data?.astro?.frontmatter;
    if (frontmatter) prepareForLinkCheck(frontmatter, page, base);
    const children = tree.children ?? [];
    const title = children.findIndex((node) => node.type === 'heading' && node.depth === 1);
    if (title !== -1) children.splice(title, 1);
    addDemoLinks(tree, page, base);
    visit(tree, (node: MarkdownNode) => {
      // `definition` is the target of a reference link (`[text][name]`).
      if ((node.type === 'link' || node.type === 'definition') && node.url) {
        node.url = siteLink(node.url, page, repo, base);
      } else if (node.type === 'image' && node.url) {
        node.url = imageSrc(node.url, page, docs, base);
      } else if (node.type === 'html' && node.value) {
        node.value = htmlImages(node.value, page, docs, base);
      }
    });
  };
}
