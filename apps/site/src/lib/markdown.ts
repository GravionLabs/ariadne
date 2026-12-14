/** The parts of the Markdown tree (mdast) that the plugins of the site read and change. */
export interface MarkdownNode {
  type: string;
  depth?: number;
  url?: string;
  value?: string;
  children?: MarkdownNode[];
}

/** The parts of the file (vfile) that the plugin reads and changes. */
export interface MarkdownFile {
  path?: string;
  data?: { astro?: { frontmatter?: Record<string, unknown> } };
}
