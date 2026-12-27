import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

// The rulesets require the one check `CI`, so a job that `CI` does not need can be red at merge.
const { jobs } = parse(
  readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8'),
);
const [aggregateId, aggregate] = Object.entries(jobs).find(([, job]) => job.name === 'CI') ?? [];

// Only a condition that starts with the push event and has no `||` keeps a job off pull requests.
const pushOnly = ({ if: condition = '' }) =>
  /^github\.event_name == 'push'( &&|$)/.test(condition) && !condition.includes('||');

describe('ci.yml aggregate job', () => {
  it('needs every job that runs on a pull request', () => {
    const onPullRequest = Object.keys(jobs).filter(
      (id) => id !== aggregateId && !pushOnly(jobs[id]),
    );

    expect(onPullRequest).toContain('format');
    expect(aggregate.needs.toSorted()).toEqual(onPullRequest.toSorted());
  });

  it('builds and starts the image before a release is published', () => {
    expect(pushOnly(jobs.image)).toBe(true);
    expect(jobs.image.uses).toBe('./.github/workflows/container.yml');
    expect(jobs.release.needs).toContain('image');
  });

  it('runs even when a needed job failed, and reads the results of all of them', () => {
    expect(aggregate.if).toBe('always()');
    expect(aggregate.steps[0].env.RESULTS).toBe("${{ join(needs.*.result, ' ') }}");
  });

  it.each([
    ['success success', 0],
    ['success skipped', 0],
    ['success failure', 1],
    ['cancelled success', 1],
    ['failure skipped', 1],
  ])('ends the results "%s" with exit code %i', (results, status) => {
    const run = spawnSync('bash', ['-eo', 'pipefail', '-c', aggregate.steps[0].run], {
      env: { ...process.env, RESULTS: results },
    });

    expect(run.status).toBe(status);
  });
});
