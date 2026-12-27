// Reports the commits of `main` that the release branch does not contain (ADR 0027, points 2 and 7),
// in one comment on the open release pull request. Run by the job `main-ahead` of
// .github/workflows/release-branch.yml:
//
//   BRANCH=release/next GITHUB_REPOSITORY=owner/name GH_TOKEN=... node scripts/main-ahead.mjs
//
// DRY_RUN=true only lists the commits. Needs the history of both branches as `origin/*`. A finding
// or an error never fails the run: it is a notice or a warning. No dependencies.
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The hidden line that identifies the comment of this check. */
export const marker = '<!-- main-ahead -->';

const git = (cwd, ...args) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

const ghCli = (args) => execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

const hasRef = (cwd, ref) => {
  try {
    git(cwd, 'rev-parse', '--verify', '--quiet', ref);
    return true;
  } catch {
    return false;
  }
};

/**
 * The commits of `origin/main` that `origin/<branch>` does not contain, newest first. Merge commits
 * are left out: after a release, its merge commit is on `main` only and brings no change.
 */
export function missingCommits(cwd, branch) {
  return git(
    cwd,
    'log',
    '--no-merges',
    '--format=%h%x09%s',
    `refs/remotes/origin/${branch}..refs/remotes/origin/main`,
    '--',
  )
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const tab = line.indexOf('\t');
      return { hash: line.slice(0, tab), subject: line.slice(tab + 1) };
    });
}

// A subject as a code span: an `@name` or `#1` in it must not notify or link anything.
const code = (text) => {
  const runs = text.match(/`+/g) ?? [];
  const fence = '`'.repeat(Math.max(0, ...runs.map((run) => run.length)) + 1);
  const pad = runs.length ? ' ' : '';
  return `${fence}${pad}${text}${pad}${fence}`;
};

/** The text of the comment for these missing commits; without any, that `main` is contained again. */
export function commentBody(branch, commits) {
  if (commits.length === 0) return `${marker}\n\`${branch}\` contains \`main\` again.`;
  return [
    marker,
    `\`${branch}\` does not contain these commits of \`main\`:`,
    '',
    ...commits.map(({ hash, subject }) => `- ${hash} ${code(subject)}`),
    '',
    `To bring them back, merge \`main\` into \`${branch}\` (ADR 0027, point 2), with a merge commit: ` +
      'the check reads the history, so a squash or a cherry-pick does not count.',
  ].join('\n');
}

// Workflow commands take one line.
const escape = (text) => text.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');

/** Compares and writes the comment. `gh` runs the GitHub CLI and returns its output. */
export function run({ env, cwd = process.cwd(), gh = ghCli, log = console.log }) {
  const annotate = (level, message) => log(`::${level}::main-ahead: ${escape(message)}`);
  try {
    const { BRANCH: branch, GITHUB_REPOSITORY: repository, DRY_RUN: dryRun } = env;
    if (!hasRef(cwd, `refs/remotes/origin/${branch}`)) {
      annotate('notice', `there is no branch ${branch}`);
      return;
    }
    const commits = missingCommits(cwd, branch);
    if (commits.length) {
      annotate('notice', `${branch} does not contain ${commits.length} commit(s) of main`);
      for (const { hash, subject } of commits) log(`- ${hash} ${subject}`);
    } else {
      log(`${branch} contains main`);
    }
    if (dryRun === 'true') {
      log('Dry run: no comment is written');
      return;
    }

    const api = (...args) => JSON.parse(gh(['api', ...args]));
    const [owner] = repository.split('/');
    const [pull] = api(
      `repos/${repository}/pulls?state=open&base=main&head=${owner}:${encodeURIComponent(branch)}`,
    );
    if (!pull) {
      if (commits.length) annotate('notice', `no open release pull request for ${branch}`);
      return;
    }
    // Only a comment of this workflow: anyone can write the marker into one of their own.
    const comment = api(
      '--paginate',
      '--slurp',
      `repos/${repository}/issues/${pull.number}/comments`,
    )
      .flat()
      .find(({ user, body }) => user?.login === 'github-actions[bot]' && body?.startsWith(marker));
    const body = commentBody(branch, commits);
    if (comment) {
      // GitHub returns a comment that was edited in the browser with CRLF.
      if (comment.body.replace(/\r\n/g, '\n') === body) return;
      api('-X', 'PATCH', `repos/${repository}/issues/comments/${comment.id}`, '-f', `body=${body}`);
    } else if (commits.length) {
      api(`repos/${repository}/issues/${pull.number}/comments`, '-f', `body=${body}`);
    }
  } catch (error) {
    annotate('warning', `the check could not run: ${error.message}`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run({ env: process.env });
}
