import { test } from "node:test";
import assert from "node:assert/strict";
import { type Failure, group } from "./check.ts";
import { headline, markdown, text } from "./render.ts";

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
  const asked: { status?: string; since?: string }[] = [];
  const gh = {
    runs: async (_repo: string, o: { status?: string; since?: string }) => {
      asked.push(o);
      return o.status === "failure" ? failedRuns : passedRuns;
    },
    failedJobs: async (_repo: string, r: { id: number }, attempt: number) => [
      { id: r.id * 10 + attempt, name: "test", conclusion: "failure", html_url: `https://github.com/acme/shop/actions/runs/${r.id}/job/1` },
    ],
    log: async () => log,
  };
  const r = await check(gh as never, "acme/shop", { runs: 50, jobs: 3, branch: null, cache: false });
  const passedQuery = asked.find((o) => o.status === "success");
  assert.equal(passedQuery?.since, failedRuns[1].created_at);
  assert.equal(r.groups.length, 1);
  assert.equal(r.groups[0].kind, "flaky");
  assert.equal(r.groups[0].passedOnRerun, 1);
  assert.equal(r.runsWithError, 2);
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
