// Puts the pieces of the public site into one folder, the artifact that GitHub Pages serves:
//
//   /          the documentation site (Astro Starlight, apps/site)
//   /app/      the editor, built as the demo (apps/web, configuration "demo")
//   /viewer/   the viewer's plain HTML demo (/viewer/demo/) and its Angular demo (/viewer/angular/)
//
// Usage: node scripts/assemble.mjs <out>   (from apps/site, after the four builds; see pages.yml)
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Where each piece is built, relative to the top folder of the repository. */
export const PIECES = {
  site: 'apps/site/dist',
  app: 'apps/web/dist/ariadne/browser',
  viewerScript: 'packages/viewer/dist/ariadne-viewer.js',
  viewerDemo: 'packages/viewer/dist/demo',
  angularDemo: 'apps/viewer-demo/dist/viewer-demo/browser',
};

/** Where GitHub Pages serves the public site, and below which path. */
export const SITE_ORIGIN = 'https://gravionlabs.github.io';
const SITE_URL = `${SITE_ORIGIN}/ariadne`;

/** The pages of the other pieces, each a folder with an `index.html`. */
const DEMOS = ['app', 'viewer/demo', 'viewer/angular'];

const canonical = (folder) => `<link rel="canonical" href="${SITE_URL}/${folder}/" />`;

// The colours are the brand of the site (astro.config.mjs).
const LANDING = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Ariadne viewer demos</title>
    <meta name="description" content="Demos of the Ariadne viewer, which shows a saga diagram in any web page: with one script, or with its Angular wrapper." />
    ${canonical('viewer')}
    <link rel="icon" type="image/svg+xml" href="../logo.svg" />
    <style>
      :root { color-scheme: light dark; --brand: #4338ca; }
      @media (prefers-color-scheme: dark) { :root { --brand: #818cf8; } }
      body { max-width: 40rem; margin: 0 auto; padding: 0 1rem 2rem; font: 16px/1.5 system-ui, sans-serif; }
      nav { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem 1.25rem; padding: 1rem 0; border-bottom: 3px solid var(--brand); }
      .home { display: flex; align-items: center; gap: 0.5rem; margin-right: auto; font-weight: 600; }
      a { color: var(--brand); }
      nav a { text-decoration: none; }
      li { margin: 0.5rem 0; }
    </style>
  </head>
  <body>
    <nav aria-label="Main">
      <a class="home" href="../"><img src="../logo.svg" alt="" width="28" height="28" />Ariadne</a>
      <a href="../guide/">Guide</a>
      <a href="../app/">Try the editor</a>
    </nav>
    <main>
      <h1>The Ariadne viewer</h1>
      <p>
        <code>&lt;ariadne-saga&gt;</code> shows a saga diagram in any web page. Two demos:
      </p>
      <ul>
        <li><a href="demo/">The plain HTML demo</a>: one script, no framework.</li>
        <li><a href="angular/">The Angular demo</a>: the same viewer through its Angular wrapper.</li>
      </ul>
      <p><a href="../guide/viewer">How to use it in your own app</a></p>
    </main>
  </body>
</html>
`;

/**
 * Puts the canonical link into the demo of `folder`. Done here and not in the source of the demo: the
 * editor is also built for the container and the desktop, which are not at the public address.
 */
function addCanonical(out, folder) {
  const file = join(out, folder, 'index.html');
  const page = readFileSync(file, 'utf8');
  if (!page.includes('</head>')) throw new Error(`${folder}/index.html has no </head>.`);
  writeFileSync(
    file,
    page.replace('</head>', () => `${canonical(folder)}</head>`),
  );
}

/**
 * Copies the built pieces from `repo` into `out` (which is emptied first).
 * Throws, naming the piece, when one is missing: a half-built site must not be published.
 */
export function assemble(repo, out) {
  const from = (piece) => resolve(repo, PIECES[piece]);
  for (const piece of Object.keys(PIECES)) {
    if (!existsSync(from(piece))) {
      throw new Error(`The ${piece} is not built: ${PIECES[piece]} is missing.`);
    }
  }
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  cpSync(from('site'), out, { recursive: true });
  cpSync(from('app'), join(out, 'app'), { recursive: true });
  const viewer = join(out, 'viewer');
  mkdirSync(viewer, { recursive: true });
  cpSync(from('viewerScript'), join(viewer, 'ariadne-viewer.js'));
  cpSync(from('viewerDemo'), join(viewer, 'demo'), { recursive: true });
  cpSync(from('angularDemo'), join(viewer, 'angular'), { recursive: true });
  writeFileSync(join(viewer, 'index.html'), LANDING);
  for (const folder of DEMOS) addCanonical(out, folder);
  return out;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const out = process.argv[2];
  if (!out) {
    console.error('Usage: node scripts/assemble.mjs <out>');
    process.exit(2);
  }
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
  try {
    console.log(`Assembled the site in ${assemble(repo, resolve(out))}`);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
