// Pulls the error out of a GitHub Actions log,
// strips what changes between runs, and hashes what's left so the same failure gets the same fingerprint.

import { createHash } from "node:crypto";

export type Extracted = {
  /** The step that failed, from its "Run …" header, when the log shows one. */
  step: string | null;
  /** Up to three lines that describe the failure, as they appear in the log. */
  lines: string[];
  /** Where the lines came from: GitHub's own error annotations, error-looking lines, or the last lines of the step. */
  source: "annotation" | "pattern" | "tail" | "none";
  /** The test runner crashed while printing its results, so the log never says which tests failed. The lines are the crash. */
  crashed?: boolean;
};

const TIMESTAMP = /^﻿?\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z ?/;
// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;]*[A-Za-z]/g;

// Errors that only say "something failed", which every failure shares.
const GENERIC =
  /^(?:Process completed with exit code \d+\.?|The operation was canceled\.?|The job was cancelled.*|The runner has received a shutdown signal.*|The job running on runner .* has exceeded the maximum execution time.*)$/i;

const ERROR_PATTERNS: RegExp[] = [
  /\b[A-Za-z]*Error:/, // Error:, TypeError:, StructuredError: and so on
  /\berror(?:\[[A-Z]+\d+\])?:(?!:)/i, // not Rust paths like error::test
  /\berror TS\d+:/, // TypeScript
  /\bFAIL(?:ED|URE)?\b/,
  /[✕✖×✘]\s/,
  /AssertionError/,
  /\bpanic:/,
  /Traceback \(most recent call last\)/,
  /npm ERR!/,
  /\bERR_[A-Z_]{3,}/,
  /\bException\b/,
  /(?<![\w-])timed? ?out(?![\w-])/i, // not package names like wait-timeout
  /Segmentation fault/,
];

// Lines that can look like errors but are just progress: build tools listing packages, test runners
// listing skipped or passing tests, and section dividers.
const NOISE: RegExp[] = [
  /^(?:Compiling|Downloaded|Downloading|Checking|Fresh|Installed|Installing|Resolved|Prepared|Building|Updating|Locking|Adding)\s/,
  /^(?:SKIP|PASS|START|SLOW|RETRY)\b/,
  // Vitest's retry markers under a failed test ("run 2: FAIL"). They say it was retried, not why it failed.
  /^run \d+: (?:FAIL|PASS)$/,
  /^-{2,}\s*\w+\s*-{2,}$/,
];

const MAX_LINES = 3;

/** Log lines without GitHub's timestamps or terminal colours. */
export function cleanLines(raw: string): string[] {
  return raw.split(/\r?\n/).map((line) => line.replace(TIMESTAMP, "").replace(ANSI, "").trimEnd());
}

/** Has some words left once hashes, numbers and other run-to-run noise are taken out. */
const meaningful = (line: string) =>
  !NOISE.some((p) => p.test(line.trim())) && /[a-z]{3,}/i.test(normalise(line).replace(/<[a-z]+>/g, ""));

const looksLikeError = (line: string) => {
  const t = line.trim();
  return !NOISE.some((p) => p.test(t)) && ERROR_PATTERNS.some((p) => p.test(t));
};

/** A stack frame in a test runner's own reporter, like "❯ DotReporter.printTaskErrors node_modules/…/vitest/…". */
const REPORTER_FRAME = /^\s*(?:❯|at)\s+(?:async\s+)?\w*Reporter\.\w+/;

/**
 * An error thrown by the test runner while it was printing the results. Vitest 5.1 does this on Node 20
 * ("Map.groupBy is not a function") whenever any test fails, so different failures all end with the same error.
 */
const reporterCrash = (lines: string[], i: number) =>
  /^\s*[A-Za-z]*Error:/.test(lines[i]) && lines.slice(i + 1, i + 4).some((l) => REPORTER_FRAME.test(l));

/** Finds the step that failed and the lines that best describe why. */
/** A test runner's line for a failed test, like "FAIL playground/hmr/__tests__/hmr.spec.ts > …" or "× src/a.test.ts > …". */
export const TEST_FAIL = /(?:^|\s)(?:FAIL|[✗×✕✖])\s+(?:\S+\s+)?\S*\.(?:spec|test)\.[cm]?[jt]sx?\b/;

/**
 * Starts the lines at the first failed test, then its own error lines, so the test leads. Errors printed
 * before it, like Vitest's "Unhandled Errors" from shutting down (Vite's "transport was disconnected"),
 * come last, because they show up whenever a test run breaks and say little about which test failed.
 */
export function testFirst(lines: string[]): string[] {
  const k = lines.findIndex((l) => TEST_FAIL.test(l));
  return k > 0 ? [...lines.slice(k), ...lines.slice(0, k)] : lines;
}

export function extract(raw: string): Extracted {
  const lines = cleanLines(raw);
  const stepAt: (string | null)[] = [];
  const stepStart: number[] = [];
  const inHeader: boolean[] = [];
  let step: string | null = null;
  let start = 0;
  let header = false;

  lines.forEach((line, i) => {
    if (line.startsWith("##[group]")) {
      // Only a step's own "Run …" fold is a header (its settings and env). Other folds are output that
      // actions tuck away, like pnpm's install log, and can hold the real error.
      header = line.startsWith("##[group]Run ");
      if (header) {
        step = line.slice("##[group]Run ".length).trim().slice(0, 100);
        start = i;
      }
    } else if (line.startsWith("##[endgroup]")) {
      header = false;
    }
    stepAt[i] = step;
    stepStart[i] = start;
    inHeader[i] = header;
  });

  const annotations = lines
    .map((line, i) => ({ i, text: line.startsWith("##[error]") ? line.slice("##[error]".length).trim() : "" }))
    .filter((a) => a.text);

  // 1. GitHub's own error annotations, when they say more than "exit code 1" and aren't just a hash or a divider.
  const useful = annotations.filter((a) => !GENERIC.test(a.text) && meaningful(a.text));
  const telling = useful.filter((a) => !isVague(a.text));
  if (telling.length) {
    return { step: stepAt[telling[0].i], lines: unique(telling.map((a) => a.text)).slice(0, MAX_LINES), source: "annotation" };
  }
  // Annotations like "pnpm install exited with status 1" only say that something failed. The reason is
  // usually printed just above, so look there first and keep these in case nothing better turns up.
  const vagueAnnotation: Extracted | null = useful.length
    ? { step: stepAt[useful[0].i], lines: unique(useful.map((a) => a.text)).slice(0, MAX_LINES), source: "annotation" }
    : null;

  // 2. Error-looking lines inside the step that failed (the one that ends in "Process completed with exit code").
  //    Lines that say why come before lines that only say a command failed.
  const failedAt = annotations.length ? annotations[0].i : lines.length - 1;
  const from = annotations.length ? stepStart[failedAt] : 0;
  const body = (i: number) => !inHeader[i] && !lines[i].startsWith("##[") && lines[i].trim() !== "";
  const matches: string[] = [];
  let crash: string | null = null;
  for (let i = from; i < failedAt; i++) {
    if (!body(i) || !looksLikeError(lines[i])) continue;
    if (reporterCrash(lines, i)) crash ??= lines[i].trim();
    else matches.push(lines[i].trim());
  }
  const found = unique(matches);
  const why = testFirst(found.filter((l) => !isVague(l)));
  // Without a test's name, whatever else was printed can't be trusted to be why it failed.
  if (crash && !why.some((l) => TEST_FAIL.test(l))) return { step: stepAt[failedAt], lines: [crash], source: "pattern", crashed: true };
  if (why.length) return { step: stepAt[failedAt], lines: why.slice(0, MAX_LINES), source: "pattern" };
  if (vagueAnnotation) return vagueAnnotation;
  if (found.length) return { step: stepAt[failedAt], lines: found.slice(0, MAX_LINES), source: "pattern" };

  // 3. The last few lines the step printed before it failed, skipping ones like "ELIFECYCLE Command failed".
  const printed: string[] = [];
  for (let i = failedAt - 1; i >= from && printed.length < 20; i--) {
    if (body(i)) printed.unshift(lines[i].trim());
  }
  const saying = printed.filter((l) => !isVague(l));
  const tail = (saying.length ? saying : printed).slice(-MAX_LINES);
  if (tail.length) return { step: stepAt[failedAt], lines: tail, source: "tail" };

  return { step: stepAt[failedAt] ?? null, lines: [], source: "none" };
}

/** Replaces the parts of a line that change from run to run, so the same failure reads the same. */
export function normalise(line: string): string {
  return line
    // pnpm's recursive runs put the package and script in front, like ". ci:rust-test:   FAIL …".
    .replace(/^\S+ [\w:.-]+:\s{2,}/, "")
    .replace(/\\/g, "/") // Windows paths read the same as everyone else's
    .replace(/[✕✖×✘]/g, "×") // test runners draw the same cross differently
    .replace(/(\w)\.(?:cmd|exe|ps1|bat)\b/gi, "$1") // Windows names the same program pnpm.CMD
    // GitHub's machines keep things under a different home folder on Linux, macOS and Windows.
    .replace(/(?:\/home\/runner|\/Users\/runner|[A-Z]:\/Users\/runneradmin)(?=\/)(?!\/work\/)/g, "<home>")
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "<uuid>")
    .replace(/\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?/g, "<time>")
    .replace(/\b\d{1,2}:\d{2}:\d{2}(?:\.\d+)?\b/g, "<time>")
    .replace(/(?:\/home\/runner\/work|\/Users\/runner\/work|[A-Z]:\/a)\/[^/\s]+\/[^/\s]+/g, "<workspace>")
    .replace(/(?:\/tmp|\/private\/var\/folders|\/var\/folders|[A-Z]:\/Users\/[^/\s]+\/AppData\/Local\/Temp)[^\s:'"`)]*/gi, "<tmp>")
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?\b/g, "<ip>")
    .replace(/\b[0-9a-f]{7,64}\b/gi, (m) => (/\d/.test(m) && /[a-f]/i.test(m) ? "<hash>" : m))
    .replace(/\d+(?:\.\d+)?\s?(?:ms|s|sec|secs|seconds|m|min|minutes)\b/g, "<dur>")
    .replace(/\s*\(<dur>\)/g, "") // a timing in brackets comes and goes, so drop it
    .replace(/:\d+(?::\d+)?\b/g, ":<n>")
    .replace(/\b\d+(?:\.\d+)?\b/g, "<n>")
    .replace(/\s+/g, " ")
    .trim();
}

const MAX_FINGERPRINT_CHARS = 300;

// Lines that only say a command failed, not why. Checked after normalising.
const VAGUE: RegExp[] = [
  // Deprecation warnings are printed on every run, failing or not, so they rarely say why this one failed.
  /\bis deprecated\b/i,
  /DeprecationWarning/,
  /\bexited \(<n>\)$/, // pnpm: command (…) … exited (1)
  /\bexit(?:ed)? (?:with )?(?:code|status) <n>/i,
  /ERR_PNPM_RECURSIVE_RUN_FIRST_FAIL/,
  /"pnpm recursive run" failed/,
  /\bELIFECYCLE\b/,
  /^Error: uncaught$/,
  /^ERROR: Unexpected exit code/i,
  /^[\w-]+: failure$/, // a summary job listing which job failed
  /^(?:❯|at) .*node_modules\//, // stack frames inside a tool, not the code being tested
  // A test runner's timeout says nothing about which test, so different tests would all look alike.
  // The line naming the test ("FAIL a.test.ts > name") is the one to match on.
  /^(?:Error: )?(?:Test|Hook) timed out in <dur>\.?/,
  /^Exceeded timeout of <dur> for a (?:test|hook)/,
];

/**
 * True when the error lines say what went wrong, not just that something failed. Lines from the end of
 * the step (source "tail") don't count: they may not be the error at all.
 */
export function specific(e: Extracted): boolean {
  return e.source !== "tail" && e.lines.some((l) => !isVague(l));
}

/** A line that only says a command failed, not why. */
export function isVague(line: string): boolean {
  const n = normalise(line);
  return VAGUE.some((p) => p.test(n));
}

/**
 * A short, stable ID for a failure: its error lines, normalised, then hashed. The step is only part of
 * it when the lines are vague. The same specific error in two steps (a test shard, then the coverage
 * merge that reads its results) is one problem, but "exited (1)" in two steps usually isn't.
 */
/**
 * Playwright's list of failed tests, like "1) [Firefox] › e2e/read-receipts.spec.ts:200:5 › Read receipts › …".
 * The number and the project (browser or server) in front change from job to job for the same test.
 */
export const PLAYWRIGHT_TEST = /^\d+\)\s+(?:\[[^\]]+\]\s+›\s+)?(\S+?\.(?:spec|test)\.[cm]?[jt]sx?):\d+(?::\d+)?\s+›\s+(.+)$/;

/** A row of a results table that a summary or gate job prints, like "| typescript | success |". */
const STATUS_ROW = /^\|?\s*[^|]+\|\s*(?:success|failure|skipped|cancelled|neutral|passed|failed)\s*\|?$/i;

/**
 * Whether a job's lines describe an error. "tail" lines are only the last things a step printed, used
 * when nothing looked like an error. They can be real ("Preview tarball … was not published within 30m"),
 * but when they're only a summary job's status table or lines like "check-lint: failure", the job
 * failed because another one did. Those count like jobs with no error of their own, so they don't show
 * up as a problem that keeps coming back.
 */
export const hasError = (e: Extracted | null): boolean =>
  !!e &&
  e.lines.length > 0 &&
  !e.crashed &&
  !knockOn(e) &&
  !(e.source === "tail" && e.lines.every((l) => isVague(l) || STATUS_ROW.test(l.trim())));

/** "Artifact not found" and similar: a file another job or workflow should have uploaded wasn't there. */
const MISSING_ARTIFACT = [
  /\bArtifact not found\b/i,
  /Unable to find any artifacts\b/i,
  /\bno artifacts? (?:were )?found\b/i,
  /No files were found with the provided path\b.*No artifacts will be uploaded/i, // an upload with nothing to upload
];

/**
 * A job that failed only because a file from another job or workflow was missing. That job usually
 * failed first, so this one is a knock-on failure, not a problem of its own: re-running the first one
 * "fixes" it. These aren't matched, so they don't show up as repeats or as possibly flaky.
 */
export const knockOn = (e: Extracted | null): boolean =>
  !!e && e.lines.length > 0 && e.lines.every((l) => MISSING_ARTIFACT.some((p) => p.test(l)));

/**
 * Playwright lists a job's failed tests one per line ("1) [Firefox] › a.spec.ts:21:5 › suite › test"),
 * with no error under them. Each is its own problem, so a flaky test is matched wherever it comes in
 * the list. Anything else stays as one.
 */
export function split(e: Extracted): Extracted[] {
  if (e.lines.length < 2 || !e.lines.every((l) => PLAYWRIGHT_TEST.test(l.trim()))) return [e];
  return e.lines.map((l) => ({ ...e, lines: [l] }));
}

/** The lines that identify the problem. A Playwright test is matched on its file and name, whatever the project or place in the list. */
function identity(e: Extracted): string[] {
  const tests = e.lines.map((l) => PLAYWRIGHT_TEST.exec(l.trim()));
  if (tests[0] && tests.every(Boolean)) return [`${tests[0][1]} › ${tests[0][2]}`];
  return e.lines;
}

export function fingerprint(e: Extracted): string {
  // Very long lines often end in a dump (response headers, request IDs) that changes every run, so only
  // the start of each line counts.
  const parts = [specific(e) ? "*" : normalise(e.step ?? ""), ...identity(e).map((l) => normalise(l).slice(0, MAX_FINGERPRINT_CHARS))];
  return createHash("sha1").update(parts.join("\n")).digest("hex").slice(0, 12);
}

/** Word overlap between two normalised failures, from 0 (nothing shared) to 1 (identical). */
export function similarity(a: Extracted, b: Extracted): number {
  const words = (e: Extracted) => new Set(e.lines.map(normalise).join(" ").split(" ").filter(Boolean));
  const x = words(a);
  const y = words(b);
  if (!x.size && !y.size) return 1;
  let shared = 0;
  for (const w of x) if (y.has(w)) shared++;
  return shared / (x.size + y.size - shared);
}

function unique(items: string[]): string[] {
  return [...new Set(items)];
}
