import { test } from "node:test";
import assert from "node:assert/strict";
import { type Failure, group } from "./check.ts";
import { markdown, text } from "./render.ts";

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
  assert.match(out, /2 of 3 failed runs \(67%\) failed with an error that also happened on another commit\./);
  assert.ok(out.indexOf("KEEPS COMING BACK") < out.indexOf("SEEN ON ONE COMMIT ONLY"));
  assert.match(out, /seen before · 2 commits · 2 runs · last 2 days ago · first 10 days ago/);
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
