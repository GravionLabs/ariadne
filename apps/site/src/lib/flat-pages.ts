import { existsSync, renameSync, rmdirSync } from 'node:fs';
import type { AstroIntegration } from 'astro';
import { FOLDER_PAGES } from './pages';

/**
 * The published address of a page has no `.html` (`guide/viewer.html` is `/guide/viewer`), but the
 * search takes the address of a result from the file it indexed. So Astro writes
 * `guide/viewer/index.html`, the search indexes that as `/guide/viewer`, and the file is moved to
 * `guide/viewer.html` afterwards. The home page and the home of the guide stay in their folders.
 * Listed after Starlight, so that the search index is made first.
 */
export const flatPages: AstroIntegration = {
  name: 'ariadne-flat-pages',
  hooks: {
    'astro:build:done': ({ dir, pages }) => {
      for (const { pathname } of pages) {
        const folder = pathname.replace(/\/$/, '');
        if (FOLDER_PAGES.includes(folder)) continue;
        const page = new URL(`${folder}/index.html`, dir);
        // The 404 page is written to `404.html` already.
        if (!existsSync(page)) continue;
        renameSync(page, new URL(`${folder}.html`, dir));
        // Fails if anything else is in the folder: then the page is the home of a folder, like the one of the guide.
        rmdirSync(new URL(`${folder}/`, dir));
      }
    },
  },
};
