// Fingerprints every cached failed job and writes out/report.md: how often failures repeat, and whether
// the fingerprints group the right things together.
//
//   node spike/fingerprint/analyse.ts

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Job } from "./collect.ts";
import { type Extracted, extract, fingerprint, normalise, similarity } from "./lib.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const CACHE = join(HERE, ".cache");
const OUT = join(HERE, "out");
const META = join(CACHE, "jobs.json");

if (!existsSync(META)) {
  console.error("No jobs cached yet. Run node spike/fingerprint/collect.ts first.");
  process.exit(1);
}

type Failure = Job & { extracted: Extracted; fp: string };

const jobs = (JSON.parse(readFileSync(META, "utf8")) as Job[]).filter((j) => j.log);
const failures: Failure[] = jobs.map((job) => {
  const extracted = extract(readFileSync(join(CACHE, ...job.log!.split(/[\\/]/)), "utf8"));
  return { ...job, extracted, fp: fingerprint(extracted) };
});

// Jobs with no error of their own, like a summary job that fails because another job did. Matching
// them would only say "both printed nothing", so they're counted but left out of the groups.
const silent = failures.filter((f) => !f.extracted.lines.length);

// Groups of the same fingerprint within a repo (a failure only repeats inside its own project).
const groups = new Map<string, Failure[]>();
for (const f of failures.filter((x) => x.extracted.lines.length)) {
  const key = `${f.repo} ${f.fp}`;
  groups.set(key, [...(groups.get(key) ?? []), f]);
}
const sorted = [...groups.values()].sort((a, b) => b.length - a.length);

// Would a looser match join groups the exact hash keeps apart? A sign normalisation is missing something.
const nearMisses: [Failure[], Failure[], number][] = [];
for (let i = 0; i < sorted.length; i++) {
  for (let j = i + 1; j < sorted.length; j++) {
    const a = sorted[i];
    const b = sorted[j];
    if (a[0].repo !== b[0].repo || !a[0].extracted.lines.length) continue;
    const s = similarity(a[0].extracted, b[0].extracted);
    if (s >= 0.8) nearMisses.push([a, b, s]);
  }
}

const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 100)}%` : "–");
const md = (s: string) => s.replace(/\|/g, "\\|").replace(/`/g, "'").slice(0, 160);
const commits = (g: Failure[]) => new Set(g.map((f) => f.headSha)).size;

const repos = [...new Set(failures.map((f) => f.repo))];
const out: string[] = [];
out.push(`# Fingerprinting spike report`, ``, `Generated ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC from ${failures.length} failed jobs in ${repos.length} repos.`, ``);

// The headline numbers.
const repeating = sorted.filter((g) => g.length > 1);
const inRepeats = repeating.reduce((n, g) => n + g.length, 0);
const acrossCommits = repeating.filter((g) => commits(g) > 1);
const rerun = failures.filter((f) => f.passedOnRerun);
const rerunMatched = rerun.filter((f) => (groups.get(`${f.repo} ${f.fp}`)?.length ?? 0) > 1);
const extractedOk = failures.filter((f) => f.extracted.lines.length);

// Per run rather than per job, so a matrix of 10 jobs failing the same way counts once.
const runKey = (f: Failure) => `${f.repo} ${f.runId}`;
const runs = new Map<string, Failure[]>();
for (const f of extractedOk) runs.set(runKey(f), [...(runs.get(runKey(f)) ?? []), f]);
const seenElsewhere = (f: Failure) => commits(groups.get(`${f.repo} ${f.fp}`) ?? []) > 1;
const runsSeenBefore = [...runs.values()].filter((fs) => fs.some(seenElsewhere));

out.push(`## Summary`, ``);
out.push(`| | |`, `|---|---|`);
out.push(`| Failed jobs analysed | ${failures.length} |`);
out.push(`| Error found in the log | ${extractedOk.length} (${pct(extractedOk.length, failures.length)}) |`);
out.push(`| No error of its own (left out of matching) | ${silent.length} |`);
out.push(`| **Failed runs whose failure also happened on another commit** | **${runsSeenBefore.length} of ${runs.size} (${pct(runsSeenBefore.length, runs.size)})** |`);
out.push(`| Distinct fingerprints | ${groups.size} |`);
out.push(`| Jobs whose failure happened more than once | ${inRepeats} (${pct(inRepeats, extractedOk.length)}) |`);
out.push(`| Repeating failures seen on more than one commit | ${acrossCommits.length} of ${repeating.length} |`);
out.push(`| Failed, then passed on re-run (no code change) | ${rerun.length} |`);
out.push(`| …of those, matched to another failure | ${rerunMatched.length} (${pct(rerunMatched.length, rerun.length)}) |`);
out.push(`| Group pairs a looser match would join | ${nearMisses.length} |`, ``);

out.push(`## By repo`, ``);
out.push(`| Repo | Failed jobs | Fingerprints | Runs seen on another commit | Annotation / pattern / tail / none |`, `|---|---|---|---|---|`);
for (const repo of repos) {
  const fs = failures.filter((f) => f.repo === repo);
  const gs = sorted.filter((g) => g[0].repo === repo);
  const rs = [...runs.values()].filter((r) => r[0].repo === repo);
  const rep = rs.filter((r) => r.some(seenElsewhere)).length;
  const by = (s: string) => fs.filter((f) => f.extracted.source === s).length;
  out.push(`| ${repo} | ${fs.length} | ${gs.length} | ${rep} of ${rs.length} (${pct(rep, rs.length)}) | ${by("annotation")} / ${by("pattern")} / ${by("tail")} / ${by("none")} |`);
}
out.push(``);

out.push(`## Most repeated failures`, ``);
out.push(`Check each group: are these really the same failure?`, ``);
for (const g of repeating.slice(0, 15)) {
  const f = g[0];
  out.push(`### ${g.length}× in ${f.repo} · \`${f.fp}\``, ``);
  out.push(`- **Step:** ${md(f.extracted.step ?? "unknown")}`);
  out.push(`- **Commits:** ${commits(g)} · **passed on re-run:** ${g.filter((x) => x.passedOnRerun).length} · **jobs:** ${md([...new Set(g.map((x) => x.jobName))].slice(0, 3).join(", "))}`);
  out.push(`- **Error:**`, ...f.extracted.lines.map((l) => `  - \`${md(l)}\``));
  out.push(`- **Runs:** ${g.slice(0, 5).map((x, i) => `[${i + 1}](${x.url})`).join(" · ")}`, ``);
}

out.push(`## Near misses`, ``);
out.push(`Different fingerprints that look almost the same. Each one is something normalisation should probably handle.`, ``);
for (const [a, b, s] of nearMisses.slice(0, 15)) {
  out.push(`- **${a[0].repo}**, ${Math.round(s * 100)}% similar:`);
  out.push(`  - ${a.length}× \`${md(a[0].extracted.lines.map(normalise).join(" ⏎ "))}\``);
  out.push(`  - ${b.length}× \`${md(b[0].extracted.lines.map(normalise).join(" ⏎ "))}\``);
}
if (!nearMisses.length) out.push(`None found.`);
out.push(``);

out.push(`## Spot check`, ``);
out.push(`Twelve random failures, to judge whether the extracted lines really describe each failure. Open the run to compare.`, ``);
const sample = [...failures].sort(() => Math.random() - 0.5).slice(0, 12);
for (const f of sample) {
  out.push(`- [${f.repo} · ${md(f.jobName)}](${f.url}) · ${f.extracted.source}`);
  out.push(...(f.extracted.lines.length ? f.extracted.lines.map((l) => `  - \`${md(l)}\``) : [`  - (nothing found)`]));
}
out.push(``);

mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, "report.md"), out.join("\n"));
writeFileSync(
  join(OUT, "results.json"),
  JSON.stringify(
    failures.map(({ repo, runId, attempt, jobId, jobName, url, headSha, passedOnRerun, fp, extracted }) => ({
      repo, runId, attempt, jobId, jobName, url, headSha, passedOnRerun, fp, ...extracted,
    })),
    null,
    2,
  ),
);
console.log(`${failures.length} failed jobs, ${groups.size} fingerprints. ${runsSeenBefore.length} of ${runs.size} failed runs (${pct(runsSeenBefore.length, runs.size)}) had a failure also seen on another commit.`);
console.log(`Report: spike/fingerprint/out/report.md`);
