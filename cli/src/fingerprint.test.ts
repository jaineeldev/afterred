import { test } from "node:test";
import assert from "node:assert/strict";
import { extract, fingerprint, normalise, similarity } from "./fingerprint.ts";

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
