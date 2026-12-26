import { execFile } from 'node:child_process';
import { access, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCSharpParser } from '@ariadne/masstransit';
import { Io, PNG_FONTS, run } from './cli';

const io: Io = {
  readText: (path) => readFile(path, 'utf8'),
  writeFile: async (path, data) => {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, data);
  },
  readStdin: async () => {
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
    return Buffer.concat(chunks).toString('utf8');
  },
  exists: (path) =>
    access(path).then(
      () => true,
      () => false,
    ),
  list: async (path) => {
    const info = await stat(path).catch(() => undefined);
    if (!info?.isDirectory()) return undefined;
    const entries = await readdir(path, { withFileTypes: true });
    return entries.map((e) => ({
      path: join(path, e.name),
      name: e.name,
      directory: e.isDirectory(),
    }));
  },
  git: (args) =>
    new Promise((done, fail) => {
      // A git hook sets GIT_DIR alone, and git then takes the folder of `-C` for the root of the
      // work tree. The repository is the one the file is in.
      const env = { ...process.env };
      if (!env['GIT_WORK_TREE']) delete env['GIT_DIR'];
      execFile('git', args, { env, maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
        if (!error) done({ status: 0, stdout, stderr });
        else if (typeof error.code === 'number') done({ status: error.code, stdout, stderr });
        else fail(error.code === 'ENOENT' ? new Error('it is not on the path') : error);
      });
    }),
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
  // The build copies the fonts next to this file, like the grammar and the runtime.
  pngFonts: () => PNG_FONTS.map((f) => fileURLToPath(new URL(`./${f}`, import.meta.url))),
  // The build copies the grammar and the runtime next to this file.
  csharpParser: async () =>
    createCSharpParser({
      grammar: new Uint8Array(
        await readFile(new URL('./tree-sitter-c_sharp.wasm', import.meta.url)),
      ),
      runtime: fileURLToPath(new URL('./web-tree-sitter.wasm', import.meta.url)),
    }),
};

process.exitCode = await run(process.argv.slice(2), io);
