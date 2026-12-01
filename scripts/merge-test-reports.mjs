// Merges the reports of the packages into the one file each of the CI tools reads:
//
//   test-results/junit-*.xml            -> test-results/junit.xml
//   coverage/*/cobertura-coverage.xml   -> coverage/cobertura-coverage.xml
//
//   node scripts/merge-test-reports.mjs [root]
//
// Run at the end of `pnpm test:ci`. No dependencies: the reports are written by the test runners in
// a fixed shape, so a few patterns are enough.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const attr = (tag, name) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];
const num = (tag, name) => Number(attr(tag, name)) || 0;
const sum = (values) => values.reduce((a, b) => a + b, 0);
const rate = (covered, valid) => (valid === 0 ? 0 : covered / valid);

/** One `<testsuites>` with the summed counts and every `<testsuite>` of the given reports. */
export function mergeJunit(reports) {
  const heads = reports.map((xml) => /<testsuites\b[^>]*>/.exec(xml)?.[0] ?? '');
  const suites = reports.flatMap((xml) => xml.match(/<testsuite\b[\s\S]*?<\/testsuite>/g) ?? []);
  const total = (name) => sum(heads.map((head) => num(head, name)));
  return [
    '<?xml version="1.0" encoding="UTF-8" ?>',
    `<testsuites name="ariadne" tests="${total('tests')}" failures="${total('failures')}" errors="${total('errors')}" skipped="${total('skipped')}" time="${total('time')}">`,
    ...suites,
    '</testsuites>',
    '',
  ].join('\n');
}

/** One `<coverage>` with the summed counts, every source and every package of the given reports. */
export function mergeCobertura(reports) {
  const heads = reports.map((xml) => /<coverage\b[^>]*>/.exec(xml)?.[0] ?? '');
  const total = (name) => sum(heads.map((head) => num(head, name)));
  const sources = [
    ...new Set(
      reports.flatMap((xml) => [...xml.matchAll(/<source>([\s\S]*?)<\/source>/g)].map((m) => m[1])),
    ),
  ];
  const packages = reports.flatMap(
    (xml) => /<packages>([\s\S]*?)<\/packages>/.exec(xml)?.[1] ?? '',
  );
  const lines = [total('lines-valid'), total('lines-covered')];
  const branches = [total('branches-valid'), total('branches-covered')];
  return [
    '<?xml version="1.0" ?>',
    '<!DOCTYPE coverage SYSTEM "http://cobertura.sourceforge.net/xml/coverage-04.dtd">',
    `<coverage lines-valid="${lines[0]}" lines-covered="${lines[1]}" line-rate="${rate(lines[1], lines[0])}" branches-valid="${branches[0]}" branches-covered="${branches[1]}" branch-rate="${rate(branches[1], branches[0])}" timestamp="${Date.now()}" complexity="0" version="0.1">`,
    '  <sources>',
    ...sources.map((source) => `    <source>${source}</source>`),
    '  </sources>',
    '  <packages>',
    ...packages.map((inner) => inner.replace(/^\s*\n|\s+$/g, '')).filter(Boolean),
    '  </packages>',
    '</coverage>',
    '',
  ].join('\n');
}

/** Merges what is in `root`; a kind without reports is skipped. Returns the files written. */
export function mergeReports(root) {
  const written = [];
  const results = join(root, 'test-results');
  const junit = existsSync(results)
    ? readdirSync(results)
        .filter((f) => /^junit-.+\.xml$/.test(f))
        .map((f) => readFileSync(join(results, f), 'utf8'))
    : [];
  if (junit.length) {
    writeFileSync(join(results, 'junit.xml'), mergeJunit(junit));
    written.push('test-results/junit.xml');
  }
  const coverage = join(root, 'coverage');
  const cobertura = existsSync(coverage)
    ? readdirSync(coverage, { withFileTypes: true })
        .filter(
          (d) => d.isDirectory() && existsSync(join(coverage, d.name, 'cobertura-coverage.xml')),
        )
        .map((d) => readFileSync(join(coverage, d.name, 'cobertura-coverage.xml'), 'utf8'))
    : [];
  if (cobertura.length) {
    mkdirSync(coverage, { recursive: true });
    writeFileSync(join(coverage, 'cobertura-coverage.xml'), mergeCobertura(cobertura));
    written.push('coverage/cobertura-coverage.xml');
  }
  return written;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(process.argv[2] ?? join(import.meta.dirname, '..'));
  for (const file of mergeReports(root)) console.log(`Wrote ${file}`);
}
