import { mkdirSync, renameSync } from 'node:fs';
import type { AstroIntegration } from 'astro';

/**
 * The home of the guide is written to `guide.html`, but its published address is `/guide/` (the
 * folder of the other pages of the guide), so the file is moved there. GitHub Pages redirects
 * `/guide`, which the links of the site use, to it. Listed before Starlight, so that the file is in
 * place when the search index is made.
 */
export const guideIndex: AstroIntegration = {
  name: 'ariadne-guide-index',
  hooks: {
    'astro:build:done': ({ dir }) => {
      mkdirSync(new URL('guide/', dir), { recursive: true });
      renameSync(new URL('guide.html', dir), new URL('guide/index.html', dir));
    },
  },
};
