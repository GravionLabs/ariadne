import type { MarkdownNode } from './markdown';
import { repoPathOf } from './repo-links';

/** The tour samples of the app (`SAMPLES` in `apps/web/src/app/samples.ts`) by the file the guide links. */
const TOUR_SAMPLES: Readonly<Record<string, string>> = {
  'docs/examples/order.saga.yaml': 'order',
  'docs/examples/travel-booking.saga.yaml': 'travel-booking',
  'samples/sagas/booking': 'booking',
};

/**
 * The id of the sample that a link of the guide stands for, as `?sample=<id>` takes it, or null: a tour
 * sample by its file, a library sample by its README (`samples/library/<id>/README.md`).
 */
export function sampleIdOf(repoPath: string): string | null {
  return (
    TOUR_SAMPLES[repoPath] ?? /^samples\/library\/([^/]+)\/README\.md$/.exec(repoPath)?.[1] ?? null
  );
}

/** The samples that have an example path in the app (`path` in `samples.ts`): the tour. */
export const SAMPLES_WITH_PATH: readonly string[] = Object.values(TOUR_SAMPLES);

/** The page that lists the samples, and so gets the links to open them in the demo. */
const SAMPLE_PAGE = 'guide/README.md';

const text = (value: string): MarkdownNode => ({ type: 'text', value });
const link = (url: string, label: string): MarkdownNode => ({
  type: 'link',
  url,
  children: [text(label)],
});

/** The links that open the sample `id` in the editor of the demo, as they follow a sample link. */
function demoLinks(id: string, base: string): MarkdownNode[] {
  const open = `${base}app/?sample=${encodeURIComponent(id)}`;
  const links = [text(' · '), link(open, 'Open in the demo')];
  if (SAMPLES_WITH_PATH.includes(id)) {
    links.push(text(' · '), link(`${open}&path=example`, 'with a path'));
  }
  return links;
}

/**
 * Site only: in the sample tables of the guide, a link to a sample is followed by "Open in the demo",
 * which opens it in the editor (`<base>app/?sample=<id>`), and for a sample with an example instance
 * "with a path" (`&path=example`), which also shows that instance's path and timeline. The Markdown
 * stays plain for GitHub, which has no demo. `page` is relative to `docs`. Must run before the links
 * are rewritten, because it reads the addresses as they are written.
 */
export function addDemoLinks(tree: MarkdownNode, page: string, base: string): void {
  if (page !== SAMPLE_PAGE) return;
  for (const table of tree.children ?? []) {
    if (table.type !== 'table') continue;
    for (const row of table.children ?? []) {
      const cell = row.children?.[0];
      if (!cell?.children) continue;
      cell.children = cell.children.flatMap((node) => {
        const repoPath = node.type === 'link' && node.url ? repoPathOf(node.url, page) : null;
        const id = repoPath ? sampleIdOf(repoPath) : null;
        return id ? [node, ...demoLinks(id, base)] : [node];
      });
    }
  }
}
