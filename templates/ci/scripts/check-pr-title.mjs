#!/usr/bin/env node
/**
 * Fails when a pull request would put a subject on main that does not start
 * with a conventional-commit type.
 *
 * tag.yml reads the subjects merged since the last tag to choose the version
 * bump: `feat` is a minor, `type!:` or `BREAKING CHANGE` a major, anything else
 * a patch. A squash merge titled "Add password reset", or "feature: …" for
 * "feat: …", silently cuts a patch where a minor was due.
 *
 * Which subjects land depends on how the pull request is merged, and GitHub
 * allows all three ways by default: a squash merge lands the title (or, for a
 * single commit, that commit's subject: the COMMIT_OR_PR_TITLE setting), and a
 * rebase merge or a merge commit lands every commit's subject. So the title and
 * every commit subject are checked.
 *
 * Reads PR_TITLE, PR_COMMIT_SUBJECTS (one subject per line; the workflow leaves
 * out merge commits, such as the one GitHub's "Update branch" writes) and
 * PR_COMMITS (how many commits the pull request has, to say when not all were
 * read). Run by .github/workflows/pr-title.yml; locally:
 *   PR_TITLE='fix(auth): …' PR_COMMIT_SUBJECTS="$(git log --no-merges --format=%s origin/main..)" node scripts/check-pr-title.mjs
 */

const TYPES = ['feat', 'fix', 'docs', 'chore', 'refactor', 'perf', 'test', 'ci', 'build', 'revert'];

/** The commits the workflow reads (one page of GitHub's API). */
const MAX_COMMITS = 100;

// type, an optional (scope) with no spaces or parentheses, an optional `!` for a
// breaking change, then ": " and a description. tag.yml's own patterns read
// exactly this shape.
const CONVENTIONAL = new RegExp(`^(?:${TYPES.join('|')})(?:\\([^()\\s]+\\))?!?: \\S`);

const problems = [];

function check(what, subject) {
  if (subject === undefined || subject.trim() === '') {
    problems.push(`${what} is empty.`);
  } else if (!CONVENTIONAL.test(subject)) {
    problems.push(`${what} "${subject}" does not start with a conventional-commit type.`);
  }
}

check('The pull request title', process.env.PR_TITLE);

const subjects = (process.env.PR_COMMIT_SUBJECTS ?? '').split('\n').filter((subject) => subject.trim() !== '');
for (const subject of subjects) check('A commit subject', subject);

const commits = Number(process.env.PR_COMMITS ?? subjects.length);
if (commits > MAX_COMMITS) {
  console.log(`::notice title=Conventional title::This pull request has ${commits} commits; the first ${MAX_COMMITS} were checked.`);
}

if (problems.length > 0) {
  for (const problem of problems) console.error(`::error title=Conventional title::${problem}`);
  console.error(
    [
      '',
      `Start each with one of: ${TYPES.join(', ')}. A scope and a "!" for a breaking change are optional:`,
      '  fix(auth): a user can sign in after a password reset',
      '  feat: dark mode',
      '  refactor(convex)!: settings read from one table',
      'tag.yml picks the version from these: feat is a minor release, "!" a major, the rest a patch.',
      'A rebase merge or a merge commit puts every commit subject on main, so reword the commits too',
      '(git rebase -i, "reword"), or squash them into one.',
      "GitHub's Revert button writes 'Revert \"…\"' as the title and as the commit subject: change both to 'revert: …'.",
    ].join('\n'),
  );
  process.exit(1);
}

console.log(`Conventional title: ${process.env.PR_TITLE}`);
if (subjects.length > 0) console.log(`Conventional commit subjects: ${subjects.length} checked.`);
