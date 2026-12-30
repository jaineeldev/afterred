// Explains one failed run: did this error happen before, which earlier run passed, and what changed
// since then. This is a test of the desktop app's main screen (the PRD's P5 and P7), in the terminal.

import { type Failure, type Group, type Report, check, readLog } from "./check.ts";
import { fingerprint, hasError, knockOn, split } from "./fingerprint.ts";
import type { Comparison, GitHub } from "./github.ts";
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
  /** Another run of the same workflow passed on the very same commit. */
  sameCommitPassed: { number: number | null; url: string } | null;
  /** The last passed run of the same workflow, branch and event before this one. */
  baseline: { number: number | null; url: string; sha: string; createdAt: string } | null;
  changes: Changes | null;
  /** Why there's no list of changes, when there's a baseline but the comparison didn't work. */
  changesProblem: string | null;
  /**
   * The runner image (the ready-made machine GitHub runs the job on) for one failed job, and for the
   * same job in the baseline. Null when it couldn't be read, for example on self-hosted runners.
   */
  runner: RunnerChange | null;
  history: { runsRead: number; from: string | null; to: string | null };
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

/** "3 commits · 5 files changed", or "3 commits in this pull request · …" when commits from main were left out. */
export function changeCount(ch: Changes): string {
  const files = ch.filesCapped ? `${ch.files}+ files` : plural(ch.files, "file");
  return `${plural(ch.totalCommits, "commit")}${ch.fromBase ? " in this pull request" : ""} · ${files} changed`;
}

/** What was left out, in words. Null when nothing was. */
export function fromBaseNote(ch: Changes): string | null {
  const f = ch.fromBase;
  if (!f) return null;
  if (!ch.totalCommits) return `None of this pull request's own commits are new since that run. All ${plural(f.commits, "new commit")} came in from ${f.branch}.`;
  return `${plural(f.commits, "more commit")} came in from ${f.branch}. They're left out, so only this pull request's own changes are listed.`;
}

/** The line about this branch's own earlier failures, shown under a finding. */
export const sameBranchNote = (n: number) =>
  `It also failed on ${plural(n, "earlier commit")} of this branch. Those are probably part of the same change, so they aren't counted.`;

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
export function verdict(findings: Finding[], sameCommitPassed: Explained["sameCommitPassed"], historyFrom: string | null): Verdict {
  const readable = findings.filter((f) => !f.unreadable);
  if (!readable.length && findings.some((f) => f.unreadable === "knock-on")) {
    return {
      kind: "unknown",
      title: "Probably a knock-on failure",
      reason: `This run failed because a file from another job or workflow wasn't there ("Artifact not found"). Look at the run that should have made it: it probably failed first.${sameCommitPassed ? ` The same commit passed in run ${num(sameCommitPassed.number)}, so the code alone doesn't explain it.` : ""}`,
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
      reason: `The same commit passed in run ${num(sameCommitPassed.number)}, so the code alone doesn't explain this failure.`,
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
  const since = historyFrom ? ` since ${day(historyFrom)}` : "";
  const later = Math.max(...readable.map((f) => f.laterCommits));
  const onBranch = Math.max(0, ...readable.map((f) => f.sameBranchCommits ?? 0));
  return {
    kind: "new",
    title: "New failure",
    reason: onBranch && !later
      ? `This error hasn't happened outside this branch${since}. It also failed on ${plural(onBranch, "earlier commit")} of this branch, so it probably started with a change on it.`
      : later
      ? `This error first appeared in this run, then happened on ${plural(later, "later commit")}. It may have started with this change.`
      : `This error hasn't happened on any other commit${since}. Start with what changed.`,
  };
}

/** A link to a run (or one of its jobs or attempts), as the repo and the run's id. */
export function parseRunLink(input: string): { repo: string; run: number } | null {
  const m = input.trim().match(/^https?:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/actions\/runs\/(\d+)(?:[/?#].*)?$/);
  return m ? { repo: `${m[1]}/${m[2]}`, run: Number(m[3]) } : null;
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
  const history: Report = await check(gh, repo, { runs: opts.runs, jobs: 3, branch: null, cache: opts.cache, onProgress: opts.onProgress });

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

  const same = await gh.passedRun(repo, run, { sha: run.head_sha }).catch(() => null);
  const base = await gh.passedRun(repo, run, { before: run.created_at, branch: run.head_branch, event: run.event }).catch(() => null);
  let changes: Changes | null = null;
  let changesProblem: string | null = null;
  if (base && base.head_sha !== run.head_sha) {
    try {
      const since = await gh.compare(repo, base.head_sha, run.head_sha);
      changes = summariseChanges(since);
      // A pull request's branch often has main merged into it. Keep only the pull request's own changes.
      const pr = since.total_commits > 0 ? await gh.pullRequest(repo, run).catch(() => null) : null;
      if (pr) {
        const [prNow, prThen] = await Promise.all([
          gh.compare(repo, pr.base.ref, run.head_sha),
          gh.compare(repo, pr.base.ref, base.head_sha).catch(() => null),
        ]);
        changes = pullRequestChanges(since, prNow, prThen, pr.base.ref);
      }
    } catch {
      if (!changes) changesProblem = "GitHub couldn't compare the two commits. This happens when one of them is on a fork.";
    }
  }

  const runner = failed && base ? await runnerChange(gh, repo, own, base.id).catch(() => null) : null;
  const main = await gh.defaultBranch(repo).catch(() => null);
  const ownBranch = run.event.startsWith("pull_request") || (main !== null && run.head_branch !== main);
  const findings = failed ? findingsFor(own, history.groups, { sha: run.head_sha, createdAt: run.created_at, branch: run.head_branch, ownBranch }) : [];
  const sameCommitPassed = same ? { number: same.run_number ?? null, url: same.html_url } : null;
  const v = failed
    ? verdict(findings, sameCommitPassed, history.from)
    : ({ kind: "unknown", title: "This run didn't fail", reason: `Its result was "${run.conclusion ?? "still running"}". Pick a failed run to explain.` } as Verdict);
  // A new error on a freshly updated machine is worth saying up front, not only further down.
  if (runner?.changed && (v.kind === "new" || v.kind === "mixed")) v.reason += " The runner image changed since the last passed run too, so check that as well.";
  return {
    repo,
    run: {
      id: run.id, number: run.run_number ?? null, url: run.html_url, workflow: run.name, event: run.event, branch: run.head_branch,
      sha: run.head_sha, title: run.display_title ?? null, createdAt: run.created_at,
    },
    failed,
    findings,
    sameCommitPassed,
    baseline: base ? { number: base.run_number ?? null, url: base.html_url, sha: base.head_sha, createdAt: base.created_at } : null,
    changes,
    changesProblem,
    runner,
    history: { runsRead: history.runsRead, from: history.from, to: history.to },
    verdict: v,
  };
}

/**
 * The runner image of the run's first failed job, and of the job with the same name in the passed run.
 * Two log downloads, so it only looks at one job. Null if either image can't be read.
 */
async function runnerChange(gh: GitHub, repo: string, own: Failure[], baseId: number): Promise<RunnerChange | null> {
  const job = own.find((f) => hasError(f.extracted)) ?? own[0];
  if (!job) return null;
  const twin = (await gh.jobs(repo, baseId)).find((j) => j.name === job.jobName);
  if (!twin) return null;
  const [afterLog, beforeLog] = await Promise.all([gh.log(repo, job.jobId), gh.log(repo, twin.id)]);
  const after = afterLog && runnerImage(afterLog);
  const before = beforeLog && runnerImage(beforeLog);
  if (!after || !before) return null;
  return { job: job.jobName, before, after, changed: before.image !== after.image || before.version !== after.version };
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
      } else if (f.laterCommits) {
        out.push(`     ${c.red("Started here")} ${c.dim("·")} then on ${plural(f.laterCommits, "later commit")}`);
      } else {
        out.push(`     ${c.red("New")} ${c.dim("·")} not seen on any other commit`);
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
    out.push(`  No earlier passed run of "${r.workflow}" on ${r.branch} (${r.event}), so there's nothing reliable to compare with.`, "");
  } else {
    const b = e.baseline;
    out.push(`  Run ${num(b.number)}: the last run of "${r.workflow}" on ${r.branch} (${r.event}) that passed before this one, ${gap(b.createdAt, r.createdAt)} earlier.`);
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
    if (b.sha === r.sha) out.push("  No code changed: it ran on the same commit.", "");
    else if (!e.changes) out.push(`  ${label("Unknown")} ${c.dim("·")} ${e.changesProblem ?? "Couldn't read the changes."}`, "");
    else {
      const ch = e.changes;
      out.push(c.dim(`  ${changeCount(ch)}`));
      const note = fromBaseNote(ch);
      if (note) out.push(`  ${note}`);
      if (ch.rebased) {
        out.push(`  ${label("Unknown")} ${c.dim("·")} This branch was rebased or updated from another branch since that run, so the list includes commits from elsewhere.`);
      }
      if (ch.totalCommits > MANY_COMMITS) out.push(c.dim("  A lot changed between the two runs, so treat these as weak clues."));
      const factors = factorLines(ch);
      for (const x of factors.slice(0, MAX_FACTORS)) out.push(`  ${label("Possible factor")} ${c.dim("·")} ${x}`);
      if (factors.length > MAX_FACTORS) out.push(c.dim(`  …and ${factors.length - MAX_FACTORS} more`));
      if (!factors.length) out.push(c.dim("  No dependency, lockfile or workflow changes."));
      for (const x of ch.commits.slice(0, 5)) out.push(`  ${c.dim(x.sha)} ${cut(x.message, w - 30)} ${c.dim(`(${x.author})`)}`);
      if (ch.totalCommits > 5) out.push(c.dim(`  …and ${ch.totalCommits - 5} more commits`));
      out.push("");
    }
  }

  const h = e.history;
  if (h.from && h.to) out.push(c.dim(`History read: ${plural(h.runsRead, "failed run")}, ${day(h.from)} to ${day(h.to)}. Anything older isn't counted.`));
  out.push(c.dim("Patterns, not proof. Check the evidence before you rely on it."), "");
  return out.join("\n");
}

export function explainJson(e: Explained): string {
  return JSON.stringify(e, null, 2);
}
