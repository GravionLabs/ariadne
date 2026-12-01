// The repository is a Claude Code plugin that ships the agent skill. Kept apart from skill.spec.ts so a
// copy of the repository that distributes the skill another way can drop `.claude-plugin/` and this file.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('the Claude Code plugin', () => {
  it('is offered by the Claude Code marketplace of the repository, which is the plugin itself', () => {
    const root = resolve(import.meta.dirname, '../../..');
    const read = (path: string) => JSON.parse(readFileSync(resolve(root, path), 'utf8'));
    const marketplace = read('.claude-plugin/marketplace.json');
    const plugin = read('.claude-plugin/plugin.json');
    expect(marketplace.plugins).toEqual([
      expect.objectContaining({ name: 'ariadne', source: './' }),
    ]);
    expect(plugin.name).toBe('ariadne');
    expect(plugin.version).toMatch(/^\d+\.\d+\.\d+$/);
  });
});
