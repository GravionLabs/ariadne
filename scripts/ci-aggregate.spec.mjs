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

describe('ci.yml image pull job', () => {
  const job = jobs['image-pull'];

  it('runs only after the release of a push, and holds up no other job', () => {
    expect(job.if).toBe(jobs.release.if);
    expect(pushOnly(job)).toBe(true);
    expect(job.needs).toContain('release');
    const needingIt = Object.keys(jobs).filter((id) =>
      [jobs[id].needs].flat().includes('image-pull'),
    );
    expect(needingIt).toEqual([]);
  });

  it('has no permissions and no login', () => {
    expect(job.permissions).toEqual({});
    expect(job.steps.filter((step) => step.uses)).toEqual([]);
    expect(JSON.stringify(job)).not.toMatch(/login|secrets\.|token/i);
  });

  it('pulls the full version of the release and fails with the pull', () => {
    const [step] = job.steps;
    // A `docker` that prints its arguments and fails, run as the runner runs a step.
    const run = spawnSync('bash', ['-e', '-c', `docker() { echo "$@"; return 7; }\n${step.run}`], {
      env: { ...process.env, VERSION: '1.2.3' },
      encoding: 'utf8',
    });

    expect(step.env.VERSION).toBe('${{ needs.cli-package.outputs.version }}');
    expect(job.needs).toContain('cli-package');
    expect(run.stdout).toBe('pull ghcr.io/gravionlabs/ariadne:1.2.3\n');
    expect(run.status).toBe(7);
    expect(JSON.stringify(job)).not.toContain('continue-on-error');
  });
});
