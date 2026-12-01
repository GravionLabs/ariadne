import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { mergeReports } from './merge-test-reports.mjs';

const junit = (name, tests, failures) =>
  `<?xml version="1.0" encoding="UTF-8" ?>
<testsuites name="vitest tests" tests="${tests}" failures="${failures}" errors="0" time="1.5">
    <testsuite name="${name}.spec.ts" tests="${tests}" failures="${failures}" errors="0" skipped="0" time="1.5">
        <testcase classname="${name}.spec.ts" name="works" time="0.1">
        </testcase>
    </testsuite>
</testsuites>
`;

const cobertura = (source, name, lines, covered, branches, branchesCovered) =>
  `<?xml version="1.0" ?>
<!DOCTYPE coverage SYSTEM "http://cobertura.sourceforge.net/xml/coverage-04.dtd">
<coverage lines-valid="${lines}" lines-covered="${covered}" line-rate="0.5" branches-valid="${branches}" branches-covered="${branchesCovered}" branch-rate="0.5" timestamp="1" complexity="0" version="0.1">
  <sources>
    <source>${source}</source>
  </sources>
  <packages>
    <package name="${name}" line-rate="0.5" branch-rate="0.5">
    </package>
  </packages>
</coverage>
`;

describe('merge-test-reports', () => {
  let root;
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const write = (file, content) => {
    mkdirSync(join(root, file, '..'), { recursive: true });
    writeFileSync(join(root, file), content);
  };

  it('merges the JUnit and Cobertura reports of the packages, and only those', () => {
    root = mkdtempSync(join(tmpdir(), 'ariadne-reports-'));
    write('test-results/junit-core.xml', junit('core', 3, 1));
    write('test-results/junit-web.xml', junit('web', 2, 0));
    write('test-results/junit.xml', '<testsuites tests="99"></testsuites>');
    write('coverage/core/cobertura-coverage.xml', cobertura('/repo/core', 'a', 10, 5, 4, 1));
    write('coverage/web/cobertura-coverage.xml', cobertura('/repo/web', 'b', 30, 25, 6, 3));

    expect(mergeReports(root)).toEqual([
      'test-results/junit.xml',
      'coverage/cobertura-coverage.xml',
    ]);

    const merged = readFileSync(join(root, 'test-results/junit.xml'), 'utf8');
    expect(merged).toContain('tests="5" failures="1" errors="0" skipped="0" time="3"');
    expect(merged.match(/<testsuite /g)).toHaveLength(2);

    const coverage = readFileSync(join(root, 'coverage/cobertura-coverage.xml'), 'utf8');
    expect(coverage).toContain('lines-valid="40" lines-covered="30" line-rate="0.75"');
    expect(coverage).toContain('branches-valid="10" branches-covered="4" branch-rate="0.4"');
    expect(coverage).toContain('<source>/repo/core</source>');
    expect(coverage).toContain('<source>/repo/web</source>');
    expect(coverage).toContain('<package name="a"');
    expect(coverage).toContain('<package name="b"');
  });

  it('writes nothing when there are no reports', () => {
    root = mkdtempSync(join(tmpdir(), 'ariadne-reports-'));
    expect(mergeReports(root)).toEqual([]);
  });
});
