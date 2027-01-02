// Reads a repo's recent failed runs, fingerprints each failed job, and groups the failures that are
// the same problem coming back.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { worksOnSomethingElse } from "./baseline.ts";
import { type Extracted, extract, fingerprint, hasError, knockOn, split } from "./fingerprint.ts";
import type { ApiJob, GitHub, Run } from "./github.ts";
import { type RunnerImage, differentImage, runnerImage } from "./runner.ts";

export type Failure = {
  runId: number;
  runUrl: string;
  workflow: string;
  branch: string;
  headSha: string;
  createdAt: string;
  jobId: number;
  jobName: string;
  url: string;
  /** The job failed in this attempt, and passed when the same run was tried again with no code change. */
  passedOnRerun: boolean;
  /** The same job passed in another run of this workflow and event on this exact commit, so the code alone doesn't explain it. */
  passedSameCommit?: boolean;
  /** It passed with no code change, but on a different runner image, so the machine may be why. That isn't a sign it's flaky. */
  otherImage?: boolean;
  /** What the log says went wrong, or null when there's no log to read. */
  extracted: Extracted | null;
  /** The log couldn't be read (GitHub refused or didn't answer, or it was too big). That doesn't mean it's gone. */
  unread?: boolean;
  /** The runner image the job failed on, when its log names one. */
  image?: RunnerImage | null;
};

/** The same job passed with no code change, and nothing says it was on a different machine. */
export const passedSameCode = (f: Failure) => (f.passedOnRerun || !!f.passedSameCommit) && !f.otherImage;

/** One problem, and every time it happened. */
export type Group = {
  fp: string;
  /** The error lines from the most recent time it happened. */
  lines: string[];
  step: string | null;
  failures: Failure[];
  commits: number;
  runs: number;
  passedOnRerun: number;
  /** Failed runs where the same job passed in another run on the same commit. */
  passedSameCommit: number;
  /** Failed runs that passed with no code change, but only on a different runner image. Not in the two counts above. */
  passedOtherImage: number;
  firstSeen: string;
  lastSeen: string;
  /**
   * The strongest sign. flaky: passed with no code change at least once (on a re-run, or in another run on the
   * same commit), and not on a runner image known to be different. recurring: failed on more than one commit.
   * once: one commit only. A flaky one can have failed on many commits too, so reports show both signs.
   */
  kind: "flaky" | "recurring" | "once";
};

export type Report = {
  repo: string;
  branch: string | null;
  /** Failed runs looked at. */
  runsRead: number;
  /** Runs that passed on a re-run, whose failed attempt was also looked at. */
  rerunsRead: number;
  jobsRead: number;
  from: string | null;
  to: string | null;
  groups: Group[];
  /** Jobs that failed without an error of their own, usually summary jobs waiting on others. */
  silent: Failure[];
  /** Jobs that failed only because a file from another job was missing ("Artifact not found"). */
  knockOn: Failure[];
  /** Jobs whose test runner crashed before it printed which tests failed, so there's nothing to match. */
  crashed: Failure[];
  /** Jobs whose log GitHub no longer has: it answered, and the log wasn't there. */
  missing: number;
  /** Jobs whose log couldn't be read. It may still be on GitHub. */
  unread: number;
  /** The jobs counted in `missing` and `unread`. */
  noLog: Failure[];
  /** Failed runs with at least one readable error. */
  runsWithError: number;
  /** …of those, runs where a failure also happened on another commit. */
  runsSeenBefore: number;
};

/** Groups failures by fingerprint. Pure, so it can be tested without GitHub. */
export function group(repo: string, branch: string | null, failures: Failure[], runsRead: number, rerunsRead = 0): Report {
  // A job with several Playwright tests counts once per test, so each can match on its own.
  const readable = failures
    .filter((f) => hasError(f.extracted))
    .flatMap((f) => split(f.extracted!).map((e) => (e === f.extracted ? f : { ...f, extracted: e })));
  const knockOns = failures.filter((f) => knockOn(f.extracted));
  const crashed = failures.filter((f) => f.extracted?.crashed);
  const silent = failures.filter((f) => f.extracted && !hasError(f.extracted) && !knockOn(f.extracted) && !f.extracted.crashed);
  const noLog = failures.filter((f) => !f.extracted);
  const unread = noLog.filter((f) => f.unread).length;

  const byFp = new Map<string, Failure[]>();
  for (const f of readable) {
    const fp = fingerprint(f.extracted!);
    byFp.set(fp, [...(byFp.get(fp) ?? []), f]);
  }

  const groups: Group[] = [...byFp].map(([fp, fs]) => {
    const sorted = [...fs].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const latest = sorted[sorted.length - 1];
    const commits = new Set(fs.map((f) => f.headSha)).size;
    const runsWhere = (is: (f: Failure) => boolean) => new Set(fs.filter(is).map((f) => f.runId)).size;
    const passedOnRerun = runsWhere((f) => f.passedOnRerun && passedSameCode(f));
    const passedSameCommit = runsWhere((f) => !!f.passedSameCommit && passedSameCode(f));
    return {
      fp,
      lines: latest.extracted!.lines,
      step: latest.extracted!.step,
      failures: sorted,
      commits,
      runs: new Set(fs.map((f) => f.runId)).size,
      passedOnRerun,
      passedSameCommit,
      passedOtherImage: runsWhere((f) => !!f.otherImage),
      firstSeen: sorted[0].createdAt,
      lastSeen: latest.createdAt,
      kind: passedOnRerun + passedSameCommit > 0 ? "flaky" : commits > 1 ? "recurring" : "once",
    };
  });

  const rank = { flaky: 0, recurring: 0, once: 1 };
  groups.sort(
    (a, b) =>
      rank[a.kind] - rank[b.kind] || b.commits - a.commits || b.failures.length - a.failures.length || b.lastSeen.localeCompare(a.lastSeen),
  );

  // Per run rather than per job, so ten matrix jobs failing the same way count once.
  const fpOf = new Map<Failure, Group>();
  for (const g of groups) for (const f of g.failures) fpOf.set(f, g);
  const runs = new Map<number, Failure[]>();
  for (const f of readable.filter((x) => !x.passedOnRerun)) runs.set(f.runId, [...(runs.get(f.runId) ?? []), f]);
  const runsSeenBefore = [...runs.values()].filter((fs) => fs.some((f) => fpOf.get(f)!.commits > 1)).length;

  const dates = failures.map((f) => f.createdAt).sort();
  return {
    repo,
    branch,
    runsRead,
    rerunsRead,
    jobsRead: failures.length,
    from: dates[0] ?? null,
    to: dates[dates.length - 1] ?? null,
    groups,
    silent,
    knockOn: knockOns,
    crashed,
    missing: noLog.length - unread,
    unread,
    noLog,
    runsWithError: runs.size,
    runsSeenBefore,
  };
}

export type CheckOptions = {
  /** How many recent failed runs to read. */
  runs: number;
  /** Most failed jobs to read per run. */
  jobs: number;
  branch: string | null;
  /** Read the history around this run, mostly from before it, rather than the newest failures. */
  around?: Run;
  cache: boolean;
  onProgress?: (done: number, total: number) => void;
};

const MAX_LOG_CHARS = 50_000_000;
const PARALLEL = 4;
/** Passed runs to look through for re-runs. 1,000 is the most GitHub returns for a filtered search. */
const PASSED_RUNS_TO_SCAN = 1000;
/** Re-runs to read the failed attempt of. Each costs one request for its jobs, plus up to `jobs` logs. */
const MAX_RERUNS = 40;

/**
 * Runs that passed in the end but took more than one attempt, newest first, up to `max`. The attempt
 * before the last one failed, and the code didn't change in between, so its failure is possibly flaky.
 */
export function rerunsToRead(passed: Run[], max: number): Run[] {
  return passed.filter((r) => r.conclusion === "success" && r.run_attempt > 1).slice(0, max);
}

/**
 * For each failure, the other runs of the same workflow and event that passed on the same commit, in the
 * order given. Pull request runs are left out. They test the pull request merged with its base branch, which
 * may have moved on, so the same commit can be different code. A re-run does use the same code, and that's
 * counted as passedOnRerun. Pure, so it can be tested.
 */
export function sameCommitRuns(failures: Failure[], failed: Run[], passed: Run[]): Map<Failure, number[]> {
  const key = (r: Run) => `${r.workflow_id ?? r.name}|${r.event}|${r.head_sha}`;
  const passedBy = new Map<string, number[]>();
  for (const r of passed) if (r.conclusion === "success") passedBy.set(key(r), [...(passedBy.get(key(r)) ?? []), r.id]);
  const sameCode = (r: Run) => !worksOnSomethingElse(r.event) && !r.event.startsWith("pull_request");
  // Runs that work on something else only list the default branch's newest commit. It isn't what they worked on.
  const failedKey = new Map(failed.filter(sameCode).map((r) => [r.id, key(r)]));
  const out = new Map<Failure, number[]>();
  for (const f of failures) {
    // A run that passed on its own re-run is already counted as passedOnRerun, so another run is needed.
    const ids = (passedBy.get(failedKey.get(f.runId) ?? "") ?? []).filter((id) => id !== f.runId);
    if (ids.length) out.set(f, ids);
  }
  return out;
}

/** Passed runs to open for one failure, and for the whole report, looking for one where its job passed. */
const PASSES_PER_FAILURE = 3;
const MAX_PASSES_TO_OPEN = 40;

const passedIn = (jobs: ApiJob[], name: string) => jobs.find((j) => j.name === name && j.conclusion === "success");

/**
 * Marks failures where the same job passed in another run on the same commit: same code, one red and one
 * green. The run passing isn't enough, because the job may have been skipped in it or allowed to fail. A
 * failure that can't be checked is left unmarked, so the report never says more than it knows. A pass on the
 * same runner image is preferred, and if they were all on a different one, the failure is marked otherImage.
 */
export async function markSameCommitPasses(gh: GitHub, repo: string, failures: Failure[], failed: Run[], passed: Run[], imageOf: ImageOf = readImage(gh, repo)): Promise<void> {
  const found = sameCommitRuns(failures.filter((f) => hasError(f.extracted)), failed, passed);
  // Several jobs of one run usually need the same passed run, so each is only opened once.
  const names = new Map<number, Set<string>>();
  for (const [f, ids] of found) for (const id of ids.slice(0, PASSES_PER_FAILURE)) names.set(id, (names.get(id) ?? new Set()).add(f.jobName));
  const jobs = new Map<number, ApiJob[]>();
  await pool([...names].slice(0, MAX_PASSES_TO_OPEN), PARALLEL, async ([id, wanted]) => {
    jobs.set(id, await gh.jobs(repo, id, [...wanted]).catch(() => []));
  });
  await pool([...found], PARALLEL, async ([f, ids]) => {
    const twins = ids.flatMap((id) => passedIn(jobs.get(id) ?? [], f.jobName) ?? []);
    if (!twins.length) return;
    f.passedSameCommit = true;
    f.otherImage = true;
    for (const twin of twins) {
      if (differentImage(f.image, await imageOf(twin.id, f))) continue;
      f.otherImage = false;
      break;
    }
  });
}

/** Finds the runner image a passed job ran on. Null when it can't be told, and there's no need to look if the failure's isn't known. */
type ImageOf = (jobId: number, failure: Failure) => Promise<RunnerImage | null>;

function readImage(gh: GitHub, repo: string, cache: Cache = new Map()): ImageOf {
  return async (jobId, failure) => {
    if (!failure.image) return null;
    const cached = cache.get(jobId);
    if (cached) return cached.image;
    const log = await gh.log(repo, jobId).catch(() => null);
    const image = log === null ? null : runnerImage(log);
    if (log !== null) cache.set(jobId, { image });
    return image;
  };
}

/** The creation time of the oldest run, or null for none. */
export function oldest(runs: Run[]): string | null {
  return runs.reduce<string | null>((min, r) => (min === null || r.created_at < min ? r.created_at : min), null);
}

/** The creation time of the newest run. */
const newestOf = (runs: Run[]) => runs.map((r) => r.created_at).sort().at(-1);

/** Reads one job's log and finds its error, keeping "the log is gone" apart from "couldn't read it". */
export async function readLog(gh: GitHub, repo: string, jobId: number, maxChars = MAX_LOG_CHARS): Promise<Pick<Failure, "extracted" | "unread" | "image">> {
  try {
    const log = await gh.log(repo, jobId);
    if (log === null) return { extracted: null };
    return log.length <= maxChars ? { extracted: extract(log), image: runnerImage(log) } : { extracted: null, unread: true };
  } catch {
    return { extracted: null, unread: true };
  }
}

/**
 * The failed runs to compare one run with: up to `limit`, ending a little after it. What happened before
 * the run is what says whether its error is new, so at most a quarter are from after it. Those are only
 * used when they follow straight on, with no gap that the report's dates would hide.
 */
export async function runsAround(gh: GitHub, repo: string, run: Run, limit: number, branch?: string): Promise<Run[]> {
  const [before, newest] = await Promise.all([
    gh.runs(repo, { limit, status: "failure", branch, until: run.created_at }),
    gh.runs(repo, { limit, status: "failure", branch }),
  ]);
  const reached = newest.length < limit || newest.some((r) => r.created_at <= run.created_at);
  const known = new Set(before.map((r) => r.id));
  const later = reached ? newest.filter((r) => r.created_at >= run.created_at && !known.has(r.id)) : [];
  const after = Math.min(later.length, Math.max(Math.floor(limit / 4), limit - before.length));
  // Newest first, like GitHub's own order, so the ones closest to the run are at the end of `later`.
  return [...later.slice(later.length - after), ...before.slice(0, limit - after)];
}

/** Reads a repo's failures from GitHub and groups them: the newest ones, or the ones around one run. */
export async function check(gh: GitHub, repo: string, opts: CheckOptions): Promise<Report> {
  const branch = opts.branch ?? undefined;
  const failed = opts.around ? await runsAround(gh, repo, opts.around, opts.runs, branch) : await gh.runs(repo, { limit: opts.runs, status: "failure", branch });
  // Look for re-runs over the same days as the failed runs, not just the newest 100 runs. Busy repos
  // run hundreds of times a day, so the newest 100 missed most re-runs.
  const since = oldest(failed);
  const passed = await gh.runs(repo, { limit: since ? PASSED_RUNS_TO_SCAN : 100, status: "success", branch, since: since ?? undefined, until: opts.around && since ? newestOf(failed) : undefined });
  const reruns = rerunsToRead(passed, MAX_RERUNS);

  const tasks: { run: Run; attempt: number; passedOnRerun: boolean }[] = [
    ...failed.map((run) => ({ run, attempt: run.run_attempt, passedOnRerun: false })),
    ...reruns.map((run) => ({ run, attempt: run.run_attempt - 1, passedOnRerun: true })),
  ];

  const cache: Cache = opts.cache ? loadCache(repo) : new Map();
  const imageOf = readImage(gh, repo, cache);
  const failures: Failure[] = [];
  let done = 0;
  opts.onProgress?.(0, tasks.length);

  await pool(tasks, PARALLEL, async ({ run, attempt, passedOnRerun }) => {
    try {
      let jobs = await gh.failedJobs(repo, run, attempt, opts.jobs);
      let final: ApiJob[] = [];
      if (passedOnRerun && jobs.length) {
        // The run passed in the end, but this job may have been allowed to fail again, or been skipped.
        final = await gh.jobs(repo, run.id, jobs.map((j) => j.name));
        jobs = jobs.filter((j) => passedIn(final, j.name));
      }
      for (const job of jobs) {
        const cached = cache.get(job.id);
        const read = cached?.extracted ? { extracted: cached.extracted, image: cached.image } : await readLog(gh, repo, job.id);
        if (read.extracted) cache.set(job.id, { extracted: read.extracted, image: read.image ?? null });
        const failure: Failure = {
          runId: run.id,
          runUrl: run.html_url,
          workflow: run.name,
          branch: run.head_branch,
          headSha: run.head_sha,
          createdAt: run.created_at,
          jobId: job.id,
          jobName: job.name,
          url: job.html_url,
          passedOnRerun,
          ...read,
        };
        // The re-run may have landed on a newer runner image, which could be why it passed.
        if (passedOnRerun && hasError(read.extracted)) failure.otherImage = differentImage(read.image, await imageOf(passedIn(final, job.name)!.id, failure));
        failures.push(failure);
      }
    } catch {
      // One run GitHub won't give us shouldn't stop the rest. It just isn't counted.
    }
    opts.onProgress?.(++done, tasks.length);
  });

  await markSameCommitPasses(gh, repo, failures, failed, passed, imageOf);
  if (opts.cache) saveCache(repo, cache);
  return group(repo, opts.branch, failures, failed.length, reruns.length);
}

async function pool<T>(items: T[], size: number, fn: (item: T) => Promise<void>) {
  let next = 0;
  const worker = async () => {
    while (next < items.length) await fn(items[next++]);
  };
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, worker));
}

// Only the extracted error lines and the runner image are cached, not whole logs, so the cache stays small.
export function cacheDir(): string {
  if (process.env.XDG_CACHE_HOME) return join(process.env.XDG_CACHE_HOME, "afterred-check");
  if (process.platform === "win32" && process.env.LOCALAPPDATA) return join(process.env.LOCALAPPDATA, "afterred-check");
  if (process.platform === "darwin") return join(homedir(), "Library", "Caches", "afterred-check");
  return join(homedir(), ".cache", "afterred-check");
}

/** What each job's log said, by job ID. Passed jobs are only read for their runner image. */
type Cache = Map<number, { extracted?: Extracted; image: RunnerImage | null }>;

// Bump when extraction changes, so old cached results aren't mixed with new ones.
const CACHE_VERSION = 7;
const cacheFile = (repo: string) => join(cacheDir(), `${repo.replace("/", "__")}.v${CACHE_VERSION}.json`);

function loadCache(repo: string): Cache {
  try {
    const file = cacheFile(repo);
    if (!existsSync(file)) return new Map();
    const entries = JSON.parse(readFileSync(file, "utf8")) as [number, { extracted?: Extracted; image: RunnerImage | null }][];
    return new Map(entries);
  } catch {
    return new Map();
  }
}

function saveCache(repo: string, cache: Cache) {
  try {
    mkdirSync(cacheDir(), { recursive: true });
    writeFileSync(cacheFile(repo), JSON.stringify([...cache]));
  } catch {
    // A cache we can't write only makes the next run slower.
  }
}
