import { test } from "node:test";
import assert from "node:assert/strict";
import { extract, fingerprint, hasError, normalise, similarity } from "./fingerprint.ts";

const log = (body: string) =>
  body
    .trim()
    .split("\n")
    .map((line, i) => `2026-11-29T10:00:${String(i).padStart(2, "0")}.1234567Z ${line.trim()}`)
    .join("\n");

const JEST_FAILURE = (ms: number, port: number, sha: string) =>
  log(`
    ##[group]Run actions/checkout@v4
    with: repository: acme/shop
    ##[endgroup]
    Syncing repository: acme/shop
    ##[group]Run npm test
    npm test
    shell: /usr/bin/bash -e {0}
    ##[endgroup]
    PASS src/cart.test.ts
    FAIL tests/checkout.integration.test.ts (${ms} ms)
      ✕ checkout › creates order (30012 ms)
      Error: connect ECONNREFUSED 127.0.0.1:${port}
          at /home/runner/work/shop/shop/src/payments/client.ts:88:13
    commit ${sha}
    ##[error]Process completed with exit code 1.
  `);

test("normalise removes what changes between runs", () => {
  assert.equal(
    normalise("Error: connect ECONNREFUSED 127.0.0.1:54321 at /home/runner/work/shop/shop/src/a.ts:88:13 after 412 ms"),
    "Error: connect ECONNREFUSED <ip> at <workspace>/src/a.ts:<n> after <dur>",
  );
  assert.equal(normalise("snapshot 3f9c2a1b differs from d41d8cd9"), "snapshot <hash> differs from <hash>");
  assert.equal(normalise("wrote /tmp/jest_abc123/out.json"), "wrote <tmp>");
});

test("extract finds the failing step and its error lines", () => {
  const e = extract(JEST_FAILURE(5021, 54321, "3f9c2a1b7"));
  assert.equal(e.step, "npm test");
  assert.equal(e.source, "pattern");
  assert.deepEqual(e.lines, [
    "FAIL tests/checkout.integration.test.ts (5021 ms)",
    "✕ checkout › creates order (30012 ms)",
    "Error: connect ECONNREFUSED 127.0.0.1:54321",
  ]);
});

test("the same failure on different runs gets the same fingerprint", () => {
  const a = extract(JEST_FAILURE(5021, 54321, "3f9c2a1b7"));
  const b = extract(JEST_FAILURE(4890, 61002, "a77e01c9d"));
  assert.equal(fingerprint(a), fingerprint(b));
  assert.equal(similarity(a, b), 1);
});

test("a different failure gets a different fingerprint", () => {
  const a = extract(JEST_FAILURE(5021, 54321, "3f9c2a1b7"));
  const b = extract(
    log(`
      ##[group]Run npm run lint
      ##[endgroup]
      src/cart.ts:12:5  error  'total' is assigned a value but never used  no-unused-vars
      ##[error]Process completed with exit code 1.
    `),
  );
  assert.notEqual(fingerprint(a), fingerprint(b));
});

test("specific error annotations win over pattern matching", () => {
  const e = extract(
    log(`
      ##[group]Run tsc --noEmit
      ##[endgroup]
      ##[error]src/cart.ts(12,5): error TS2322: Type 'string' is not assignable to type 'number'.
      ##[error]Process completed with exit code 2.
    `),
  );
  assert.equal(e.source, "annotation");
  assert.equal(e.step, "tsc --noEmit");
  assert.deepEqual(e.lines, ["src/cart.ts(12,5): error TS2322: Type 'string' is not assignable to type 'number'."]);
});

test("with no error-looking lines, it falls back to the last lines of the step", () => {
  const e = extract(
    log(`
      ##[group]Run ./scripts/check-size.sh
      ##[endgroup]
      bundle is 412 kB
      limit is 400 kB
      ##[error]Process completed with exit code 1.
    `),
  );
  assert.equal(e.source, "tail");
  assert.deepEqual(e.lines, ["bundle is 412 kB", "limit is 400 kB"]);
});

test("progress lines and Rust paths aren't mistaken for errors", () => {
  const e = extract(
    log(`
      ##[group]Run cargo nextest run
      cargo nextest run
      ##[endgroup]
      Compiling wait-timeout v0.2.1
      SKIP [         ] uv-build-frontend error::test::missing_distutils
      --- stderr ---
      FAIL [   3.201s] uv::lock lock_requires_python
      thread 'lock_requires_python' panicked at crates/uv/tests/lock.rs:812:5
      ##[error]Process completed with exit code 100.
    `),
  );
  assert.deepEqual(e.lines, ["FAIL [   3.201s] uv::lock lock_requires_python"]);
});

test("Windows paths, cross styles and bracketed timings read the same", () => {
  assert.equal(normalise("up to date with <ROOT>\\packages\\astro\\package.json"), normalise("up to date with <ROOT>/packages/astro/package.json"));
  assert.equal(normalise("✕ reuses the cache"), normalise("× reuses the cache"));
  assert.equal(normalise("FAIL test/a.test.ts (52.404 s)"), normalise("FAIL test/a.test.ts"));
  assert.equal(normalise("D:\\a\\vite\\vite\\packages\\vite\\src\\x.ts"), "<workspace>/packages/vite/src/x.ts");
});

test("an annotation that's only a hash or a divider isn't taken as the error", () => {
  const e = extract(
    log(`
      ##[group]Run node lint-commit.js
      ##[endgroup]
      ✖ subject may not end with full stop
      ##[error]# 9544428d5dfd54f21d3585939fe89d38e59cce24
      ##[error]Process completed with exit code 1.
    `),
  );
  assert.equal(e.source, "pattern");
  assert.deepEqual(e.lines, ["✖ subject may not end with full stop"]);
});

test("the same failure on Linux, macOS and Windows runners reads the same", () => {
  const linux = normalise("command (/home/runner/work/astro/astro/packages/vercel) /home/runner/setup-pnpm/node_modules/.bin/pnpm run build");
  const mac = normalise("command (/Users/runner/work/astro/astro/packages/vercel) /Users/runner/setup-pnpm/node_modules/.bin/pnpm run build");
  const windows = normalise("command (D:\\a\\astro\\astro\\packages\\vercel) C:\\Users\\runneradmin\\setup-pnpm\\node_modules\\.bin\\pnpm.CMD run build");
  assert.equal(linux, mac);
  assert.equal(linux, windows);
});

test("a specific error in two different steps is one problem, but a vague one isn't", () => {
  const shard = { step: "pnpm coverage:packages --shard=2/4", lines: ["TypeError: Cannot read properties of undefined (reading 'config')"], source: "pattern" as const };
  const merge = { ...shard, step: "pnpm coverage:packages:merge" };
  assert.equal(fingerprint(shard), fingerprint(merge));

  const build = { step: "pnpm run build", lines: ["command (/home/runner/work/astro/astro/packages/astro) pnpm run build exited (2)"], source: "pattern" as const };
  const lint = { ...build, step: "pnpm run lint" };
  assert.notEqual(fingerprint(build), fingerprint(lint));

  const tailA = { step: "make test", lines: ["Running 20 tests", "done"], source: "tail" as const };
  assert.notEqual(fingerprint(tailA), fingerprint({ ...tailA, step: "make build" }));
});

test("pnpm's package and script prefix doesn't change the fingerprint", () => {
  assert.equal(
    normalise(". ci:rust-test:         FAIL [   0.043s] ( 2815/19347) pnpm-cli wasm_command_inventory::check"),
    normalise("FAIL [   0.017s] ( 2809/22161) pnpm-cli wasm_command_inventory::check"),
  );
  assert.equal(normalise("Error: connect failed"), "Error: connect failed");
});

test("a long line that ends in a changing dump still matches", () => {
  const msg = "Preview tarball was not published within 30m. ".repeat(8);
  const a = { step: "wait", lines: [`${msg}"x-vercel-id":"iad1::iad1::wmw24-1"`], source: "pattern" as const };
  const b = { step: "wait", lines: [`${msg}"x-vercel-id":"sfo1::iad1::qp4vh-2"`], source: "pattern" as const };
  assert.equal(fingerprint(a), fingerprint(b));
});

test("when GitHub's annotation only says a command failed, the reason printed above it is used", () => {
  const e = extract(log(`
    ##[group]Run pnpm/setup@v5
    with: version: 11
    ##[endgroup]
    Lockfile is up to date, resolution step is skipped
    Error: ERR_PNPM_BROKEN_LOCKFILE
    × The lockfile at "/home/runner/work/vite/vite/pnpm-lock.yaml" is broken: duplicate mapping key
    ##[error]pnpm install --no-runtime exited with status 1
  `));
  assert.equal(e.source, "pattern");
  assert.deepEqual(e.lines, ["Error: ERR_PNPM_BROKEN_LOCKFILE", '× The lockfile at "/home/runner/work/vite/vite/pnpm-lock.yaml" is broken: duplicate mapping key']);
});

test("the real error comes before pnpm's summary that a command failed", () => {
  const e = extract(log(`
    ##[group]Run pnpm run typecheck
    pnpm run typecheck
    ##[endgroup]
    packages/vite typecheck: src/node/server/transformRequest.ts(378,34): error TS2345: Argument of type 'SourceMap' is not assignable.
    packages/vite typecheck: Failed
    [ELIFECYCLE] Command failed with exit code 1.
    Error: ERR_PNPM_RECURSIVE_RUN_FIRST_FAIL
    × "pnpm recursive run" failed in /home/runner/work/vite/vite/packages/vite
    ##[error]Process completed with exit code 1.
  `));
  assert.deepEqual(e.lines, ["packages/vite typecheck: src/node/server/transformRequest.ts(378,34): error TS2345: Argument of type 'SourceMap' is not assignable."]);
});

test("errors like TypeError are found, and the last lines skip 'command failed'", () => {
  const typeError = extract(log(`
    ##[group]Run pnpm run test-build
    ##[endgroup]
    ⎯⎯⎯ Unhandled Error ⎯⎯⎯
    TypeError: Map.groupBy is not a function
    ❯ formatErrorAttempts node_modules/.pnpm/vitest/dist/chunks/cli-api.js:9347:17
    [ELIFECYCLE] Command failed with exit code 1.
    ##[error]Process completed with exit code 1.
  `));
  assert.deepEqual(typeError.lines, ["TypeError: Map.groupBy is not a function"]);

  const tail = extract(log(`
    ##[group]Run pnpm api:check
    ##[endgroup]
    The public API lists are out of date.
    Run pnpm build, then pnpm api:update, and commit the changed api.txt files.
    ELIFECYCLE  Command failed with exit code 1.
    ##[error]Process completed with exit code 1.
  `));
  assert.equal(tail.source, "tail");
  assert.deepEqual(tail.lines, ["The public API lists are out of date.", "Run pnpm build, then pnpm api:update, and commit the changed api.txt files."]);
});

test("errors inside an action's own folded output are found", () => {
  const e = extract(log(`
    ##[group]Run pnpm/setup@v5
    with: version: 11
    ##[endgroup]
    ##[group]Installing dependencies
    Error: ERR_PNPM_BROKEN_LOCKFILE
    × The lockfile is broken: duplicate mapping key
    ##[endgroup]
    ##[error]pnpm install --no-runtime exited with status 1
  `));
  assert.deepEqual(e.lines, ["Error: ERR_PNPM_BROKEN_LOCKFILE", "× The lockfile is broken: duplicate mapping key"]);
});

test("a failed test leads, ahead of shutdown errors printed before it", async () => {
  const { testFirst } = await import("./fingerprint.ts");
  const lines = [
    'Error: transport was disconnected, cannot call "fetchModule"',
    "runnerError: Error: RunnerError",
    "FAIL serve playground/hmr-ssr/__tests__/hmr-ssr.spec.ts > hmr works correctly > accept dep",
    "Error: Timeout waiting for console logs",
  ];
  assert.deepEqual(testFirst(lines), [lines[2], lines[3], lines[0], lines[1]]);
  assert.deepEqual(testFirst(["× src/cart.test.ts > adds an item", "Error: boom"]), ["× src/cart.test.ts > adds an item", "Error: boom"]);
  assert.deepEqual(testFirst(["Error: disk full", "FAIL to read config"]), ["Error: disk full", "FAIL to read config"], "not a test file");

  const log = [
    "##[group]Run pnpm test",
    "pnpm test",
    "##[endgroup]",
    ...lines,
    "##[error]Process completed with exit code 1.",
  ].join("\n");
  assert.equal(extract(log).lines[0], lines[2]);
});

test("retry markers and deprecation warnings make way for the real error", () => {
  const log = (body: string[]) => ["##[group]Run pnpm test", "pnpm test", "##[endgroup]", ...body, "##[error]Process completed with exit code 1."].join("\n");

  const retried = extract(log([
    "FAIL   serve-bundled  playground/hmr/__tests__/hmr.spec.ts > accepts itself",
    "     run 3: FAIL",
    "     run 2: FAIL",
    "Error: Timeout waiting for browser logs",
  ]));
  assert.deepEqual(retried.lines, ["FAIL   serve-bundled  playground/hmr/__tests__/hmr.spec.ts > accepts itself", "Error: Timeout waiting for browser logs"]);

  const deprecated = extract(log([
    "`server.hmr.protocol` is deprecated. Use `server.ws.*` instead.",
    "Error: Failed to get bundle state",
  ]));
  assert.deepEqual(deprecated.lines, ["Error: Failed to get bundle state"]);

  // When a deprecation is all there is, it's still shown rather than nothing.
  assert.match(extract(log(["DeprecationWarning: Buffer() is deprecated", "Error: DeprecationWarning treated as error"])).lines.join(" "), /Deprecation/);
});

test("a test runner's timeout gives way to the line naming the test", () => {
  const run = (name: string) =>
    extract(
      log(`
        ##[group]Run pnpm test
        ##[endgroup]
         FAIL  test/src/${name}.test.ts > replication > ${name} works
        Error: Test timed out in 5000ms.
        ##[error]Error: Test timed out in 5000ms.
        ##[error]Process completed with exit code 1.
      `),
    );
  const a = run("snapshot_recovery");
  const b = run("schema_changes");
  assert.equal(a.lines[0], "FAIL  test/src/snapshot_recovery.test.ts > replication > snapshot_recovery works");
  assert.notEqual(fingerprint(a), fingerprint(b), "two different tests that both timed out");
  assert.equal(fingerprint(a), fingerprint(run("snapshot_recovery")));
});

// From Vite's Node 20 jobs. Vitest 5.1 uses Map.groupBy to print failed tests, and Node 20 doesn't have it.
const CRASH = [
  "⎯⎯⎯⎯⎯⎯ Unhandled Error ⎯⎯⎯⎯⎯⎯⎯",
  "TypeError: Map.groupBy is not a function or its return value is not iterable",
  " ❯ formatErrorAttempts node_modules/.pnpm/vitest@5.1.1/node_modules/vitest/dist/chunks/cli-api.js:12:3",
  " ❯ DotReporter.printTaskErrors node_modules/.pnpm/vitest@5.1.1/node_modules/vitest/dist/chunks/cli-api.js:40:9",
];
const stepLog = (...lines: string[]) =>
  ["##[group]Run pnpm run test-serve", "##[endgroup]", ...lines, "##[error]Process completed with exit code 1."].map((l) => `2026-12-31T10:00:00.1Z ${l}`).join("\n");

test("a test runner that crashes while printing results isn't the error that keeps coming back", () => {
  const hidden = extract(stepLog("Error: transport was disconnected, cannot call \"fetchModule\"", "⎯⎯⎯ Failed Tests 1 ⎯⎯⎯", ...CRASH));
  assert.equal(hidden.crashed, true);
  assert.deepEqual(hidden.lines, [CRASH[1]]);
  assert.equal(hasError(hidden), false, "different failures all end with this, so it's never matched");

  const named = extract(stepLog("FAIL playground/hmr/hmr.spec.ts > updates", "AssertionError: expected 1 to be 2", ...CRASH));
  assert.ok(!named.crashed, "the test was named before the crash");
  assert.deepEqual(named.lines, ["FAIL playground/hmr/hmr.spec.ts > updates", "AssertionError: expected 1 to be 2"]);

  const own = extract(stepLog("TypeError: Map.groupBy is not a function", " ❯ groupItems src/cart.ts:12:3"));
  assert.ok(hasError(own), "the same error in the project's own code is a real one");
});
