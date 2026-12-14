export interface SidebarItem {
  text: string;
  link: string;
}

/**
 * The pages of the guide in the order of the numbered list of `docs/guide/README.md`, so that a new
 * page is added in one place: `1. [Getting started](getting-started.md): …`.
 */
export function guidePages(readme: string): SidebarItem[] {
  const items: SidebarItem[] = [];
  for (const line of readme.split('\n')) {
    const found = /^\d+\.\s+\[([^\]]+)\]\(([^)#\s]+)\.md(?:#[^)\s]*)?\)/.exec(line);
    if (found) items.push({ text: found[1], link: `/guide/${found[2]}` });
  }
  return items;
}

/** The sidebar of the site (Starlight items): the guide, then the reference pages not in the list. */
export function sidebarOf(readme: string) {
  const pages = guidePages(readme).map(({ text, link }) => ({ label: text, link }));
  return [
    { label: 'User guide', items: [{ label: 'Overview and samples', link: '/guide/' }, ...pages] },
    {
      label: 'Reference',
      items: [
        { label: 'Diagram file format', link: '/specs/diagram-format' },
        { label: 'Self-hosting', link: '/self-hosting' },
      ],
    },
  ];
}
