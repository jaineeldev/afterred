// Downloads recent failed GitHub Actions jobs from public repos, so analyse.ts can test fingerprinting on real logs.
//
//   node spike/fingerprint/collect.ts                       the default repos
//   node spike/fingerprint/collect.ts --repos vitejs/vite --runs 10
//
// Needs a GitHub token in GITHUB_TOKEN (GitHub only gives Actions logs to signed-in users, even for public repos).
// Everything is cached in .cache/, so running it again only downloads what's new.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const CACHE = join(HERE, ".cache");
const META = join(CACHE, "jobs.json");

const DEFAULT_REPOS = [
  "vitejs/vite",
  "prisma/prisma",
  "withastro/astro",
  "pnpm/pnpm",
  "astral-sh/uv",
  "home-assistant/core",
  "nodejs/node",
  "vercel/next.js",
];

export type Job = {
  repo: string;
  runId: number;
  attempt: number;
  workflow: string;
  event: string;
  branch: string;
  headSha: string;
  createdAt: string;
  jobId: number;
  jobName: string;
  url: string;
  /** The run failed on this attempt, then passed when it was run again with no code change. */
  passedOnRerun: boolean;
  /** Path of the cached log, relative to .cache/. Missing if GitHub no longer has it. */
  log: string | null;
};

type Run = {
  id: number;
  name: string;
  event: string;
  head_branch: string;
  head_sha: string;
  created_at: string;
  run_attempt: number;
  conclusion: string | null;
};
type ApiJob = { id: number; name: string; html_url: string; conclusion: string | null };

const args = process.argv.slice(2);
const arg = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const REPOS = arg("repos")?.split(",").map((r) => r.trim()) ?? DEFAULT_REPOS;
const FAILED_RUNS = Number(arg("runs") ?? 25); // failed runs per repo
const JOBS_PER_RUN = Number(arg("jobs") ?? 3); // failed jobs per run
const RERUNS = Number(arg("reruns") ?? 10); // runs per repo that failed and then passed on a re-run
const MAX_LOG_BYTES = 15_000_000;

const TOKEN = process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN;
if (!TOKEN) {
  console.error("Set GITHUB_TOKEN to a GitHub token first. See spike/fingerprint/README.md.");
  process.exit(1);
}

const HEADERS = {
  Authorization: `Bearer ${TOKEN}`,
  Accept: "application/vnd.github+json",
  "X-GitHub-Api-Version": "2022-11-28",
  "User-Agent": "afterred-fingerprint-spike",
};

let requests = 0;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** fetch, retrying GitHub's occasional 5xx hiccups and network drops a few times before giving up. */
async function get(url: string): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { headers: HEADERS });
      requests++;
      if (res.status < 500 || attempt === 4) return res;
    } catch (err) {
      if (attempt === 4) throw err;
    }
    await sleep(2000 * attempt);
  }
}

async function api<T>(path: string): Promise<T> {
  for (;;) {
    const res = await get(`https://api.github.com${path}`);
    if ((res.status === 403 || res.status === 429) && res.headers.get("x-ratelimit-remaining") === "0") {
      const reset = Number(res.headers.get("x-ratelimit-reset")) * 1000;
      const wait = Math.max(reset - Date.now(), 0) + 2000;
      console.log(`  Rate limit reached. Waiting ${Math.ceil(wait / 60000)} min…`);
      await sleep(wait);
      continue;
    }
    if (!res.ok) throw new Error(`${res.status} ${res.statusText} for ${path}`);
    return (await res.json()) as T;
  }
}

/** A job's log, or null if GitHub no longer has it (logs expire) or it's too big to be worth it. */
async function downloadLog(repo: string, jobId: number): Promise<string | null> {
  const file = `${repo.replace("/", "__")}/${jobId}.txt`;
  const path = join(CACHE, file);
  if (existsSync(path)) return file;
  // fetch follows GitHub's redirect to the log file and drops the token on the way, as it should.
  const res = await get(`https://api.github.com/repos/${repo}/actions/jobs/${jobId}/logs`);
  if (!res.ok) return null;
  const text = await res.text();
  if (text.length > MAX_LOG_BYTES) return null;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return file;
}

function loadJobs(): Map<number, Job> {
  if (!existsSync(META)) return new Map();
  const jobs = JSON.parse(readFileSync(META, "utf8")) as Job[];
  return new Map(jobs.map((j) => [j.jobId, j]));
}

function saveJobs(jobs: Map<number, Job>) {
  mkdirSync(CACHE, { recursive: true });
  writeFileSync(META, JSON.stringify([...jobs.values()], null, 2));
}

async function collectRun(repo: string, run: Run, attempt: number, passedOnRerun: boolean, jobs: Map<number, Job>) {
  // Runs with huge test matrices can time out when asked for 100 jobs at once, so ask in smaller pages.
  const base =
    attempt === run.run_attempt
      ? `/repos/${repo}/actions/runs/${run.id}/jobs?filter=latest&per_page=30`
      : `/repos/${repo}/actions/runs/${run.id}/attempts/${attempt}/jobs?per_page=30`;
  const failed: ApiJob[] = [];
  for (let page = 1; page <= 10 && failed.length < JOBS_PER_RUN; page++) {
    const { jobs: list } = await api<{ jobs: ApiJob[] }>(`${base}&page=${page}`);
    failed.push(...list.filter((j) => j.conclusion === "failure"));
    if (list.length < 30) break;
  }
  failed.splice(JOBS_PER_RUN);
  for (const job of failed) {
    if (jobs.get(job.id)?.log) continue;
    const log = await downloadLog(repo, job.id);
    jobs.set(job.id, {
      repo,
      runId: run.id,
      attempt,
      workflow: run.name,
      event: run.event,
      branch: run.head_branch,
      headSha: run.head_sha,
      createdAt: run.created_at,
      jobId: job.id,
      jobName: job.name,
      url: job.html_url,
      passedOnRerun,
      log,
    });
  }
}

async function main() {
  const jobs = loadJobs();
  for (const repo of REPOS) {
    console.log(`${repo}`);
    try {
      const failed = await api<{ workflow_runs: Run[] }>(`/repos/${repo}/actions/runs?status=failure&per_page=${FAILED_RUNS}`);
      const recent = await api<{ workflow_runs: Run[] }>(`/repos/${repo}/actions/runs?per_page=100`);
      // A run that's now green but needed more than one attempt failed first, with no code change in between.
      const reruns = recent.workflow_runs.filter((r) => r.conclusion === "success" && r.run_attempt > 1).slice(0, RERUNS);

      // One bad run shouldn't cost the whole repo, so each run is tried on its own.
      let skipped = 0;
      const tryRun = async (run: Run, attempt: number, passedOnRerun: boolean) => {
        try {
          await collectRun(repo, run, attempt, passedOnRerun, jobs);
        } catch (err) {
          skipped++;
          console.log(`  Skipped run ${run.id}: ${(err as Error).message}`);
        }
        saveJobs(jobs);
      };
      for (const run of failed.workflow_runs) await tryRun(run, run.run_attempt, false);
      for (const run of reruns) await tryRun(run, run.run_attempt - 1, true);

      const mine = [...jobs.values()].filter((j) => j.repo === repo);
      console.log(
        `  ${failed.workflow_runs.length} failed runs, ${reruns.length} passed on re-run · ${mine.filter((j) => j.log).length} logs cached` +
          (skipped ? ` · ${skipped} skipped` : ""),
      );
    } catch (err) {
      console.log(`  Skipped: ${(err as Error).message}`);
    }
    saveJobs(jobs);
  }
  console.log(`\nDone. ${jobs.size} failed jobs in .cache/ (${requests} requests). Next: node spike/fingerprint/analyse.ts`);
}

await main();
