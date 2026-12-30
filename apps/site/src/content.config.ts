// The pages stay where they are (`docs/` of the repository, outside `src/content/docs`): a content
// collection with a `glob` loader reads them in place.
import { readFileSync } from 'node:fs';
import { docsSchema } from '@astrojs/starlight/schema';
import { helixSchema } from '@gravionlabs/helix-starlight/schema';
import { glob, type Loader } from 'astro/loaders';
import { defineCollection } from 'astro:content';
import { PAGE_PATTERN, pageDescription, pageId, titleOf } from './lib/pages';

const pages = glob({
  base: '../../docs',
  pattern: PAGE_PATTERN,
  generateId: ({ entry }) => pageId(entry),
});

/**
 * The glob loader, with the title taken from the first heading of a page and the description from
 * its first paragraph (`pageDescription`): the Markdown of `docs` has no front matter, so that it
 * reads well on GitHub too.
 */
const docs: Loader = {
  name: 'ariadne-docs',
  load: (context) =>
    pages.load({
      ...context,
      parseData: (props) => {
        const markdown = readFileSync(props.filePath!, 'utf8');
        return context.parseData({
          ...props,
          data: {
            ...props.data,
            title: props.data['title'] ?? titleOf(markdown),
            description: pageDescription(props.id, props.data['description'], markdown),
          },
        });
      },
    }),
};

export const collections = {
  docs: defineCollection({ loader: docs, schema: docsSchema({ extend: helixSchema }) }),
};
