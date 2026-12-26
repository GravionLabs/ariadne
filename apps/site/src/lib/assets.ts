import { cpSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AstroIntegration } from 'astro';

/**
 * Files of the repository that the site serves by their address and that Astro does not bundle (the
 * logo, the images of the pages and the picture of a shared link, which is the social preview of the
 * repository): `[address on the site, path in the repository]`.
 */
export const SITE_ASSETS: readonly (readonly [string, string])[] = [
  ['logo.svg', 'apps/web/public/favicon.svg'],
  ['images', 'docs/images'],
  ['social-preview.png', '.github/social-preview.png'],
];

const TYPES: Readonly<Record<string, string>> = {
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.gif': 'image/gif',
};

/** The file of the repository behind the address `url` of the dev server, or null. */
export function assetFile(repoRoot: string, url: string): string | null {
  const path = decodeURIComponent(url.split('?')[0]);
  for (const [address, source] of SITE_ASSETS) {
    const at = path.indexOf(`/${address}`);
    if (at < 0) continue;
    const root = resolve(repoRoot, source);
    const file = resolve(root, path.slice(at + address.length + 2));
    const inside = file === root || file.startsWith(`${root}${sep}`);
    if (inside && existsSync(file) && statSync(file).isFile()) return file;
  }
  return null;
}

/** Copies the assets into the built site (`outDir`). */
export function copyAssets(repoRoot: string, outDir: string): void {
  for (const [address, source] of SITE_ASSETS) {
    const target = join(outDir, address);
    mkdirSync(dirname(target), { recursive: true });
    cpSync(resolve(repoRoot, source), target, { recursive: true });
  }
}

/** Serves the assets in the dev server and copies them into the built site. */
export function siteAssets(repoRoot: string): AstroIntegration {
  return {
    name: 'ariadne-assets',
    hooks: {
      'astro:server:setup': ({ server }) => {
        server.middlewares.use((request, response, next) => {
          const file = assetFile(repoRoot, request.url ?? '');
          if (!file) return next();
          response.setHeader('Content-Type', TYPES[extname(file)] ?? 'application/octet-stream');
          response.setHeader('Cache-Control', 'no-cache');
          response.end(readFileSync(file));
        });
      },
      'astro:build:done': ({ dir }) => copyAssets(repoRoot, fileURLToPath(dir)),
    },
  };
}
