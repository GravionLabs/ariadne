// The documentation site: Astro Starlight with the Helix theme, reading `docs/` in place
// (docs/adr/0033-documentation-site-astro-starlight.md).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { unified } from '@astrojs/markdown-remark';
import sitemap from '@astrojs/sitemap';
import starlight from '@astrojs/starlight';
import helixStarlight from '@gravionlabs/helix-starlight';
import { defineConfig } from 'astro/config';
import starlightLinksValidator from 'starlight-links-validator';
import { SITE_ORIGIN } from './scripts/assemble.mjs';
import { siteAssets } from './src/lib/assets';
import { flatPages } from './src/lib/flat-pages';
import { publishedUrl } from './src/lib/pages';
import { remarkSite } from './src/lib/remark-site';
import { REPO_URL } from './src/lib/repo-links';
import { sidebarOf } from './src/lib/sidebar';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
// `/<repository>/` on GitHub Pages; the workflow sets SITE_BASE.
const base = process.env['SITE_BASE'] ?? '/';
const prefix = base.replace(/\/$/, '');
const readme = readFileSync(new URL('../../docs/guide/README.md', import.meta.url), 'utf8');
// The picture of a shared link (`.github/social-preview.png`, an asset of `siteAssets`); crawlers
// take an absolute address only.
const SOCIAL_IMAGE = `${SITE_ORIGIN}${prefix}/social-preview.png`;

/**
 * Not checked: the editor and the viewer demos are added next to the site after the build, and the
 * home page keeps its trailing slash, which the check forbids with `trailingSlash: "never"`.
 */
const unchecked = (link) =>
  link === `${prefix}/` ||
  link.startsWith(`${prefix}/app/`) ||
  link.startsWith(`${prefix}/viewer/`);

export default defineConfig({
  site: SITE_ORIGIN,
  base,
  // The addresses of the pages have no trailing slash and no `.html`; `flatPages` puts each page
  // into its `.html` file after the build.
  trailingSlash: 'never',
  markdown: {
    // Astro 7 defaults to Sätteri; remark plugins need the unified processor. Quotes and dashes stay
    // as written.
    processor: unified({ remarkPlugins: [[remarkSite, { repoRoot, base }]], smartypants: false }),
  },
  integrations: [
    // Listed before Starlight, which then adds no sitemap of its own.
    sitemap({ serialize: (item) => ({ ...item, url: publishedUrl(item.url, base) }) }),
    starlight({
      title: 'Ariadne',
      description:
        'Diagrams for MassTransit saga state machines: build a saga as a picture, keep it in git as a small YAML file, import and generate C#.',
      favicon: '/logo.svg',
      // Starlight writes `twitter:card` (`summary_large_image`) by itself, but names no picture.
      head: [
        { tag: 'meta', attrs: { property: 'og:image', content: SOCIAL_IMAGE } },
        { tag: 'meta', attrs: { name: 'twitter:image', content: SOCIAL_IMAGE } },
      ],
      social: [{ icon: 'github', label: 'GitHub', href: REPO_URL }],
      // Resolved against the path of a page from this folder (`../../docs/…`).
      editLink: { baseUrl: `${REPO_URL}/edit/main/apps/site/` },
      sidebar: sidebarOf(readme),
      routeMiddleware: './src/route.ts',
      components: { Hero: './src/components/Hero.astro' },
      plugins: [
        // The indigo of the logo; on dark ground a lighter step of it.
        helixStarlight({
          brand: { light: '#4338ca', dark: '#818cf8' },
          logo: '../web/public/favicon.svg',
          nav: [
            { text: 'Guide', link: '/guide' },
            // Not pages of this site: the workflow adds them next to it.
            { text: 'Try the editor', link: '/app/' },
            { text: 'Viewer demo', link: '/viewer/' },
            { text: 'File format', link: '/specs/diagram-format' },
          ],
          footer: 'Released under the MIT or Apache-2.0 licence.',
        }),
        // A link that leads nowhere fails the build. The `localhost` addresses are examples of a
        // local run.
        starlightLinksValidator({
          exclude: ({ link }) => unchecked(link),
          errorOnLocalLinks: false,
        }),
      ],
    }),
    flatPages,
    siteAssets(repoRoot),
  ],
});
