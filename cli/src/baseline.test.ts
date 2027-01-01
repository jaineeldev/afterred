import { test } from "node:test";
import assert from "node:assert/strict";
import { passedOnSameCommit, pickBaseline, pickFromTarget } from "./baseline.ts";
import { type Failure, markSameCommitPasses } from "./check.ts";
import { type Explained, baselineNote, noBaseline, sameCodeNote } from "./explain.ts";
import { GitHub, type PullRequest, type Run } from "./github.ts";

const at = (d: number) => `2026-12-${String(d).padStart(2, "0")}T10:00:00Z`;
const run = (id: number, day: number, extra: Partial<Run> = {}): Run => ({
  id, name: "CI", event: "pull_request", head_branch: "renovate/all", head_sha: `s${id}`, run_attempt: 1, conclusion: "success",
  created_at: at(day), html_url: `https://github.com/acme/shop/actions/runs/${id}`, workflow_id: 7, run_number: id, ...extra,
});
const failed = run(100, 30, { conclusion: "failure" });

/** A pretend GitHub: passed runs, newest first, and how the "test" job ended in each. */
function gh(passed: Run[], outcome: Record<number, string | null>) {
  const opened: number[] = [];
  return {
    opened,
    passedRuns: async () => passed,
    jobs: async (_: string, id: number) => {
      opened.push(id);
      if (outcome[id] === null) throw new Error("502");
      return [{ id, name: "test", conclusion: outcome[id] ?? "success", html_url: "" }, { id: 1, name: "lint", conclusion: "success", html_url: "" }];
    },
  } as unknown as GitHub & { opened: number[] };
}
const pr = (day: number): PullRequest => ({ number: 9, base: { ref: "main" }, created_at: at(day) });

test("the nearest passed run is picked when the failed job passed in it, opening only that one", async () => {
  const g = gh([run(99, 29), run(98, 28)], {});
  const b = await pickBaseline(g, "acme/shop", failed, ["test"], null);
  assert.deepEqual([b?.run.id, b?.jobPassed, b?.skipped], [99, true, 0]);
  assert.deepEqual(g.opened, [99]);
});

test("passed runs where the failed job was skipped or missing are left out, and counted", async () => {
  const b = await pickBaseline(gh([run(99, 29), run(98, 28), run(97, 27)], { 99: "skipped", 98: "failure" }), "acme/shop", failed, ["test"], null);
  assert.deepEqual([b?.run.id, b?.jobPassed, b?.skipped], [97, true, 2]);
});

test("if the failed job passed in none of them, the nearest is used and marked", async () => {
  const b = await pickBaseline(gh([run(99, 29), run(98, 28)], {}), "acme/shop", failed, ["renamed job"], null);
  assert.deepEqual([b?.run.id, b?.jobPassed, b?.skipped], [99, false, 0]);
});

test("unreadable jobs don't count as a pass or as a skip", async () => {
  const b = await pickBaseline(gh([run(99, 29)], { 99: null }), "acme/shop", failed, ["test"], null);
  assert.deepEqual([b?.run.id, b?.jobs, b?.jobPassed], [99, null, null]);
});

test("an older pull request that used the same branch name is never compared with", async () => {
  // Astro's Renovate branch: the pull request opened on 28 Dec, the passed runs were from older ones.
  const old = [run(51, 14), run(50, 11)];
  assert.equal(await pickBaseline(gh(old, {}), "acme/shop", failed, ["test"], pr(28)), null);
  assert.equal((await pickBaseline(gh([run(99, 29), ...old], {}), "acme/shop", failed, ["test"], pr(28)))?.run.id, 99);
  assert.equal((await pickBaseline(gh(old, {}), "acme/shop", failed, ["test"], null))?.run.id, 51, "unknown pull request: the old rule");
});

test("a pass on the same commit only counts if the failed job passed there", async () => {
  assert.equal((await passedOnSameCommit(gh([run(99, 29)], {}), "acme/shop", failed, ["test"]))?.id, 99);
  assert.equal(await passedOnSameCommit(gh([run(99, 29)], { 99: "skipped" }), "acme/shop", failed, ["test"]), null);
  assert.equal(await passedOnSameCommit(gh([run(99, 29)], { 99: null }), "acme/shop", failed, ["test"]), null);
  assert.equal(await passedOnSameCommit(gh([run(99, 29)], {}), "acme/shop", failed, []), null);
});

test("a pass on the same commit says nothing for runs started by another run, an issue or a comment", async () => {
  for (const event of ["workflow_run", "issues", "issue_comment"]) {
    const r = { ...failed, event };
    assert.equal(await passedOnSameCommit(gh([run(99, 29, { event })], {}), "acme/shop", r, ["test"]), null, event);
    const f = { runId: 100, headSha: "same" } as Failure;
    markSameCommitPasses([f], [{ ...r, head_sha: "same" }], [run(99, 29, { event, head_sha: "same" })]);
    assert.equal(f.passedSameCommit, undefined, event);
  }
});

/** The real client, with GitHub's answer faked and the requests kept. */
async function client<T>(answer: unknown, use: (g: GitHub) => Promise<T>): Promise<{ got: T; url: URL }> {
  const real = globalThis.fetch;
  let url = "";
  globalThis.fetch = (async (u: string | URL) => ((url = String(u)), new Response(JSON.stringify(answer)))) as typeof fetch;
  try {
    return { got: await use(new GitHub("t")), url: new URL(url) };
  } finally {
    globalThis.fetch = real;
  }
}
const from = (name: string) => ({ full_name: `${name}/shop`, owner: { login: name } });

test("someone else's fork with the same branch name is left out of the passed runs", async () => {
  const mine = { ...failed, head_branch: "patch-1", head_repository: from("me") };
  const runs = [run(99, 29, { head_repository: from("them") }), run(98, 28, { head_repository: from("me") })];
  const { got, url } = await client({ workflow_runs: runs }, (g) => g.passedRuns("acme/shop", mine, { before: mine.created_at, branch: "patch-1", event: mine.event }));
  assert.deepEqual(got.map((r) => r.id), [98]);
  assert.equal(url.searchParams.get("event"), "pull_request");
  assert.equal(url.searchParams.get("created"), `<${at(30)}`);
});

test("main's last pass comes from pushes or schedules, never from a fork with a branch called main", async () => {
  const asked: string[] = [];
  const g = gh([], {}) as unknown as Record<string, any>;
  g.passedRuns = async (_: string, __: Run, f: { event: string; branch: string }) => (asked.push(`${f.event} ${f.branch}`), f.event === "schedule" ? [run(90, 20, { event: "schedule" })] : []);
  assert.equal((await pickFromTarget(g as unknown as GitHub, "acme/shop", failed, ["test"], "main"))?.run.id, 90);
  assert.deepEqual(asked, ["push main", "schedule main"]);
  assert.equal(await pickFromTarget(g as unknown as GitHub, "acme/shop", failed, ["only on pull requests"], "main"), null);

  // The repo's own pushes are kept, even though the failed run came from a fork.
  const fork = { ...failed, head_repository: from("them") };
  const { got } = await client({ workflow_runs: [run(91, 21, { event: "push", head_repository: from("acme") })] }, (c) => c.passedRuns("acme/shop", fork, { before: fork.created_at, branch: "main", event: "push" }));
  assert.deepEqual(got.map((r) => r.id), [91]);
});

test("the pull request is the newest one on that branch opened before the run", async () => {
  const prs = [{ number: 12, base: { ref: "main" }, created_at: at(31) }, { number: 11, base: { ref: "main" }, created_at: at(28) }, { number: 10, base: { ref: "main" }, created_at: at(10) }];
  const { got } = await client(prs, (g) => g.pullRequest("acme/shop", { ...failed, head_repository: from("acme") }));
  assert.equal(got?.number, 11);
});

test("the page says why there's nothing to compare with, and when a pick needed care", () => {
  const e = (o: object) => ({ run: { workflow: "CI", branch: "renovate/all", event: "pull_request" }, baseline: null, target: null, ...o }) as unknown as Explained;
  assert.match(noBaseline(e({ pullRequest: 11 })), /for pull request #11, or on the branch it merges into, had the failed job passing\. There's nothing reliable/);
  assert.match(noBaseline(e({ pullRequest: null })), /on renovate\/all \(pull_request\)/);
  assert.equal(baselineNote(e({ baseline: { jobPassed: true, skipped: 0 } })), null);
  assert.match(baselineNote(e({ baseline: { jobPassed: true, skipped: 1 } }))!, /^1 later passed run was left out/);
  assert.match(baselineNote(e({ baseline: { jobPassed: false, skipped: 0 } }))!, /weak clues/);
  assert.match(sameCodeNote(e({ run: { event: "workflow_run" } })), /doesn't say much/);
});
