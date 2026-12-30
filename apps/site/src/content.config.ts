// The pages stay where they are (`docs/` of the repository, outside `src/content/docs`): a content
// collection with a `glob` loader reads them in place.
import { readFileSync } from 'node:fs';
import { docsSchema } from '@astrojs/starlight/schema';
import { helixSchema } from '@gravionlabs/helix-starlight/schema';
import { glob, type Loader } from 'astro/loaders';
import { defineCollection } from 'astro:content';
import { PAGE_PATTERN, descriptionOf, pageId, titleOf } from './lib/pages';

const pages = glob({
  base: '../../docs',
  pattern: PAGE_PATTERN,
  generateId: ({ entry }) => pageId(entry),
});

/**
 * The glob loader, with the title taken from the first heading of a page and the description from
 * its first paragraph: the Markdown of `docs` has no front matter, so that it reads well on GitHub
 * too. The home page has no description of its own: it has the one of the site.
 */
const docs: Loader = {
  name: 'ariadne-docs',
  load: (context) =>
    pages.load({
      ...context,
      parseData: (props) => {
        const markdown = readFileSync(props.filePath!, 'utf8');
        const description = props.id === 'index' ? undefined : descriptionOf(markdown);
        return context.parseData({
          ...props,
          data: {
            ...props.data,
            title: props.data['title'] ?? titleOf(markdown),
            description: props.data['description'] ?? description,
          },
        });
      },
    }),
};

export const collections = {
  docs: defineCollection({ loader: docs, schema: docsSchema({ extend: helixSchema }) }),
};
