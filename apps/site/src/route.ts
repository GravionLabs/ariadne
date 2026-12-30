// Starlight derives the canonical address from the address it renders, which is not the published one
// for the home page and the home of the guide.
import { defineRouteMiddleware, type StarlightRouteData } from '@astrojs/starlight/route-data';
import { publishedHead } from './lib/head';

export const onRequest = defineRouteMiddleware(({ locals, url, site }) => {
  const route = (locals as { starlightRoute: StarlightRouteData }).starlightRoute;
  if (site) {
    const address = new URL(url.pathname, site).href;
    route.head = publishedHead(route.head, address, import.meta.env.BASE_URL);
  }
});
