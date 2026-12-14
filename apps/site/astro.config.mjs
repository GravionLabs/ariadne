// The documentation site: Astro Starlight with the Helix theme, reading `docs/` in place
// (docs/adr/0033-documentation-site-astro-starlight.md).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { unified } from '@astrojs/markdown-remark';
import starlight from '@astrojs/starlight';
import helixStarlight from '@gravionlabs/helix-starlight';
import { defineConfig } from 'astro/config';
import starlightLinksValidator from 'starlight-links-validator';
import { siteAssets } from './src/lib/assets';
import { guideIndex } from './src/lib/guide-index';
import { remarkSite } from './src/lib/remark-site';
import { REPO_URL } from './src/lib/repo-links';
import { sidebarOf } from './src/lib/sidebar';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
// `/<repository>/` on GitHub Pages; the workflow sets SITE_BASE.
const base = process.env['SITE_BASE'] ?? '/';
const prefix = base.replace(/\/$/, '');
const readme = readFileSync(new URL('../../docs/guide/README.md', import.meta.url), 'utf8');

/**
 * Not checked: the editor and the viewer demos are added next to the site after the build, and the
 * home page keeps its trailing slash, which the check forbids with `trailingSlash: "never"`.
 */
const unchecked = (link) =>
  link === `${prefix}/` ||
  link.startsWith(`${prefix}/app/`) ||
  link.startsWith(`${prefix}/viewer/`);

export default defineConfig({
  base,
  // The addresses of the pages have no trailing slash: `guide/viewer.html` is `/guide/viewer`, and
  // `guide/index.html` is `/guide/`. Not `format: "file"`: with it Starlight writes `.html` into
  // every link.
  build: { format: 'preserve' },
  trailingSlash: 'never',
  markdown: {
    // Astro 7 defaults to Sätteri; remark plugins need the unified processor. Quotes and dashes stay
    // as written.
    processor: unified({ remarkPlugins: [[remarkSite, { repoRoot, base }]], smartypants: false }),
  },
  integrations: [
    guideIndex,
    starlight({
      title: 'Ariadne',
      description:
        'Diagrams for MassTransit saga state machines: build a saga as a picture, keep it in git as a small YAML file, import and generate C#.',
      favicon: '/logo.svg',
      social: [{ icon: 'github', label: 'GitHub', href: REPO_URL }],
      // Resolved against the path of a page from this folder (`../../docs/…`).
      editLink: { baseUrl: `${REPO_URL}/edit/main/apps/site/` },
      sidebar: sidebarOf(readme),
      plugins: [
        // No `brand`: the site keeps the indigo of the VitePress default theme.
        helixStarlight({
          logo: '../web/public/favicon.svg',
          nav: [
            { text: 'Guide', link: '/guide' },
            // Not pages of this site: the workflow adds them next to it.
            { text: 'Try the editor', link: '/app/' },
            { text: 'Viewer demo', link: '/viewer/' },
            { text: 'File format', link: '/specs/diagram-format' },
            { text: 'GitHub', link: REPO_URL },
          ],
          footer: 'Released under the MIT licence.',
        }),
        // A link that leads nowhere fails the build. The `localhost` addresses are examples of a
        // local run.
        starlightLinksValidator({
          exclude: ({ link }) => unchecked(link),
          errorOnLocalLinks: false,
        }),
      ],
    }),
    siteAssets(repoRoot),
  ],
});
