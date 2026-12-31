// Builds the command and packs it as `npm/ariadne-cli-<version>.tgz`, the file attached to the
// GitHub release. The version is the argument, else the one in package.json.
//
//   pnpm --filter @gravionlabs/ariadne package [--prebuilt] [version]
//
// `--prebuilt` packs the existing `dist/` without building again, for a pipeline that builds first
// and stamps the version into package.json afterwards. The command reads its version at run time
// from the package.json it ships with, so the build does not depend on it.
//
// The bundle has the packages of the workspace inside it, so the packed manifest lists only what is
// not bundled: @resvg/resvg-js, which has a native part that npm installs for the platform. The
// manifest is written into a staging folder; the package.json of the repository is put back.
import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
const prebuilt = args.includes('--prebuilt');
const requested = args.find((a) => a !== '--prebuilt');
if (requested && !/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(requested)) {
  console.error(`The version must be semver, not "${requested}".`);
  process.exit(2);
}
const run = (command, args, cwd = root) =>
  execFileSync(command, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });

const manifest = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));
const version = requested ?? manifest.version;
if (prebuilt) {
  if (!existsSync(resolve(root, 'dist/ariadne.mjs'))) {
    console.error('dist/ariadne.mjs is missing: run `pnpm build` first or leave out --prebuilt.');
    process.exit(2);
  }
} else {
  run('pnpm', ['build']);
}

const out = resolve(root, 'npm');
const stage = resolve(out, 'stage');
rmSync(out, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });
cpSync(resolve(root, 'dist'), resolve(stage, 'dist'), { recursive: true });
copyFileSync(resolve(root, 'README.md'), resolve(stage, 'README.md'));
// The license of the repository goes into the package (a copy that is not committed): both texts in one
// LICENSE file, MIT OR Apache-2.0 at the user's option.
writeFileSync(
  resolve(stage, 'LICENSE'),
  [
    'Licensed under either of the MIT license or the Apache License, Version 2.0, at your option.\n',
    readFileSync(resolve(root, '../../LICENSE-MIT'), 'utf8'),
    readFileSync(resolve(root, '../../LICENSE-APACHE'), 'utf8'),
  ].join('\n'),
);
const packed = {
  name: manifest.name,
  version,
  description: manifest.description,
  license: 'MIT OR Apache-2.0',
  type: 'module',
  bin: manifest.bin,
  files: ['dist'],
  engines: manifest.engines,
  homepage: 'https://gravionlabs.github.io/ariadne/',
  repository: {
    type: 'git',
    url: 'git+https://github.com/GravionLabs/ariadne.git',
    directory: 'apps/cli',
  },
  dependencies: { '@resvg/resvg-js': manifest.dependencies['@resvg/resvg-js'] },
};
writeFileSync(resolve(stage, 'package.json'), `${JSON.stringify(packed, null, 2)}\n`);
// Its name is not the one pnpm would derive from the package name: the release, the README and users
// point to `ariadne-cli-<version>.tgz`.
const tarball = resolve(out, `ariadne-cli-${version}.tgz`);
run('pnpm', ['pack', '--out', tarball], stage);
rmSync(stage, { recursive: true, force: true });
console.log(`Packed ${tarball}`);
