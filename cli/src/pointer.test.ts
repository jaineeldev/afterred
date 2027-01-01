import { test } from "node:test";
import assert from "node:assert/strict";
import { changedLines, locations, pointAt, pointerNote, testFileOf, whereItPoints } from "./pointer.ts";

const SPEC = "packages/vite/src/module-runner/__tests__/runner.spec.ts";
// From a real Vite pull request (#34897), cut short: line 79 is the one the lint error named.
const PATCH = ["@@ -29,3 +76,5 @@ test('closing', async () => {", "   })", " ", "+", "+  expect(fetchedUrls).toEqual(['/assets/entry.js'])", "-  old()", " })", "\\ No newline at end of file"].join("\n");
const files = [{ filename: SPEC, status: "modified", patch: PATCH }];

test("files and lines are read from the ways tools write them, from the top of the repo", () => {
  const at = (s: string) => locations(s).map((l) => `${l.path}:${l.line}`);
  assert.deepEqual(at(`${SPEC}:79:23: Suggest using \`toStrictEqual()\`.`), [`${SPEC}:79`]);
  assert.deepEqual(at("    at run (/home/runner/work/vite/vite/packages/vite/src/a.ts:12:3)"), ["packages/vite/src/a.ts:12"]);
  assert.deepEqual(at("    at run (file:///D:/a/vite/vite/packages/vite/src/a.ts:12:3)"), ["packages/vite/src/a.ts:12"]);
  assert.deepEqual(at("D:\\a\\vite\\vite\\packages\\vite\\src\\a.ts(12,3): error TS2345: no"), ["packages/vite/src/a.ts:12"]);
  assert.deepEqual(at('  File "/home/runner/work/core/core/homeassistant/core.py", line 88, in run'), ["homeassistant/core.py:88"]);
  assert.deepEqual(at("  --> crates/uv-extract/src/error.rs:23:9"), ["crates/uv-extract/src/error.rs:23"]);
  assert.deepEqual(at("\u001b[36mpackages/a/src/b.ts\u001b[39m: x  \u001b[36mpackages/a/src/b.ts:9\u001b[39m"), ["packages/a/src/b.ts:9"]);
  for (const other of ["at x (node_modules/vitest/dist/a.js:1:2)", "/rustc/abc/library/std/src/panicking.rs:689", "at y (../packages/next/src/a.ts:1:2)", "http://localhost:3000/src/a.js:1:2", "~/.cargo/registry/src/a.rs:60", "waited 12:30"]) {
    assert.deepEqual(at(other), [], other);
  }
});

test("the place is found under the right test, and the search stops at the next one", () => {
  const log = ["FAIL  a/one.spec.ts:10 > one", "AssertionError: no", "", " ❯ a/one.spec.ts:14:3", "FAIL  a/two.spec.ts:30 > two", "AssertionError: no", " ❯ a/two.spec.ts:35:3", "FAIL  a/three.spec.ts > three", "AssertionError: no", "##[endgroup]", " ❯ a/other.ts:1:1"].join("\n");
  assert.deepEqual(whereItPoints(["FAIL  a/two.spec.ts:30 > two", "AssertionError: no"], log), { path: "a/two.spec.ts", line: 35 });
  // Two errors in one job: the first one's place, not the last one's.
  assert.deepEqual(whereItPoints(["FAIL  a/one.spec.ts:10 > one", "FAIL  a/two.spec.ts:30 > two"], log), { path: "a/one.spec.ts", line: 14 });
  assert.equal(whereItPoints(["FAIL  a/three.spec.ts > three", "AssertionError: no"], log), null);
  assert.equal(whereItPoints(["astro:test:   ✖ Includes links"], "astro:test:   ✖ Includes links\nastro:test:   ✔ works\n at packages/astro/a.ts:1:1"), null);
  assert.equal(whereItPoints(["Error: boom"], "Error: boom\n    at x (../packages/next/a.ts:1:2)\n    at y (lib/b.ts:3:4)"), null, "the first place can't be matched");
  assert.equal(testFileOf(["FAIL  a/one.spec.ts:10 > one"]), "a/one.spec.ts");
});

test("only an exact path and line count as a changed line", () => {
  assert.deepEqual([...changedLines(PATCH).keys()], [78, 79]);
  const p = pointAt({ path: SPEC, line: 79 }, null, files, "pull request")!;
  assert.deepEqual([p.level, p.code], ["line", "expect(fetchedUrls).toEqual(['/assets/entry.js'])"]);
  assert.equal(pointerNote(p, "main"), `The error points at ${SPEC}:79, a line this pull request changed.`);
  assert.equal(pointAt({ path: SPEC, line: 80 }, null, files, "pull request")?.level, "file");
  assert.equal(pointAt({ path: "src/module-runner/__tests__/runner.spec.ts", line: 79 }, null, files, "pull request"), null, "a similar path isn't the same file");
  assert.equal(pointAt({ path: SPEC, line: 79 }, null, [{ ...files[0], status: "removed" }], "since"), null);
  assert.equal(pointAt({ path: SPEC, line: 79 }, null, [{ filename: SPEC, status: "modified" }], "since")?.level, "file", "GitHub leaves out very big patches");
});

test("a line that already passed isn't called changed", () => {
  const since = [{ filename: SPEC, status: "modified", patch: "@@ -1,1 +1,2 @@\n a\n+b" }];
  assert.equal(pointAt({ path: SPEC, line: 79 }, null, files, "pull request", since)?.level, "file");
  assert.equal(pointAt({ path: SPEC, line: 79 }, null, files, "pull request", []), null);
});

test("with no line to go on, the failing test's file is enough to mention", () => {
  const p = pointAt(null, SPEC, files, "since")!;
  assert.equal(pointerNote(p, "main"), `The failing test is in ${SPEC}, a file that changed since the passed run.`);
  assert.match(pointerNote({ ...p, line: 4, by: "target" }, "main"), /in a file that changed on main since the passed run\.$/);
});
