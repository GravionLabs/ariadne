import { existsSync, statSync } from 'node:fs';
import { posix, resolve } from 'node:path';
import { routeOf } from './pages';

/** Where the repository is, for links to files that are not pages of the site. */
export const REPO_URL = 'https://github.com/GravionLabs/ariadne';
export const REPO_BRANCH = 'main';

/**
 * The pages of the site that a link leads to, as paths in the repository: the guide, the file format
 * and self-hosting. A link to another document goes to GitHub.
 */
export function isSitePage(repoPath: string): boolean {
  return (
    (repoPath.startsWith('docs/guide/') && repoPath.endsWith('.md')) ||
    repoPath === 'docs/specs/diagram-format.md' ||
    repoPath === 'docs/self-hosting.md'
  );
}

/** What a link needs to know about the files of the repository; replaced in tests. */
export interface RepoFiles {
  /** `file`, `directory`, or null when there is nothing at that path of the repository. */
  kind(repoPath: string): 'file' | 'directory' | null;
}

/** The files of this repository on disk (`repoRoot` is its top folder). */
export function repoFilesOnDisk(repoRoot: string): RepoFiles {
  return {
    kind(repoPath) {
      const full = resolve(repoRoot, repoPath);
      if (!existsSync(full)) return null;
      return statSync(full).isDirectory() ? 'directory' : 'file';
    },
  };
}

/** The path in the repository that a relative link of the page `relativePath` (under `docs`) points to. */
export function repoPathOf(href: string, relativePath: string): string | null {
  if (EXTERNAL.test(href)) return null;
  const target = href.split(/[?#]/)[0];
  if (!target) return null;
  const repoPath = posix.normalize(posix.join('docs', posix.dirname(relativePath), target));
  return repoPath.startsWith('../') ? null : repoPath.replace(/\/$/, '');
}

/** Not a path of the repository: another site, an anchor, or an address on this site (`/app/`). */
const EXTERNAL = /^([a-z][a-z0-9+.-]*:|\/|#)/i;

/**
 * The address a link of a page should have. A link to another page of the site stays as it is. A link
 * to anything else in the repository (a sample folder, a `.cs` file, an ADR, the README of a
 * package) becomes a link to GitHub, because the site does not contain it. `relativePath` is the
 * page, relative to the `docs` folder (`guide/modelling.md`).
 */
export function repoLink(href: string, relativePath: string, files: RepoFiles): string {
  if (EXTERNAL.test(href)) return href;
  const [target, ...rest] = href.split(/(?=[?#])/);
  if (!target) return href;
  const suffix = rest.join('');
  const repoPath = posix.normalize(posix.join('docs', posix.dirname(relativePath), target));
  if (repoPath.startsWith('../')) return href;
  if (isSitePage(repoPath)) return href;
  const kind = files.kind(repoPath.replace(/\/$/, ''));
  if (!kind) return href;
  const base = `${REPO_URL}/${kind === 'directory' ? 'tree' : 'blob'}/${REPO_BRANCH}`;
  return `${base}/${repoPath.replace(/\/$/, '')}${suffix}`;
}

/**
 * The address of a link on the built site. Starlight does not resolve `.md` links, so this does:
 * {@link repoLink} first, then a link to a page becomes its route below `base` (`modelling.md` on a
 * guide page gives `<base>/guide/modelling`). A root link (`/app/`) gets `base`. A link that leads
 * nowhere stays as it is, so the link check fails the build.
 */
export function siteLink(href: string, page: string, files: RepoFiles, base: string): string {
  const prefix = base.replace(/\/$/, '');
  if (href.startsWith('/') && !href.startsWith('//')) {
    return href.startsWith(`${prefix}/`) ? href : `${prefix}${href}`;
  }
  const out = repoLink(href, page, files);
  if (EXTERNAL.test(out)) return out;
  const [target = '', ...rest] = out.split(/(?=[?#])/);
  if (!target.endsWith('.md')) return out;
  const repoPath = posix.normalize(posix.join('docs', posix.dirname(page), target));
  if (!isSitePage(repoPath)) return out;
  // As Starlight writes its own links: no trailing slash, except for the home page.
  const route = routeOf(repoPath.slice('docs/'.length)).replace(/(?<=.)\/$/, '');
  return `${prefix}${route}${rest.join('')}`;
}
