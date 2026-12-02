// Measures how often the matching is right, using logs the fingerprint spike already downloaded.
// No token and no GitHub requests.
//
//   node dev/accuracy.ts pairs    writes dev/accuracy/pairs.md for a person to answer
//   node dev/accuracy.ts score    reads the answers and prints the results
//
// Two kinds of pair, mixed together so the person answering can't tell which is which:
//   - "grouped": two failures the tool gave the same fingerprint. If a person says they're different
//     problems, the tool wrongly joined them. This measures precision.
//   - "near miss": two failures with different fingerprints whose words overlap a lot. If a person says
//     they're the same problem, the tool wrongly split them. This finds missed matches.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { type Extracted, extract, fingerprint, normalise, similarity } from "../src/fingerprint.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const CACHE = join(HERE, "..", "..", "spike", "fingerprint", ".cache");
const OUT = join(HERE, "accuracy");
const PAIRS = join(OUT, "pairs.md");
const KEY = join(OUT, "key.json");
const PER_KIND = 25;
const MIN_SIMILARITY = 0.3;

type SpikeJob = { repo: string; runId: number; headSha: string; createdAt: string; jobId: number; jobName: string; url: string; log: string | null };
type Item = SpikeJob & { e: Extracted; fp: string };
type Pair = { kind: "grouped" | "near miss"; repo: string; a: Item; b: Item; similarity: number };
/** sameLines: the error lines match once normalised, so only the step differs. */
type Key = { pair: number; kind: Pair["kind"]; repo: string; similarity: number; sameLines: boolean; a: string; b: string }[];

function load(): Item[] {
  const jobs = JSON.parse(readFileSync(join(CACHE, "jobs.json"), "utf8")) as SpikeJob[];
  const items: Item[] = [];
  for (const j of jobs) {
    if (!j.log) continue;
    const e = extract(readFileSync(join(CACHE, ...j.log.split(/[\\/]/)), "utf8"));
    if (e.lines.length) items.push({ ...j, e, fp: fingerprint(e) });
  }
  return items;
}

/** Takes from each repo in turn, so one busy repo doesn't fill the whole sample. */
function spread(pairs: Pair[], n: number): Pair[] {
  const byRepo = new Map<string, Pair[]>();
  for (const p of pairs) byRepo.set(p.repo, [...(byRepo.get(p.repo) ?? []), p]);
  const queues = [...byRepo.values()];
  const picked: Pair[] = [];
  while (picked.length < n && queues.some((q) => q.length)) {
    for (const q of queues) if (q.length && picked.length < n) picked.push(q.shift()!);
  }
  return picked;
}

function groupedPairs(items: Item[]): Pair[] {
  const byFp = new Map<string, Item[]>();
  for (const i of items) byFp.set(i.fp, [...(byFp.get(i.fp) ?? []), i]);
  const pairs: Pair[] = [];
  // The oldest and newest time each repeat happened, on different commits where possible: the two most
  // likely to have drifted apart. Two matrix jobs from one run would be too easy.
  for (const fs of [...byFp.values()].filter((f) => f.length > 1).sort((x, y) => y.length - x.length)) {
    const sorted = [...fs].sort((x, y) => x.createdAt.localeCompare(y.createdAt));
    const a = sorted[0];
    const b = [...sorted].reverse().find((i) => i.headSha !== a.headSha) ?? sorted[sorted.length - 1];
    pairs.push({ kind: "grouped", repo: a.repo, a, b, similarity: similarity(a.e, b.e) });
  }
  return spread(pairs, PER_KIND);
}

function nearMisses(items: Item[]): Pair[] {
  const best = new Map<string, Pair>();
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i];
      const b = items[j];
      if (a.repo !== b.repo || a.fp === b.fp) continue;
      const s = similarity(a.e, b.e);
      if (s < MIN_SIMILARITY) continue;
      const id = [a.fp, b.fp].sort().join("-");
      if ((best.get(id)?.similarity ?? -1) < s) best.set(id, { kind: "near miss", repo: a.repo, a, b, similarity: s });
    }
  }
  return spread([...best.values()].sort((x, y) => y.similarity - x.similarity), PER_KIND);
}

/** A fixed shuffle, so the file comes out the same every time. */
function shuffle<T>(items: T[]): T[] {
  let seed = 2026;
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    const j = seed % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const sameLines = (a: Item, b: Item) => a.e.lines.map(normalise).join("\n") === b.e.lines.map(normalise).join("\n");

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function show(label: string, i: Item): string {
  return [
    `**${label}** · ${i.jobName} · ${i.createdAt.slice(0, 10)} · commit ${i.headSha.slice(0, 7)} · [log](${i.url})`,
    "",
    "```text",
    `step: ${i.e.step ?? "(unknown)"}`,
    ...i.e.lines.map((l) => cut(l, 220)),
    "```",
  ].join("\n");
}

function writePairs(force: boolean) {
  if (existsSync(PAIRS) && !force) {
    console.error(`${PAIRS} already exists, and may have answers in it. Use --force to replace it.`);
    process.exit(2);
  }
  const items = load();
  const pairs = shuffle([...groupedPairs(items), ...nearMisses(items)]);
  const body = pairs.map((p, n) =>
    [`## Pair ${n + 1} · ${p.repo}`, "", show("A", p.a), "", show("B", p.b), "", "Answer: ", ""].join("\n"),
  );
  const intro = [
    "# Are these the same problem?",
    "",
    "For each pair, write `same`, `different` or `unsure` after **Answer:**.",
    "",
    "Ask yourself: **would one fix make both failures go away?** If yes, they're the same problem, even if",
    "the wording, numbers or job names differ a little. If they'd need two separate fixes, they're different.",
    "",
    "Use `unsure` whenever you can't tell. That's fine, and it's better than guessing.",
    "",
    "---",
    "",
  ];
  mkdirSync(OUT, { recursive: true });
  writeFileSync(PAIRS, [...intro, ...body].join("\n"));
  const key: Key = pairs.map((p, n) => ({ pair: n + 1, kind: p.kind, repo: p.repo, similarity: Number(p.similarity.toFixed(2)), sameLines: sameLines(p.a, p.b), a: p.a.fp, b: p.b.fp }));
  writeFileSync(KEY, JSON.stringify(key, null, 2) + "\n");
  const grouped = pairs.filter((p) => p.kind === "grouped").length;
  console.log(`Wrote ${pairs.length} pairs (${grouped} the tool grouped, ${pairs.length - grouped} near misses) to ${PAIRS}`);
}

/** Reads each pair's answer from the file. Anything other than same, different or unsure counts as blank. */
function readAnswers(md: string): Map<number, "same" | "different" | "unsure"> {
  const answers = new Map<number, "same" | "different" | "unsure">();
  for (const block of md.split(/^## Pair /m).slice(1)) {
    const n = Number(block.match(/^(\d+)/)?.[1]);
    const a = block.match(/^Answer:[ \t]*(\w*)/im)?.[1]?.toLowerCase();
    if (n && (a === "same" || a === "different" || a === "unsure")) answers.set(n, a);
  }
  return answers;
}

function score() {
  if (!existsSync(PAIRS) || !existsSync(KEY)) {
    console.error("No pairs yet. Run: node dev/accuracy.ts pairs");
    process.exit(2);
  }
  const answers = readAnswers(readFileSync(PAIRS, "utf8"));
  const key = JSON.parse(readFileSync(KEY, "utf8")) as Key;
  const count = (kind: Pair["kind"], answer: string) => key.filter((k) => k.kind === kind && answers.get(k.pair) === answer);
  const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "n/a");

  const gSame = count("grouped", "same");
  const gDiff = count("grouped", "different");
  const nSame = count("near miss", "same");
  const nDiff = count("near miss", "different");
  const unsure = key.filter((k) => answers.get(k.pair) === "unsure").length;
  const blank = key.length - answers.size;

  console.log(`Answered ${answers.size - unsure} of ${key.length} pairs (${unsure} unsure, ${blank} blank).`);
  console.log("");
  console.log("WHEN THE TOOL GROUPED TWO FAILURES");
  console.log(`  Right: ${gSame.length} of ${gSame.length + gDiff.length} (${pct(gSame.length, gSame.length + gDiff.length)}). This is precision.`);
  if (gDiff.length) console.log(`  Wrongly joined: pairs ${gDiff.map((k) => k.pair).join(", ")}`);
  console.log("");
  console.log("WHEN THE TOOL KEPT TWO SIMILAR FAILURES APART");
  console.log(`  Actually the same problem: ${nSame.length} of ${nSame.length + nDiff.length} (${pct(nSame.length, nSame.length + nDiff.length)})`);
  if (nSame.length) {
    console.log(`  Wrongly split: pairs ${nSame.map((k) => k.pair).join(", ")}`);
    const byStep = nSame.filter((k) => k.sameLines);
    // Same error in a different step gets a different fingerprint on purpose. This shows whether that's right.
    if (byStep.length) console.log(`  ${byStep.length} of those had the same error lines and only a different step: pairs ${byStep.map((k) => k.pair).join(", ")}`);
  }
  console.log("");
  const found = gSame.length + nSame.length;
  console.log(`Of the ${found} pairs you said were the same problem, the tool grouped ${gSame.length} (${pct(gSame.length, found)}).`);
  console.log("That's only over these sampled pairs, so treat it as a rough guide to recall, not the real figure.");
}

const [cmd] = process.argv.slice(2);
if (cmd === "pairs") writePairs(process.argv.includes("--force"));
else if (cmd === "score") score();
else {
  console.error("Usage: node dev/accuracy.ts pairs | score");
  process.exit(2);
}
