import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { agentsMdProblems, LIMIT } from './agents-md.mjs';

describe('AGENTS.md of this repository', () => {
  it('is within the limit, with its reference files, and names each of them', () => {
    expect(agentsMdProblems(fileURLToPath(new URL('..', import.meta.url)))).toEqual([]);
  });
});

describe('agentsMdProblems', () => {
  let root;
  const write = (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  const ref = 'docs/agents-md-refs/topic.md';

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'agents-md-'));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('accepts files at the limit, counted in characters', () => {
    // Each "𝕏" is one character and two UTF-16 units.
    const names = `Before changing X, read ${ref}\n`;
    write('AGENTS.md', names + '𝕏'.repeat(LIMIT - names.length));
    write(ref, 'x'.repeat(LIMIT));

    expect(agentsMdProblems(root)).toEqual([]);
  });

  it.each([
    ['AGENTS.md', 'AGENTS.md'],
    ['a nested AGENTS.md', 'apps/web/AGENTS.md'],
    ['a reference file', ref],
    ['a nested reference file', `apps/web/${ref}`],
  ])('fails when %s is over the limit, and says what to do', (_, path) => {
    write('AGENTS.md', `Before changing X, read ${ref}`);
    write('apps/web/AGENTS.md', `Before changing X, read ${ref}`);
    write(ref, 'rule');
    write(`apps/web/${ref}`, 'rule');
    write(path, `Before changing X, read ${ref}`.padEnd(LIMIT + 1, 'x'));

    expect(agentsMdProblems(root)).toEqual([
      expect.stringMatching(
        new RegExp(`^${path} has ${LIMIT + 1} characters, the limit is ${LIMIT}: .*(move|split)`),
      ),
    ]);
  });

  it('fails when AGENTS.md does not name a reference file, and says what to do', () => {
    write('AGENTS.md', 'rule');
    write(ref, 'rule');

    expect(agentsMdProblems(root)).toEqual([
      `AGENTS.md does not name ${ref}: add "Before changing X, read ${ref}" to AGENTS.md, ` +
        'or delete the file.',
    ]);
  });

  it('wants a nested reference file named by the AGENTS.md of its folder', () => {
    write('AGENTS.md', `Before changing X, read apps/web/${ref}`);
    write('apps/web/AGENTS.md', 'rule');
    write(`apps/web/${ref}`, 'rule');

    expect(agentsMdProblems(root)).toEqual([
      expect.stringContaining(`apps/web/AGENTS.md does not name apps/web/${ref}`),
    ]);
  });

  it('leaves out installed packages and other checkouts', () => {
    write('AGENTS.md', 'rule');
    write('node_modules/dependency/AGENTS.md', 'x'.repeat(LIMIT + 1));
    write('.worktrees/other/AGENTS.md', 'x'.repeat(LIMIT + 1));

    expect(agentsMdProblems(root)).toEqual([]);
  });
});
