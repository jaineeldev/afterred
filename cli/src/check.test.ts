import { test } from "node:test";
import assert from "node:assert/strict";
import { type Failure, group, markSameCommitPasses } from "./check.ts";
import { GitHub, type Run } from "./github.ts";
import { facts, headline, markdown, text } from "./render.ts";

const NOW = Date.parse("2026-11-30T12:00:00Z");
let id = 0;

function failure(sha: string, day: number, lines: string[], extra: Partial<Failure> = {}): Failure {
  id++;
  return {
    runId: extra.runId ?? id,
    runUrl: `https://github.com/acme/shop/actions/runs/${id}`,
    workflow: "CI",
    branch: "main",
    headSha: sha,
    createdAt: new Date(Date.UTC(2026, 10, day, 9)).toISOString(),
    jobId: id,
    jobName: "test",
    url: `https://github.com/acme/shop/actions/runs/${id}/job/${id}`,
    passedOnRerun: false,
    extracted: { step: "npm test", lines, source: "pattern" },
    ...extra,
  };
}

const TIMEOUT = ["FAIL tests/checkout.test.ts", "Error: connect ECONNRESET 127.0.0.1:5432"];
const TIMEOUT_OTHER_PORT = ["FAIL tests/checkout.test.ts", "Error: connect ECONNRESET 127.0.0.1:6001"];
const TYPE_ERROR = ["src/cart.ts(12,5): error TS2322: Type 'string' is not assignable to type 'number'."];

test("the same error on different commits is one group that keeps coming back", () => {
  const r = group("acme/shop", null, [failure("a1", 20, TIMEOUT), failure("b2", 24, TIMEOUT_OTHER_PORT), failure("c3", 29, TYPE_ERROR)], 3);
  assert.equal(r.groups.length, 2);
  const [repeat, once] = r.groups;
  assert.equal(repeat.kind, "recurring");
  assert.equal(repeat.commits, 2);
  assert.equal(once.kind, "once");
  assert.equal(r.runsWithError, 3);
  assert.equal(r.runsSeenBefore, 2);
});

test("passing on re-run marks a group as possibly flaky, and isn't counted as a failed run", () => {
  const r = group("acme/shop", null, [failure("a1", 20, TIMEOUT), failure("b2", 24, TIMEOUT, { passedOnRerun: true })], 2);
  assert.equal(r.groups[0].kind, "flaky");
  assert.equal(r.groups[0].passedOnRerun, 1);
  assert.equal(r.runsWithError, 1);
});

test("ten matrix jobs failing the same way in one run count as one run", () => {
  const jobs = Array.from({ length: 10 }, () => failure("a1", 20, TIMEOUT, { runId: 999 }));
  const r = group("acme/shop", null, jobs, 1);
  assert.equal(r.runsWithError, 1);
  assert.equal(r.groups[0].kind, "once");
});

test("jobs with no error of their own and missing logs are counted but not matched", () => {
  const r = group("acme/shop", null, [
    failure("a1", 20, []),
    failure("b2", 21, [], { extracted: null }),
    failure("c3", 22, TYPE_ERROR),
  ], 3);
  assert.equal(r.silent.length, 1);
  assert.equal(r.missing, 1);
  assert.equal(r.groups.length, 1);
});

test("the text report leads with the answer and lists repeats first", () => {
  const r = group("acme/shop", "main", [failure("a1", 20, TIMEOUT), failure("b2", 28, TIMEOUT), failure("c3", 29, TYPE_ERROR)], 3);
  const out = text(r, undefined, 100, NOW);
  assert.match(out, /AfterRed check · acme\/shop \(branch main\)/);
  assert.match(out, /2 of 3 failed runs failed with an error that also happened on another commit\. That's too few runs to say much yet\./);
  assert.ok(out.indexOf("KEEPS COMING BACK") < out.indexOf("SEEN ON ONE COMMIT ONLY"));
  assert.match(out, /seen before · 2 commits · 2 runs · last 2 days ago · first 10 days ago/);
});

test("the headline shows a percentage only when there are enough runs to mean something", () => {
  const many = [...Array(8)].map((_, i) => failure(`s${i}`, 10 + i, TIMEOUT)).concat([failure("t1", 25, TYPE_ERROR), failure("t2", 26, ["Error: disk full"])]);
  assert.equal(headline(group("acme/shop", null, many, 10)), "8 of 10 failed runs (80%) failed with an error that also happened on another commit.");

  const none = group("acme/shop", null, [failure("a1", 20, TIMEOUT), failure("b2", 21, TYPE_ERROR), failure("c3", 22, ["Error: disk full"])], 3);
  assert.equal(headline(none), "None of the 3 failed runs had an error that also happened on another commit. That's too few runs to say much yet.");

  const one = group("acme/shop", null, [failure("a1", 20, TIMEOUT)], 1);
  assert.equal(headline(one), "The 1 failed run had an error that didn't happen on any other commit. That's too few runs to say much yet.");
});

test("the HTML report leaves out the big percentage when it would mislead", async () => {
  const { html } = await import("./html.ts");
  const none = html(group("acme/shop", null, [failure("a1", 20, TIMEOUT), failure("b2", 21, TYPE_ERROR)], 2), NOW);
  assert.ok(!none.includes('class="big"'), "no big 0%");
  assert.match(none, /None of the 2 failed runs had an error/);
});

test("no failures gets a short, friendly answer", () => {
  const out = text(group("acme/shop", null, [], 0), undefined, 100, NOW);
  assert.match(out, /No failed runs found\. Nice\./);
});

test("markdown is a table ready to paste into an issue", () => {
  const r = group("acme/shop", null, [failure("a1", 20, TIMEOUT), failure("b2", 28, TIMEOUT)], 2);
  const md = markdown(r, NOW);
  assert.match(md, /^## AfterRed check: acme\/shop/);
  assert.match(md, /\| 1 \| `FAIL tests\/checkout.test.ts` \| 2 \| – \| \[2 days ago\]/);
});

test("runner paths are shortened for reading", async () => {
  const { tidy } = await import("./render.ts");
  assert.equal(tidy('× "pnpm recursive run" failed in /home/runner/work/vite/vite/packages/vite'), '× "pnpm recursive run" failed in packages/vite');
  assert.equal(tidy("D:\\a\\astro\\astro\\packages\\vercel"), "packages\\vercel");
  assert.equal(tidy("/home/runner/setup-pnpm/node_modules/.bin/pnpm"), "~/setup-pnpm/node_modules/.bin/pnpm");
});

test("re-runs are found across the same days as the failed runs, not just the newest 100 runs", async () => {
  const { check } = await import("./check.ts");
  const run = (id: number, day: number, sha: string, conclusion: string, attempt = 1) => ({
    id, name: "CI", event: "push", head_branch: "main", head_sha: sha, run_attempt: attempt, conclusion,
    created_at: new Date(Date.UTC(2026, 10, day, 9)).toISOString(), html_url: `https://github.com/acme/shop/actions/runs/${id}`,
  });
  const failedRuns = [run(1, 29, "c3", "failure"), run(2, 20, "a1", "failure")];
  // Run 3 passed on its second attempt, 4 days ago: far older than the newest 100 runs on a busy repo.
  const passedRuns = [run(5, 29, "c3", "success"), run(3, 26, "b2", "success", 2), run(4, 25, "b2", "success")];
  const log = [
    "2026-11-29T10:00:00.1Z ##[group]Run npm test",
    "2026-11-29T10:00:01.1Z ##[endgroup]",
    "2026-11-29T10:00:02.1Z FAIL tests/checkout.test.ts",
    "2026-11-29T10:00:03.1Z Error: connect ECONNRESET 127.0.0.1:5432",
    "2026-11-29T10:00:04.1Z ##[error]Process completed with exit code 1.",
  ].join("\n");
  let final = "success";
  const asked: { status?: string; since?: string }[] = [];
  const gh = {
    runs: async (_repo: string, o: { status?: string; since?: string }) => {
      asked.push(o);
      return o.status === "failure" ? failedRuns : passedRuns;
    },
    failedJobs: async (_repo: string, r: { id: number }, attempt: number) => [
      { id: r.id * 10 + attempt, name: "test", conclusion: "failure", html_url: `https://github.com/acme/shop/actions/runs/${r.id}/job/1` },
    ],
    jobs: async () => [{ id: 1, name: "test", conclusion: final, html_url: "" }],
    log: async () => log,
  };
  const r = await check(gh as never, "acme/shop", { runs: 50, jobs: 3, branch: null, cache: false });
  const passedQuery = asked.find((o) => o.status === "success");
  assert.equal(passedQuery?.since, failedRuns[1].created_at);
  assert.equal(r.groups.length, 1);
  assert.equal(r.groups[0].kind, "flaky");
  assert.equal(r.groups[0].passedOnRerun, 1);
  assert.equal(r.runsWithError, 2);

  // The runs passed, but this job was allowed to fail or was skipped in them, so nothing shows it's flaky.
  for (final of ["failure", "skipped"]) {
    const [g] = (await check(gh as never, "acme/shop", { runs: 50, jobs: 3, branch: null, cache: false })).groups;
    assert.deepEqual([g.kind, g.passedOnRerun, g.passedSameCommit, g.commits], ["recurring", 0, 0, 2], final);
  }
});

test("only passed runs that needed more than one attempt count as re-runs", async () => {
  const { rerunsToRead, oldest } = await import("./check.ts");
  const run = (id: number, attempt: number, conclusion: string, at: string) =>
    ({ id, name: "CI", event: "push", head_branch: "main", head_sha: "x", run_attempt: attempt, conclusion, created_at: at, html_url: "" });
  const runs = [run(1, 1, "success", "2026-11-29"), run(2, 2, "success", "2026-11-28"), run(3, 3, "success", "2026-11-27"), run(4, 2, "cancelled", "2026-11-26")];
  assert.deepEqual(rerunsToRead(runs, 40).map((r) => r.id), [2, 3]);
  assert.deepEqual(rerunsToRead(runs, 1).map((r) => r.id), [2]);
  assert.equal(oldest(runs), "2026-11-26");
  assert.equal(oldest([]), null);
});

test("runs that passed on a re-run are counted on their own, not as failed runs", () => {
  const r = group("acme/shop", null, [failure("a1", 20, TIMEOUT), failure("b2", 24, TIMEOUT, { passedOnRerun: true })], 50, 2);
  const out = text(r, undefined, 100, NOW);
  assert.match(out, /Read 50 failed runs and 2 failed jobs, .*\. Also read 2 runs that passed on a re-run\./);
  assert.doesNotMatch(text(group("acme/shop", null, [failure("a1", 20, TIMEOUT)], 1), undefined, 100, NOW), /Also read/);
});

test("the HTML report shows log text as text and only links to GitHub", async () => {
  const { html, reportFile } = await import("./html.ts");
  const evil = ['<script>alert("x")</script> Error: <img src=x onerror=alert(1)>'];
  const r = group("acme/shop", null, [
    failure("a1", 20, evil),
    failure("b2", 24, evil, { url: "javascript:alert(1)" }),
    failure("c3", 29, TYPE_ERROR),
  ], 3);
  const page = html(r, NOW);
  assert.ok(!page.includes("<script>alert"), "log text must be escaped");
  assert.ok(!page.includes("<img src=x"), "log text must be escaped");
  assert.ok(page.includes("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;"));
  assert.ok(!page.includes('href="javascript:'), "only GitHub links are kept");
  assert.match(page, /2 of 3 failed runs failed with an error that also happened on another commit\./);
  assert.match(page, /Content-Security-Policy" content="default-src 'none'/);
  assert.equal(reportFile("vitejs/vite"), "afterred-vitejs-vite.html");
});

// A run for the same-commit tests. Only the fields the matching reads matter.
const run = (runId: number, sha: string, conclusion: string, extra: Partial<Run> = {}): Run => ({
  id: runId, name: "CI", event: "push", head_branch: "main", head_sha: sha, run_attempt: 1, conclusion,
  created_at: "2026-11-25T09:00:00Z", html_url: "", workflow_id: 7, ...extra,
});

test("a failure whose commit also passed in another run of the same workflow and event is possibly flaky", async () => {
  const red = failure("a1", 20, TIMEOUT, { runId: 501 });
  const prRed = failure("b2", 22, TIMEOUT, { runId: 502 });
  const otherWorkflow = failure("c3", 24, TYPE_ERROR, { runId: 503 });
  const rerun = failure("d4", 26, TIMEOUT, { runId: 504, passedOnRerun: true });
  const failures = [red, prRed, otherWorkflow, rerun];
  const passes = { jobs: async () => [{ id: 1, name: "test", conclusion: "success", html_url: "" }] } as unknown as GitHub;
  await markSameCommitPasses(
    passes,
    "acme/shop",
    failures,
    [run(501, "a1", "failure"), run(502, "b2", "failure", { event: "pull_request" }), run(503, "c3", "failure")],
    [
      run(601, "a1", "success"), // same workflow, event and commit: counts
      run(605, "b2", "success", { event: "pull_request" }), // main may have moved on, so it may not be the same code
      run(602, "b2", "success"), // a push of the pull request's commit isn't the same code as the pull request run
      run(603, "c3", "success", { workflow_id: 8, name: "Docs" }), // another workflow passing proves nothing
      run(504, "d4", "success", { run_attempt: 2 }), // its own re-run is already counted as passedOnRerun
    ],
  );
  assert.deepEqual(failures.map((f) => f.passedSameCommit ?? false), [true, false, false, false]);

  const r = group("acme/shop", null, failures, 3, 1);
  const timeout = r.groups.find((g) => g.lines === TIMEOUT || g.lines[0] === TIMEOUT[0])!;
  assert.equal(timeout.kind, "flaky");
  assert.equal(timeout.passedSameCommit, 1);
  assert.equal(timeout.passedOnRerun, 1);
  assert.ok(facts(timeout, NOW).includes("same commit passed 1×"));
  assert.match(markdown(r, NOW), /Passed with no code change/);

  const once = group("acme/shop", null, [failure("e5", 27, TYPE_ERROR, { passedSameCommit: true })], 1);
  assert.equal(once.groups[0].kind, "flaky", "one commit is enough when that commit also passed");
});

test("a same-commit pass only counts for the job that failed, and each passed run is opened once", async () => {
  const opened: number[] = [];
  const jobsIn: Record<number, [string, string][]> = {
    701: [["lint", "success"], ["test", "skipped"]],
    702: [["lint", "success"], ["test", "failure"]], // allowed to fail, so the run still passed
    703: [["lint", "success"], ["test", "success"]],
  };
  const gh = {
    jobs: async (_: string, id: number) => {
      opened.push(id);
      if (!jobsIn[id]) throw new Error("GitHub refused");
      return jobsIn[id].map(([name, conclusion], i) => ({ id: i, name, conclusion, html_url: "" }));
    },
  } as unknown as GitHub;
  const marked = async (passes: number[]) => {
    opened.length = 0;
    const both = [failure("a1", 20, TIMEOUT, { runId: 601 }), failure("a1", 20, TYPE_ERROR, { runId: 601, jobName: "lint" })];
    await markSameCommitPasses(gh, "acme/shop", both, [run(601, "a1", "failure")], passes.map((id) => run(id, "a1", "success")));
    return both.map((f) => !!f.passedSameCommit);
  };
  assert.deepEqual(await marked([701]), [false, true], "the test job was skipped there");
  assert.deepEqual(opened, [701], "two jobs, one request");
  assert.deepEqual(await marked([702]), [false, true], "the test job failed there too");
  assert.deepEqual(await marked([701, 702, 703]), [true, true], "it did pass in an older one");
  assert.deepEqual(await marked([999]), [false, false], "a run that can't be read proves nothing");
});

// A job's log, with the runner image note GitHub puts at the top.
const logOn = (version: string | null, body: string[]) =>
  [...(version ? ["##[group]Runner Image", "Image: ubuntu-24.04", `Version: ${version}`, "##[endgroup]"] : []), ...body].map((l) => `2026-11-29T10:00:00.1Z ${l}`).join("\n");

test("a re-run that passed on a different runner image isn't a sign of a flaky test", async () => {
  const { check } = await import("./check.ts");
  const failed = run(1, "a1", "failure");
  const rerun = run(3, "b2", "success", { run_attempt: 2 });
  const before = logOn("20261116.1.1", ["##[group]Run npm test", "##[endgroup]", "Error: connect ECONNRESET", "##[error]Process completed with exit code 1."]);
  const read = async (passedLog: string | null, failedLog = before) => {
    const gh = {
      runs: async (_: string, o: { status?: string }) => (o.status === "failure" ? [failed] : [rerun]),
      failedJobs: async (_: string, r: Run) => [{ id: r.id * 10, name: "test", conclusion: "failure", html_url: "" }],
      jobs: async () => [{ id: 99, name: "test", conclusion: "success", html_url: "" }],
      log: async (_: string, id: number) => (id === 99 ? passedLog : failedLog),
    } as unknown as GitHub;
    const r = await check(gh, "acme/shop", { runs: 50, jobs: 3, branch: null, cache: false });
    return { r, g: r.groups[0] };
  };

  const same = await read(logOn("20261116.1.1", ["ok"]));
  assert.deepEqual(same.g.lines, ["Error: connect ECONNRESET"]);
  assert.deepEqual([same.g.kind, same.g.passedOnRerun, same.g.passedOtherImage], ["flaky", 1, 0]);

  const other = await read(logOn("20261122.9.1", ["ok"]));
  assert.deepEqual([other.g.kind, other.g.passedOnRerun, other.g.passedOtherImage], ["recurring", 0, 1]);
  assert.ok(facts(other.g, NOW).includes("passed 1× on a different runner image"), "it's still shown, just not as flaky");
  assert.equal(other.r.runsWithError, 1, "the re-run still isn't a failed run");

  // Self-hosted runners don't name their image, and a log can be gone. Nothing says the machine changed.
  assert.equal((await read(logOn(null, ["ok"]))).g.kind, "flaky");
  assert.equal((await read(null)).g.kind, "flaky");
  assert.equal((await read(logOn("20261122.9.1", ["ok"]), logOn(null, ["##[group]Run npm test", "##[endgroup]", "Error: connect ECONNRESET", "##[error]Process completed with exit code 1."]))).g.kind, "flaky");
});

test("a pass on the same commit counts if any of them was on the same runner image", async () => {
  const images: Record<number, string> = { 801: "20261122.9.1", 802: "20261116.1.1" };
  const gh = {
    jobs: async (_: string, id: number) => [{ id, name: "test", conclusion: "success", html_url: "" }],
    log: async (_: string, id: number) => logOn(images[id], ["ok"]),
  } as unknown as GitHub;
  const marked = async (passes: number[]) => {
    const f = failure("a1", 20, TIMEOUT, { runId: 601, image: { image: "ubuntu-24.04", version: "20261116.1.1" } });
    await markSameCommitPasses(gh, "acme/shop", [f], [run(601, "a1", "failure")], passes.map((id) => run(id, "a1", "success")));
    const [g] = group("acme/shop", null, [f], 1).groups;
    return [g.kind, g.passedSameCommit, g.passedOtherImage];
  };
  assert.deepEqual(await marked([801]), ["once", 0, 1]);
  assert.deepEqual(await marked([801, 802]), ["flaky", 1, 0]);
});

test("seen before and possibly flaky are shown as two signs, not one", async () => {
  const { html } = await import("./html.ts");
  const show = (fs: Failure[]) => {
    const r = group("acme/shop", null, fs, fs.length);
    const page = html(r, NOW);
    return { text: text(r, undefined, 100, NOW), seen: page.includes('class="badge seen"'), flaky: page.includes('class="badge flaky"') };
  };
  const both = show([failure("a1", 20, TIMEOUT), failure("b2", 24, TIMEOUT, { passedOnRerun: true })]);
  assert.match(both.text, /seen before \+ possibly flaky · 2 commits/);
  assert.ok(both.seen && both.flaky);

  // Something broken fails the same way on every commit, so that alone never says flaky.
  const broken = show([failure("a1", 20, TIMEOUT), failure("b2", 24, TIMEOUT), failure("c3", 26, TIMEOUT)]);
  assert.match(broken.text, /seen before · 3 commits/);
  assert.ok(broken.seen && !broken.flaky);

  const oneCommit = show([failure("a1", 20, TIMEOUT, { passedOnRerun: true })]);
  assert.match(oneCommit.text, / possibly flaky · 1 commit/);
  assert.ok(!oneCommit.seen && oneCommit.flaky);
});

test("looking for named jobs stops once they're all found", async () => {
  const pages: string[] = [];
  const gh = new GitHub("t");
  (gh as unknown as { api: unknown }).api = async (path: string) => {
    pages.push(path);
    return { jobs: Array.from({ length: 30 }, (_, i) => ({ id: i, name: `job ${pages.length}-${i}`, conclusion: "success", html_url: "" })) };
  };
  await gh.jobs("acme/shop", 1, ["job 1-3", "job 2-4"]);
  assert.equal(pages.length, 2);
});

test("the HTML report gives test failures a plain title and sorts repeats by whether they're still failing", async () => {
  const { html, titleOf, signals, perDay, runSplit } = await import("./html.ts");
  const HMR = ["FAIL serve-bundled playground/hmr/__tests__/hmr.spec.ts > acceptExports > accepts itself", "Error: Timeout waiting for browser logs"];
  const win = { jobName: "Build&Test: node-26, windows-latest" };
  const r = group("acme/shop", null, [
    failure("a1", 25, HMR, win),
    failure("b2", 26, HMR, { ...win, jobName: "Build&Test: node-24, windows-latest" }),
    failure("b2", 26, HMR, { ...win, passedOnRerun: true }),
    failure("c3", 20, TYPE_ERROR),
    failure("d4", 21, TYPE_ERROR),
    failure("e5", 29, ["Error: disk full"]),
  ], 5);
  const [hmr, types] = r.groups;

  const t = titleOf(hmr);
  assert.equal(t.file, "playground/hmr/__tests__/hmr.spec.ts");
  assert.equal(t.name, "accepts itself");
  assert.deepEqual(t.lines, ["Error: Timeout waiting for browser logs"]);
  // A test line with nothing under it gets a note, not the title repeated as the error.
  const bare = group("acme/shop", null, [failure("x1", 25, [HMR[0]]), failure("x2", 26, [HMR[0]])], 2);
  assert.deepEqual(titleOf(bare.groups[0]).lines, []);
  assert.match(html(bare, NOW), /The log has no error line under this test\./);
  // Not a test: titled by the step, with every line shown.
  assert.deepEqual(titleOf(types), { file: null, name: "Step: npm test", lines: TYPE_ERROR });

  assert.deepEqual(signals(hmr), ["all on windows-latest", "2 jobs"]);
  assert.deepEqual(signals(types), ["test"], "one job: its name already says enough");

  const days = perDay(hmr, Date.parse(r.from!), Date.parse(r.to!));
  assert.equal(days.length, 10);
  assert.equal(days[5].n, 1);
  assert.equal(days[6].n, 2, "a failed run and a re-run on the 26th");
  assert.equal(days[6].noChange, true);

  // hmr's runs are possibly flaky, the type error's keep coming back, the disk one happened once.
  assert.deepEqual(runSplit(r), { flaky: 2, recurring: 2, once: 1 });

  const page = html(r, Date.parse("2026-11-26T20:00:00Z"));
  assert.ok(page.indexOf("Still failing") < page.indexOf("Quiet"), "still failing comes first");
  assert.match(page, /<code>playground\/hmr\/__tests__\/hmr\.spec\.ts<\/code> › accepts itself/);
  assert.match(page, /href="https:\/\/github\.com\/acme\/shop\/commit\/a1"/);
  assert.match(page, new RegExp(`fp <code>${hmr.fp}</code>`));
  assert.match(page, /failed, passed on re-run/);

  const later = html(r, Date.parse("2026-12-20T00:00:00Z"));
  assert.ok(!later.includes("Still failing"));
  assert.match(later, /None of these failed in the last 24 hours\./);
});

test("the HTML report links repeats of the same test that failed with different errors", async () => {
  const { html, sameTest } = await import("./html.ts");
  const TEST = "FAIL playground/hmr/__tests__/hmr.spec.ts > accepts itself";
  const r = group("acme/shop", null, [
    failure("a1", 25, [TEST, "Error: Timeout waiting for browser logs"]),
    failure("b2", 26, [TEST, "Error: Timeout waiting for browser logs"]),
    failure("c3", 27, [TEST, 'Error: transport was disconnected, cannot call "fetchModule"']),
    failure("d4", 28, [TEST, 'Error: transport was disconnected, cannot call "fetchModule"']),
  ], 4);
  const [a, b] = r.groups;
  assert.deepEqual(sameTest(r.groups, a), [b]);
  const page = html(r, NOW);
  assert.match(page, new RegExp(`id="fp-${b.fp}"`));
  assert.match(page, new RegExp(`same test, other error: <a href="#fp-${b.fp}">fp <code>${b.fp}</code></a>`));
});

test("Playwright tests group across browsers, and summary tables don't count as repeats", async () => {
  const { titleOf, html } = await import("./html.ts");
  const pw = (project: string) => [
    `1) [${project}] › playwright/e2e/crypto/invisible-crypto.spec.ts:21:5 › Invisible cryptography › Messages fail to decrypt`,
    `2) [${project}] › playwright/e2e/read-receipts/read-receipts.spec.ts:40:9 › Read receipts › Considers room read`,
  ];
  const r = group("acme/shop", null, [failure("a1", 25, pw("Pinecone")), failure("b2", 26, pw("Dendrite")), failure("c3", 27, pw("Firefox").slice(0, 1))], 3);
  // One group per test, whatever the project or its place in the list.
  assert.deepEqual(r.groups.map((g) => g.commits), [3, 2]);
  assert.equal(r.jobsRead, 3, "still three jobs");
  assert.equal(r.runsSeenBefore, 3);
  const t = titleOf(r.groups[0]);
  assert.equal(t.file, "playwright/e2e/crypto/invisible-crypto.spec.ts");
  assert.equal(t.name, "Messages fail to decrypt");

  const table = { extracted: { step: "{", lines: ["| typescript | success |", "| licenses | success |", "| image | success |"], source: "tail" as const } };
  const gate = { extracted: { step: "gate", lines: ["check-lint: failure"], source: "tail" as const } };
  const s = group("acme/shop", null, [failure("a1", 25, [], table), failure("b2", 26, [], table), failure("c3", 27, [], gate), failure("d4", 28, [], gate)], 4);
  assert.equal(s.groups.length, 0);
  assert.equal(s.silent.length, 4, "counted as jobs with no error of their own");

  // Real last lines still match, with a note that they aren't an error line.
  const late = { extracted: { step: "wait", lines: ["Preview tarball for abc was not published within 30m"], source: "tail" as const } };
  const l = group("acme/shop", null, [failure("a1", 25, [], late), failure("b2", 26, [], late)], 2);
  assert.equal(l.groups.length, 1);
  assert.match(html(l, NOW), /No line here looks like an error\./);
});

test("escaped JSON errors are shown as real lines, and long ones are shortened", async () => {
  const { readable } = await import("./html.ts");
  assert.equal(readable(['error: failed {"stack":"Error: boom\\n    at run (a.ts:1:1)\\n    at main (b.ts:2:2)"}']),
    'error: failed {"stack":"Error: boom\n    at run (a.ts:1:1)\n    at main (b.ts:2:2)"}');
  const long = readable(["x".repeat(500)]);
  assert.equal(long.length, 240);
  assert.ok(long.endsWith("…"));
  const many = readable([Array.from({ length: 15 }, (_, i) => `line ${i}`).join("\\n")]).split("\n");
  assert.equal(many.length, 11);
  assert.equal(many[10], "… 5 more lines in the job log");
  assert.equal(readable(["Error: plain"]), "Error: plain", "normal lines are left alone");
});

test("knock-on failures (a missing artifact) aren't matched, and are counted on their own", async () => {
  const missing = (name: string) => ({ extracted: { step: "actions/download-artifact@v4", lines: [`Unable to download artifact(s): Artifact not found for name: ${name}`], source: "annotation" as const } });
  const empty = { extracted: { step: "actions/upload-artifact@v4", lines: ["No files were found with the provided path: playwright-report. No artifacts will be uploaded."], source: "annotation" as const } };
  const r = group("acme/shop", null, [
    failure("a1", 25, [], { ...missing("html-report"), passedOnRerun: true }),
    failure("b2", 26, [], missing("html-report")),
    failure("c3", 27, [], empty),
    failure("d4", 28, [], empty),
    failure("e5", 28, TYPE_ERROR),
  ], 5);
  assert.equal(r.groups.length, 1, "only the real error is matched");
  assert.equal(r.knockOn.length, 4);
  assert.equal(r.silent.length, 0);
  assert.match(text(r, undefined, 100, NOW), /4 jobs failed only because a file another job should have made wasn't there/);
});

test("the headline says why it counts fewer runs than were read", async () => {
  const { otherRuns } = await import("./render.ts");
  const { html } = await import("./html.ts");
  const missing = { extracted: { step: "download", lines: ["Unable to download artifact(s): Artifact not found for name: report"], source: "annotation" as const } };
  const r = group("acme/shop", null, [failure("a1", 25, TYPE_ERROR), failure("b2", 26, TYPE_ERROR), failure("c3", 27, [], missing), failure("d4", 28, [], missing)], 4);
  assert.equal(r.runsWithError, 2);
  assert.equal(otherRuns(r), "The other 2 failed runs had no error of their own to match: only knock-on failures.");
  assert.match(text(r, undefined, 100, NOW), /The other 2 failed runs/);
  assert.match(html(r, NOW), /class="claim-note">The other 2 failed runs/);
  assert.equal(otherRuns(group("acme/shop", null, [failure("a1", 25, TYPE_ERROR)], 1)), "", "nothing to say when every run counted");
});

test("a repeat that only failed on one branch says so, when the repo failed on several", async () => {
  const { signals } = await import("./html.ts");
  const r = group("acme/shop", null, [
    failure("p1", 24, TIMEOUT, { branch: "feat/cart" }),
    failure("p2", 25, TIMEOUT, { branch: "feat/cart" }),
    failure("m1", 25, TYPE_ERROR),
    failure("m2", 26, TYPE_ERROR, { branch: "feat/other" }),
  ], 4);
  const [timeout, types] = [r.groups.find((g) => g.lines === TIMEOUT || g.lines[0] === TIMEOUT[0])!, r.groups.find((g) => g.lines[0] === TYPE_ERROR[0])!];
  assert.equal(signals(timeout, r)[0], "all on branch feat/cart");
  assert.ok(!signals(types, r).some((s) => s.startsWith("all on branch")), "two branches");
  const one = group("acme/shop", null, [failure("a1", 24, TIMEOUT), failure("b2", 25, TIMEOUT)], 2);
  assert.ok(!signals(one.groups[0], one).some((s) => s.startsWith("all on branch")), "every failure was on main, so nothing to say");
});

test("a log is only called gone when GitHub says it isn't there", async () => {
  const { GitHub } = await import("./github.ts");
  const real = globalThis.fetch;
  const answer = (status: number, body = "") => { globalThis.fetch = async () => new Response(body, { status }); };
  try {
    const gh = new GitHub("test");
    for (const status of [404, 410]) {
      answer(status);
      assert.equal(await gh.log("acme/shop", 1), null, `${status} means it's gone`);
    }
    for (const status of [401, 403, 429]) {
      answer(status);
      await assert.rejects(gh.log("acme/shop", 1), { status }, `${status} says nothing about the log`);
    }
    answer(200, "hello");
    assert.equal(await gh.log("acme/shop", 1), "hello");
  } finally {
    globalThis.fetch = real;
  }
});

test("a log that couldn't be read is counted apart from one that's gone, and doesn't lose the run's other jobs", async () => {
  const { check, readLog } = await import("./check.ts");
  const run = { id: 1, name: "CI", event: "push", head_branch: "main", head_sha: "a1", run_attempt: 1, conclusion: "failure", created_at: "2026-11-29T09:00:00Z", html_url: "" };
  const gh = {
    runs: async (_: string, o: { status?: string }) => (o.status === "failure" ? [run] : []),
    failedJobs: async () => [1, 2, 3].map((id) => ({ id, name: `job ${id}`, conclusion: "failure", html_url: "" })),
    log: async (_: string, id: number) => {
      if (id === 1) throw new Error("503");
      return id === 2 ? null : `2026-11-29T10:00:00.1Z ##[group]Run tsc\n2026-11-29T10:00:01.1Z ##[endgroup]\n2026-11-29T10:00:02.1Z ${TYPE_ERROR[0]}\n2026-11-29T10:00:03.1Z ##[error]Process completed with exit code 1.`;
    },
  };
  const r = await check(gh as never, "acme/shop", { runs: 50, jobs: 3, branch: null, cache: false });
  assert.deepEqual([r.missing, r.unread, r.noLog.length, r.runsWithError], [1, 1, 2, 1]);
  const out = text(r, undefined, 100, NOW);
  assert.match(out, /1 log GitHub no longer has; 1 log that couldn't be read \(GitHub didn't send it, or it was too big\)\./);
  assert.deepEqual(await readLog(gh as never, "acme/shop", 3, 10), { extracted: null, unread: true }, "too big to read isn't gone either");
});

test("the headline only names reasons that apply, and unread logs aren't called gone", async () => {
  const { otherRuns } = await import("./render.ts");
  const { html } = await import("./html.ts");
  const r = group("acme/shop", null, [
    failure("a1", 25, TYPE_ERROR),
    failure("b2", 26, [], { extracted: null, unread: true }),
    failure("c3", 27, [], { extracted: null }),
    failure("d4", 28, [], { extracted: null, passedOnRerun: true }),
  ], 4);
  assert.equal(otherRuns(r), "The other 3 failed runs had no error of their own to match: only logs GitHub no longer has, logs that couldn't be read or runs with no failed job to read.");
  const unread = group("acme/shop", null, [failure("a1", 25, TYPE_ERROR), failure("b2", 26, [], { extracted: null, unread: true })], 2);
  for (const out of [text(unread, undefined, 100, NOW), markdown(unread, NOW), html(unread, NOW)]) {
    assert.match(out, /couldn(&#39;|')t be read/);
    assert.doesNotMatch(out, /no longer has/);
  }
});

test("failed runs with nothing readable aren't reported as no failed runs", async () => {
  const { html } = await import("./html.ts");
  const none = group("acme/shop", null, [], 0);
  const refused = group("acme/shop", null, [], 5);
  for (const show of [(r: typeof none) => text(r, undefined, 100, NOW), (r: typeof none) => markdown(r, NOW), (r: typeof none) => html(r, NOW)]) {
    assert.match(show(none), /No failed runs found/);
    assert.match(show(refused), /Found 5 failed runs, but no failed jobs could be read/);
    assert.doesNotMatch(show(refused), /No failed runs found|deleted/);
  }
});

test("jobs whose test runner crashed are counted apart, with the reason", async () => {
  const { html } = await import("./html.ts");
  const { findingsFor, verdict } = await import("./explain.ts");
  const crashed = { extracted: { step: "pnpm run test", lines: ["TypeError: Map.groupBy is not a function"], source: "pattern" as const, crashed: true } };
  const last = failure("c3", 26, [], crashed);
  const r = group("acme/shop", null, [failure("a1", 20, [], crashed), failure("b2", 24, [], { ...crashed, passedOnRerun: true }), last, failure("d4", 27, TIMEOUT)], 3, 1);
  assert.deepEqual([r.groups.length, r.crashed.length, r.silent.length, r.runsWithError], [1, 3, 0, 1]);
  for (const out of [text(r, undefined, 100, NOW), html(r, NOW)]) {
    assert.match(out, /3 jobs whose test runner crashed before it printed which test failed/);
    assert.match(out, /only test runners that crashed before saying which test failed/);
  }
  const found = findingsFor([last], r.groups, { sha: "c3", createdAt: last.createdAt });
  assert.equal(found[0].unreadable, "crashed");
  assert.match(verdict(found, null, null).reason, /crashed before it printed which test failed/);
});
