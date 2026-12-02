// Shows what afterred-check would print, using logs the fingerprint spike already downloaded, so the
// output can be checked without a token or any GitHub requests.
//
//   node dev/preview.ts vitejs/vite
//   node dev/preview.ts vitejs/vite --html     saves the HTML report in dev/out/

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { type Failure, group } from "../src/check.ts";
import { extract } from "../src/fingerprint.ts";
import { html, reportFile } from "../src/html.ts";
import { COLOURS, text } from "../src/render.ts";

const CACHE = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "spike", "fingerprint", ".cache");
type SpikeJob = { repo: string; runId: number; workflow: string; branch: string; headSha: string; createdAt: string; jobId: number; jobName: string; url: string; passedOnRerun: boolean; log: string | null };

const repo = process.argv[2] ?? "vitejs/vite";
const jobs = (JSON.parse(readFileSync(join(CACHE, "jobs.json"), "utf8")) as SpikeJob[]).filter((j) => j.repo === repo);
const failures: Failure[] = jobs.map((j) => ({
  runId: j.runId,
  runUrl: j.url.replace(/\/job\/\d+$/, ""),
  workflow: j.workflow,
  branch: j.branch,
  headSha: j.headSha,
  createdAt: j.createdAt,
  jobId: j.jobId,
  jobName: j.jobName,
  url: j.url,
  passedOnRerun: j.passedOnRerun,
  extracted: j.log ? extract(readFileSync(join(CACHE, ...j.log.split(/[\\/]/)), "utf8")) : null,
}));
const runs = new Set(jobs.filter((j) => !j.passedOnRerun).map((j) => j.runId)).size;
const reruns = new Set(jobs.filter((j) => j.passedOnRerun).map((j) => j.runId)).size;
const report = group(repo, null, failures, runs, reruns);
if (process.argv.includes("--html")) {
  const out = join(dirname(fileURLToPath(import.meta.url)), "out");
  mkdirSync(out, { recursive: true });
  const file = join(out, reportFile(repo));
  writeFileSync(file, html(report));
  process.stdout.write(`Saved ${file}\n`);
} else {
  process.stdout.write(text(report, process.stdout.isTTY ? COLOURS : undefined, process.stdout.columns ?? 110));
}
