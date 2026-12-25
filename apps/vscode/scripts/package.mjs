// Builds the extension and packs it as `vsix/ariadne-vscode-<version>.vsix`.
//
//   pnpm --filter ariadne-vscode package [version]
//
// The version is major.minor.patch (the marketplace takes nothing else); the default is the one in
// package.json. The release pipeline gives the version of the release (GitVersion), so the file the
// release carries has the version of its tag. package.json itself is not changed.
//
// A 0.x version is packed as a pre-release (the marketplace channel the publish job needs: `vsce publish`
// refuses `--pre-release` for a package that was not packed as one). CHANGELOG.md is written by git-cliff
// from the Conventional Commits that touch this folder (a copy that is not committed).
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createVSIX } from '@vscode/vsce';

const root = fileURLToPath(new URL('..', import.meta.url));
const requested = process.argv[2];
if (requested && !/^\d+\.\d+\.\d+$/.test(requested)) {
  console.error(`The version must be major.minor.patch, not "${requested}".`);
  process.exit(2);
}

execFileSync('pnpm', ['build'], {
  cwd: root,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

mkdirSync(resolve(root, 'vsix'), { recursive: true });
// The license of the repository goes into the package (a copy that is not committed): both texts in one
// LICENSE file, MIT OR Apache-2.0 at the user's option.
writeFileSync(
  resolve(root, 'LICENSE'),
  [
    'Licensed under either of the MIT license or the Apache License, Version 2.0, at your option.\n',
    readFileSync(resolve(root, '../../LICENSE-MIT'), 'utf8'),
    readFileSync(resolve(root, '../../LICENSE-APACHE'), 'utf8'),
  ].join('\n'),
);
const changelog = resolve(root, 'CHANGELOG.md');
rmSync(changelog, { force: true });
try {
  execFileSync(
    'pnpm',
    [
      'exec',
      'git-cliff',
      '--config',
      '../../cliff.toml',
      '--include-path',
      'apps/vscode/**',
      '--output',
      changelog,
      ...(requested ? ['--tag', `v${requested}`] : []),
    ],
    { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' },
  );
} catch {
  console.warn('No CHANGELOG.md: git-cliff needs the git history (a full clone).');
}
const version =
  requested ?? (await import('../package.json', { with: { type: 'json' } })).default.version;
const packagePath = resolve(root, `vsix/ariadne-vscode-${version}.vsix`);
await createVSIX({
  cwd: root,
  packagePath,
  version: requested,
  preRelease: Number(version.split('.')[0]) === 0,
  // Everything the extension needs is in `dist` (bundled by esbuild): no node_modules.
  dependencies: false,
  updatePackageJson: false,
  gitTagVersion: false,
});
console.log(packagePath);
