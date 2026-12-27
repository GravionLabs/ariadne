// Keeps the instructions for coding agents small: every session reads AGENTS.md whole. Checks each
// AGENTS.md (the root one and nested ones) and the reference files in the docs/agents-md-refs/ next to
// them. Run by scripts/agents-md.spec.mjs, so it is part of `pnpm test` and of CI.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const LIMIT = 8000;
const REFS = 'docs/agents-md-refs';
// Installed packages, other checkouts and installed skills are not instructions of this repository.
const SKIPPED = new Set(['node_modules', '.git', '.worktrees', '.claude', '.agents']);

/** The files below `root`, as paths relative to it with `/`. */
function files(root, dir = '') {
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = dir ? `${dir}/${entry.name}` : entry.name;
    if (!entry.isDirectory()) return [path];
    return SKIPPED.has(entry.name) ? [] : files(root, path);
  });
}

/** What is wrong with the AGENTS.md files of `root` and their reference files; empty when nothing is. */
export function agentsMdProblems(root) {
  const all = files(root).sort();
  const read = (path) => readFileSync(join(root, path), 'utf8');
  // Characters, as `wc -m` counts them, not UTF-16 units.
  const size = (path) => [...read(path)].length;
  const agents = all.filter((path) => path === 'AGENTS.md' || path.endsWith('/AGENTS.md'));
  // The root has its reference files checked even when its AGENTS.md is gone.
  const folders = new Set(['', ...agents.map((path) => path.slice(0, -'AGENTS.md'.length))]);
  const problems = [];

  for (const path of agents) {
    if (size(path) > LIMIT)
      problems.push(
        `${path} has ${size(path)} characters, the limit is ${LIMIT}: remove what the code or a check ` +
          `already says, or move what only some tasks need to ${REFS}/<topic>.md and name it in ${path} ` +
          `("Before changing X, read Y").`,
      );
  }

  for (const folder of folders) {
    const owner = `${folder}AGENTS.md`;
    const text = agents.includes(owner) ? read(owner) : '';
    for (const path of all.filter((p) => p.startsWith(`${folder}${REFS}/`) && p.endsWith('.md'))) {
      const name = path.slice(folder.length);
      if (size(path) > LIMIT)
        problems.push(
          `${path} has ${size(path)} characters, the limit is ${LIMIT}: split it by topic and name ` +
            `each file in ${owner}, or remove what the code or a check already says.`,
        );
      if (!text.includes(name))
        problems.push(
          `${owner} does not name ${path}: add "Before changing X, read ${name}" to ${owner}, ` +
            'or delete the file.',
        );
    }
  }

  return problems;
}
