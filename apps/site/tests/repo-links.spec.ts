import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createMarkdownProcessor } from '@astrojs/markdown-remark';
import { describe, expect, it } from 'vitest';
import { remarkSite } from '../src/lib/remark-site';
import { isSitePage, repoLink, siteLink, type RepoFiles } from '../src/lib/repo-links';

/** A repository with these files and folders (a path ending in `/` is a folder). */
const files = (...paths: string[]): RepoFiles => ({
  kind: (p) => (paths.includes(p) ? 'file' : paths.includes(`${p}/`) ? 'directory' : null),
});
const repo = files(
  'docs/guide/modelling.md',
  'docs/guide/README.md',
  'docs/examples/order.saga.yaml',
  'docs/adr/0005-activities-on-states.md',
  'docs/specs/diagram-format.md',
  'docs/specs/accessibility-checklist.md',
  'docs/self-hosting.md',
  'docs/compose.yaml',
  'samples/sagas/booking/',
  'samples/sagas/booking/BookingStateMachine.cs',
  'samples/library/README.md',
  'packages/viewer/README.md',
  'README.md',
);
const GH = 'https://github.com/GravionLabs/ariadne';

describe('isSitePage', () => {
  it('is the guide, the file format and self-hosting', () => {
    expect(isSitePage('docs/guide/modelling.md')).toBe(true);
    expect(isSitePage('docs/guide/README.md')).toBe(true);
    expect(isSitePage('docs/specs/diagram-format.md')).toBe(true);
    expect(isSitePage('docs/self-hosting.md')).toBe(true);
  });
  it('is nothing else: not the ADRs, the other specs, the samples or the images of the guide', () => {
    expect(isSitePage('docs/adr/0005-activities-on-states.md')).toBe(false);
    expect(isSitePage('docs/specs/accessibility-checklist.md')).toBe(false);
    expect(isSitePage('samples/library/README.md')).toBe(false);
    expect(isSitePage('docs/guide/image.png')).toBe(false);
  });
});

describe('repoLink', () => {
  const link = (href: string, page = 'guide/getting-started.md') => repoLink(href, page, repo);

  it('leaves the links to pages of the site, external links, anchors and mail alone', () => {
    expect(link('modelling.md')).toBe('modelling.md');
    expect(link('modelling.md#states')).toBe('modelling.md#states');
    expect(link('../self-hosting.md')).toBe('../self-hosting.md');
    expect(link('../specs/diagram-format.md')).toBe('../specs/diagram-format.md');
    expect(link('https://example.org/x')).toBe('https://example.org/x');
    expect(link('//example.org/x')).toBe('//example.org/x');
    expect(link('#top')).toBe('#top');
    expect(link('/ariadne/app/?sample=order')).toBe('/ariadne/app/?sample=order');
    expect(link('mailto:a@b.c')).toBe('mailto:a@b.c');
  });

  it('sends a file of the repository to GitHub as a blob', () => {
    expect(link('../examples/order.saga.yaml')).toBe(
      `${GH}/blob/main/docs/examples/order.saga.yaml`,
    );
    expect(link('../adr/0005-activities-on-states.md')).toBe(
      `${GH}/blob/main/docs/adr/0005-activities-on-states.md`,
    );
    expect(link('../specs/accessibility-checklist.md#x')).toBe(
      `${GH}/blob/main/docs/specs/accessibility-checklist.md#x`,
    );
    expect(link('../../packages/viewer/README.md')).toBe(
      `${GH}/blob/main/packages/viewer/README.md`,
    );
    expect(link('../../samples/library/README.md')).toBe(
      `${GH}/blob/main/samples/library/README.md`,
    );
  });

  it('sends a folder to GitHub as a tree', () => {
    expect(link('../../samples/sagas/booking')).toBe(`${GH}/tree/main/samples/sagas/booking`);
    expect(link('../../samples/sagas/booking/')).toBe(`${GH}/tree/main/samples/sagas/booking`);
  });

  it('reads the link from the page it is on', () => {
    expect(repoLink('../README.md', 'self-hosting.md', repo)).toBe(`${GH}/blob/main/README.md`);
    expect(repoLink('compose.yaml', 'self-hosting.md', repo)).toBe(
      `${GH}/blob/main/docs/compose.yaml`,
    );
    expect(repoLink('../examples/order.saga.yaml', 'specs/diagram-format.md', repo)).toBe(
      `${GH}/blob/main/docs/examples/order.saga.yaml`,
    );
  });

  it('leaves a link to something that is not there, so the dead-link check can say so', () => {
    expect(link('../nowhere.md')).toBe('../nowhere.md');
    expect(link('../../../outside.md')).toBe('../../../outside.md');
  });
});

describe('siteLink', () => {
  const link = (href: string, page = 'guide/getting-started.md') =>
    siteLink(href, page, repo, '/ariadne/');

  it('turns a link to a page into its address below the base', () => {
    expect(link('modelling.md')).toBe('/ariadne/guide/modelling');
    expect(link('modelling.md#states')).toBe('/ariadne/guide/modelling#states');
    expect(link('README.md')).toBe('/ariadne/guide');
    expect(link('../specs/diagram-format.md')).toBe('/ariadne/specs/diagram-format');
    expect(link('guide/modelling.md', 'self-hosting.md')).toBe('/ariadne/guide/modelling');
  });

  it('gives a root link the base once, and leaves anchors and external links alone', () => {
    expect(link('/app/')).toBe('/ariadne/app/');
    expect(link('/ariadne/app/?sample=order')).toBe('/ariadne/app/?sample=order');
    expect(siteLink('/app/', 'index.md', repo, '/')).toBe('/app/');
    expect(link('#top')).toBe('#top');
    expect(link('https://example.org/x.md')).toBe('https://example.org/x.md');
  });

  it('sends the rest of the repository to GitHub, and keeps a dead link for the check', () => {
    expect(link('../adr/0005-activities-on-states.md')).toBe(
      `${GH}/blob/main/docs/adr/0005-activities-on-states.md`,
    );
    expect(link('../nowhere.md')).toBe('../nowhere.md');
  });
});

describe('the remark plugin of the site', () => {
  const repoRoot = resolve(import.meta.dirname, '../../..');
  const render = async (markdown: string) => {
    const processor = await createMarkdownProcessor({
      syntaxHighlight: false,
      remarkPlugins: [[remarkSite, { repoRoot, base: '/ariadne/', files: repo }]],
    });
    const fileURL = pathToFileURL(resolve(repoRoot, 'docs/guide/getting-started.md'));
    return (await processor.render(markdown, { fileURL })).code;
  };

  it('rewrites the links of a page, in text, lists, tables and references', async () => {
    const html = await render(
      [
        '# Title of the page',
        '',
        '[sample](../../samples/sagas/booking) and [page](modelling.md) and [ref][r]',
        '',
        '- [file](../examples/order.saga.yaml)',
        '',
        '| a |',
        '| - |',
        '| [x](../../README.md) |',
        '',
        '[r]: ../self-hosting.md',
      ].join('\n'),
    );
    expect(html).toContain(`href="${GH}/tree/main/samples/sagas/booking"`);
    expect(html).toContain('href="/ariadne/guide/modelling"');
    expect(html).toContain('href="/ariadne/self-hosting"');
    expect(html).toContain(`href="${GH}/blob/main/docs/examples/order.saga.yaml"`);
    expect(html).toContain(`href="${GH}/blob/main/README.md"`);
    // Starlight writes the title itself.
    expect(html).not.toContain('Title of the page');
  });

  it('serves the images of docs/images below the base, in Markdown and in HTML', async () => {
    const html = await render(
      [
        '![shot](../images/guide/draw-a-saga.gif)',
        '',
        '<picture>',
        '  <source media="(prefers-color-scheme: dark)" srcset="../images/guide/hero-dark.png">',
        '  <img alt="The editor" src="../images/guide/hero-light.png">',
        '</picture>',
      ].join('\n'),
    );
    expect(html).toContain('src="/ariadne/images/guide/draw-a-saga.gif"');
    expect(html).toContain('srcset="/ariadne/images/guide/hero-dark.png"');
    expect(html).toContain('src="/ariadne/images/guide/hero-light.png"');
  });

  it('refuses an image that does not exist', async () => {
    await expect(render('<img src="../images/guide/nowhere.png">')).rejects.toThrow(/nowhere\.png/);
  });
});
