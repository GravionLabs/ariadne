// Installs the packed tarball into an empty project, as a user would, and runs the command: the
// version, a lint, an import of a folder (the WebAssembly parser next to the script), a generate into a
// folder and an SVG and a PNG export (the native renderer). The command runs on the Node.js that runs
// this script, on Linux, Windows and macOS. Also checks that the manifest does not refer to the workspace.
//
//   pnpm --filter @gravionlabs/ariadne test:package
import { execFileSync, execSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const repo = resolve(root, '../..');
const tarball = readdirSync(resolve(root, 'npm')).find((f) => /^ariadne-cli-.+\.tgz$/.test(f));
if (!tarball) throw new Error('No tarball in npm/: run `pnpm package` first.');
const version = /^ariadne-cli-(.+)\.tgz$/.exec(tarball)[1];

const isCSharp = (file) => file.endsWith('.cs');

const project = mkdtempSync(join(tmpdir(), 'ariadne-cli-'));
const options = { cwd: project, encoding: 'utf8' };
try {
  writeFileSync(join(project, 'package.json'), JSON.stringify({ name: 'user', private: true }));
  // `--ignore-workspace`: the project is outside the repository's workspace. The native renderer
  // has an install script; it is allowed here as a user's npm would.
  // Through a shell: on Windows `pnpm` can be a `.cmd` file.
  execSync(
    `pnpm add --ignore-workspace --config.strict-dep-builds=false "${resolve(root, 'npm', tarball)}"`,
    options,
  );

  const installed = join(project, 'node_modules/@gravionlabs/ariadne');
  const manifest = JSON.parse(readFileSync(join(installed, 'package.json'), 'utf8'));
  const problems = [];
  if (JSON.stringify(manifest).includes('workspace:')) problems.push('a workspace: reference');
  if (manifest.private) problems.push('the package is private');
  const deps = Object.keys(manifest.dependencies ?? {});
  if (deps.join() !== '@resvg/resvg-js')
    problems.push(`dependencies should be only @resvg/resvg-js, are ${deps.join(', ')}`);
  for (const file of [
    'dist/ariadne.mjs',
    'dist/tree-sitter-c_sharp.wasm',
    'dist/web-tree-sitter.wasm',
    'LICENSE',
    'README.md',
  ]) {
    if (!existsSync(join(installed, file))) problems.push(`${file} is missing`);
  }
  if (problems.length) throw new Error(problems.join('; '));

  // Without a shell: the path of Node.js has a space on Windows.
  const ariadne = (...args) =>
    execFileSync(process.execPath, [join(installed, 'dist/ariadne.mjs'), ...args], options);
  const shown = ariadne('--version').trim();
  if (shown !== version) throw new Error(`--version says "${shown}", the package is ${version}`);
  ariadne('lint', resolve(repo, 'docs/examples/order.saga.yaml'));
  ariadne('import', resolve(repo, 'samples/sagas/order'), '-o', project);
  if (!existsSync(join(project, 'OrderStateMachine.saga.yaml')))
    throw new Error('import wrote no diagram');
  const generated = join(project, 'generated');
  ariadne('generate', resolve(repo, 'docs/examples/order.saga.yaml'), '-o', generated);
  if (!existsSync(generated) || !readdirSync(generated, { recursive: true }).some(isCSharp))
    throw new Error('generate wrote no C#');
  const svg = join(project, 'order.svg');
  ariadne('export', resolve(repo, 'docs/examples/order.saga.yaml'), '--format', 'svg', '-o', svg);
  if (!readFileSync(svg, 'utf8').includes('<svg')) throw new Error('export wrote no SVG');
  ariadne(
    'export',
    resolve(repo, 'docs/examples/order.saga.yaml'),
    '--format',
    'png',
    '-o',
    join(project, 'order.png'),
  );
  const png = readFileSync(join(project, 'order.png'));
  if (png.subarray(1, 4).toString() !== 'PNG') throw new Error('export wrote no PNG');
  // The bin entry works too (what `npm install -g` links).
  if (!existsSync(join(project, 'node_modules/.bin/ariadne')))
    throw new Error('no ariadne in node_modules/.bin');
  console.log(`ariadne ${version}: the packed command installs and runs.`);
} finally {
  rmSync(project, { recursive: true, force: true });
}
