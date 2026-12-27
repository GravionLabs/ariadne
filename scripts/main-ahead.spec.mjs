import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { commentBody, marker, missingCommits, run } from './main-ahead.mjs';

let repo;

const git = (...args) =>
  execFileSync('git', args, {
    cwd: repo,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_SYSTEM: '/dev/null',
      GIT_AUTHOR_NAME: 'a',
      GIT_AUTHOR_EMAIL: 'a@example.com',
      GIT_COMMITTER_NAME: 'a',
      GIT_COMMITTER_EMAIL: 'a@example.com',
    },
  }).trim();
const commit = (subject) => git('commit', '-q', '--allow-empty', '-m', subject);
/** Makes the local branches what the checkout of the workflow has: `origin/*`. */
const publish = () => {
  for (const branch of ['main', 'release/next']) {
    git('update-ref', `refs/remotes/origin/${branch}`, branch);
  }
};

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), 'main-ahead-'));
  git('init', '-q', '-b', 'main');
  commit('chore: start');
  git('branch', 'release/next');
  publish();
});

afterEach(() => rmSync(repo, { recursive: true, force: true }));

const hotfix = (subject = 'fix: hotfix') => {
  git('checkout', '-q', 'main');
  commit(subject);
  publish();
  return git('rev-parse', '--short', 'main');
};

/** A release: `release/next` gets a commit and is merged into `main` with a merge commit. */
const release = () => {
  git('checkout', '-q', 'release/next');
  commit('feat: released');
  git('checkout', '-q', 'main');
  git('merge', '-q', '--no-ff', '-m', 'Merge pull request #1 from release/next', 'release/next');
  publish();
};

/** A stand-in for `gh api`: answers with the pull requests and comments given, records writes. */
const fakeGh = ({ pulls = [{ number: 7 }], comments = [] } = {}) => {
  const writes = [];
  const reads = [];
  const gh = (args) => {
    if (args.includes('-f')) {
      const path = args.find((arg) => arg.startsWith('repos/'));
      const method = args.includes('PATCH') ? 'PATCH' : 'POST';
      writes.push({ method, path, body: args.at(-1).replace(/^body=/, '') });
      return '{}';
    }
    const path = args.at(-1);
    reads.push(path);
    // `--paginate --slurp` gives one array per page.
    return JSON.stringify(path.includes('/pulls?') ? pulls : [[], comments]);
  };
  return { gh, writes, reads };
};

const env = { BRANCH: 'release/next', GITHUB_REPOSITORY: 'owner/name' };
const check = (options, extra = {}) => {
  const fake = fakeGh(options);
  const lines = [];
  run({ env: { ...env, ...extra }, cwd: repo, gh: fake.gh, log: (line) => lines.push(line) });
  return { ...fake, lines };
};
const own = (body, id = 5) => ({ id, body, user: { login: 'github-actions[bot]' } });

describe('missingCommits', () => {
  it('is empty when nothing is missing', () => {
    expect(missingCommits(repo, 'release/next')).toEqual([]);
  });

  it('lists a commit that only main has', () => {
    const hash = hotfix('fix: a\tsubject');

    expect(missingCommits(repo, 'release/next')).toEqual([{ hash, subject: 'fix: a\tsubject' }]);
  });

  it('leaves out the merge commit of a release', () => {
    release();

    expect(git('rev-list', '--count', 'release/next..main')).toBe('1');
    expect(missingCommits(repo, 'release/next')).toEqual([]);
  });
});

describe('the comment', () => {
  it('is not written when nothing is missing', () => {
    expect(check().writes).toEqual([]);
  });

  it('is not written when only a merge commit is missing', () => {
    release();

    expect(check().writes).toEqual([]);
  });

  it('is written on the release pull request with each commit and the way back', () => {
    const first = hotfix('fix: first');
    const second = hotfix('chore(deps): bump @types/node (#3)');

    const { writes, reads } = check();

    expect(reads[0]).toBe('repos/owner/name/pulls?state=open&base=main&head=owner:release%2Fnext');
    expect(writes).toEqual([
      {
        method: 'POST',
        path: 'repos/owner/name/issues/7/comments',
        body: expect.stringContaining(marker),
      },
    ]);
    expect(writes[0].body).toContain(`- ${first} \`fix: first\``);
    expect(writes[0].body).toContain(`- ${second} \`chore(deps): bump @types/node (#3)\``);
    expect(writes[0].body).toContain('merge `main` into `release/next` (ADR 0027, point 2)');
  });

  it('keeps a subject with backticks inside its code span', () => {
    expect(commentBody('release/next', [{ hash: 'abc', subject: 'fix: `a` @b' }])).toContain(
      '- abc `` fix: `a` @b ``',
    );
  });

  it('is edited by a later run, never added a second time', () => {
    hotfix();

    const { writes } = check({ comments: [own(`${marker}\nolder list`)] });

    expect(writes).toEqual([
      {
        method: 'PATCH',
        path: 'repos/owner/name/issues/comments/5',
        body: commentBody('release/next', missingCommits(repo, 'release/next')),
      },
    ]);
  });

  it('is left alone when it already says the same', () => {
    hotfix();
    const body = commentBody('release/next', missingCommits(repo, 'release/next'));

    expect(check({ comments: [own(body.replaceAll('\n', '\r\n'))] }).writes).toEqual([]);
  });

  it('says that main is contained again once the list is empty', () => {
    const { writes } = check({ comments: [own(`${marker}\nolder list`)] });

    expect(writes).toEqual([
      expect.objectContaining({
        method: 'PATCH',
        body: `${marker}\n\`release/next\` contains \`main\` again.`,
      }),
    ]);
  });

  it('is not the comment of somebody else who wrote the marker', () => {
    hotfix();
    const foreign = { id: 9, body: marker, user: { login: 'somebody' } };

    expect(check({ comments: [foreign] }).writes).toEqual([
      expect.objectContaining({ method: 'POST' }),
    ]);
  });

  it('is not written without an open release pull request, which is a notice', () => {
    hotfix();

    const { writes, lines } = check({ pulls: [] });

    expect(writes).toEqual([]);
    expect(lines).toContain('::notice::main-ahead: no open release pull request for release/next');
  });

  it('is not written by a dry run, which lists the commits', () => {
    const hash = hotfix();

    const { writes, reads, lines } = check({}, { DRY_RUN: 'true' });

    expect([writes, reads]).toEqual([[], []]);
    expect(lines).toContain(`- ${hash} fix: hotfix`);
  });
});

describe('an error of the check', () => {
  it('is a notice when the branch does not exist', () => {
    const { writes, lines } = check({}, { BRANCH: 'release/gone' });

    expect(writes).toEqual([]);
    expect(lines).toEqual(['::notice::main-ahead: there is no branch release/gone']);
  });

  it('is a one-line warning when the GitHub API fails', () => {
    hotfix();
    const lines = [];
    const gh = () => {
      throw new Error('HTTP 502\nBad Gateway');
    };

    run({ env, cwd: repo, gh, log: (line) => lines.push(line) });

    expect(lines.at(-1)).toBe(
      '::warning::main-ahead: the check could not run: HTTP 502%0ABad Gateway',
    );
  });

  it('does not fail the script', () => {
    git('update-ref', '-d', 'refs/remotes/origin/main');

    const result = spawnSync(
      process.execPath,
      [fileURLToPath(new URL('main-ahead.mjs', import.meta.url))],
      { cwd: repo, env: { ...process.env, ...env }, encoding: 'utf8' },
    );

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('::warning::main-ahead: the check could not run');
  });
});

describe('release-branch.yml', () => {
  const workflow = parse(
    readFileSync(new URL('../.github/workflows/release-branch.yml', import.meta.url), 'utf8'),
  );
  const shared = workflow.jobs['release-branch'];
  const job = workflow.jobs['main-ahead'];
  const step = (name) => job.steps.find((candidate) => candidate.name === name);

  it('runs on a push to main and to a release branch', () => {
    expect(workflow.on.push.branches).toEqual(['main', 'release/**']);
  });

  it('keeps the shared workflow off a push to main only', () => {
    expect(shared.if).toBe("github.event_name != 'push' || github.ref != 'refs/heads/main'");
  });

  it('checks after the shared job, also when that one was skipped or failed', () => {
    expect(job.needs).toBe('release-branch');
    expect(job.if).toBe('${{ !cancelled() }}');
  });

  it('compares release/next on main and the pushed branch otherwise, with the whole history', () => {
    const branch = "${{ github.ref_name == 'main' && 'release/next' || github.ref_name }}";

    expect(step('Compare with main').env).toEqual({
      BRANCH: branch,
      DRY_RUN: '${{ inputs.dry-run == true }}',
      GH_TOKEN: '${{ github.token }}',
    });
    expect(job.concurrency.group).toBe(`main-ahead-${branch}`);
    expect(job.steps[0].with['fetch-depth']).toBe(0);
    expect(job.permissions).toEqual({ contents: 'read', 'pull-requests': 'write' });
  });

  it('turns a failed step into a warning', () => {
    expect(job.steps.map((candidate) => candidate['continue-on-error'])).toEqual([true, undefined]);
    expect(step('Compare with main').run).toBe(
      'node scripts/main-ahead.mjs || echo "::warning::main-ahead: the check could not run"\n',
    );
  });
});
