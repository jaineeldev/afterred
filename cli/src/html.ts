// A one-file HTML version of the report, to open in a browser. It loads nothing from the internet: no
// fonts, scripts or images, so opening it sends nothing anywhere.
//
// Everything that comes from a log is escaped and shown as text, never as HTML, because logs can
// contain anything.

import { type Failure, type Group, type Report, passedSameCode } from "./check.ts";
import { PLAYWRIGHT_TEST } from "./fingerprint.ts";
import { ago, day, headline, logNotes, nothingRead, otherImageNote, otherRuns, plural, rerunNote, scope, signs, tidy } from "./render.ts";
import { VERSION } from "./version.ts";

/** The file name the report is saved as, like afterred-vitejs-vite.html. */
export const reportFile = (repo: string) => `afterred-${repo.replace(/[^\w.-]+/g, "-")}.html`;

export const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** Only links to GitHub are kept. Anything else becomes a dead link rather than a surprise. */
export const href = (url: string) => (/^https:\/\/github\.com\//.test(url) ? esc(url) : "#");

export const time = (iso: string) => {
  const d = new Date(iso);
  return `${day(iso)} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

const MARK = `<svg class="mark" viewBox="0 0 32 32" aria-hidden="true"><circle cx="6" cy="16" r="3.2" stroke="currentColor" stroke-width="2.2" fill="none"/><circle cx="15.2" cy="16" r="3.2" stroke="currentColor" stroke-width="2.2" fill="none"/><path d="M9.4 16H11.8M18.6 16H21" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="26" cy="16" r="4.6" fill="var(--red)"/></svg>`;

/** A repeat that failed this recently is "still failing". Older ones have gone quiet, and may be fixed. */
export const LIVE_MS = 24 * 60 * 60 * 1000;

/** One failure per run, newest first. A run's re-run pass wins, since it says the most. */
export function occurrences(g: Group): Failure[] {
  const runs = new Map<number, Failure>();
  for (const f of g.failures) if (!runs.has(f.runId) || passedSameCode(f)) runs.set(f.runId, f);
  return [...runs.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/**
 * A plain title for a repeat. A test failure ("FAIL … hmr.spec.ts > suite > test name") becomes the
 * test file and the test's own name, and the error line below it is shown on its own. Anything else
 * is titled by the step that failed, or the job, and all its lines are shown.
 */
/** The test a failure's first line names ("FAIL a.test.ts > suite > name", or a Playwright test), if any. */
export function testOf(lines: string[]): { file: string; name: string } | null {
  const first = tidy(lines[0] ?? "");
  const test = /^(?:FAIL|[✗×✕✖])\s+(?:\S+\s+)?(\S*?([\w.-]+\.(?:spec|test)\.[cm]?[jt]sx?))\s+>\s+(.+)$/.exec(first);
  if (test) return { file: test[1], name: test[3].split(/\s+>\s+/).pop()!.trim() };
  const pw = PLAYWRIGHT_TEST.exec(first.trim());
  if (pw) return { file: pw[1], name: pw[2].split(/\s+›\s+/).pop()!.trim() };
  return null;
}

export function titleOf(g: Group): { file: string | null; name: string; lines: string[] } {
  const lines = g.lines.map(tidy);
  const t = testOf(lines);
  // Playwright lists failed tests with no error under them; any others failed in the same job.
  const pw = lines.map((l) => PLAYWRIGHT_TEST.exec(l.trim()));
  if (t && pw[0] && pw.every(Boolean)) {
    const name = (m: RegExpExecArray) => m[2].split(/\s+›\s+/).pop()!.trim();
    return { ...t, lines: pw.slice(1).map((m) => `Also failed in that job: ${m![1]} › ${name(m!)}`) };
  }
  if (t) return { ...t, lines: lines.slice(1) };
  const step = g.step?.replace(/@[0-9a-f]{40}\b/, "");
  return { file: null, name: step ? `Step: ${step}` : g.failures[g.failures.length - 1].jobName, lines };
}

const MAX_SHOWN_LINES = 10;
const MAX_LINE = 240;

/**
 * Error lines as they're shown on the page. Some tools print a whole error as one line of escaped JSON,
 * with "\n" where the line breaks should be, so those are turned back into breaks. Very long lines are
 * shortened and only the first few lines are shown; the job log has the rest.
 */
export function readable(lines: string[]): string {
  const out = lines.flatMap((l) => (/\\n/.test(l) ? l.replace(/\\"/g, '"').split(/\\n/) : [l])).filter((l) => l.trim());
  const cut = out.slice(0, MAX_SHOWN_LINES).map((l) => (l.length > MAX_LINE ? `${l.slice(0, MAX_LINE - 1)}…` : l));
  if (out.length > MAX_SHOWN_LINES) cut.push(`… ${plural(out.length - MAX_SHOWN_LINES, "more line")} in the job log`);
  return cut.join("\n");
}

/**
 * What the jobs a repeat failed in have in common: one branch, one runner OS, one job. One branch is
 * only worth saying when the repo's failures came from several: a repeat that only ever failed on one
 * pull request's branch is more likely that change than something flaky.
 */
export function signals(g: Group, r?: Report): string[] {
  const jobs = [...new Set(g.failures.map((f) => f.jobName))];
  const oses = new Set(jobs.map((j) => /\b(windows|ubuntu|macos)(-[\w.]+)?/i.exec(j)?.[0].toLowerCase() ?? "?"));
  const out: string[] = [];
  const branches = new Set(g.failures.map((f) => f.branch));
  const repoBranches = new Set(r?.groups.flatMap((o) => o.failures.map((f) => f.branch)));
  if (g.commits > 1 && branches.size === 1 && repoBranches.size > 1) out.push(`all on branch ${[...branches][0]}`);
  // With one job, its name already says the OS.
  if (jobs.length > 1 && oses.size === 1 && !oses.has("?")) out.push(`all on ${[...oses][0]}`);
  out.push(jobs.length === 1 ? jobs[0] : `${jobs.length} jobs`);
  return out;
}

/** Failed runs per day (or per equal slice, over long spans), and whether any passed with no code change. */
export function perDay(g: Group, from: number, to: number): { n: number; noChange: boolean; label: string }[] {
  const DAY = 86_400_000;
  const start = new Date(from);
  start.setHours(0, 0, 0, 0);
  const days = Math.max(1, Math.ceil((to - start.getTime() + 1) / DAY));
  const size = days <= 14 ? DAY : Math.ceil(days / 14) * DAY;
  const count = Math.ceil(days / (size / DAY));
  const out = Array.from({ length: count }, (_, i) => ({ n: 0, noChange: false, label: day(new Date(start.getTime() + i * size).toISOString()) }));
  for (const f of occurrences(g)) {
    const b = out[Math.min(count - 1, Math.floor((new Date(f.createdAt).getTime() - start.getTime()) / size))];
    if (!b) continue;
    b.n++;
    if (passedSameCode(f)) b.noChange = true;
  }
  return out;
}

/** Each failed run sorted by the worst thing it shows: possibly flaky, then seen on another commit, then once. */
export function runSplit(r: Report): { flaky: number; recurring: number; once: number } {
  const kinds = new Map<number, Group["kind"]>();
  const rank = { flaky: 2, recurring: 1, once: 0 };
  for (const g of r.groups) {
    for (const f of g.failures) {
      if (f.passedOnRerun) continue;
      const k = kinds.get(f.runId);
      if (!k || rank[g.kind] > rank[k]) kinds.set(f.runId, g.kind);
    }
  }
  const out = { flaky: 0, recurring: 0, once: 0 };
  for (const k of kinds.values()) out[k]++;
  return out;
}

const commitLink = (repo: string, sha: string) =>
  `<a href="${href(`https://github.com/${repo}/commit/${sha}`)}"><code>${esc(sha.slice(0, 7))}</code></a>`;

function spark(g: Group, from: number, to: number): string {
  const days = perDay(g, from, to);
  const bars = days
    .map((d) => {
      const h = d.n ? Math.min(4 + d.n * 4, 22) : 2;
      const tip = `${d.label}: ${plural(d.n, "failed run")}${d.noChange ? ", passed with no code change" : ""}`;
      return `<span title="${esc(tip)}"><i style="height:${h}px" class="${d.n ? "on" : ""}${d.noChange ? " nc" : ""}"></i></span>`;
    })
    .join("");
  return `<div class="spark" role="img" aria-label="${esc(`Failed runs per day, ${days[0].label} to ${days[days.length - 1].label}`)}">${bars}</div>
      <div class="spark-days"><span>${esc(days[0].label)}</span><span>${esc(days[days.length - 1].label)}</span></div>`;
}

const RESULT = (f: Failure) =>
  f.otherImage
    ? `<td class="fail">failed, passed on a different runner image</td>`
    : f.passedOnRerun
    ? `<td class="nc">failed, passed on re-run</td>`
    : f.passedSameCommit
      ? `<td class="nc">failed, same commit passed</td>`
      : `<td class="fail">failed</td>`;

const MAX_ROWS = 30;

/** Other repeats of the same test that failed with a different error, so they can point at each other. */
export function sameTest(groups: Group[], g: Group): Group[] {
  const t = titleOf(g);
  if (!t.file) return [];
  return groups.filter((o) => o !== g && o.kind !== "once" && titleOf(o).file === t.file && titleOf(o).name === t.name);
}

function item(r: Report, g: Group, from: number, to: number, now: number, shown: Set<Group>): string {
  const t = titleOf(g);
  const occ = occurrences(g);
  const first = g.failures[0];
  const live = now - new Date(g.lastSeen).getTime() < LIVE_MS;
  const facts = [plural(g.commits, "commit"), plural(g.runs, "failed run")];
  const nc = g.passedOnRerun + g.passedSameCommit;
  if (nc) facts.push(`${nc} passed with no code change`);
  if (g.passedOtherImage) facts.push(otherImageNote(g));
  const s = signs(g);
  const badges = `${s.seenBefore ? `<span class="badge seen">seen before</span>` : ""}${s.possiblyFlaky ? `<span class="badge flaky">possibly flaky</span>` : ""}`;
  facts.push(`first ${ago(g.firstSeen, now)}`);
  const step = g.step?.replace(/@[0-9a-f]{40}\b/, "");
  const tags = [...signals(g, r).map(esc), ...(step && t.file ? [`<code>${esc(step)}</code>`] : []), `first on ${commitLink(r.repo, first.headSha)}`];
  for (const o of sameTest(r.groups, g)) {
    const id = `fp <code>${esc(o.fp)}</code>`;
    tags.push(`same test, other error: ${shown.has(o) ? `<a href="#fp-${esc(o.fp)}">${id}</a>` : id}`);
  }
  const rows = occ
    .slice(0, MAX_ROWS)
    .map(
      (f) =>
        `<tr><td>${esc(time(f.createdAt))}</td><td>${commitLink(r.repo, f.headSha)}</td><td class="job">${esc(f.jobName)}</td>${RESULT(f)}<td><a href="${href(f.url)}">log ↗</a></td></tr>`,
    )
    .join("");
  return `
    <li class="item ${g.kind}" id="fp-${esc(g.fp)}">
      <div class="main">
        <p class="title"><span class="mark-sq"></span><span>${t.file ? `<code>${esc(t.file)}</code> › ` : ""}${esc(t.name)}</span></p>
        ${t.lines.length ? `<pre class="err">${esc(readable(t.lines))}</pre>` :`<p class="err-none">The log has no error line under this test. Open a job log to see more.</p>`}
        ${g.failures.every((f) => f.extracted?.source === "tail") ? `<p class="err-none">No line here looks like an error. These are the last lines the step printed, so check a job log before trusting this one.</p>` : ""}
        <p class="facts">${badges}${facts.map(esc).join(`<span class="sep">·</span>`)}</p>
        <p class="tags">${tags.map((x) => `<span>${x}</span>`).join("")}</p>
      </div>
      <div class="side">
        <p class="status${live ? " live" : ""}"><i></i>Last failed ${esc(ago(g.lastSeen, now))}</p>
        ${spark(g, from, to)}
        <p class="fp">fp <code>${esc(g.fp)}</code></p>
      </div>
      <details class="occ"><summary>All ${plural(occ.length, "occurrence")}</summary>
        <table><thead><tr><th>When</th><th>Commit</th><th>Job</th><th>Result</th><th></th></tr></thead><tbody>${rows}</tbody></table>
        ${occ.length > MAX_ROWS ? `<p class="more-note">…and ${occ.length - MAX_ROWS} older.</p>` : ""}
      </details>
    </li>`;
}

function onceRow(g: Group, now: number): string {
  const t = titleOf(g);
  const latest = g.failures[g.failures.length - 1];
  const what = t.file ? `<code>${esc(t.file)}</code> › ${esc(t.name)}` : `<code>${esc(t.lines[0])}</code>`;
  return `<li><span>${what}</span><a href="${href(latest.url)}">${esc(ago(g.lastSeen, now))} ↗</a></li>`;
}

export function html(r: Report, now = Date.now(), top = 10): string {
  const title = `AfterRed check · ${r.repo}`;
  const repeat = r.groups.filter((g) => g.kind !== "once").slice(0, top);
  const more = r.groups.filter((g) => g.kind !== "once").length - repeat.length;
  const once = r.groups.filter((g) => g.kind === "once");
  const from = r.from ? new Date(r.from).getTime() : now;
  const to = r.to ? new Date(r.to).getTime() : now;
  const isLive = (g: Group) => now - new Date(g.lastSeen).getTime() < LIVE_MS;
  const live = repeat.filter(isLive);
  const quiet = repeat.filter((g) => !isLive(g));
  const notes: string[] = [];
  if (r.silent.length) notes.push(`${plural(r.silent.length, "job")} failed without an error line AfterRed could find (usually a summary or gate job)`);
  if (r.knockOn.length) notes.push(`${plural(r.knockOn.length, "job")} failed only because a file another job should have made wasn't there ("Artifact not found"), usually because that job failed first`);
  notes.push(...logNotes(r));

  const list = (gs: Group[]) => `<ol class="items">${gs.map((g) => item(r, g, from, to, now, new Set(repeat))).join("")}</ol>`;
  const split = runSplit(r);
  const bar = (n: number, cls: string) => (n ? `<span class="${cls}" style="flex:${n}"></span>` : "");

  let main: string;
  if (!r.jobsRead) {
    main = `<p class="empty">${esc(nothingRead(r))}${r.runsRead ? "" : " Nice."}</p>`;
  } else {
    main = `
    <section class="summary">
      <p class="claim">${esc(headline(r))}</p>${otherRuns(r) ? `
      <p class="claim-note">${esc(otherRuns(r))}</p>` : ""}
      ${r.runsWithError ? `<div class="bar" role="img" aria-label="${esc(`${split.flaky} possibly flaky, ${split.recurring} keep coming back, ${split.once} one commit only`)}">${bar(split.flaky, "nc")}${bar(split.recurring, "rc")}${bar(split.once, "on")}</div>
      <p class="legend"><span><i class="sq nc"></i>${split.flaky} possibly flaky</span><span><i class="sq rc"></i>${split.recurring} keep coming back</span><span><i class="sq on"></i>${split.once} one commit only</span>${live.length ? `<span class="right"><i class="dt"></i>${plural(live.length, "repeat")} failed in the last day</span>` : ""}</p>
      <p class="explain">Runs are counted once, by the strongest sign: <b>possibly flaky</b> means the same job passed with no code change at least once, and nothing shows it was on a different runner image; <b>keeps coming back</b> means the same error on more than one commit; <b>one commit only</b> is the most likely to be caused by that commit. Each error below is labelled with every sign it shows.</p>` : ""}
    </section>

    ${
      repeat.length
        ? `${live.length ? `<section><header class="sh"><h2>Still failing <span class="count">${live.length}</span></h2><p class="hint">Failed in the last 24 hours.</p></header>${list(live)}</section>` : ""}
    ${quiet.length ? `<section><header class="sh"><h2>${live.length ? "Quiet" : "Keeps coming back"} <span class="count">${quiet.length}</span></h2><p class="hint">${live.length ? "Not seen in the last 24 hours, so it may be fixed." : "None of these failed in the last 24 hours."}</p></header>${list(quiet)}</section>` : ""}
    ${more > 0 ? `<p class="more-note">…and ${more} more. Use --top to see them.</p>` : ""}`
        : `<p class="empty">Nothing keeps coming back: every failure here happened on one commit only.</p>`
    }

    ${
      once.length
        ? `<section>
      <header class="sh">
        <h2>One commit only <span class="count">${once.length}</span></h2>
        <p class="hint">New, or not repeated yet. The most likely to be caused by that commit.</p>
      </header>
      <ul class="once">${once.slice(0, 5).map((g) => onceRow(g, now)).join("")}</ul>
      ${once.length > 5 ? `<details class="all"><summary>Show all ${once.length}</summary><ul class="once">${once.slice(5).map((g) => onceRow(g, now)).join("")}</ul></details>` : ""}
    </section>`
        : ""
    }`;
  }

  return shell({
    title,
    heading: r.repo,
    meta: `${esc(scope(r).replace(/^a/, "A"))}${r.from ? ` · ${esc(day(r.from))} to ${esc(day(r.to!))}` : ""} · Read ${esc(plural(r.runsRead, "failed run"))} and ${esc(plural(r.jobsRead, "failed job"))}.${esc(rerunNote(r))}`,
    main,
    notes: notes.length ? [`Not counted: ${notes.join("; ")}.`] : [],
    now,
    css: REPORT_CSS,
  });
}

const REPORT_CSS = `
.summary { margin: 32px 0 8px; padding: 24px 0 22px; border-top: 1px solid var(--line); border-bottom: 1px solid var(--line); }
.summary .claim { margin: 0; font-size: 19px; font-weight: 600; letter-spacing: -0.01em; line-height: 1.4; max-width: 60ch; }
.summary .claim-note { margin: 6px 0 0; font-size: 12.5px; color: var(--muted); max-width: 70ch; }
.bar { display: flex; gap: 3px; height: 8px; margin: 16px 0 12px; }
.bar span { border-radius: 2px; }
.bar .nc, .sq.nc { background: var(--purple); } .bar .rc, .sq.rc { background: var(--amber); } .bar .on, .sq.on { background: var(--line-2); }
.legend { display: flex; flex-wrap: wrap; gap: 6px 20px; margin: 0; font-size: 13px; color: var(--text-2); }
.legend .right { margin-left: auto; }
.sq { display: inline-block; width: 9px; height: 9px; border-radius: 2px; margin-right: 7px; vertical-align: 0; }
.dt { display: inline-block; width: 7px; height: 7px; border-radius: 50%; margin-right: 6px; vertical-align: 1px; background: var(--fail); }
.explain { margin: 12px 0 0; font-size: 12.5px; color: var(--muted); max-width: 80ch; }
.explain b { font-weight: 600; color: var(--text-2); }

.items { list-style: none; margin: 0; padding: 0; border-top: 1px solid var(--line); }
.item { display: grid; grid-template-columns: minmax(0, 1fr) 170px; gap: 6px 28px; padding: 18px 0; border-bottom: 1px solid var(--line); }
.item .title { display: flex; align-items: baseline; margin: 0; font-size: 14.5px; font-weight: 600; line-height: 1.45; overflow-wrap: anywhere; }
.item .title code { font-size: 13.5px; font-weight: 500; color: var(--text-2); }
.mark-sq { flex: none; width: 8px; height: 8px; border-radius: 2px; margin-right: 10px; background: var(--amber); }
.item.flaky .mark-sq { background: var(--purple); }
.item .err { margin: 8px 0 0 18px; padding: 6px 10px; border-left: 2px solid var(--fail); font: 12.5px/1.5 var(--mono); color: var(--text); white-space: pre-wrap; overflow-wrap: anywhere; }
.err-none { margin: 8px 0 0 18px; font-size: 12.5px; color: var(--muted); }
.item .facts { gap: 6px 4px; margin: 10px 0 0 18px; font-size: 12.5px; color: var(--text-2); }
.item .facts .sep { margin: 0 6px; }
.item .facts .badge { margin-right: 4px; white-space: nowrap; }
.tags { display: flex; flex-wrap: wrap; gap: 6px; margin: 8px 0 0 18px; }
.tags span { font: 11.5px var(--mono); color: var(--muted); padding: 1px 7px; border: 1px solid var(--line-2); border-radius: 4px; overflow-wrap: anywhere; }
.tags code { color: var(--text-2); font-size: 11.5px; }
.tags a code { color: var(--link); }
.side { text-align: right; }
.status { margin: 0 0 10px; font-size: 12.5px; color: var(--muted); }
.status i { display: inline-block; width: 6px; height: 6px; border-radius: 50%; margin-right: 6px; vertical-align: 1px; border: 1.5px solid var(--muted); }
.status.live { color: var(--text); }
.status.live i { background: var(--fail); border-color: var(--fail); }
.spark { width: 100%; max-width: 170px; margin-left: auto; display: flex; gap: 2px; justify-content: flex-end; align-items: flex-end; height: 24px; }
.spark span { flex: 1 1 0; display: flex; align-items: flex-end; }
.spark i { display: block; width: 100%; background: var(--line-2); border-radius: 2px; }
.spark i.on { background: var(--fail); }
.spark i.nc { box-shadow: inset 0 3px 0 var(--purple); }
.spark-days { display: flex; justify-content: space-between; margin: 4px 0 0 auto; max-width: 170px; font: 10.5px var(--mono); color: var(--muted); }
.fp { margin: 10px 0 0; font-size: 11.5px; color: var(--muted); }
.fp code { color: var(--text-2); font-size: 11.5px; }
.occ { grid-column: 1 / -1; margin-left: 18px; }
.occ summary, .all summary { cursor: pointer; font-size: 12.5px; color: var(--link); list-style: none; }
.occ summary::-webkit-details-marker, .all summary::-webkit-details-marker { display: none; }
.occ summary::before, .all summary::before { content: "+ "; font-family: var(--mono); }
.occ[open] summary::before, .all[open] summary::before { content: "− "; }
.occ table { width: 100%; border-collapse: collapse; margin-top: 8px; }
.occ th { text-align: left; font: 500 10.5px var(--mono); text-transform: uppercase; letter-spacing: .05em; color: var(--muted); padding: 6px 12px 6px 0; border-bottom: 1px solid var(--line); }
.occ td { padding: 6px 12px 6px 0; border-bottom: 1px solid var(--line); color: var(--text-2); font: 12px var(--mono); white-space: nowrap; }
.occ td.job { white-space: normal; }
.occ td.fail { color: var(--fail); } .occ td.nc { color: var(--purple); }
.occ td:last-child { text-align: right; padding-right: 0; }
.occ .more-note { margin: 8px 0 0; }
.all { margin-top: 10px; }
.all .once { margin-top: 8px; }
.more-note { color: var(--muted); font-size: 13px; margin: 12px 0 0; }
.once li span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; color: var(--text-2); }
.once li code { font-size: 12.5px; }

@media (max-width: 640px) {
  .item { grid-template-columns: 1fr; }
  .side { text-align: left; }
  .spark { margin-left: 0; }
  .spark-days { margin-left: 0; }
  .occ td.job { display: none; }
  .legend .right { margin-left: 0; }
}
`;

/** The page around a report: the colours, the header and the footer. `meta` and `main` are HTML. */
export function shell(p: { title: string; heading: string; meta: string; main: string; notes: string[]; now: number; css?: string }): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<meta name="referrer" content="no-referrer">
<title>${esc(p.title)}</title>
<style>${CSS}${p.css ?? ""}</style>
</head>
<body>
<div class="page">
  <header class="top">
    <div class="brand">${MARK}<span>After<b>Red</b></span></div>
    <span class="tool">afterred-check ${esc(VERSION)}</span>
  </header>

  <h1>${esc(p.heading)}</h1>
  <p class="meta">${p.meta}</p>
  ${p.main}

  <footer>
    ${p.notes.map((n) => `<p>${esc(n)}</p>`).join("")}
    <p>Patterns, not proof. Logs were read on this computer and nothing was sent anywhere else.</p>
    <p>Made ${esc(time(new Date(p.now).toISOString()))} with <a href="https://github.com/jaineeldev/afterred">afterred-check</a>.</p>
  </footer>
</div>
</body>
</html>
`;
}

const CSS = `
:root {
  --bg: #0B0D10; --panel: #111418; --line: #1B2028; --line-2: #232A33;
  --text: #E7EAEE; --text-2: #C9CFD8; --muted: #98A2B3; --link: #60A5FA;
  --red: #EF4444; --fail: #F87171; --purple: #C4B5FD; --purple-line: #4C3F7A; --amber: #FCD34D; --amber-line: #5C4A1A;
  --sans: Geist, "Geist Sans", Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
  --mono: "Geist Mono", ui-monospace, "Cascadia Code", "SF Mono", Menlo, Consolas, monospace;
  color-scheme: dark;
}
@media (prefers-color-scheme: light) {
  :root {
    --bg: #FFFFFF; --panel: #F7F8FA; --line: #ECEEF2; --line-2: #DFE3E8;
    --text: #0F1216; --text-2: #2E3640; --muted: #5B6472; --link: #1D4ED8;
    --red: #DC2626; --fail: #DC2626; --purple: #6D28D9; --purple-line: #C4B5FD; --amber: #92400E; --amber-line: #F2C66D;
    color-scheme: light;
  }
}
* { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; }
body { margin: 0; background: var(--bg); color: var(--text); font: 15px/1.55 var(--sans); }
a { color: var(--link); text-decoration: none; }
a:hover { text-decoration: underline; }
code, .err { font-family: var(--mono); }
.page { max-width: 920px; margin: 0 auto; padding: 32px 24px 64px; }

.top { display: flex; align-items: center; justify-content: space-between; padding-bottom: 20px; border-bottom: 1px solid var(--line); }
.brand { display: flex; align-items: center; gap: 10px; font-weight: 700; letter-spacing: -0.02em; font-size: 17px; }
.brand b { color: var(--red); font-weight: 700; }
.mark { width: 26px; height: 26px; color: var(--text); }
.tool { font: 12px var(--mono); color: var(--muted); }

h1 { font-size: 30px; line-height: 1.2; letter-spacing: -0.025em; margin: 36px 0 6px; font-weight: 650; overflow-wrap: anywhere; }
.meta { color: var(--muted); margin: 0; font-size: 14px; }

.lead { display: grid; grid-template-columns: auto 1fr; gap: 28px; align-items: start; margin: 36px 0 8px; padding: 28px 0; border-top: 1px solid var(--line); border-bottom: 1px solid var(--line); }
.lead.plain { grid-template-columns: 1fr; }
.big { margin: 0; font-size: 64px; line-height: 0.9; font-weight: 650; letter-spacing: -0.04em; font-variant-numeric: tabular-nums; }
.big span { font-size: 30px; color: var(--muted); margin-left: 2px; letter-spacing: 0; }
.claim { margin: 0 0 14px; font-size: 17px; line-height: 1.45; color: var(--text); max-width: 46ch; }
.runs { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 10px; }
.cell { display: inline-block; width: 10px; height: 10px; border-radius: 2px; border: 1px solid var(--line-2); vertical-align: -1px; }
.cell.seen { background: var(--text-2); border-color: var(--text-2); }

section { margin-top: 40px; }
.sh { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 6px 16px; margin-bottom: 14px; }
h2 { margin: 0; font-size: 13px; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; color: var(--text-2); }
.count { color: var(--muted); font-weight: 500; margin-left: 6px; }
.key, .hint { margin: 0; font-size: 12.5px; color: var(--muted); }
.key .cell, .key .dot { position: static; margin: 0 4px 0 10px; }
.key .cell:first-child, .key .dot:first-child { margin-left: 0; }

.axis { display: flex; justify-content: space-between; margin-left: 44px; padding-bottom: 8px; font: 11.5px var(--mono); color: var(--muted); border-bottom: 1px solid var(--line); }
.rows { list-style: none; margin: 0; padding: 0; }
.row { display: grid; grid-template-columns: 44px 1fr; padding: 20px 0; border-bottom: 1px solid var(--line); }
.num { font: 12px var(--mono); color: var(--muted); padding-top: 3px; }
.body { min-width: 0; }
.err { margin: 0; font-size: 13.5px; line-height: 1.5; color: var(--text); overflow-wrap: anywhere; }
.err.more { color: var(--muted); margin-top: 2px; }
.facts { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; margin: 12px 0 0; font-size: 13px; color: var(--text-2); }
.sep { color: var(--line-2); margin: 0 7px; }
.badge { font-size: 12px; font-weight: 550; padding: 1px 8px; border-radius: 999px; border: 1px solid; }
.badge.flaky { color: var(--purple); border-color: var(--purple-line); }
.badge.seen { color: var(--amber); border-color: var(--amber-line); }
.track { position: relative; height: 18px; margin: 14px 0 4px; border-bottom: 1px dashed var(--line-2); }
.dot { position: absolute; bottom: -5px; width: 10px; height: 10px; margin-left: -5px; border-radius: 50%; background: var(--fail); box-shadow: 0 0 0 2px var(--bg); display: inline-block; }
.key .dot { box-shadow: none; vertical-align: -1px; }
.dot.rerun { background: var(--purple); }
a.dot:hover { transform: scale(1.3); text-decoration: none; }
.where { display: flex; flex-wrap: wrap; align-items: baseline; margin: 12px 0 0; font-size: 12.5px; color: var(--muted); }
.where code { font-size: 12px; color: var(--text-2); }
.open { margin-left: auto; padding-left: 16px; white-space: nowrap; }
.more-note { color: var(--muted); font-size: 13px; margin: 12px 0 0 44px; }

.once { list-style: none; margin: 0; padding: 0; border-top: 1px solid var(--line); }
.once li { display: flex; gap: 16px; justify-content: space-between; align-items: baseline; padding: 9px 0; border-bottom: 1px solid var(--line); font-size: 13px; }
.once code { color: var(--text-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.once a { white-space: nowrap; font-size: 12.5px; }

.empty { color: var(--muted); margin: 32px 0; }
footer { margin-top: 48px; padding-top: 18px; border-top: 1px solid var(--line); font-size: 12.5px; color: var(--muted); }
footer p { margin: 0 0 6px; }

@media (max-width: 640px) {
  .page { padding: 20px 16px 48px; }
  h1 { font-size: 24px; }
  .lead { grid-template-columns: 1fr; gap: 14px; }
  .big { font-size: 52px; }
  .row, .axis { grid-template-columns: 30px 1fr; }
  .row { grid-template-columns: 30px 1fr; }
  .axis { margin-left: 30px; }
  .more-note { margin-left: 30px; }
  .open { margin-left: 0; padding-left: 0; width: 100%; margin-top: 6px; }
}
`;

