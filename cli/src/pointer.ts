// Does an error point at something that changed? It compares the file and line an error names with the
// changed lines. Only exact matches count: a tool can print "src/index.ts" from inside any package, so a
// path that only looks similar proves nothing, and no answer is better than the wrong line.

import { isVague } from "./fingerprint.ts";
import type { Comparison } from "./github.ts";
import { testOf } from "./html.ts";
import { tidy } from "./render.ts";

type ChangedFile = NonNullable<Comparison["files"]>[number];

export type Location = { path: string; line: number };

export type Pointer = {
  path: string;
  /** The line the error names. Null when only the failing test's file is known. */
  line: number | null;
  /** Whether that exact line changed, or only its file. */
  level: "line" | "file";
  /** Who changed it: the pull request, the branch it merges into, or just "since" the passed run. */
  by: "pull request" | "target" | "since";
  /** The changed line itself, when it's known. */
  code: string | null;
};

const ANSI = /\x1b\[[0-9;]*[A-Za-z]/g;
const TIMESTAMP = /^\uFEFF?\d{4}-\d\d-\d\dT[\d:.]+Z /;
// path/to/file.ts:79:23   file.ts(79,23)   File "pkg/mod.py", line 79
const LOCATION = /(?:^|[\s("'`<|=@])(?:\.\/)?((?:[\w@+~[\]-][\w@.+~[\]-]*\/|\.[\w-]+\/)*[\w@+~[\]-][\w@.+~[\]-]*\.[A-Za-z]\w{0,5})(?:["'], line |:|\()(\d+)/g;

/** The files and lines a log line names, as paths from the top of the repo. Dependencies are left out. */
export function locations(text: string): Location[] {
  const line = tidy(text.replace(ANSI, "").replace(TIMESTAMP, "").replace(/file:\/\/\/(?=[A-Za-z]:)|file:\/\//g, "")).replace(/\\/g, "/");
  return [...line.matchAll(LOCATION)].map((m) => ({ path: m[1], line: Number(m[2]) })).filter((l) => l.path.includes("/") && !/(^|\/)node_modules\/|^~/.test(l.path));
}

/** How far below an error to look for the place it happened. Test runners print that under the message. */
const LOOK_BELOW = 25;
/** A test's own line, passed or failed. Some tools put the script's name in front, like "astro:test:   ✖ name". */
const TEST_LINE = /^(?:\.\s+)?(?:[\w@./-]+:[\w:.-]*:?)?\s*(?:FAIL|PASS|✕|✖|×|✘|✗|✔|✓|▶)\s/;

/** The first place named by the error itself, or else just below it in the job's log. */
export function whereItPoints(lines: string[], log: string | null): Location | null {
  for (const l of lines) {
    // A test's line says where the test starts, which isn't where it failed.
    const [first] = TEST_LINE.test(l) ? [] : locations(l);
    if (first) return first;
  }
  const start = lines[0]?.trim();
  if (!log || !start || isVague(start)) return null;
  const clean = log.split(/\r?\n/).map((l) => l.replace(TIMESTAMP, "").replace(ANSI, ""));
  const at = clean.findIndex((l) => l.includes(start));
  if (at < 0) return null;
  for (const l of clean.slice(at + 1, at + 1 + LOOK_BELOW)) {
    // The next test or the next part of the log, so anything after it belongs to something else.
    if (l.startsWith("##[") || TEST_LINE.test(l)) return null;
    const [first] = locations(l);
    if (first) return first;
    // It happened at a place that can't be matched, so what comes after it isn't where the error is.
    if (/(?:^|[\s(])\.\.\/\S+:\d+/.test(l)) return null;
  }
  return null;
}

/** The failing test's file, from the error's first line, or null. */
export function testFileOf(lines: string[]): string | null {
  return testOf(lines)?.file ?? (TEST_LINE.test(lines[0] ?? "") ? (locations(lines[0])[0]?.path ?? null) : null);
}

/** The lines a patch added or changed, by their number in the new version of the file. */
export function changedLines(patch: string | undefined): Map<number, string> {
  const out = new Map<number, string>();
  let n = 0;
  for (const l of patch?.split("\n") ?? []) {
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(l);
    if (hunk) n = Number(hunk[1]);
    else if (l.startsWith("+")) out.set(n++, l.slice(1));
    else if (!l.startsWith("-") && !l.startsWith("\\")) n++;
  }
  return out;
}

/**
 * Whether these files include the place an error points at. `also` narrows it to lines that changed there
 * too, so a line the pull request changed before its last pass isn't called new.
 */
export function pointAt(where: Location | null, testFile: string | null, files: ChangedFile[], by: Pointer["by"], also: ChangedFile[] | null = null): Pointer | null {
  const find = (list: ChangedFile[], path: string) => list.find((f) => f.filename === path && f.status !== "removed");
  const hit = (path: string) => find(files, path) && (!also || find(also, path));
  if (where && hit(where.path)) {
    const code = changedLines(find(files, where.path)!.patch).get(where.line);
    const isNew = code !== undefined && (!also || changedLines(find(also, where.path)!.patch).has(where.line));
    return { path: where.path, line: where.line, level: isNew ? "line" : "file", by, code: isNew ? code.trim() : null };
  }
  const test = testFile?.replace(/\\/g, "/");
  return test && hit(test) ? { path: test, line: null, level: "file", by, code: null } : null;
}

/** The place, like src/cart.ts:12, or cart.ts:12 when it's short. */
export const placeOf = (p: Pointer, short = false) => `${short ? p.path.split("/").pop() : p.path}${p.line === null ? "" : `:${p.line}`}`;

/** The match in words. It says what lines up, never that the change caused the failure. */
export function pointerNote(p: Pointer, target: string, place = placeOf(p)): string {
  const who = p.by === "pull request" ? "this pull request changed" : p.by === "target" ? `that changed on ${target} since the passed run` : "that changed since the passed run";
  if (p.line === null) return `The failing test is in ${place}, a file ${who}.`;
  return `The error points at ${place}, ${p.level === "line" ? "a line" : "in a file"} ${who}.`;
}
