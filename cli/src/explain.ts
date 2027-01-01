// Explains one failed run: did this error happen before, which earlier run passed, and what changed
// since then. This is a test of the desktop app's main screen (the PRD's P5 and P7), in the terminal.

import { type Baseline, passedOnSameCommit, pickBaseline, pickFromTarget, worksOnSomethingElse } from "./baseline.ts";
import { type Failure, type Group, type Report, check, readLog } from "./check.ts";
import { fingerprint, hasError, knockOn, split } from "./fingerprint.ts";
import type { Comparison, GitHub, PullRequest, Run } from "./github.ts";
import { type Pointer, placeOf, pointAt, pointerNote, testFileOf, whereItPoints } from "./pointer.ts";
import { type Colours, ago, cut, day, plural, tidy, wrap } from "./render.ts";
import { testOf } from "./html.ts";

/** How sure a finding is. The same four labels the app will use. */
export type Label = "Confirmed" | "Historical pattern" | "Possible factor" | "Unknown";

/** One failed job of the run being explained, and what the history says about its error. */
export type Finding = {
  jobName: string;
  url: string;
  step: string | null;
  lines: string[];
  /** No error found: the log is gone, it couldn't be read, or the job only failed because another one did. */
  unreadable: "missing" | "unread" | "silent" | "knock-on" | null;
  /** Other commits where the same error happened before this run, and after it. */
  earlierCommits: number;
  laterCommits: number;
  /** Runs where this error went away on a re-run with no code change. */
  passedOnRerun: number;
  /** The first time the error was seen on another commit, if it was. */
  firstSeen: string | null;
  /**
   * More earlier commits where the same test failed with a different error or in another setup (like
   * another database or storage version). Not counted as the same error, but worth knowing.
   */
  sameTestCommits?: number;
  /**
   * Earlier commits of this run's own branch (a pull request or feature branch) with the same error.
   * Those are probably the same person's work, so they aren't counted as evidence it isn't their change.
   */
  sameBranchCommits?: number;
  /** A changed file, and often the exact changed line, that the error points at. */
  pointsAt?: Pointer | null;
};

export type DepChange = { name: string; from: string | null; to: string | null; file: string };

export type Changes = {
  totalCommits: number;
  commits: { sha: string; message: string; author: string }[];
  files: number;
  /** GitHub lists at most 300 files, so there may be more. */
  filesCapped: boolean;
  /** The baseline's commit isn't in this run's history: the branch was rebased or updated from elsewhere. */
  rebased: boolean;
  /**
   * For a pull request: commits that came in from the branch it merges into (usually main), left out so
   * only the pull request's own changes are listed. Null when nothing was left out.
   */
  fromBase: { branch: string; commits: number } | null;
  deps: DepChange[];
  lockfiles: string[];
  workflows: string[];
};

/**
 * A pull request run doesn't test the branch on its own. GitHub merges it with the branch it's aimed at
 * (usually main) and tests the result, so a change on main can break it with no new commits of its own.
 * This is what happened on that side between the passed run and this one.
 */
export type TargetChange = {
  branch: string;
  /** "unknown" when the version of main that a run tested couldn't be read. */
  state: "same" | "moved" | "unknown";
  /** What changed there. Only when it moved. */
  changes: Changes | null;
};

export type Verdict = { kind: "not-yours" | "mixed" | "new" | "unknown"; title: string; reason: string };

/** A runner image, as a job's log names it, like ubuntu-24.04 version 20261122.23.1. */
export type RunnerImage = { image: string; version: string };
export type RunnerChange = { job: string; before: RunnerImage; after: RunnerImage; changed: boolean };

/**
 * Reads the runner image from the note at the top of a job's log:
 *   ##[group]Runner Image
 *   Image: ubuntu-24.04
 *   Version: 20261122.23.1
 * Only that group counts. "Runner Image Provisioner" has a Version line too, for something else.
 */
export function runnerImage(log: string): RunnerImage | null {
  const lines = log.split("\n", 200).map((l) => l.replace(/^\S*\d{4}-\d\d-\d\dT[\d:.]+Z /, "").trim());
  const start = lines.findIndex((l) => /^##\[group\]Runner Image$/.test(l));
  if (start < 0) return null;
  let image: string | null = null;
  let version: string | null = null;
  for (const l of lines.slice(start + 1, start + 10)) {
    if (l.startsWith("##[endgroup]")) break;
    image ??= l.match(/^Image: (\S+)/)?.[1] ?? null;
    version ??= l.match(/^Version: (\S+)/)?.[1] ?? null;
  }
  return image && version ? { image, version } : null;
}

/** "ubuntu-24.04 20261116.376.1 → 20261122.23.1", or both names in full when the image itself changed. */
export function runnerText(ch: RunnerChange): string {
  const { before: b, after: a } = ch;
  if (!ch.changed) return `${a.image} ${a.version}`;
  return b.image === a.image ? `${a.image} ${b.version} → ${a.version}` : `${b.image} ${b.version} → ${a.image} ${a.version}`;
}

export type Explained = {
  repo: string;
  run: { id: number; number: number | null; url: string; workflow: string; event: string; branch: string; sha: string; title: string | null; createdAt: string };
  failed: boolean;
  findings: Finding[];
  /** Another run of the same workflow where the failed jobs passed on the very same commit. */
  sameCommitPassed: { number: number | null; url: string } | null;
  /**
   * The last passed run of the same workflow, branch and event before this one. `onTarget` names the branch
   * when it's from there instead, because no run of the pull request passed before this one.
   */
  baseline: ({ number: number | null; url: string; sha: string; createdAt: string; onTarget?: string | null } & Partial<Pick<Baseline, "jobPassed" | "skipped">>) | null;
  /** The pull request this run belongs to, when there is one and it could be found. */
  pullRequest?: number | null;
  changes: Changes | null;
  /** For a pull request: what changed on the branch it merges into. Null for other runs, or with no baseline. */
  target: TargetChange | null;
  /** Why there's no list of changes, when there's a baseline but the comparison didn't work. */
  changesProblem: string | null;
  /**
   * The runner image (the ready-made machine GitHub runs the job on) for one failed job, and for the
   * same job in the baseline. Null when it couldn't be read, for example on self-hosted runners.
   */
  runner: RunnerChange | null;
  /** `earlier`: whether any readable error from before this run was found, so "new" means something. */
  history: { runsRead: number; from: string | null; to: string | null; earlier: boolean };
  verdict: Verdict;
};

/** The most files GitHub's compare lists. */
const GITHUB_FILE_CAP = 300;
/** More commits than this between the two runs, and the changes are only weak clues. */
export const MANY_COMMITS = 20;
/** Longest list of possible factors before they're grouped by file. */
export const MAX_FACTORS = 8;

const LOCKFILE = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|uv\.lock|poetry\.lock|Pipfile\.lock|Cargo\.lock|go\.sum|Gemfile\.lock|composer\.lock)$/;
const WORKFLOW = /^\.github\/(workflows|actions)\//;
// A package.json line like  "vite": "^6.2.0",  or  "packageManager": "pnpm@9.15.0"
const JSON_DEP = /^([+-])\s*"([^"]+)"\s*:\s*"([^"]+)",?\s*$/;
const LOOKS_LIKE_VERSION = /^[~^<>=v]*\d|^(workspace|npm|catalog):|@\d/;
// A requirements.txt line like  requests==2.32.0
const PIP_DEP = /^([+-])\s*([A-Za-z0-9_.\-[\]]+)\s*==\s*([^\s;#]+)/;

/** Dependency versions that a file's diff changed, added or removed. Reads package.json and requirements files. */
export function depChanges(file: string, patch: string | undefined): DepChange[] {
  if (!patch) return [];
  const isJson = /(^|\/)package\.json$/.test(file);
  const isPip = /(^|\/)requirements[^/]*\.txt$/.test(file);
  if (!isJson && !isPip) return [];
  const before = new Map<string, string>();
  const after = new Map<string, string>();
  for (const line of patch.split("\n")) {
    if (line.startsWith("+++") || line.startsWith("---")) continue;
    const m = isJson ? line.match(JSON_DEP) : line.match(PIP_DEP);
    if (!m) continue;
    const [, sign, name, version] = m;
    if (isJson && (name === "version" || !LOOKS_LIKE_VERSION.test(version))) continue;
    (sign === "-" ? before : after).set(name, version);
  }
  const names = [...new Set([...before.keys(), ...after.keys()])];
  return names
    .filter((n) => before.get(n) !== after.get(n))
    .map((name) => ({ name, from: before.get(name) ?? null, to: after.get(name) ?? null, file }));
}

/** The parts of a comparison that might explain a failure. */
export function summariseChanges(c: Comparison): Changes {
  const files = c.files ?? [];
  return {
    totalCommits: c.total_commits,
    commits: c.commits
      .map((x) => ({ sha: x.sha.slice(0, 7), message: x.commit.message.split("\n")[0], author: x.author?.login ?? x.commit.author?.name ?? "unknown" }))
      .reverse(),
    files: files.length,
    filesCapped: files.length >= GITHUB_FILE_CAP,
    rebased: c.status === "diverged",
    fromBase: null,
    deps: files.flatMap((f) => depChanges(f.filename, f.patch)),
    lockfiles: files.filter((f) => LOCKFILE.test(f.filename)).map((f) => f.filename),
    workflows: files.filter((f) => WORKFLOW.test(f.filename)).map((f) => f.filename),
  };
}

/**
 * For a pull request run: only the pull request's own changes since the passed run, without what came
 * in from the branch it merges into. Pure, so it can be tested.
 *
 * - `since`: everything between the passed run's commit and this run's.
 * - `prNow` and `prThen`: the pull request's own commits and files (compared with its base branch) at this
 *   run and at the passed run. Commits in `prNow` but not `prThen` are new since the passed run.
 *
 * Files are the ones in `since` that the pull request itself touches. If GitHub cut `since` off at 300
 * files, the pull request's own file list is used instead, since that's the part worth showing.
 */
export function pullRequestChanges(since: Comparison, prNow: Comparison, prThen: Comparison | null, baseBranch: string): Changes {
  const before = new Set((prThen?.commits ?? []).map((c) => c.sha));
  const own = prNow.commits.filter((c) => !before.has(c.sha));
  const prFiles = new Map((prNow.files ?? []).map((f) => [f.filename, f]));
  const sinceFiles = since.files ?? [];
  const files = sinceFiles.length >= GITHUB_FILE_CAP ? [...prFiles.values()] : sinceFiles.filter((f) => prFiles.has(f.filename));
  const left = Math.max(0, since.total_commits - own.length);
  return {
    ...summariseChanges({ total_commits: own.length, commits: own, files }),
    // The commits from elsewhere are left out now, so the rebase warning would no longer be true.
    rebased: false,
    fromBase: left ? { branch: baseBranch, commits: left } : null,
  };
}

/**
 * Which version of main a pull request's job tested, from its log. Checking out GitHub's test merge prints
 *   HEAD is now at 99ce29a Merge <the pull request's commit> into <main's commit>
 * "own" means the job checked out the pull request's commit by itself, so main wasn't part of the test.
 * The pull request's commit has to match, because anything can be printed in a log.
 */
export function testedTarget(log: string, headSha: string): { sha: string } | "own" | null {
  for (const m of log.matchAll(/HEAD is now at ([0-9a-f]{7,40})\b(?: Merge ([0-9a-f]{40}) into ([0-9a-f]{40})\b)?/g)) {
    if (m[2] === headSha) return { sha: m[3] };
    if (headSha.startsWith(m[1])) return "own";
  }
  return null;
}

/** The line about the branch a pull request merges into, without listing its changes. Names no one. */
export function targetNote(t: TargetChange): string {
  if (t.state === "same") return `${t.branch} was the same in both runs.`;
  if (t.state === "unknown") return `Couldn't tell whether ${t.branch} changed too. GitHub tests a pull request merged with that branch, so it can matter.`;
  return `${plural(t.changes!.totalCommits, "new commit")} on ${t.branch} ${t.changes!.totalCommits === 1 ? "was" : "were"} part of this run but not the passed one. GitHub tests a pull request merged with that branch.`;
}

/** "3 commits · 5 files changed", or "3 commits in this pull request · …" when commits from main were left out. */
export function changeCount(ch: Changes): string {
  const files = ch.filesCapped ? `${ch.files}+ files` : plural(ch.files, "file");
  return `${plural(ch.totalCommits, "commit")}${ch.fromBase ? " in this pull request" : ""} · ${files} changed`;
}

/**
 * What was left out, in words. Null when nothing was. When it's known what main looked like in each run,
 * those commits have their own list, so nothing is said to be left out.
 */
export function fromBaseNote(ch: Changes, target: TargetChange | null = null, onTarget = false): string | null {
  if (onTarget) return "Everything in this pull request is listed, because none of its runs passed before this one.";
  const f = ch.fromBase;
  if (target && target.state !== "unknown") return ch.totalCommits ? null : "None of this pull request's own commits are new since that run.";
  if (!f) return null;
  if (!ch.totalCommits) return `None of this pull request's own commits are new since that run. All ${plural(f.commits, "new commit")} came in from ${f.branch}.`;
  return `${plural(f.commits, "more commit")} came in from ${f.branch}. They're left out, so only this pull request's own changes are listed.`;
}

/** The line about this branch's own earlier failures, shown under a finding. */
export const sameBranchNote = (n: number) =>
  `It also failed on ${plural(n, "earlier commit")} of this branch. Those are probably part of the same change, so they aren't counted.`;

/** Shown in place of "New" when there was nothing from before the run to compare with. */
export const nothingEarlier = (f: Finding) =>
  `nothing from before this run to compare with${f.laterCommits ? `, but it also happened on ${plural(f.laterCommits, "later commit")}` : ""}`;

/** The line about the same test failing in other ways, shown under a finding. */
export const sameTestNote = (n: number) =>
  `The same test also failed on ${plural(n, "more earlier commit")} with a different error or in another setup.`;

/** Matches the run's own failed jobs against the history's groups. Pure, so it can be tested. */
export function findingsFor(own: Failure[], groups: Group[], run: { sha: string; createdAt: string; branch?: string; ownBranch?: boolean }): Finding[] {
  // On a pull request or feature branch, its own earlier commits don't count as "it happened before".
  const mine = (x: Failure) => !!run.ownBranch && x.branch === run.branch;
  const byFp = new Map(groups.map((g) => [g.fp, g]));
  const parts = own.flatMap((f) => (hasError(f.extracted) ? split(f.extracted!).map((e) => ({ ...f, extracted: e })) : [f]));
  return parts.map((f) => {
    const base = { jobName: f.jobName, url: f.url, step: f.extracted?.step ?? null, lines: f.extracted?.lines ?? [] };
    if (!hasError(f.extracted)) {
      return { ...base, unreadable: !f.extracted ? (f.unread ? "unread" : "missing") : knockOn(f.extracted) ? "knock-on" : "silent", earlierCommits: 0, laterCommits: 0, passedOnRerun: 0, firstSeen: null };
    }
    const g = byFp.get(fingerprint(f.extracted!));
    const all = (g?.failures ?? []).filter((x) => x.headSha !== run.sha);
    const branchEarlier = all.filter((x) => mine(x) && x.createdAt < run.createdAt);
    const others = all.filter((x) => !branchEarlier.includes(x));
    const earlier = others.filter((x) => x.createdAt < run.createdAt);
    const later = others.filter((x) => x.createdAt >= run.createdAt);
    const test = testOf(f.extracted!.lines);
    const counted = new Set([run.sha, ...earlier.map((x) => x.headSha), ...branchEarlier.map((x) => x.headSha)]);
    const sameTest = test
      ? groups
          .filter((o) => o !== g && testOf(o.lines)?.file === test.file && testOf(o.lines)?.name === test.name)
          .flatMap((o) => o.failures)
          .filter((x) => x.createdAt < run.createdAt && !counted.has(x.headSha) && !mine(x))
      : [];
    return {
      ...base,
      unreadable: null,
      earlierCommits: new Set(earlier.map((x) => x.headSha)).size,
      laterCommits: new Set(later.map((x) => x.headSha)).size,
      passedOnRerun: new Set((g?.failures ?? []).filter((x) => x.passedOnRerun).map((x) => x.runId)).size,
      firstSeen: others[0]?.createdAt ?? null,
      sameTestCommits: new Set(sameTest.map((x) => x.headSha)).size,
      sameBranchCommits: new Set(branchEarlier.map((x) => x.headSha)).size,
    };
  });
}

/** The answer at the top. Plain rules, always hedged, and never a cause it can't show. */
export function verdict(findings: Finding[], sameCommitPassed: Explained["sameCommitPassed"], historyFrom: string | null, pullRequest = false, earlier = true): Verdict {
  // A pull request is tested merged with main, so the same commit can be tested with two versions of main.
  const code = pullRequest ? "this pull request's own code" : "the code";
  const readable = findings.filter((f) => !f.unreadable);
  if (!readable.length && findings.some((f) => f.unreadable === "knock-on")) {
    return {
      kind: "unknown",
      title: "Probably a knock-on failure",
      reason: `This run failed because a file from another job or workflow wasn't there ("Artifact not found"). Look at the run that should have made it: it probably failed first.${sameCommitPassed ? ` The same commit passed in run ${num(sameCommitPassed.number)}, so ${code} alone doesn't explain it.` : ""}`,
    };
  }
  const logs = (why: Finding["unreadable"]) => `${findings.every((f) => f.unreadable === why) ? "" : "some of "}this run's logs`;
  if (!readable.length && findings.some((f) => f.unreadable === "unread")) {
    return { kind: "unknown", title: "Can't tell", reason: `GitHub didn't send ${logs("unread")}, so there's nothing to compare. Try again in a few minutes.` };
  }
  if (!readable.length && findings.some((f) => f.unreadable === "missing")) {
    return { kind: "unknown", title: "Can't tell", reason: `GitHub no longer has ${logs("missing")}, so there's nothing to compare.` };
  }
  if (!readable.length) {
    return { kind: "unknown", title: "Can't tell", reason: "No error was found in this run's logs, so there's nothing to compare." };
  }
  if (sameCommitPassed) {
    return {
      kind: "not-yours",
      title: "Probably not your change",
      reason: `The same commit passed in run ${num(sameCommitPassed.number)}, so ${code} alone doesn't explain this failure.`,
    };
  }
  const seen = readable.filter((f) => f.earlierCommits > 0);
  if (seen.length === readable.length) {
    const commits = Math.max(...seen.map((f) => f.earlierCommits));
    const reruns = Math.max(...seen.map((f) => f.passedOnRerun));
    const what = seen.length === 1 ? "This error" : "Every error here";
    return {
      kind: "not-yours",
      title: "Probably not your change",
      reason: `${what} already happened on ${plural(commits, "earlier commit")}${reruns ? `, and went away on a re-run ${reruns === 1 ? "once" : `${reruns} times`}` : ""}.`,
    };
  }
  if (seen.length) {
    return {
      kind: "mixed",
      title: "Partly new",
      reason: `${seen.length} of ${plural(readable.length, "error")} already happened on earlier commits. The other${readable.length - seen.length === 1 ? " one is" : "s are"} new, so start there.`,
    };
  }
  // With nothing from before this run to compare with, "new" would only be a guess.
  if (!earlier) {
    return { kind: "unknown", title: "Can't tell if it's new", reason: "No errors from before this run could be read, so there's no history to compare with. Start with what changed." };
  }
  const since = historyFrom ? ` since ${day(historyFrom)}` : "";
  const back = historyFrom ? `, going back to ${day(historyFrom)}` : "";
  const later = Math.max(...readable.map((f) => f.laterCommits));
  const onBranch = Math.max(0, ...readable.map((f) => f.sameBranchCommits ?? 0));
  return {
    kind: "new",
    title: "New failure",
    reason: onBranch && !later
      ? `This error hasn't happened outside this branch${since}. It also failed on ${plural(onBranch, "earlier commit")} of this branch, so it probably started with a change on it.`
      : later
      ? `This error first appeared in this run, then happened on ${plural(later, "later commit")}. It may have started with this change.`
      : `This error wasn't found on any earlier commit${back}. Start with what changed.`,
  };
}

/** A link to a run (or one of its jobs or attempts), as the repo and the run's id. */
export function parseRunLink(input: string): { repo: string; run: number } | null {
  const m = input.trim().match(/^https?:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/actions\/runs\/(\d+)(?:[/?#].*)?$/);
  return m ? { repo: `${m[1]}/${m[2]}`, run: Number(m[3]) } : null;
}

/** Why there's nothing to compare with. */
export function noBaseline(e: Explained): string {
  if (e.pullRequest && e.run.event === "pull_request") {
    return `No recent passed run of "${e.run.workflow}" for pull request #${e.pullRequest}, or on the branch it merges into, had the failed job passing. There's nothing reliable to compare with.`;
  }
  const where = e.pullRequest ? `for pull request #${e.pullRequest}` : `on ${e.run.branch} (${e.run.event})`;
  return `No earlier passed run of "${e.run.workflow}" ${where}, so there's nothing reliable to compare with.`;
}

/** Which run was picked, and why. `quoted` is the workflow's name in quote marks. */
export function baselineReason(e: Explained, quoted: string): string {
  const b = e.baseline!;
  if (b.onTarget) return `No earlier run of ${quoted} passed for this pull request, so it's compared with the last passed run on ${b.onTarget}.`;
  if (b.skipped) return `The last passed run of ${quoted} on ${e.run.branch} (${e.run.event}) that the failed job passed in.`;
  return `The last run of ${quoted} on ${e.run.branch} (${e.run.event}) that passed before this one.`;
}

/** What to know about the run that was picked, or null when the nearest one was fine. */
export function baselineNote(e: Explained): string | null {
  const b = e.baseline;
  if (b?.jobPassed === false) return "No recent passed run had every failed job passing, so one may have been skipped or renamed. Treat the changes as weak clues.";
  if (b?.skipped) return `${b.skipped === 1 ? "1 later passed run was" : `${b.skipped} later passed runs were`} left out, because the failed job didn't run or pass there.`;
  return null;
}

/** What to say when both runs list the same commit. */
export function sameCodeNote(e: Explained): string {
  if (worksOnSomethingElse(e.run.event)) return `Both runs list the same commit, but a run started by ${e.run.event} can work on something else, so that doesn't say much.`;
  return e.target ? "This pull request's own code didn't change: both runs used the same commit." : "No code changed: both runs used the same commit.";
}

export const num = (n: number | null) => (n === null ? "" : `#${n}`);

/** Reads the repo's recent history, then explains one run against it. */
export async function explain(
  gh: GitHub,
  repo: string,
  runId: number,
  opts: { runs: number; cache: boolean; onProgress?: (done: number, total: number) => void },
): Promise<Explained> {
  const run = await gh.run(repo, runId);
  const failed = run.conclusion === "failure";
  const history: Report = await check(gh, repo, { runs: opts.runs, jobs: 3, branch: null, around: run, cache: opts.cache, onProgress: opts.onProgress });

  // The run's own failed jobs are usually in the history already. If it's older than that, read them now.
  let own = [...history.groups.flatMap((g) => g.failures), ...history.silent, ...history.knockOn, ...history.noLog].filter((f) => f.runId === run.id && !f.passedOnRerun);
  if (failed && !own.length) {
    const jobs = await gh.failedJobs(repo, run, run.run_attempt, 3);
    own = await Promise.all(
      jobs.map(async (job) => ({
        runId: run.id, runUrl: run.html_url, workflow: run.name, branch: run.head_branch, headSha: run.head_sha, createdAt: run.created_at,
        jobId: job.id, jobName: job.name, url: job.html_url, passedOnRerun: false, ...(await readLog(gh, repo, job.id, Infinity)),
      })),
    );
  } else {
    // This is the run being asked about, so a log that couldn't be read is worth a second try.
    own = await Promise.all(own.map(async (f) => (f.unread ? { ...f, unread: undefined, ...(await readLog(gh, repo, f.jobId, Infinity)) } : f)));
  }

  const isPr = run.event.startsWith("pull_request");
  const pr = isPr ? await gh.pullRequest(repo, run).catch(() => null) : null;
  const failedJobs = [...new Set(own.map((f) => f.jobName))];
  const same = await passedOnSameCommit(gh, repo, run, failedJobs).catch(() => null);
  const ownPick = await pickBaseline(gh, repo, run, failedJobs, pr).catch(() => null);
  // A new pull request often has no pass of its own yet. Plain pull_request runs test it merged with main, so main's last pass is a fair start.
  const onTarget = !ownPick && pr && run.event === "pull_request" ? pr.base.ref : null;
  const pick = onTarget ? await pickFromTarget(gh, repo, run, failedJobs, onTarget).catch(() => null) : ownPick;
  const base = pick?.run ?? null;
  let changes: Changes | null = null;
  let changesProblem: string | null = null;
  // The same comparisons with their patches, for checking whether the error points at a changed line.
  let since: Comparison | null = null;
  let prNow: Comparison | null = null;
  if (base && pr && onTarget) {
    // None of it has passed before, so everything in the pull request is a change.
    try {
      const all = await gh.compare(repo, onTarget, run.head_sha);
      if (all.total_commits) prNow = all;
      // Once it's merged, the branch has those commits too and the list is empty. Compare with the passed run then.
      changes = { ...summariseChanges(all.total_commits ? all : (since = await gh.compare(repo, base.head_sha, run.head_sha))), rebased: false };
    } catch {
      changesProblem = "GitHub couldn't list what's in this pull request.";
    }
  } else if (base && base.head_sha !== run.head_sha) {
    try {
      since = await gh.compare(repo, base.head_sha, run.head_sha);
      changes = summariseChanges(since);
      // A pull request's branch often has main merged into it. Keep only the pull request's own changes.
      if (pr && since.total_commits > 0) {
        const [now, prThen] = await Promise.all([
          gh.compare(repo, pr.base.ref, run.head_sha),
          gh.compare(repo, pr.base.ref, base.head_sha).catch(() => null),
        ]);
        // An empty list means it was merged since, not that it has no commits. Keep the full list then.
        if (now.total_commits) {
          prNow = now;
          changes = pullRequestChanges(since, now, prThen, pr.base.ref);
        }
      }
    } catch {
      if (!changes) changesProblem = "GitHub couldn't compare the two commits. This happens when one of them is on a fork.";
    }
  }

  const logs = failed && pick ? await logPair(gh, repo, own, pick.jobs).catch(() => null) : null;
  const runner = logs && runnerChange(logs);
  // Only plain pull_request runs test the merged code. pull_request_target runs main's own code.
  const onMain = failed && base && run.event === "pull_request" ? await targetChange(gh, repo, run, base, logs, pr?.base.ref ?? "the target branch", onTarget !== null) : null;
  const target = onMain?.change ?? null;
  const main = await gh.defaultBranch(repo).catch(() => null);
  const ownBranch = isPr || (main !== null && run.head_branch !== main);
  const findings = failed ? findingsFor(own, history.groups, { sha: run.head_sha, createdAt: run.created_at, branch: run.head_branch, ownBranch }) : [];
  await pointFindings(gh, repo, run, findings, { pr, prNow, since, target: onMain?.files ?? [], logs }).catch(() => {});
  const earlier = history.groups.some((g) => g.failures.some((f) => f.createdAt < run.created_at && f.runId !== run.id));
  const sameCommitPassed = same ? { number: same.run_number ?? null, url: same.html_url } : null;
  const v = failed
    ? verdict(findings, sameCommitPassed, history.from, run.event === "pull_request", earlier)
    : ({ kind: "unknown", title: "This run didn't fail", reason: `Its result was "${run.conclusion ?? "still running"}". Pick a failed run to explain.` } as Verdict);
  // An error that names a changed line is the best lead there is, so it goes first.
  const points = findings.filter((f) => f.pointsAt?.level === "line");
  const lead = points.find((f) => !f.earlierCommits) ?? points[0];
  const leadNote = lead ? pointerNote(lead.pointsAt!, pr?.base.ref ?? "main", placeOf(lead.pointsAt!, true)) : null;
  // A new error on a freshly updated machine is worth saying up front, not only further down.
  const lookAtChanges = v.kind === "new" || v.kind === "mixed" || (!earlier && findings.some((f) => !f.unreadable) && !sameCommitPassed);
  if (leadNote && lookAtChanges) v.reason = `${v.reason.replace(/ Start with what changed\.$/, "")} ${leadNote}`;
  else if (leadNote && v.kind === "not-yours" && lead!.pointsAt!.by !== "target") v.reason += ` But check your change too: ${leadNote[0].toLowerCase()}${leadNote.slice(1)}`;
  if (runner?.changed && lookAtChanges && !leadNote) v.reason += " The runner image changed since the last passed run too, so check that as well.";
  // The same goes for main. It points at the commits, never at whoever wrote them.
  if (target?.state === "moved" && lookAtChanges) {
    v.reason += ` This run also tested ${plural(target.changes!.totalCommits, "new commit")} on ${target.branch}, so it may not be this pull request.`;
  }
  return {
    repo,
    run: {
      id: run.id, number: run.run_number ?? null, url: run.html_url, workflow: run.name, event: run.event, branch: run.head_branch,
      sha: run.head_sha, title: run.display_title ?? null, createdAt: run.created_at,
    },
    failed,
    findings,
    sameCommitPassed,
    baseline: base ? { number: base.run_number ?? null, url: base.html_url, sha: base.head_sha, createdAt: base.created_at, jobPassed: pick!.jobPassed, skipped: pick!.skipped, onTarget } : null,
    pullRequest: pr?.number ?? null,
    changes,
    target,
    changesProblem,
    runner,
    history: { runsRead: history.runsRead, from: history.from, to: history.to, earlier },
    verdict: v,
  };
}

type LogPair = { job: string; after: string | null; before: string | null };

/**
 * The logs of the run's first failed job, and of the job with the same name in the passed run. Two
 * downloads, so it only looks at one job. Either can be null, when it's gone or couldn't be read.
 */
async function logPair(gh: GitHub, repo: string, own: Failure[], baseJobs: Baseline["jobs"]): Promise<LogPair | null> {
  const job = own.find((f) => hasError(f.extracted)) ?? own[0];
  if (!job) return null;
  const read = (id: number) => gh.log(repo, id).catch(() => null);
  const twin = baseJobs?.find((j) => j.name === job.jobName);
  const [after, before] = await Promise.all([read(job.jobId), twin ? read(twin.id) : null]);
  return { job: job.jobName, after, before };
}

/** The runner image in each log. Null if either can't be read. */
function runnerChange(logs: LogPair): RunnerChange | null {
  const after = logs.after && runnerImage(logs.after);
  const before = logs.before && runnerImage(logs.before);
  if (!after || !before) return null;
  return { job: logs.job, before, after, changed: before.image !== after.image || before.version !== after.version };
}

type Diffs = { pr: PullRequest | null; prNow: Comparison | null; since: Comparison | null; target: Comparison["files"]; logs: LogPair | null };

/** Marks the findings whose error points at something that changed. */
async function pointFindings(gh: GitHub, repo: string, run: Run, findings: Finding[], d: Diffs): Promise<void> {
  const places = findings.filter((f) => !f.unreadable).map((f) => ({
    f,
    where: whereItPoints(f.lines, d.logs?.job === f.jobName ? d.logs.after : null),
    test: testFileOf(f.lines),
  })).filter((x) => x.where || x.test);
  if (!places.length) return;

  // With no passed run there's nothing to compare with, but what the pull request changed is still known.
  const prNow = d.prNow ?? (d.pr && !d.since ? await gh.compare(repo, d.pr.base.ref, run.head_sha).catch(() => null) : null);
  const capped = (c: Comparison | null) => (c?.files?.length ?? 0) >= GITHUB_FILE_CAP;
  // GitHub tests the pull request merged with main, so main's own edits to a file can move its line numbers.
  let moved: Promise<Set<string> | null> | null = null;
  const sameLines = async (path: string) => {
    if (!run.event.startsWith("pull_request") || prNow?.behind_by === 0) return true;
    if (!d.pr) return false;
    moved ??= gh.compare(repo, run.head_sha, d.pr.base.ref).then((c) => (capped(c) ? null : new Set((c.files ?? []).map((x) => x.filename))), () => null);
    const files = await moved;
    return files !== null && !files.has(path);
  };
  for (const { f, where, test } of places) {
    let p = prNow
      ? pointAt(where, test, prNow.files ?? [], "pull request", d.since && !capped(d.since) ? (d.since.files ?? []) : null)
      : d.since ? pointAt(where, test, d.since.files ?? [], "since") : null;
    if (p?.level === "line" && !(await sameLines(p.path))) p = { ...p, level: "file", code: null };
    // A file only main changed has main's own line numbers.
    if (!p && prNow && !capped(prNow) && !prNow.files?.some((x) => x.filename === where?.path)) p = pointAt(where, test, d.target ?? [], "target");
    f.pointsAt = p;
  }
}

/** What changed on the branch a pull request merges into, between the versions the two runs tested. */
async function targetChange(gh: GitHub, repo: string, run: Run, base: Run, logs: LogPair | null, branch: string, onTarget: boolean): Promise<{ change: TargetChange; files: Comparison["files"] } | null> {
  const unknown = { change: { branch, state: "unknown" as const, changes: null }, files: [] };
  const tested = async (r: Run, log: string | null | undefined) => {
    const inLog = log ? testedTarget(log, r.head_sha) : null;
    if (inLog) return inLog;
    // Some jobs don't print it. A run that calls the repo's own workflows lists the test merge instead.
    const merge = r.referenced_workflows?.find((w) => /^refs\/pull\/\d+\/merge$/.test(w.ref ?? ""))?.sha;
    const parents = merge ? await gh.parents(repo, merge) : [];
    return parents.length === 2 && parents[1] === r.head_sha ? { sha: parents[0] } : null;
  };
  try {
    const [now, then] = await Promise.all([tested(run, logs?.after), onTarget ? { sha: base.head_sha } : tested(base, logs?.before)]);
    if (now === "own") return null;
    if (!now || !then || then === "own") return unknown;
    if (now.sha === then.sha) return { change: { branch, state: "same", changes: null }, files: [] };
    const c = await gh.compare(repo, then.sha, now.sha);
    // Anything but "ahead" means it didn't simply move forward, for example if the pull request was retargeted.
    return c.status === "ahead" && c.total_commits > 0 ? { change: { branch, state: "moved", changes: summariseChanges(c) }, files: c.files } : unknown;
  } catch {
    return unknown;
  }
}

/**
 * The changes worth pointing at, one per line. A short list names each one. A long list is grouped by
 * file, so a big update reads as a few lines instead of a hundred.
 */
export function factorLines(ch: Changes): string[] {
  const dep = (d: DepChange) =>
    `${d.name} ${d.from && d.to ? `${d.from} → ${d.to}` : d.to ? `added at ${d.to}` : `removed (was ${d.from})`} (${d.file})`;
  const total = ch.deps.length + ch.lockfiles.length + ch.workflows.length;
  if (total <= MAX_FACTORS) return [...ch.deps.map(dep), ...ch.lockfiles.map((f) => `${f} changed`), ...ch.workflows.map((f) => `${f} changed`)];

  const byFile = new Map<string, DepChange[]>();
  for (const d of ch.deps) byFile.set(d.file, [...(byFile.get(d.file) ?? []), d]);
  const files = [...byFile].sort((a, b) => b[1].length - a[1].length);
  const many = (list: string[], what: string) =>
    list.length <= 2 ? list.map((f) => `${f} changed`) : [`${plural(list.length, what)} changed: ${list.slice(0, 2).join(", ")} and ${list.length - 2} more`];
  return [
    ...files.map(([file, ds]) => (ds.length === 1 ? dep(ds[0]) : `${file}: ${plural(ds.length, "dependency version")} changed`)),
    ...many(ch.lockfiles, "lockfile"),
    ...many(ch.workflows, "workflow file"),
  ];
}

/** A gap between two times in words, like "3 hours". */
export function gap(from: string, to: string): string {
  const mins = Math.max(0, Math.round((new Date(to).getTime() - new Date(from).getTime()) / 60000));
  if (mins < 60) return plural(mins, "minute");
  const hours = Math.round(mins / 60);
  if (hours < 24) return plural(hours, "hour");
  return plural(Math.round(hours / 24), "day");
}

/** The terminal report for one run. */
export function explainText(e: Explained, c: Colours, width = 100, now = Date.now()): string {
  const w = Math.max(60, Math.min(width, 140)) - 6;
  const label = (l: Label) =>
    ({ Confirmed: c.green, "Historical pattern": c.amber, "Possible factor": c.purple, Unknown: c.dim })[l](l);
  const r = e.run;
  const out: string[] = [];

  out.push(`${c.bold("AfterRed check")} ${c.dim("·")} ${c.bold(e.repo)} ${c.dim("·")} ${c.bold(`run ${num(r.number) || r.id}`)}`);
  const about = [r.workflow, `${r.event} on ${r.branch}`, r.title ? `"${cut(r.title, 60)}"` : "", ago(r.createdAt, now)];
  out.push(c.dim(about.filter(Boolean).join(" · ")), c.dim(r.url), "");

  const colour = { "not-yours": c.green, mixed: c.amber, new: c.red, unknown: c.dim }[e.verdict.kind];
  out.push(c.bold(colour(e.verdict.title)), e.verdict.reason, "");

  if (e.findings.length) {
    out.push(c.bold("WHAT FAILED"));
    e.findings.forEach((f, i) => {
      if (f.unreadable) {
        out.push(` ${c.bold(String(i + 1).padStart(2))}  ${f.jobName}`);
        out.push(`     ${label("Unknown")} ${c.dim("·")} ${f.unreadable === "missing" ? "GitHub no longer has this log" : f.unreadable === "unread" ? "this log couldn't be read, because GitHub didn't send it" : f.unreadable === "knock-on" ? "a file from another job was missing, so that job probably failed first" : "no error of its own (usually waiting on another job)"}`, "");
        return;
      }
      const [first, more] = wrap(tidy(f.lines[0]), w);
      out.push(` ${c.bold(String(i + 1).padStart(2))}  ${first}`);
      if (more) out.push(`     ${more}`);
      if (f.lines[1]) out.push(`     ${c.dim(cut(tidy(f.lines[1]), w))}`);
      if (f.earlierCommits) {
        const facts = [plural(f.earlierCommits, "earlier commit")];
        if (f.passedOnRerun) facts.push(`passed on re-run ${f.passedOnRerun}×`);
        if (f.firstSeen) facts.push(`first seen ${ago(f.firstSeen, now)}`);
        out.push(`     ${label("Historical pattern")} ${c.dim("·")} ${facts.join(c.dim(" · "))}`);
      } else if (!e.history.earlier) {
        // "Started here" and "New" both need something from before this run to be true.
        out.push(`     ${label("Unknown")} ${c.dim("·")} ${nothingEarlier(f)}`);
      } else if (f.laterCommits) {
        out.push(`     ${c.red("Started here")} ${c.dim("·")} then on ${plural(f.laterCommits, "later commit")}`);
      } else {
        out.push(`     ${c.red("New")} ${c.dim("·")} not seen on any earlier commit`);
      }
      if (f.pointsAt) {
        out.push(`     ${label("Possible factor")} ${c.dim("·")} ${pointerNote(f.pointsAt, e.target?.branch ?? "main")}`);
        if (f.pointsAt.code) out.push(`     ${c.dim(cut(`+ ${f.pointsAt.code}`, w))}`);
      }
      if (f.sameBranchCommits) out.push(`     ${c.dim(sameBranchNote(f.sameBranchCommits))}`);
      if (f.sameTestCommits) out.push(`     ${c.dim(sameTestNote(f.sameTestCommits))}`);
      const step = f.step?.replace(/@[0-9a-f]{40}\b/, "");
      out.push(`     ${c.dim([step ? `in "${cut(step, 50)}"` : "", cut(f.jobName, 50)].filter(Boolean).join(" · "))}`);
      out.push(`     ${c.dim(f.url)}`, "");
    });
  }

  if (e.sameCommitPassed) {
    out.push(c.bold("SAME COMMIT"));
    out.push(`  ${label("Confirmed")} ${c.dim("·")} run ${num(e.sameCommitPassed.number)} of "${r.workflow}" passed on this exact commit.`);
    out.push(`  ${c.dim(e.sameCommitPassed.url)}`, "");
  }

  out.push(c.bold("COMPARED WITH"));
  if (!e.baseline) {
    out.push(`  ${noBaseline(e)}`, "");
  } else {
    const b = e.baseline;
    const why = `Run ${num(b.number)}, ${gap(b.createdAt, r.createdAt)} earlier. ${baselineReason(e, `"${r.workflow}"`)}`;
    out.push(`  ${why}`);
    const note = baselineNote(e);
    if (note) out.push(c.dim(`  ${note}`));
    out.push(`  ${c.dim(b.url)}`, "");

    out.push(c.bold("WHAT CHANGED SINCE THEN"));
    if (e.runner) {
      const job = c.dim(`(${cut(e.runner.job, 40)})`);
      out.push(
        e.runner.changed
          ? `  ${label("Possible factor")} ${c.dim("·")} Runner image changed: ${runnerText(e.runner)} ${job}`
          : `  ${label("Confirmed")} ${c.dim("·")} Same runner image as the passed run: ${runnerText(e.runner)} ${job}`,
      );
    }
    const list = (ch: Changes) => {
      if (ch.totalCommits > MANY_COMMITS) out.push(c.dim("  A lot changed between the two runs, so treat these as weak clues."));
      const factors = factorLines(ch);
      for (const x of factors.slice(0, MAX_FACTORS)) out.push(`  ${label("Possible factor")} ${c.dim("·")} ${x}`);
      if (factors.length > MAX_FACTORS) out.push(c.dim(`  …and ${factors.length - MAX_FACTORS} more`));
      if (!factors.length) out.push(c.dim("  No dependency, lockfile or workflow changes."));
      for (const x of ch.commits.slice(0, 5)) out.push(`  ${c.dim(x.sha)} ${cut(x.message, w - 30)} ${c.dim(`(${x.author})`)}`);
      if (ch.totalCommits > 5) out.push(c.dim(`  …and ${ch.totalCommits - 5} more commits`));
    };
    if (b.sha === r.sha) out.push(`  ${sameCodeNote(e)}`, "");
    else if (!e.changes) out.push(`  ${label("Unknown")} ${c.dim("·")} ${e.changesProblem ?? "Couldn't read the changes."}`, "");
    else {
      const ch = e.changes;
      out.push(c.dim(`  ${changeCount(ch)}`));
      const note = fromBaseNote(ch, e.target, !!b.onTarget);
      if (note) out.push(`  ${note}`);
      if (ch.rebased) {
        out.push(`  ${label("Unknown")} ${c.dim("·")} This branch was rebased or updated from another branch since that run, so the list includes commits from elsewhere.`);
      }
      if (ch.totalCommits || !e.target) list(ch);
      out.push("");
    }
    if (e.target) {
      const t = e.target;
      out.push(c.bold(`WHAT CHANGED ON ${t.branch}`));
      if (t.state === "moved") {
        out.push(`  ${targetNote(t)}`);
        list(t.changes!);
      } else out.push(`  ${label(t.state === "same" ? "Confirmed" : "Unknown")} ${c.dim("·")} ${targetNote(t)}`);
      out.push("");
    }
  }

  const h = e.history;
  if (h.from && h.to) out.push(c.dim(`History read: ${plural(h.runsRead, "failed run")}, ${day(h.from)} to ${day(h.to)}. Anything outside those dates isn't counted.`));
  out.push(c.dim("Patterns, not proof. Check the evidence before you rely on it."), "");
  return out.join("\n");
}

export function explainJson(e: Explained): string {
  return JSON.stringify(e, null, 2);
}
