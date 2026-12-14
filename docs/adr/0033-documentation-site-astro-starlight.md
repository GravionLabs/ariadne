# ADR 0033: The documentation site: Astro Starlight with the Helix theme

- Status: Proposed
- Date: 2026-12-14
- Issues: #673, #675
- Amends: [ADR 0020](0020-documentation-site.md) (the generator)
- Supersedes: [ADR 0029](0029-pin-vitepress-vite-to-6-4-by-override.md)

## Context

[ADR 0020](0020-documentation-site.md) built the site with VitePress 1.6. Its latest stable release depends on vite 5,
which needed a version override ([ADR 0029](0029-pin-vitepress-vite-to-6-4-by-override.md)), and the GravionLabs sites
move to one generator with one shared theme, `@gravionlabs/helix-starlight`.

## Decision

`apps/site` is an [Astro Starlight](https://starlight.astro.build) site with `@gravionlabs/helix-starlight`. What ADR
0020 decides about the content, the addresses and the deploy stays:

- `docs/` is the only source. A content collection with the `glob` loader reads the pages in place; the title of a page
  is its first heading, so the Markdown needs no front matter and reads well on GitHub.
- The pages keep their addresses (`trailingSlash: "never"`). Astro writes `page/index.html`, which the search indexes
  as `/page`, and an integration moves the file to `page.html` afterwards. A test builds the site and compares the list
  of its pages and the addresses of the search index.
- One component is the site's own: `src/components/Hero.astro` wraps the hero of the theme, which shows no image and at
  most three cards in a row, to keep the large logo and the four cards of the home page.
- The markdown-it plugins are one remark plugin (`apps/site/src/lib/remark-site.ts`): demo links of the sample tables,
  links to the rest of the repository to GitHub, links between pages to their address, images of `docs/images`.
- `starlight-links-validator` fails the build on a dead link or anchor, a missing image fails it too.
- The theme version is pinned exactly and raised on its own.

`.github/workflows/pages.yml` is unchanged; the output folder is `apps/site/dist`.

## Consequences

- The `vite` overrides and the hoisting of `vue` are gone.
- Search is Pagefind, and works in a built site only (`pnpm --filter @ariadne/site preview`, not `dev`).
- Heading anchors are those of GitHub, which differ from VitePress' where a heading has an apostrophe.
- Images have a fixed address (`/images/…`) instead of a hashed one.
- The hero override depends on the class names of the theme's hero, and is checked by eye when the theme is raised.
- The theme brings the Inter font (`@fontsource-variable/inter`, OFL-1.1), which the dependency review exempts from
  its license check by name ([ADR 0019](0019-dependency-updates-and-supply-chain.md)).
- The theme relies on Starlight internals, so Starlight stays on one minor until the theme supports the next.

## Alternatives

- **Stay on VitePress.** Keeps the override, and a theme and configuration that no other GravionLabs site shares.
- **Copy the pages into `src/content/docs`.** Standard for Starlight, but a second copy of the text.
