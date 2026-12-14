import { existsSync } from 'node:fs';
import { posix, resolve } from 'node:path';

/** Where the images of the pages are, relative to the `docs` folder; the site serves them there too. */
export const IMAGES = 'images';

/**
 * The address of an image of a page on the built site: an image of `docs/images` is served as
 * `<base>/images/…`, any other address stays. Throws when the file is not there, so that a missing
 * image fails the build as a dead link does.
 */
export function imageSrc(src: string, page: string, docs: string, base: string): string {
  const path = posix.normalize(posix.join(posix.dirname(page), src));
  if (/^([a-z][a-z0-9+.-]*:|\/)/i.test(src) || !path.startsWith(`${IMAGES}/`)) return src;
  if (!existsSync(resolve(docs, path))) {
    throw new Error(`docs/${page} shows docs/${path}, which does not exist.`);
  }
  return `${base.replace(/\/$/, '')}/${path}`;
}

/** {@link imageSrc} for the `src` and `srcset` attributes of HTML in a page (`<picture>`). */
export function htmlImages(html: string, page: string, docs: string, base: string): string {
  return html.replace(
    /\b(src|srcset)="([^"]*)"/g,
    (_, attribute: string, src: string) => `${attribute}="${imageSrc(src, page, docs, base)}"`,
  );
}
