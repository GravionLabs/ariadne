// Publishes one packed npm package, unless npm has its version already (docs/adr/0038). Run by the job
// `npm-publish` of .github/workflows/ci.yml:
//
//   node scripts/publish-npm.mjs <file.tgz>
//
// It publishes the file as it is, so npm gets what was tested. pnpm gets its credentials from the
// identity of the workflow run (trusted publishing); no token is read here. No dependencies.
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const npmRegistry = 'https://registry.npmjs.org';

const pnpmCli = (args) => execFileSync('pnpm', args, { stdio: 'inherit' });

/** Name and version of a packed package, from the package.json inside the file. */
const readPackage = (tarball) =>
  JSON.parse(execFileSync('tar', ['-xOf', tarball, 'package/package.json'], { encoding: 'utf8' }));

/** Whether npm has this version. An answer that is neither yes nor no is an error, never a guess. */
async function isPublished(name, version, registry) {
  const url = `${registry}/${encodeURIComponent(name)}/${encodeURIComponent(version)}`;
  const { status } = await fetch(url);
  if (status === 200) return true;
  if (status === 404) return false;
  throw new Error(`${url} answered with status ${status}`);
}

/** Publishes the file, or skips it. `pnpm` runs pnpm with these arguments and throws when it fails. */
export async function publish(
  tarball,
  { registry = npmRegistry, pnpm = pnpmCli, log = console.log } = {},
) {
  const { name, version } = readPackage(tarball);
  if (await isPublished(name, version, registry)) {
    log(`::notice::${name}@${version} is on npm already, nothing to publish`);
    return;
  }
  // --provenance is explicit: without an attestation the publish fails instead of going on without one.
  // --no-git-checks: the file is packed already, so the state of the checkout does not matter.
  pnpm([
    'publish',
    resolve(tarball),
    '--access',
    'public',
    '--provenance',
    '--no-git-checks',
    '--registry',
    registry,
  ]);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [tarball, ...rest] = process.argv.slice(2);
  if (!tarball || rest.length) {
    console.error('Usage: node scripts/publish-npm.mjs <file.tgz>');
    process.exit(2);
  }
  await publish(tarball);
}
