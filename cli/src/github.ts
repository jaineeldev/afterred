// A small GitHub REST client: just the Actions calls afterred-check needs, with retries for GitHub's
// occasional hiccups and a pause when the rate limit runs out.

export type Run = {
  id: number;
  name: string;
  event: string;
  head_branch: string;
  head_sha: string;
  run_attempt: number;
  conclusion: string | null;
  created_at: string;
  html_url: string;
  workflow_id?: number;
  run_number?: number;
  /** The commit message's first line, or the pull request's title. */
  display_title?: string;
  /** The pull requests this run belongs to, with the branch each one merges into. Empty for forks. */
  pull_requests?: PullRequest[];
  /** The repo the commit came from: a fork, for pull requests from outside contributors. */
  head_repository?: { full_name: string; owner: { login: string } } | null;
  /** Other workflows this run called. For a pull request, `ref` is refs/pull/<n>/merge for the repo's own ones. */
  referenced_workflows?: { path: string; sha: string; ref?: string }[] | null;
};

export type PullRequest = { number: number; base: { ref: string }; created_at?: string };

/** The parts of GitHub's compare response afterred-check reads. */
export type Comparison = {
  /** "diverged" when the base commit isn't in the head's history, for example after a rebase. */
  status?: "ahead" | "behind" | "diverged" | "identical";
  /** How many commits the base has that the head doesn't. */
  behind_by?: number;
  total_commits: number;
  commits: { sha: string; commit: { message: string; author: { name: string } | null }; author: { login: string } | null }[];
  files?: { filename: string; status: string; patch?: string }[];
};

export type ApiJob = {
  id: number;
  name: string;
  conclusion: string | null;
  html_url: string;
};

export class GitHubError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class GitHub {
  requests = 0;
  private readonly headers: Record<string, string>;
  private readonly onWait: (minutes: number) => void;

  constructor(token: string, onWait: (minutes: number) => void = () => {}) {
    this.onWait = onWait;
    this.headers = {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "afterred-check",
    };
  }

  /** fetch, retrying 5xx responses and dropped connections a few times, and waiting out the rate limit. */
  private async get(url: string): Promise<Response> {
    for (let attempt = 1; ; attempt++) {
      let res: Response | null = null;
      try {
        res = await fetch(url, { headers: this.headers });
        this.requests++;
      } catch (err) {
        if (attempt >= 4) throw err;
      }
      if (res) {
        if ((res.status === 403 || res.status === 429) && res.headers.get("x-ratelimit-remaining") === "0") {
          const reset = Number(res.headers.get("x-ratelimit-reset")) * 1000;
          const wait = Math.max(reset - Date.now(), 0) + 2000;
          this.onWait(Math.ceil(wait / 60000));
          await sleep(wait);
          attempt = 0;
          continue;
        }
        if (res.status < 500 || attempt >= 4) return res;
      }
      await sleep(1500 * attempt);
    }
  }

  /** The repo's default branch, like main. */
  async defaultBranch(repo: string): Promise<string> {
    return (await this.api<{ default_branch: string }>(`/repos/${repo}`)).default_branch;
  }

  async api<T>(path: string): Promise<T> {
    const res = await this.get(`https://api.github.com${path}`);
    if (!res.ok) throw new GitHubError(`${res.status} ${res.statusText} for ${path}`, res.status);
    return (await res.json()) as T;
  }

  /**
   * The newest runs, up to `limit`. Optionally only failed or passed ones, one branch, or runs created
   * from `since` to `until` (ISO dates, both included). GitHub returns at most 1,000 runs for a filtered search.
   */
  async runs(
    repo: string,
    opts: { limit: number; status?: "failure" | "success"; branch?: string; since?: string; until?: string },
  ): Promise<Run[]> {
    const runs: Run[] = [];
    for (let page = 1; runs.length < opts.limit; page++) {
      const q = new URLSearchParams({ per_page: String(Math.min(100, opts.limit)), page: String(page) });
      if (opts.status) q.set("status", opts.status);
      if (opts.branch) q.set("branch", opts.branch);
      if (opts.since && opts.until) q.set("created", `${opts.since}..${opts.until}`);
      else if (opts.since) q.set("created", `>=${opts.since}`);
      else if (opts.until) q.set("created", `<=${opts.until}`);
      const { workflow_runs } = await this.api<{ workflow_runs: Run[] }>(`/repos/${repo}/actions/runs?${q}`);
      runs.push(...workflow_runs);
      if (workflow_runs.length < Math.min(100, opts.limit)) break;
    }
    return runs.slice(0, opts.limit);
  }

  /**
   * The failed jobs of one attempt of a run, up to `limit`. Asks in pages of 30, because runs with
   * huge test matrices can time out when asked for 100 jobs at once.
   */
  async failedJobs(repo: string, run: Run, attempt: number, limit: number): Promise<ApiJob[]> {
    const base =
      attempt === run.run_attempt
        ? `/repos/${repo}/actions/runs/${run.id}/jobs?filter=latest&per_page=30`
        : `/repos/${repo}/actions/runs/${run.id}/attempts/${attempt}/jobs?per_page=30`;
    const failed: ApiJob[] = [];
    for (let page = 1; page <= 10 && failed.length < limit; page++) {
      const { jobs } = await this.api<{ jobs: ApiJob[] }>(`${base}&page=${page}`);
      failed.push(...jobs.filter((j) => j.conclusion === "failure"));
      if (jobs.length < 30) break;
    }
    return failed.slice(0, limit);
  }

  /** The jobs of a run's latest attempt, up to 300. With `names`, it stops once it has found them all. */
  async jobs(repo: string, runId: number, names?: string[]): Promise<ApiJob[]> {
    const all: ApiJob[] = [];
    for (let page = 1; page <= 10; page++) {
      const { jobs } = await this.api<{ jobs: ApiJob[] }>(`/repos/${repo}/actions/runs/${runId}/jobs?filter=latest&per_page=30&page=${page}`);
      all.push(...jobs);
      if (jobs.length < 30 || names?.every((n) => all.some((j) => j.name === n))) break;
    }
    return all;
  }

  /**
   * The pull request a run belongs to. GitHub only fills in `pull_requests` for branches in the same repo,
   * so for a fork it's looked up by the fork's owner and branch name instead. Null if there isn't one.
   */
  async pullRequest(repo: string, run: Run): Promise<PullRequest | null> {
    if (!run.event.startsWith("pull_request")) return null;
    const listed = run.pull_requests ?? [];
    const owner = run.head_repository?.owner.login;
    if (!owner) return listed[0] ?? null;
    // Bots like Renovate use one branch name for many pull requests, so take the newest opened before this run.
    const q = new URLSearchParams({ state: "all", head: `${owner}:${run.head_branch}`, sort: "created", direction: "desc", per_page: "30" });
    const prs = await this.api<PullRequest[]>(`/repos/${repo}/pulls?${q}`).catch(() => []);
    const before = prs.filter((p) => !p.created_at || p.created_at <= run.created_at);
    // The run's own list wins, unless GitHub shows that pull request was only opened later.
    const own = listed.find((l) => before.some((p) => p.number === l.number) || !prs.some((p) => p.number === l.number));
    return (own && before.find((p) => p.number === own.number)) ?? own ?? before[0] ?? null;
  }

  /** One run, by its id. */
  run(repo: string, id: number): Promise<Run> {
    return this.api<Run>(`/repos/${repo}/actions/runs/${id}`);
  }

  /**
   * Passed runs of the same workflow and event, newest first: up to 10 from before a time on one branch,
   * or on one commit. Someone else's fork can use the same branch name, so those are left out.
   */
  async passedRuns(repo: string, run: Run, filter: { event: string } & ({ before: string; branch: string } | { sha: string })): Promise<Run[]> {
    if (!run.workflow_id) return [];
    const q = new URLSearchParams({ status: "success", event: filter.event, per_page: "10" });
    if ("sha" in filter) q.set("head_sha", filter.sha);
    else {
      q.set("branch", filter.branch);
      q.set("created", `<${filter.before}`);
    }
    const { workflow_runs } = await this.api<{ workflow_runs: Run[] }>(`/repos/${repo}/actions/workflows/${run.workflow_id}/runs?${q}`);
    // Runs of another event, like a push to main, never come from a fork.
    const from = filter.event === run.event ? run.head_repository?.full_name : undefined;
    return workflow_runs.filter((r) => !from || !r.head_repository || r.head_repository.full_name === from);
  }

  /** What changed between two commits: the commits in between and the files they touched. */
  compare(repo: string, base: string, head: string): Promise<Comparison> {
    return this.api<Comparison>(`/repos/${repo}/compare/${base}...${head}?per_page=100`);
  }

  /** The commits a commit was made from. A pull request's test merge lists the branch it merges into first. */
  async parents(repo: string, sha: string): Promise<string[]> {
    const c = await this.api<{ parents: { sha: string }[] }>(`/repos/${repo}/git/commits/${sha}`);
    return c.parents.map((p) => p.sha);
  }

  /**
   * A job's log, or null if GitHub answered that it isn't there (logs are deleted after a while).
   * Any other problem throws, because a refused or failed download doesn't mean the log is gone.
   */
  async log(repo: string, jobId: number): Promise<string | null> {
    // fetch follows GitHub's redirect to the log file and drops the token on the way, as it should.
    const res = await this.get(`https://api.github.com/repos/${repo}/actions/jobs/${jobId}/logs`);
    if (res.status === 404 || res.status === 410) return null;
    if (!res.ok) throw new GitHubError(`${res.status} ${res.statusText} for the log of job ${jobId}`, res.status);
    return res.text();
  }
}
