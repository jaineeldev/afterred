// Shows what afterred-check would print, using logs the fingerprint spike already downloaded, so the
// output can be checked without a token or any GitHub requests.
//
//   node cli/dev/preview.ts vitejs/vite

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { type Failure, group } from "../src/check.ts";
import { extract } from "../src/fingerprint.ts";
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
process.stdout.write(text(group(repo, null, failures, runs, reruns), process.stdout.isTTY ? COLOURS : undefined, process.stdout.columns ?? 110));
