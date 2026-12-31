import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { publish } from './publish-npm.mjs';

let dir;
let tarball;
let server;
let registry;
let answers;
let published;
let logged;

const pnpm = (args) => published.push(args);
const log = (line) => logged.push(line);

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'publish-npm-'));
  mkdirSync(join(dir, 'package'));
  writeFileSync(
    join(dir, 'package/package.json'),
    JSON.stringify({ name: '@scope/tool', version: '1.2.0' }),
  );
  tarball = join(dir, 'other-name-1.2.0.tgz');
  execFileSync('tar', ['-czf', tarball, '-C', dir, 'package']);

  published = [];
  logged = [];
  answers = {};
  server = createServer(({ url }, response) => response.writeHead(answers[url] ?? 404).end('{}'));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  registry = `http://127.0.0.1:${server.address().port}`;
});

afterEach(async () => {
  if (server.listening) await new Promise((done) => server.close(done));
  rmSync(dir, { recursive: true, force: true });
});

describe('publish-npm', () => {
  it('publishes the file itself, public and with provenance, when npm lacks the version', async () => {
    answers['/%40scope%2Ftool/1.1.0'] = 200;

    await publish(tarball, { registry, pnpm, log });

    expect(published).toHaveLength(1);
    expect(published[0].slice(0, 2)).toEqual(['publish', tarball]);
    expect(published[0]).toEqual(expect.arrayContaining(['--access', 'public', '--provenance']));
  });

  it('skips a version that npm has, and says so', async () => {
    answers['/%40scope%2Ftool/1.2.0'] = 200;

    await publish(tarball, { registry, pnpm, log });

    expect(published).toEqual([]);
    expect(logged).toEqual(['::notice::@scope/tool@1.2.0 is on npm already, nothing to publish']);
  });

  it('fails without publishing when npm does not say whether it has the version', async () => {
    answers['/%40scope%2Ftool/1.2.0'] = 503;

    await expect(publish(tarball, { registry, pnpm, log })).rejects.toThrow('status 503');
    expect(published).toEqual([]);
  });

  it('fails when pnpm fails', async () => {
    const refused = () => {
      throw new Error('403 Forbidden');
    };

    await expect(publish(tarball, { registry, pnpm: refused, log })).rejects.toThrow('403');
  });

  it.each([
    ['no file', [], 2],
    ['two files', ['a.tgz', 'b.tgz'], 2],
    ['a file that does not exist', ['missing.tgz'], 1],
  ])('exits red with %s', (_, args, status) => {
    const script = fileURLToPath(new URL('./publish-npm.mjs', import.meta.url));

    expect(spawnSync(process.execPath, [script, ...args]).status).toBe(status);
  });
});
