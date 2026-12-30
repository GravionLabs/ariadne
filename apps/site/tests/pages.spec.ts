import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { gunzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { publishedHead } from '../src/lib/head';
import {
  descriptionOf,
  pageDescription,
  pageId,
  publishedUrl,
  routeOf,
  titleOf,
} from '../src/lib/pages';

const site = resolve(import.meta.dirname, '..');
const astro = join(
  dirname(createRequire(import.meta.url).resolve('astro/package.json')),
  'bin/astro.mjs',
);

/** The pages of the public site: links from outside lead to them, so none may move or vanish. */
const BUILT = [
  '404.html',
  'guide/accessibility.html',
  'guide/agents.html',
  'guide/exports.html',
  'guide/getting-started.html',
  'guide/import-and-generate.html',
  'guide/index.html',
  'guide/modelling.html',
  'guide/reading.html',
  'guide/sagas-from-rest-api.html',
  'guide/shortcuts.html',
  'guide/viewer.html',
  'guide/vscode.html',
  'index.html',
  'self-hosting.html',
  'specs/diagram-format.html',
];

describe('pages', () => {
  it('has the home of the guide in README.md and no trailing slash on the other pages', () => {
    expect(pageId('guide/README.md')).toBe('guide/index');
    expect(routeOf('guide/README.md')).toBe('/guide/');
    expect(routeOf('index.md')).toBe('/');
    expect(routeOf('guide/viewer.md')).toBe('/guide/viewer');
  });

  it('takes the title from the first heading', () => {
    expect(titleOf('<!-- generated -->\n\n# The `scan` command\n\n## Not this')).toBe(
      'The scan command',
    );
    expect(titleOf('## Only a section')).toBeUndefined();
  });
});

describe('the published address of a page', () => {
  const at = (path: string) => publishedUrl(`https://example.com${path}`, '/ariadne/');

  it('is a folder for the home page', () => {
    for (const path of ['/ariadne', '/ariadne/', '/ariadne/index.html']) {
      expect(at(path), path).toBe('https://example.com/ariadne/');
    }
  });

  it('is a folder for the home of the guide', () => {
    for (const path of ['/ariadne/guide', '/ariadne/guide/', '/ariadne/guide/index.html']) {
      expect(at(path), path).toBe('https://example.com/ariadne/guide/');
    }
  });

  it('has no trailing slash and no `.html` for the others', () => {
    for (const path of [
      '/ariadne/guide/viewer',
      '/ariadne/guide/viewer/',
      '/ariadne/guide/viewer.html',
    ]) {
      expect(at(path), path).toBe('https://example.com/ariadne/guide/viewer');
    }
    expect(publishedUrl('https://example.com/self-hosting/', '/')).toBe(
      'https://example.com/self-hosting',
    );
  });

  it('is in neither the canonical link nor `og:url` of the 404 page', () => {
    const head = [
      { tag: 'link', attrs: { rel: 'canonical', href: 'x' } },
      { tag: 'meta', attrs: { property: 'og:url', content: 'x' } },
      { tag: 'title' },
    ];
    expect(publishedHead(head, 'https://example.com/ariadne/404', '/ariadne/')).toEqual([
      { tag: 'title' },
    ]);
  });
});

describe('the description of a page', () => {
  it('is the first paragraph as plain text, without links, code and emphasis', () => {
    expect(
      descriptionOf(
        '# Title\n\nRead the [guide](a.md) of **the** `scan`\ncommand, _now_.\n\nNot this.',
      ),
    ).toBe('Read the guide of the scan command, now.');
  });

  it('skips an image, a comment, a table and a list at the start', () => {
    const start =
      '![A picture](a.png)\n\n<!-- note -->\n\n| a |\n| - |\n| b |\n\n- item\n\n  more\n';
    expect(descriptionOf(`# T\n\n${start}\nThe text.`)).toBe('The text.');
  });

  it('does not take the front matter for text', () => {
    expect(descriptionOf('---\ntitle: T\n---\n\nThe text.')).toBe('The text.');
  });

  it('is shortened at a word boundary', () => {
    expect(descriptionOf('word '.repeat(50))).toBe(`${'word '.repeat(31)}word…`);
    expect(descriptionOf('x'.repeat(200))).toBe(`${'x'.repeat(159)}…`);
  });

  it('is the one of the front matter before the first paragraph', () => {
    expect(pageDescription('guide/viewer', 'Of its own.', '# T\n\nThe text.')).toBe('Of its own.');
  });

  it('is the first paragraph without one in the front matter', () => {
    expect(pageDescription('guide/viewer', undefined, '# T\n\nThe text.')).toBe('The text.');
  });

  it('is not taken from the text of the home page', () => {
    expect(pageDescription('index', undefined, '# T\n\nThe text.')).toBeUndefined();
  });

  it('is none without a paragraph', () => {
    expect(descriptionOf('')).toBeUndefined();
    expect(descriptionOf('# Only a title\n\n- and a list')).toBeUndefined();
  });
});

describe('the built site', () => {
  const base = '/ariadne/';
  let out = '';
  const read = (path: string) => readFileSync(join(out, path), 'utf8');

  beforeAll(async () => {
    // Vitest sets these for its own run; a `BASE_URL` of `/` would override the `base` of the build.
    const env = { ...process.env };
    for (const name of ['BASE_URL', 'MODE', 'DEV', 'PROD', 'SSR', 'VITEST']) delete env[name];
    // Inside the site, not `os.tmpdir()`: Astro renames files from `.astro/` into the output, which fails across file
    // systems (the dev container).
    mkdirSync(join(site, '.astro'), { recursive: true });
    out = mkdtempSync(join(site, '.astro/test-build-'));
    await promisify(execFile)(process.execPath, [astro, 'build', '--outDir', out], {
      cwd: site,
      env: {
        ...env,
        SITE_BASE: base,
        NODE_ENV: 'production',
        ASTRO_TELEMETRY_DISABLED: '1',
      },
    });
  }, 180_000);

  afterAll(() => rmSync(out, { recursive: true, force: true }));

  it('has every page at its path', () => {
    const built = readdirSync(out, { recursive: true, encoding: 'utf8' })
      .map((file) => file.replaceAll('\\', '/'))
      .filter((file) => file.endsWith('.html') && !file.startsWith('pagefind'))
      .sort();
    expect(built).toEqual(BUILT);
  });

  it('gives the search results the published addresses, without `.html`', () => {
    const urls = readdirSync(join(out, 'pagefind/fragment')).map((file) => {
      const fragment = gunzipSync(readFileSync(join(out, 'pagefind/fragment', file))).toString();
      return (JSON.parse(fragment.slice(fragment.indexOf('{'))) as { url: string }).url;
    });
    // Starlight cuts the trailing slash off when it shows a result.
    const published = BUILT.filter((file) => file !== '404.html').map(
      (file) => `/${file.replace(/(index)?\.html$/, '').replace(/([^/])$/, '$1/')}`,
    );
    expect(urls.sort()).toEqual(published.sort());
  });

  const addressOf = (file: string) =>
    `https://gravionlabs.github.io${base}${file.replace(/(index)?\.html$/, '')}`;

  it('has a sitemap with the published address of every page', () => {
    expect(read('sitemap-index.xml')).toContain(`${addressOf('index.html')}sitemap-0.xml`);
    const locations = [...read('sitemap-0.xml').matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    expect(locations.sort()).toEqual(
      BUILT.filter((file) => file !== '404.html')
        .map(addressOf)
        .sort(),
    );
  });

  it('has the published address as canonical link of every page but the 404 page', () => {
    for (const file of BUILT) {
      const links = [...read(file).matchAll(/<link rel="canonical" href="([^"]+)"/g)];
      expect(
        links.map((m) => m[1]),
        file,
      ).toEqual(file === '404.html' ? [] : [addressOf(file)]);
    }
  });

  it('describes every page by its own text, the home page by the one of the site', () => {
    const meta = (file: string, attribute: string) =>
      new RegExp(`<meta ${attribute} content="([^"]*)"`).exec(read(file))?.[1];
    const pages = BUILT.filter((file) => file !== '404.html');
    const descriptions = pages.map((file) => meta(file, 'name="description"'));
    expect(new Set(descriptions).size).toBe(pages.length);
    for (const [index, file] of pages.entries()) {
      expect(meta(file, 'property="og:description"'), file).toBe(descriptions[index]);
    }
    expect(meta('index.html', 'name="description"')).toMatch(/^Diagrams for MassTransit saga/);
  });

  it('keeps the section address that VitePress served', () => {
    expect(read('guide/accessibility.html')).toContain('id="vs-code-s-high-contrast-themes"');
  });

  it('has the logo, the images and the search index', () => {
    expect(existsSync(join(out, 'logo.svg'))).toBe(true);
    expect(existsSync(join(out, 'images/guide/hero-light.png'))).toBe(true);
    expect(existsSync(join(out, 'pagefind/pagefind.js'))).toBe(true);
  });

  it('names the social preview as the picture of a shared link', () => {
    const image = 'https://gravionlabs.github.io/ariadne/social-preview.png';
    for (const file of ['index.html', 'guide/viewer.html']) {
      expect(read(file), file).toContain(`<meta property="og:image" content="${image}"`);
      expect(read(file), file).toContain(`<meta name="twitter:image" content="${image}"`);
      expect(read(file), file).toContain('<meta name="twitter:card" content="summary_large_image"');
    }
    expect(existsSync(join(out, 'social-preview.png'))).toBe(true);
  });

  it('links to pages without `.html`, under the base, with the edit link into docs/', () => {
    const page = read('guide/viewer.html');
    expect(page).toContain(`href="${base}guide/getting-started"`);
    expect(page).not.toMatch(/href="\/ariadne\/[^"]*\.html/);
    expect(page).toContain(
      'href="https://github.com/GravionLabs/ariadne/edit/main/docs/guide/viewer.md"',
    );
  });

  it('has the hero, the feature cards and the nav links on the home page', () => {
    const home = read('index.html');
    expect(home).toContain('<title>Ariadne</title>');
    expect(home).toContain('Diagrams for MassTransit sagas');
    // The showcase hero: the editor screenshot of each theme in a window frame on the brand backdrop.
    expect(home).toMatch(/<div class="VPHero has-media has-backdrop has-frame"/);
    expect(home).toContain(`class="dark:sl-hidden" src="${base}images/guide/hero-light.png"`);
    expect(home).toContain(`class="light:sl-hidden" src="${base}images/guide/hero-dark.png"`);
    // Each card leads into the guide, the walkthrough and the path among them.
    expect(home.match(/class="VPFeature"/g)).toHaveLength(8);
    expect(home).toContain(`href="${base}guide/reading#walkthrough-step-through-the-saga"`);
    expect(home).toContain(`href="${base}guide/reading#path-what-a-saga-instance-really-did"`);
    for (const link of ['guide', 'app/', 'viewer/', 'specs/diagram-format']) {
      expect(home).toContain(`href="${base}${link}"`);
    }
  });

  it('says on the home page how to install the extension, the CLI and the image', () => {
    const home = read('index.html');
    expect(home).toContain('id="install"');
    expect(home).toContain('code --install-extension');
    expect(home).toContain('releases/latest/download/ariadne-cli.tgz');
    expect(home).toContain('ghcr.io/gravionlabs/ariadne:latest');
    for (const link of ['guide/vscode#install', 'guide/agents#install', 'self-hosting']) {
      expect(home).toContain(`href="${base}${link}"`);
    }
  });

  it('links GitHub once in the header, as the icon', () => {
    const header = /<header[\s\S]*?<\/header>/.exec(read('index.html'))![0];
    expect(header.match(/href="https:\/\/github\.com\/GravionLabs\/ariadne"/g)).toHaveLength(1);
  });
});
