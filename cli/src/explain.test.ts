import { test } from "node:test";
import assert from "node:assert/strict";
import type { Failure } from "./check.ts";
import { type Explained, type Finding, changeCount, depChanges, fromBaseNote, pullRequestChanges, runnerText, explain, explainText, factorLines, findingsFor, parseRunLink, summariseChanges, testedTarget, verdict } from "./explain.ts";
import { runnerImage } from "./runner.ts";
import { GitHub, type Run } from "./github.ts";
import { group, runsAround } from "./check.ts";
import { NO_COLOURS } from "./render.ts";
import { explainFile, explainHtml } from "./explain-html.ts";

const NOW = Date.parse("2026-11-30T12:00:00Z");
const at = (day: number) => new Date(Date.UTC(2026, 10, day, 9)).toISOString();

const PKG_PATCH = `@@ -10,7 +10,7 @@
   "dependencies": {
-    "@prisma/client": "6.1.0",
+    "@prisma/client": "6.2.0",
     "react": "^19.0.0",
+    "zod": "^3.24.0",
-    "left-pad": "1.3.0"
   },
-  "version": "1.0.0",
+  "version": "1.0.1",
-  "description": "shop"
+  "description": "the shop"`;

test("dependency changes are read from package.json and requirements diffs", () => {
  assert.deepEqual(depChanges("package.json", PKG_PATCH), [
    { name: "@prisma/client", from: "6.1.0", to: "6.2.0", file: "package.json" },
    { name: "left-pad", from: "1.3.0", to: null, file: "package.json" },
    { name: "zod", from: null, to: "^3.24.0", file: "package.json" },
  ], "the package's own version and non-version fields are left out");
  assert.deepEqual(depChanges("api/requirements-dev.txt", "-requests==2.31.0\n+requests==2.32.0\n pytest==8.0"), [
    { name: "requests", from: "2.31.0", to: "2.32.0", file: "api/requirements-dev.txt" },
  ]);
  assert.deepEqual(depChanges("README.md", "-a\n+b"), [], "other files are ignored");
  assert.deepEqual(depChanges("package.json", undefined), [], "GitHub leaves out the diff for big files");
});

test("a comparison is boiled down to commits, dependency, lockfile and workflow changes", () => {
  const c = summariseChanges({
    total_commits: 2,
    commits: [
      { sha: "1111111aaaa", commit: { message: "Bump prisma\n\nlong body", author: { name: "Al" } }, author: { login: "al" } },
      { sha: "2222222bbbb", commit: { message: "Fix cart", author: { name: "Bo" } }, author: null },
    ],
    files: [
      { filename: "package.json", status: "modified", patch: PKG_PATCH },
      { filename: "pnpm-lock.yaml", status: "modified" },
      { filename: ".github/workflows/ci.yml", status: "modified", patch: "" },
      { filename: "src/cart.ts", status: "modified", patch: "" },
    ],
  });
  assert.equal(c.files, 4);
  assert.deepEqual(c.commits, [
    { sha: "2222222", message: "Fix cart", author: "Bo" },
    { sha: "1111111", message: "Bump prisma", author: "al" },
  ], "newest first, first line only");
  assert.deepEqual(c.lockfiles, ["pnpm-lock.yaml"]);
  assert.deepEqual(c.workflows, [".github/workflows/ci.yml"]);
  assert.equal(c.deps[0].name, "@prisma/client");
});

test("run links are understood, including links to a job or an attempt", () => {
  assert.deepEqual(parseRunLink("https://github.com/vitejs/vite/actions/runs/123"), { repo: "vitejs/vite", run: 123 });
  assert.deepEqual(parseRunLink("https://github.com/vitejs/vite/actions/runs/123/job/456"), { repo: "vitejs/vite", run: 123 });
  assert.deepEqual(parseRunLink("https://github.com/vitejs/vite/actions/runs/123/attempts/2"), { repo: "vitejs/vite", run: 123 });
  assert.equal(parseRunLink("vitejs/vite"), null);
  assert.equal(parseRunLink("https://example.com/vitejs/vite/actions/runs/123"), null);
});

let id = 0;
function failure(sha: string, day: number, lines: string[], extra: Partial<Failure> = {}): Failure {
  id++;
  return {
    runId: id, runUrl: `https://github.com/acme/shop/actions/runs/${id}`, workflow: "CI", branch: "main", headSha: sha,
    createdAt: at(day), jobId: id, jobName: "test", url: `https://github.com/acme/shop/actions/runs/${id}/job/${id}`,
    passedOnRerun: false, extracted: { step: "npm test", lines, source: "pattern" }, ...extra,
  };
}
const RESET = ["FAIL tests/checkout.test.ts", "Error: connect ECONNRESET 127.0.0.1:5432"];
const TYPE = ["src/cart.ts(12,5): error TS2322: Type 'string' is not assignable to type 'number'."];

test("each failed job is matched against earlier and later commits in the history", () => {
  const past = [failure("a1", 20, RESET), failure("b2", 24, RESET, { passedOnRerun: true }), failure("d4", 29, TYPE)];
  const mine = [failure("c3", 27, RESET), failure("c3", 27, TYPE), failure("c3", 27, [], {}), failure("c3", 27, RESET, { extracted: null })];
  const r = group("acme/shop", null, [...past, ...mine], 5);
  const f = findingsFor(mine, r.groups, { sha: "c3", createdAt: at(27) });
  assert.equal(f[0].earlierCommits, 2);
  assert.equal(f[0].passedOnRerun, 1);
  assert.equal(f[0].firstSeen, at(20));
  assert.deepEqual([f[1].earlierCommits, f[1].laterCommits], [0, 1], "the type error only came back afterwards");
  assert.equal(f[2].unreadable, "silent");
  assert.equal(f[3].unreadable, "missing");
});

const finding = (x: Partial<Finding> = {}): Finding => ({
  jobName: "test", url: "", step: null, lines: ["Error: boom"], unreadable: null, earlierCommits: 0, laterCommits: 0, passedOnRerun: 0, firstSeen: null, ...x,
});

test("the verdict is hedged, and follows the evidence", () => {
  assert.equal(verdict([finding({ earlierCommits: 6, passedOnRerun: 5 })], null, null).reason,
    "This error already happened on 6 earlier commits, and went away on a re-run 5 times.");
  assert.equal(verdict([finding({ earlierCommits: 1 })], null, null).title, "Probably not your change");
  assert.equal(verdict([finding({})], { number: 1838, url: "" }, null).reason,
    "The same commit passed in run #1838, so the code alone doesn't explain this failure.");
  assert.equal(verdict([finding({ earlierCommits: 2 }), finding({})], null, null).kind, "mixed");
  assert.equal(verdict([finding({})], null, at(20)).reason, "This error wasn't found on any earlier commit, going back to 20 Nov. Start with what changed.");
  assert.match(verdict([finding({ laterCommits: 3 })], null, null).reason, /first appeared in this run, then happened on 3 later commits/);
  assert.equal(verdict([finding({ unreadable: "missing" })], null, null).kind, "unknown");
});

// A pretend GitHub with three failed runs of the same error, a baseline, and a dependency bump in between.
function fakeGitHub(): GitHub {
  // The passed run's job (id 18380) ran on last week's runner image; the failed runs on this week's.
  const image = (version: string) => ["##[group]Runner Image Provisioner", "Version: 20261111.635", "##[endgroup]", "##[group]Runner Image", "Image: ubuntu-26.04", `Version: ${version}`, "##[endgroup]"]
    .map((l) => `2026-11-28T09:00:00.0000000Z ${l}`);
  const log = (lines: string[], version = "20261122.9.1") => [...image(version), "##[group]Run npm test", "npm test", "##[endgroup]", ...lines, "##[error]Process completed with exit code 1."].join("\n");
  const mk = (n: number, sha: string, day: number, extra: Partial<Run> = {}): Run => ({
    id: n, name: "CI", event: "push", head_branch: "main", head_sha: sha, run_attempt: 1, conclusion: "failure",
    created_at: at(day), html_url: `https://github.com/acme/shop/actions/runs/${n}`, workflow_id: 7, run_number: n, display_title: `Commit ${sha}`, ...extra,
  });
  const failed = [mk(1842, "c3", 28, { display_title: "Bump @prisma/client to 6.2.0" }), mk(1835, "b2", 25), mk(1830, "a1", 21)];
  const base = mk(1838, "z9", 27, { conclusion: "success" });
  return {
    runs: async (_: string, o: { status?: string }) => (o.status === "failure" ? failed : []),
    failedJobs: async (_: string, run: Run) => [{ id: run.id * 10, name: "test (ubuntu)", conclusion: "failure", html_url: `${run.html_url}/job/${run.id * 10}` }],
    log: async (_: string, job: number) =>
      log(["FAIL tests/checkout.test.ts > creates order", "Error: connect ECONNRESET 127.0.0.1:5432"], job === 18380 ? "20261116.202.1" : "20261122.9.1"),
    pullRequest: async (_: string, run: Run) => run.pull_requests?.[0] ?? null,
    defaultBranch: async () => "main",
    jobs: async (_: string, run: number) => [{ id: run * 10, name: "test (ubuntu)", conclusion: "success", html_url: "" }],
    run: async (_: string, n: number) => failed.find((r) => r.id === n)!,
    passedRuns: async (_: string, _run: Run, filter: object) => ("sha" in filter ? [] : [base]),
    compare: async () => ({
      total_commits: 1,
      commits: [{ sha: "c3c3c3c3", commit: { message: "Bump @prisma/client to 6.2.0", author: { name: "Al" } }, author: { login: "al" } }],
      files: [{ filename: "package.json", status: "modified", patch: PKG_PATCH }, { filename: "pnpm-lock.yaml", status: "modified" }],
    }),
  } as unknown as GitHub;
}

test("explaining a run puts the verdict first, then the evidence, the baseline and what changed", async () => {
  const e: Explained = await explain(fakeGitHub(), "acme/shop", 1842, { runs: 50, cache: false });
  assert.equal(e.verdict.title, "Probably not your change");
  assert.equal(e.findings[0].earlierCommits, 2);
  assert.equal(e.baseline?.number, 1838);
  assert.equal(e.changes?.deps[0].to, "6.2.0");

  const out = explainText(e, NO_COLOURS, 110, NOW);
  assert.match(out, /AfterRed check · acme\/shop · run #1842/);
  assert.ok(out.indexOf("Probably not your change") < out.indexOf("WHAT FAILED"), "verdict first");
  assert.match(out, /Historical pattern · 2 earlier commits/);
  assert.match(out, /Run #1838, 1 day earlier\. The last run of "CI" on main \(push\)\s+that passed before this one\./);
  assert.match(out, /Possible factor · @prisma\/client 6\.1\.0 → 6\.2\.0 \(package\.json\)/);
  assert.match(out, /Possible factor · pnpm-lock\.yaml changed/);
  assert.match(out, /Possible factor · Runner image changed: ubuntu-26\.04 20261116\.202\.1 → 20261122\.9\.1 \(test \(ubuntu\)\)/);
  assert.match(out, /Patterns, not proof/);
});

test("a rebased branch and GitHub's 300-file limit are called out, and long lists are grouped by file", () => {
  const deps = Array.from({ length: 7 }, (_, i) => `-    "docs-dep-${i}": "1.0.${i}",\n+    "docs-dep-${i}": "1.0.${i + 1}",`).join("\n");
  const ch = summariseChanges({
    status: "diverged",
    total_commits: 181,
    commits: [],
    files: [
      { filename: "docs/package.json", status: "modified", patch: deps },
      { filename: "package.json", status: "modified", patch: `-    "@types/node": "^24.19.2",\n+    "@types/node": "^26.6.11",` },
      { filename: "pnpm-lock.yaml", status: "modified" },
      ...Array.from({ length: 297 }, (_, i) => ({ filename: `src/file${i}.ts`, status: "modified" })),
    ],
  });
  assert.equal(ch.rebased, true);
  assert.equal(ch.filesCapped, true);
  assert.deepEqual(factorLines(ch), [
    "docs/package.json: 7 dependency versions changed",
    "@types/node ^24.19.2 → ^26.6.11 (package.json)",
    "pnpm-lock.yaml changed",
  ]);

  const out = explainText(
    {
      repo: "acme/shop",
      run: { id: 2, number: 2, url: "u", workflow: "CI", event: "pull_request", branch: "feat/x", sha: "new", title: null, createdAt: at(28) },
      failed: true,
      findings: [],
      sameCommitPassed: null,
      baseline: { number: 1, url: "u", sha: "old", createdAt: at(27) },
      changes: ch,
      changesProblem: null,
      runner: null,
      target: null,
      history: { runsRead: 0, from: null, to: null, earlier: true },
      verdict: { kind: "unknown", title: "Can't tell", reason: "" },
    },
    NO_COLOURS,
    200,
    NOW,
  );
  assert.match(out, /181 commits · 300\+ files changed/);
  assert.match(out, /Unknown · This branch was rebased or updated from another branch since that run/);
  assert.match(out, /A lot changed between the two runs, so treat these as weak clues\./);
});

test("a short list of changes names each one", () => {
  const ch = summariseChanges({ status: "ahead", total_commits: 1, commits: [], files: [{ filename: "package.json", status: "modified", patch: PKG_PATCH }] });
  assert.equal(ch.rebased, false);
  assert.equal(ch.filesCapped, false);
  assert.deepEqual(factorLines(ch), ["@prisma/client 6.1.0 → 6.2.0 (package.json)", "left-pad removed (was 1.3.0) (package.json)", "zod added at ^3.24.0 (package.json)"]);
});

test("the web page puts the verdict first, then what failed, the two runs and what changed", async () => {
  const e = await explain(fakeGitHub(), "acme/shop", 1842, { runs: 50, cache: false });
  const page = explainHtml(e, NOW);
  assert.equal(explainFile("acme/shop", 1842), "afterred-acme-shop-run-1842.html");
  assert.match(page, /<h1>Run #1842<\/h1>/);
  assert.match(page, /class="verdict not-yours"/);
  assert.ok(page.includes('aria-label="2 earlier commits, then this run"'), "the history is drawn above the verdict");
  assert.equal(page.split('<span class="hd"></span>').length - 1, 2, "one amber dot per earlier commit");
  assert.ok(page.includes('<span class="hd now"></span>'), "then a red one for this run");
  assert.ok(!page.includes('class="kick'), "no label when the dots are shown");

  const confirmed = explainHtml({ ...e, sameCommitPassed: { number: 1841, url: "https://github.com/acme/shop/actions/runs/1841" } }, NOW);
  assert.ok(confirmed.includes('<p class="kick pass">Verdict · Confirmed</p>'), "the same commit passing gets a label, not dots");
  const order = ["Probably not your change", "What failed", "Compared with", "What changed since then"].map((s) => page.indexOf(s));
  assert.ok(order.every((i, n) => i > 0 && (n === 0 || i > order[n - 1])), "verdict, then evidence, then the baseline and changes");
  assert.match(page, /<span class="badge history">Historical pattern<\/span><span>2 earlier commits/);
  assert.match(page, /<b>Run #1838<\/b><span>passed · /);
  assert.match(page, /1 commit · 2 files · 1 day/);
  assert.match(page, /<code>@prisma\/client 6\.1\.0 → 6\.2\.0 \(package\.json\)<\/code>/);
  assert.match(page, /href="https:\/\/github\.com\/acme\/shop\/commit\/c3c3c3c"/);
  assert.match(page, /Content-Security-Policy" content="default-src 'none'/);
  assert.doesNotMatch(page, /<script/);
});

test("the web page escapes log text and keeps only links to GitHub", () => {
  const evil: Finding = {
    jobName: "test <b>", url: "javascript:alert(1)", step: null, lines: ['<img src=x onerror="alert(1)">'], unreadable: null,
    earlierCommits: 0, laterCommits: 0, passedOnRerun: 0, firstSeen: null,
  };
  const page = explainHtml(
    {
      repo: "acme/shop",
      run: { id: 9, number: null, url: "https://evil.example/run", workflow: "CI", event: "push", branch: "main", sha: "a", title: "<script>x</script>", createdAt: at(28) },
      failed: true,
      findings: [evil],
      sameCommitPassed: null,
      baseline: null,
      changes: null,
      changesProblem: null,
      runner: null,
      target: null,
      history: { runsRead: 0, from: null, to: null, earlier: true },
      verdict: verdict([evil], null, null),
    },
    NOW,
  );
  assert.doesNotMatch(page, /<img|<script|javascript:|evil\.example/);
  assert.match(page, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
  assert.match(page, /<h1>Run 9<\/h1>/, "a run with no number falls back to its id");
  assert.match(page, /<span class="badge new">New<\/span>/);
  assert.ok(page.includes('<p class="kick red">Verdict · Not seen before</p>'));
  assert.match(page, /nothing reliable to compare with/);
});

test("the runner image is read from the log's own note, not the provisioner's", () => {
  const log = [
    "﻿2026-11-24T17:32:06.8080677Z ##[group]Runner Image Provisioner",
    "2026-11-24T17:32:06.8081708Z Version: 20261111.635",
    "2026-11-24T17:32:06.8083828Z ##[endgroup]",
    "2026-11-24T17:32:06.8087393Z ##[group]Runner Image",
    "2026-11-24T17:32:06.8087829Z Image: ubuntu-24.04",
    "2026-11-24T17:32:06.8088379Z Version: 20261116.376.1",
    "2026-11-24T17:32:06.8090577Z ##[endgroup]",
  ].join("\n");
  assert.deepEqual(runnerImage(log), { image: "ubuntu-24.04", version: "20261116.376.1" });
  assert.equal(runnerImage("##[group]Run npm test\nnpm test"), null, "self-hosted runners have no image note");

  const a = { image: "ubuntu-24.04", version: "20261122.23.1" };
  assert.equal(runnerText({ job: "j", before: { ...a, version: "20261116.376.1" }, after: a, changed: true }), "ubuntu-24.04 20261116.376.1 → 20261122.23.1");
  assert.equal(runnerText({ job: "j", before: { image: "ubuntu-22.04", version: "1" }, after: a, changed: true }), "ubuntu-22.04 1 → ubuntu-24.04 20261122.23.1");
  assert.equal(runnerText({ job: "j", before: a, after: a, changed: false }), "ubuntu-24.04 20261122.23.1");
});

test("a changed runner image is found by matching the job in the passed run, and listed first", async () => {
  const e = await explain(fakeGitHub(), "acme/shop", 1842, { runs: 50, cache: false });
  assert.deepEqual(e.runner, {
    job: "test (ubuntu)", changed: true,
    before: { image: "ubuntu-26.04", version: "20261116.202.1" }, after: { image: "ubuntu-26.04", version: "20261122.9.1" },
  });
  assert.doesNotMatch(e.verdict.reason, /runner image/, "a repeat error doesn't need the extra note");
  const page = explainHtml(e, NOW);
  assert.ok(page.indexOf("Runner image changed:") < page.indexOf("@prisma/client 6.1.0"), "the runner line comes first");
});

// Commits and files for the pull request tests: "p" commits are the pull request's own, "m" ones came from main.
const commit = (sha: string, message = `commit ${sha}`) => ({ sha, commit: { message, author: { name: "Al" } }, author: { login: "al" } });
const file = (filename: string, patch?: string) => ({ filename, status: "modified", patch });

test("a pull request's own changes are kept, and commits merged in from main are left out", () => {
  const since = {
    status: "ahead" as const,
    total_commits: 5,
    commits: [commit("m1"), commit("m2"), commit("m3"), commit("p2", "Fix the overlay button"), commit("merge", "Merge branch 'main' into feat/x")],
    files: [file("package.json", PKG_PATCH), file("packages/vite/package.json"), file("src/overlay.ts"), file("pnpm-lock.yaml")],
  };
  const prNow = { total_commits: 3, commits: [commit("p1"), commit("p2", "Fix the overlay button"), commit("merge", "Merge branch 'main' into feat/x")], files: [file("src/overlay.ts"), file("package.json", PKG_PATCH)] };
  const prThen = { total_commits: 1, commits: [commit("p1")], files: [file("src/overlay.ts")] };

  const ch = pullRequestChanges(since, prNow, prThen, "main");
  assert.equal(ch.totalCommits, 2, "p2 and the merge commit are new since the passed run; p1 was already there");
  assert.deepEqual(ch.commits.map((c) => c.sha), ["merge", "p2"]);
  assert.equal(ch.files, 2, "only files the pull request itself touches");
  assert.deepEqual(ch.lockfiles, [], "the lockfile changed on main, not in the pull request");
  assert.deepEqual(ch.fromBase, { branch: "main", commits: 3 });
  assert.equal(changeCount(ch), "2 commits in this pull request · 2 files changed");
  assert.equal(fromBaseNote(ch), "3 more commits came in from main. They're left out, so only this pull request's own changes are listed.");

  const onlyMain = pullRequestChanges({ ...since, commits: [commit("m1")], total_commits: 1 }, prThen, prThen, "main");
  assert.equal(onlyMain.totalCommits, 0);
  assert.equal(fromBaseNote(onlyMain), "None of this pull request's own commits are new since that run. All 1 new commit came in from main.");

  const capped = pullRequestChanges({ ...since, files: Array.from({ length: 300 }, (_, i) => file(`docs/f${i}.md`)) }, prNow, prThen, "main");
  assert.equal(capped.files, 2, "when GitHub cut the list off at 300 files, the pull request's own files are used");
  assert.equal(capped.filesCapped, false);
});

test("explaining a pull request run asks GitHub for the pull request's own commits, and the page says what was left out", async () => {
  const gh = fakeGitHub() as unknown as Record<string, unknown>;
  const run = (await (gh.run as (r: string, n: number) => Promise<Run>)("acme/shop", 1842));
  const prRun: Run = { ...run, event: "pull_request", head_branch: "feat/x", pull_requests: [{ number: 7, base: { ref: "main" } }] };
  const asked: string[] = [];
  gh.run = async () => prRun;
  gh.compare = async (_: string, base: string, head: string) => {
    asked.push(`${base}...${head}`);
    if (base === "main" && head === prRun.head_sha) return { total_commits: 2, commits: [commit("p1"), commit("p2", "Bump @prisma/client to 6.2.0")], files: [file("package.json", PKG_PATCH)] };
    if (base === "main") return { total_commits: 1, commits: [commit("p1")], files: [] };
    return { status: "ahead", total_commits: 40, commits: [commit("p2")], files: [file("package.json", PKG_PATCH), file("pnpm-lock.yaml")] };
  };
  const e = await explain(gh as unknown as GitHub, "acme/shop", 1842, { runs: 50, cache: false });
  assert.deepEqual(asked.sort(), ["main...c3", "main...z9", "z9...c3"]);
  assert.equal(e.changes?.totalCommits, 1);
  assert.deepEqual(e.changes?.fromBase, { branch: "main", commits: 39 });
  assert.deepEqual(e.changes?.lockfiles, []);

  const out = explainText(e, NO_COLOURS, 140, NOW);
  assert.ok(out.includes("1 commit in this pull request · 1 file changed"));
  assert.ok(out.includes("39 more commits came in from main."));
  assert.ok(!out.includes("weak clues"), "one commit of its own isn't a lot");
  const page = explainHtml(e, NOW);
  assert.ok(page.includes("1 commit · 1 file · +39 from main · 1 day"));
  assert.ok(page.includes("39 more commits came in from main."));
});

test("a fork's pull request is found by the fork's owner and branch, since GitHub leaves it out of the run", async () => {
  const asked: string[] = [];
  const gh = new GitHub("test-token");
  gh.api = (async (path: string) => {
    asked.push(path);
    return [{ number: 22981, base: { ref: "main" } }];
  }) as GitHub["api"];
  const run = {
    id: 1, name: "CI", event: "pull_request", head_branch: "feat/overlay-copy-button", head_sha: "abc", run_attempt: 1, conclusion: "failure",
    created_at: at(28), html_url: "", pull_requests: [], head_repository: { full_name: "someone/vite", owner: { login: "someone" } },
  };
  assert.deepEqual(await gh.pullRequest("vitejs/vite", run), { number: 22981, base: { ref: "main" } });
  assert.deepEqual(asked, ["/repos/vitejs/vite/pulls?state=all&head=someone%3Afeat%2Foverlay-copy-button&sort=created&direction=desc&per_page=30"]);

  assert.deepEqual(await gh.pullRequest("vitejs/vite", { ...run, pull_requests: [{ number: 5, base: { ref: "dev" } }] }), { number: 5, base: { ref: "dev" } }, "the run's own pull request wins");
  assert.equal(await gh.pullRequest("vitejs/vite", { ...run, event: "push" }), null, "pushes aren't pull requests");
  assert.equal(asked.length, 2, "a push doesn't ask GitHub");
});

test("a run that only failed on a missing artifact is called a knock-on failure", () => {
  const f = { jobName: "Report results", url: "", step: "download", lines: ["Artifact not found for name: html-report"], unreadable: "knock-on" as const, earlierCommits: 0, laterCommits: 0, passedOnRerun: 0, firstSeen: null };
  const v = verdict([f], null, null);
  assert.equal(v.title, "Probably a knock-on failure");
  assert.equal(v.kind, "unknown");
});

test("the same test failing in another setup is shown, but not counted as the same error", () => {
  const snap = (setup: string, err: string) => [`FAIL test/src/snapshot.test.ts > restart > ${setup} > ignores unused relations`, err];
  const past = [
    failure("a1", 20, snap("mongodb v1", "Error: query failed at pg.js:1")),
    failure("b2", 22, snap("postgres v2", "Error: query failed at node_modules/pg.js:1")),
    failure("d4", 24, snap("mongodb v2", "Error: query failed at pg.js:1")),
  ];
  const mine = [failure("c3", 27, snap("mongodb v2", "Error: query failed at pg.js:1"))];
  const r = group("acme/shop", null, [...past, ...mine], 4);
  const [f] = findingsFor(mine, r.groups, { sha: "c3", createdAt: at(27) });
  assert.equal(f.earlierCommits, 1, "only d4 has the same setup and error");
  assert.equal(f.sameTestCommits, 2, "a1 and b2 failed the same test in another setup");
});

test("the same-test line shows on the run page and in the terminal", async () => {
  const e = await explain(fakeGitHub(), "acme/shop", 1842, { runs: 50, cache: false });
  e.findings[0].sameTestCommits = 3;
  assert.match(explainText(e, NO_COLOURS, 110, NOW), /The same test also failed on 3 more earlier commits with a different error or in another setup./);
  assert.match(explainHtml(e, NOW), /class="same-test">The same test also failed on 3 more earlier commits/);
});

test("the knock-on verdict mentions a same-commit pass", () => {
  const f = { jobName: "Report results", url: "", step: "download", lines: [], unreadable: "knock-on" as const, earlierCommits: 0, laterCommits: 0, passedOnRerun: 0, firstSeen: null };
  const v = verdict([f], { number: 12824, url: "https://github.com/acme/shop/actions/runs/12824" }, null);
  assert.match(v.reason, /The same commit passed in run #12824/);
});

test("on a pull request branch, its own earlier commits aren't evidence it wasn't your change", () => {
  const pr = { branch: "feat/cart" };
  const past = [failure("p1", 24, RESET, pr), failure("p2", 25, RESET, pr)];
  const mine = [failure("p3", 27, RESET, pr)];
  const r = group("acme/shop", null, [...past, ...mine], 3);
  const run = { sha: "p3", createdAt: at(27), branch: "feat/cart" };

  const [f] = findingsFor(mine, r.groups, { ...run, ownBranch: true });
  assert.equal(f.earlierCommits, 0);
  assert.equal(f.sameBranchCommits, 2);
  const v = verdict([f], null, at(20));
  assert.equal(v.title, "New failure");
  assert.match(v.reason, /failed on 2 earlier commits of this branch, so it probably started with a change on it/);

  // On the default branch, earlier commits are other people's work, so they still count.
  const [g] = findingsFor(mine, r.groups, { ...run, ownBranch: false });
  assert.equal(g.earlierCommits, 2);
  assert.equal(verdict([g], null, at(20)).title, "Probably not your change");

  // The same error on another branch still counts.
  const elsewhere = group("acme/shop", null, [...past, failure("m1", 23, RESET), ...mine], 4);
  const [h] = findingsFor(mine, elsewhere.groups, { ...run, ownBranch: true });
  assert.deepEqual([h.earlierCommits, h.sameBranchCommits], [1, 2]);
  assert.equal(verdict([h], null, at(20)).title, "Probably not your change");
});

test("the same-branch line shows on the run page and in the terminal", async () => {
  const e = await explain(fakeGitHub(), "acme/shop", 1842, { runs: 50, cache: false });
  e.findings[0].sameBranchCommits = 2;
  const note = /It also failed on 2 earlier commits of this branch\. Those are probably part of the same change, so they aren't counted\./;
  assert.match(explainText(e, NO_COLOURS, 140, NOW), note);
  assert.match(explainHtml(e, NOW), /It also failed on 2 earlier commits of this branch. Those are probably part of the same change, so they aren&#39;t counted./);
});

test("a log GitHub didn't send is tried again, shown as couldn't be read, and never called gone", async () => {
  const ask = (log: (job: number) => Promise<string | null>) => {
    const gh = fakeGitHub() as unknown as Record<string, unknown>;
    return explain({ ...gh, log: (_: string, job: number) => log(job) } as unknown as GitHub, "acme/shop", 1842, { runs: 50, cache: false });
  };
  let tries = 0;
  const refused = await ask(async (job) => { if (job === 18420) tries++; throw new Error("503"); });
  assert.ok(tries >= 2, "tried again");
  assert.equal(refused.findings[0].unreadable, "unread");
  assert.match(refused.verdict.reason, /^GitHub didn't send this run's logs/);
  for (const out of [explainText(refused, NO_COLOURS, 110, NOW), explainHtml(refused, NOW)]) {
    assert.match(out, /log couldn(&#39;|')t be read/);
    assert.doesNotMatch(out, /no longer has/);
  }
  const gone = await ask(async () => null);
  assert.equal(gone.findings[0].unreadable, "missing");
  assert.match(gone.verdict.reason, /^GitHub no longer has this run's logs/);

  const good = fakeGitHub();
  let first = true;
  const second = await ask(async (job) => {
    if (job === 18420 && first) { first = false; throw new Error("503"); }
    return good.log("acme/shop", job);
  });
  assert.equal(second.findings[0].unreadable, null, "the second try read it");
  assert.equal(second.verdict.title, "Probably not your change");
});

// 40-character commits, as GitHub writes them: two of the pull request's, and three versions of main.
const [PR1, PR2, MAIN1, MAIN2, MERGE] = ["a", "b", "c", "d", "e"].map((x) => x.repeat(40));

test("the version of main a pull request tested is read from the checkout line, if it's this run's commit", () => {
  const line = (pr: string, main: string) => `2026-11-27T08:00:24.9157949Z HEAD is now at 99ce29a Merge ${pr} into ${main}`;
  assert.deepEqual(testedTarget(line(PR2, MAIN2), PR2), { sha: MAIN2 });
  assert.equal(testedTarget(line(PR1, MAIN2), PR2), null, "another commit's merge doesn't count");
  assert.deepEqual(testedTarget(`${line(PR1, MAIN1)}\n${line(PR2, MAIN2)}`, PR2), { sha: MAIN2 }, "other checkouts are skipped");
  assert.equal(testedTarget(`HEAD is now at ${PR2.slice(0, 7)} Fix cart`, PR2), "own", "checked out without main");
  assert.equal(testedTarget("npm test", PR2), null);
});

/** A pull request run whose passed run tested `then` and whose failed run tested `now`. */
async function pullRequestOn(now: string | null, then: string | null, o: { event?: string; sameCommit?: boolean; status?: "ahead" | "diverged"; known?: boolean } = {}) {
  const gh = fakeGitHub() as unknown as Record<string, any>;
  const before = o.sameCommit ? PR2 : PR1;
  const common = { event: o.event ?? "pull_request", head_branch: "feat/x", pull_requests: [{ number: 7, base: { ref: "main" } }] };
  const run = { ...(await gh.run("acme/shop", 1842)), ...common, head_sha: PR2 };
  const base = { ...((await gh.passedRuns("acme/shop", run, {}))[0]), ...common, head_sha: before };
  const oldLog = gh.log;
  const asked: string[] = [];
  gh.run = async () => run;
  const other = { ...run, id: 1700, head_sha: "f".repeat(40), head_branch: "feat/y", created_at: at(20) };
  gh.runs = async (_: string, q: { status?: string }) => (q.status === "failure" ? [run, other] : []);
  gh.passedRuns = async (_: string, __: Run, f: object) => ("sha" in f ? [] : [base]);
  gh.log = async (r: string, job: number) => {
    if (job === 17000) return "##[group]Run lint\nlint\n##[endgroup]\nError: something else entirely\n##[error]Process completed with exit code 1.";
    const [pr, main] = job === 18380 ? [before, then] : [PR2, now];
    return `${main ? `HEAD is now at 99ce29a Merge ${pr} into ${main}\n` : ""}${await oldLog(r, job)}`;
  };
  gh.compare = async (_: string, a: string, b: string) => {
    asked.push(`${a[0]}...${b[0]}`);
    if (a === MAIN1) return { status: o.status ?? "ahead", total_commits: 2, commits: [commit("m1m1m1m1", "Update Node version"), commit("m2m2m2m2", "Tidy docs")], files: [file(".github/workflows/ci.yml")] };
    return { status: "ahead", total_commits: 1, commits: [commit("p2p2p2p2", "Fix cart")], files: [file("src/cart.ts")] };
  };
  const e = await explain(gh as unknown as GitHub, "acme/shop", 1842, { runs: 50, cache: false });
  return { e, asked, gh, run, text: explainText(e, NO_COLOURS, 140, NOW), page: explainHtml(e, NOW) };
}

test("new commits on main are listed for a pull request, pointing at the change and never at a person", async () => {
  const { e, text, page } = await pullRequestOn(MAIN2, MAIN1);
  assert.equal(e.target?.state, "moved");
  assert.equal(e.verdict.kind, "new");
  assert.match(e.verdict.reason, /This run also tested 2 new commits on main, so it may not be this pull request\./);
  assert.doesNotMatch(`${e.verdict.title} ${e.verdict.reason}`, /\bal\b/i, "the author's name stays out of the verdict");
  for (const out of [text, page]) {
    assert.match(out, /what changed on main/i);
    assert.ok(out.includes("2 new commits on main were part of this run but not the passed one."));
    assert.ok(out.includes(".github/workflows/ci.yml changed"));
    assert.ok(out.includes("Update Node version"));
    assert.doesNotMatch(out, /caused by|because of|broke/i);
  }
  assert.ok(page.includes("+2 on main"));
});

test("the same pull request commit tested with a newer main isn't called no code change", async () => {
  const { text, page } = await pullRequestOn(MAIN2, MAIN1, { sameCommit: true });
  for (const out of [text, page]) {
    assert.match(out, /own code didn(?:'|&#39;)t change: both runs used the same commit/);
    assert.ok(!out.includes("No code changed"));
    assert.ok(out.includes("Update Node version"));
  }
});

test("main being the same in both runs is said plainly, with nothing left out", async () => {
  const { e, text, page } = await pullRequestOn(MAIN1, MAIN1);
  assert.deepEqual(e.target, { branch: "main", state: "same", changes: null });
  assert.ok(text.includes("Confirmed · main was the same in both runs."));
  assert.ok(page.includes("main was the same in both runs."));
  assert.doesNotMatch(e.verdict.reason, /main/);

  // The branch merged main in between, but both runs had already tested that version of main.
  const ch = { ...e.changes!, totalCommits: 0, fromBase: { branch: "main", commits: 180 } };
  assert.equal(fromBaseNote(ch, e.target), "None of this pull request's own commits are new since that run.");
  assert.equal(fromBaseNote({ ...ch, totalCommits: 1 }, e.target), null);
});

test("when main can't be read or didn't simply move forward, it's unknown, and other runs leave it out", async () => {
  for (const { e, text } of [await pullRequestOn(null, MAIN1), await pullRequestOn(MAIN2, null), await pullRequestOn(MAIN2, MAIN1, { status: "diverged" })]) {
    assert.equal(e.target?.state, "unknown");
    assert.match(text, /Unknown · Couldn't tell whether main changed too\./);
    assert.doesNotMatch(e.verdict.reason, /main/);
  }
  assert.equal((await pullRequestOn(MAIN2, MAIN1, { event: "pull_request_target" })).e.target, null, "those run main's own code");
  assert.equal((await explain(fakeGitHub(), "acme/shop", 1842, { runs: 50, cache: false })).target, null, "a push has no other side");
});

test("when the log doesn't name main, the test merge of the repo's own called workflows is used", async () => {
  const { gh, run } = await pullRequestOn(null, MAIN1);
  run.referenced_workflows = [{ path: "other/repo/x.yml", sha: MAIN1 }, { path: "acme/shop/.github/workflows/test.yml", sha: MERGE, ref: "refs/pull/7/merge" }];
  gh.parents = async (_: string, sha: string) => (sha === MERGE ? [MAIN2, PR2] : []);
  assert.equal((await explain(gh as unknown as GitHub, "acme/shop", 1842, { runs: 50, cache: false })).target?.state, "moved");
  gh.parents = async () => [MAIN2, PR1];
  assert.equal((await explain(gh as unknown as GitHub, "acme/shop", 1842, { runs: 50, cache: false })).target?.state, "unknown", "a merge of another commit isn't this run's");
});

test("a same-commit pass on a pull request only clears its own code", () => {
  const same = { number: 7, url: "" };
  assert.match(verdict([finding()], same, null, true).reason, /so this pull request's own code alone doesn't explain this failure/);
  assert.match(verdict([finding()], same, null).reason, /so the code alone doesn't explain this failure/);
});

test("an old run is compared with what failed before it, not with the newest failures", async () => {
  // One failure a day. The run asked about is from day 10, and GitHub's newest five are all after it.
  const mk = (day: number): Run => ({
    id: day, name: "CI", event: "push", head_branch: "main", head_sha: `s${day}`, run_attempt: 1, conclusion: "failure",
    created_at: at(day), html_url: `https://github.com/acme/shop/actions/runs/${day}`, workflow_id: 7, run_number: day,
  });
  const all = Array.from({ length: 28 }, (_, i) => mk(28 - i));
  const gh = fakeGitHub() as unknown as Record<string, any>;
  gh.run = async (_: string, n: number) => all.find((r) => r.id === n);
  gh.runs = async (_: string, o: { status?: string; limit: number; until?: string }) =>
    o.status === "failure" ? all.filter((r) => !o.until || r.created_at <= o.until).slice(0, o.limit) : [];
  const ids = async (day: number, limit: number) => (await runsAround(gh as never, "acme/shop", mk(day), limit)).map((r) => r.id);
  assert.deepEqual(await ids(10, 5), [10, 9, 8, 7, 6], "the newest five don't reach back to it, so nothing later is used");
  assert.deepEqual(await ids(26, 8), [28, 27, 26, 25, 24, 23, 22, 21], "up to a quarter can be from after it");
  assert.deepEqual(await ids(22, 8), [24, 23, 22, 21, 20, 19, 18, 17], "the ones straight after it, with no gap");
  assert.deepEqual(await ids(2, 28), Array.from({ length: 28 }, (_, i) => 28 - i), "room that nothing earlier can fill is used for later runs");

  const e = await explain(gh as unknown as GitHub, "acme/shop", 10, { runs: 5, cache: false });
  assert.equal(e.verdict.title, "Probably not your change");
  assert.match(e.verdict.reason, /already happened on 4 earlier commits/);
  assert.equal(e.history.to, at(10));
});

test("with nothing from before the run to compare with, an error is never called new", async () => {
  const gh = fakeGitHub() as unknown as Record<string, any>;
  const run = await gh.run("acme/shop", 1842);
  const later = { ...run, id: 1850, head_sha: "d4", created_at: at(29) };
  for (const [runs, extra] of [[[run], ""], [[later, run], ", but it also happened on 1 later commit"]] as const) {
    gh.runs = async (_: string, o: { status?: string }) => (o.status === "failure" ? runs : []);
    const e = await explain(gh as unknown as GitHub, "acme/shop", 1842, { runs: 50, cache: false });
    assert.equal(e.history.earlier, false);
    assert.equal(e.verdict.kind, "unknown");
    assert.equal(e.verdict.title, "Can't tell if it's new");
    assert.match(e.verdict.reason, /The runner image changed/, "what changed is still worth pointing at");
    assert.ok(explainText(e, NO_COLOURS, 140, NOW).includes(`Unknown · nothing from before this run to compare with${extra}`));
    const page = explainHtml(e, NOW);
    assert.ok(page.includes("nothing from before this run to compare with"));
    assert.doesNotMatch(page, /New failure|Started here|Not seen before/);
  }
});

/** A pull request with no passed run of its own, and a push to main that passed on `passedOn`. */
async function firstRun(passedOn: string, o: { job?: string; merged?: boolean } = {}) {
  const base = await pullRequestOn(MAIN2, MAIN1);
  const gh = base.gh;
  const push = { ...base.run, id: 1838, run_number: 1838, event: "push", head_branch: "main", head_sha: passedOn, conclusion: "success", created_at: at(27) };
  gh.passedRuns = async (_: string, __: Run, f: { event: string; branch?: string }) => (f.event === "push" && f.branch === "main" ? [push] : []);
  gh.jobs = async (_: string, run: number) => [{ id: run * 10, name: o.job ?? "test (ubuntu)", conclusion: "success", html_url: "" }];
  const compare = gh.compare;
  gh.compare = async (r: string, a: string, b: string) => (o.merged && a === "main" ? { status: "behind", total_commits: 0, commits: [], files: [] } : compare(r, a, b));
  const e = await explain(gh as unknown as GitHub, "acme/shop", 1842, { runs: 50, cache: false });
  return { e, text: explainText(e, NO_COLOURS, 140, NOW).replace(/\s+/g, " "), page: explainHtml(e, NOW) };
}

test("a pull request with no pass of its own is compared with main's last pass, and says so", async () => {
  const { e, text, page } = await firstRun(MAIN1);
  assert.equal(e.baseline?.onTarget, "main");
  assert.equal(e.changes?.commits[0].message, "Fix cart");
  assert.equal(e.target?.state, "moved", "main's new commits since that pass are listed separately");
  for (const out of [text, page]) {
    assert.match(out, /No earlier run of ["“]CI["”] passed for this pull request, so it(?:'|&#39;)s compared with the last passed run on main\./);
    assert.match(out, /Everything in this pull request is listed/);
    assert.match(out, /2 new commits on main were part of this run but not the passed one/);
  }
  assert.match(page, /passed on main ·/);
});

test("if main passed on the version this run tested, only the pull request is different", async () => {
  const { e, text } = await firstRun(MAIN2);
  assert.equal(e.target?.state, "same");
  assert.match(text, /main was the same in both runs/);
});

test("main's pass isn't used if the failed job didn't run there", async () => {
  const { e, text, page } = await firstRun(MAIN1, { job: "another job" });
  assert.equal(e.baseline, null);
  for (const out of [text, page]) assert.match(out, /for pull request #7, or on the branch it merges into, had the failed job passing\. There(?:'|&#39;)s nothing reliable to compare with/);
});

test("a pull request that was merged since still lists its commits", async () => {
  assert.equal((await firstRun(MAIN1, { merged: true })).e.changes?.totalCommits, 2, "everything since the passed run");
  const { gh } = await pullRequestOn(MAIN1, MAIN1);
  const compare = gh.compare;
  gh.compare = async (r: string, a: string, b: string) => (a === "main" ? { status: "behind", total_commits: 0, commits: [], files: [] } : compare(r, a, b));
  const e = await explain(gh as unknown as GitHub, "acme/shop", 1842, { runs: 50, cache: false });
  assert.equal(e.changes?.totalCommits, 1);
  assert.doesNotMatch(explainText(e, NO_COLOURS, 140, NOW), /None of this pull request's own commits/);
});

/** A pull request whose lint error names src/cart.ts:12, a line it added. `onMain` is what main changed since it branched. */
async function pointing(o: { onMain?: string[]; behind?: number; seenBefore?: boolean; line?: number } = {}) {
  const { gh } = await pullRequestOn(MAIN1, MAIN1);
  const asked: string[] = [];
  const error = `src/cart.ts:${o.line ?? 12}:5: Use toStrictEqual.`;
  const lint = `##[group]Run npm run lint\nnpm run lint\n##[endgroup]\n##[error]${error}\n##[error]Process completed with exit code 1.`;
  const old = gh.log;
  gh.log = async (r: string, job: number) => (job === 18420 || (o.seenBefore && job === 17000) ? `HEAD is now at 99ce29a Merge ${PR2} into ${MAIN1}\n${lint}` : old(r, job));
  const cart = { filename: "src/cart.ts", status: "modified", patch: "@@ -11,1 +11,2 @@\n const a = 1;\n+const <b> = 2;" };
  gh.compare = async (_: string, a: string, b: string) => {
    asked.push(`${a[0]}...${b[0]}`);
    if (a === PR2) return { total_commits: 1, commits: [], files: (o.onMain ?? []).map((f) => file(f)) };
    return { status: "ahead", behind_by: o.behind ?? 3, total_commits: 1, commits: [commit("p2p2p2p2", "Fix cart")], files: [cart] };
  };
  const e = await explain(gh as unknown as GitHub, "acme/shop", 1842, { runs: 50, cache: false });
  return { e, asked, text: explainText(e, NO_COLOURS, 140, NOW), page: explainHtml(e, NOW) };
}

test("an error that names a changed line leads the verdict, and the line is shown escaped", async () => {
  const { e, text, page } = await pointing();
  assert.equal(e.findings[0].pointsAt?.level, "line");
  assert.match(e.verdict.reason, /The error points at cart\.ts:12, a line this pull request changed\./);
  assert.doesNotMatch(e.verdict.reason, /Start with what changed|runner image/);
  assert.match(text, /Possible factor · The error points at src\/cart\.ts:12/);
  assert.match(text, /\+ const <b> = 2;/);
  assert.ok(page.includes("const &lt;b&gt; = 2;"));
  assert.ok(page.includes(`https://github.com/acme/shop/blob/${PR2}/src/cart.ts#L12`));
  assert.doesNotMatch(`${text}${page}`, /caused by|because of this line|your fault/i);
});

test("if main changed the same file, its line numbers may have moved, so only the file is named", async () => {
  const { e, asked } = await pointing({ onMain: ["src/cart.ts"] });
  assert.equal(e.findings[0].pointsAt?.level, "file");
  assert.equal(e.findings[0].pointsAt?.code, null);
  assert.doesNotMatch(e.verdict.reason, /points at/);
  assert.ok(asked.includes("b...m"), "asked what main changed");
  const upToDate = await pointing({ behind: 0 });
  assert.equal(upToDate.e.findings[0].pointsAt?.level, "line");
  assert.ok(!upToDate.asked.includes("b...m"), "nothing to ask when the branch is up to date");
});

test("an error seen before that also names a changed line says to check the change too", async () => {
  const { e } = await pointing({ seenBefore: true });
  assert.equal(e.verdict.title, "Probably not your change");
  assert.match(e.verdict.reason, /But check your change too: the error points at cart\.ts:12, a line this pull request changed\./);
});

test("an error on a line nobody changed doesn't lead the verdict", async () => {
  const { e } = await pointing({ line: 40 });
  assert.equal(e.findings[0].pointsAt?.level, "file");
  assert.match(e.verdict.reason, /Start with what changed\./);
});
