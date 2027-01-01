// Picks the passed run to compare a failed run with. The nearest one isn't always right: the failed
// job may have been skipped in it, or it may belong to an older pull request that used the same branch
// name. Both turned up when 30 real picks were checked by hand (1 Jan 2027).

import type { ApiJob, GitHub, PullRequest, Run } from "./github.ts";

/** How many passed runs to open, looking for one where the failed job really passed. */
const TO_OPEN = 5;

/**
 * Runs that work on whatever started them (another run, an issue, a comment), while GitHub still lists
 * the default branch's newest commit. A pass on that same commit says nothing about this failure.
 */
export const worksOnSomethingElse = (event: string) =>
  ["workflow_run", "issues", "issue_comment", "discussion", "discussion_comment", "repository_dispatch"].includes(event);

export type Baseline = {
  run: Run;
  /** Its jobs, or null if they couldn't be read. */
  jobs: ApiJob[] | null;
  /** Whether every failed job passed in it. Null when that couldn't be checked. */
  jobPassed: boolean | null;
  /** Nearer passed runs that were left out, because the failed job didn't pass in them. */
  skipped: number;
};

/** The nearest of these passed runs, newest first, where every failed job really passed. */
async function wherePassed(gh: GitHub, repo: string, runs: Run[], failedJobs: string[]): Promise<Baseline | null> {
  let nearest: Baseline | null = null;
  for (const [i, run] of runs.slice(0, TO_OPEN).entries()) {
    const jobs = await gh.jobs(repo, run.id).catch(() => null);
    const jobPassed = jobs && failedJobs.length ? failedJobs.every((name) => jobs.some((j) => j.name === name && j.conclusion === "success")) : null;
    if (jobPassed) return { run, jobs, jobPassed, skipped: i };
    nearest ??= { run, jobs, jobPassed, skipped: 0 };
    if (!failedJobs.length) break;
  }
  return nearest;
}

/**
 * The passed run to compare with: same workflow, branch and event, before this run, and from the same
 * pull request. If the failed job passed in none of them, it's the nearest run, with `jobPassed` false.
 */
export async function pickBaseline(gh: GitHub, repo: string, run: Run, failedJobs: string[], pr: PullRequest | null): Promise<Baseline | null> {
  const passed = await gh.passedRuns(repo, run, { before: run.created_at, branch: run.head_branch, event: run.event });
  const opened = pr?.created_at;
  return wherePassed(gh, repo, opened ? passed.filter((r) => r.created_at >= opened) : passed, failedJobs);
}

/**
 * For a pull request with no passed run of its own: the last time the failed jobs passed on the branch it
 * merges into. Only pushes and schedules count. They always run the repo's own branch, while a pull
 * request from a fork can come from a branch that's also called main. If the jobs never passed there,
 * it's null, because a run without them proves nothing.
 */
export async function pickFromTarget(gh: GitHub, repo: string, run: Run, failedJobs: string[], branch: string): Promise<Baseline | null> {
  if (!failedJobs.length) return null;
  for (const event of ["push", "schedule"]) {
    const found = await wherePassed(gh, repo, await gh.passedRuns(repo, run, { before: run.created_at, branch, event }), failedJobs);
    if (found?.jobPassed) return found;
  }
  return null;
}

/** Another run of the same workflow where the failed jobs passed on this very commit, or null. */
export async function passedOnSameCommit(gh: GitHub, repo: string, run: Run, failedJobs: string[]): Promise<Run | null> {
  if (worksOnSomethingElse(run.event) || !failedJobs.length) return null;
  const passed = await gh.passedRuns(repo, run, { sha: run.head_sha, event: run.event });
  const found = await wherePassed(gh, repo, passed.filter((r) => r.id !== run.id), failedJobs);
  return found?.jobPassed ? found.run : null;
}
