// A one-file HTML version of the report, to open in a browser. It loads nothing from the internet: no
// fonts, scripts or images, so opening it sends nothing anywhere.
//
// Everything that comes from a log is escaped and shown as text, never as HTML, because logs can
// contain anything.

import type { Failure, Group, Report } from "./check.ts";
import { ago, day, facts, fewRuns, headline, pct, plural, rerunNote, scope, tidy } from "./render.ts";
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

/** One mark per failed run: filled when its error also happened on another commit. */
function runStrip(r: Report): string {
  const repeats = new Map<number, boolean>();
  for (const g of r.groups) {
    for (const f of g.failures) {
      if (f.passedOnRerun) continue;
      repeats.set(f.runId, (repeats.get(f.runId) ?? false) || g.commits > 1);
    }
  }
  const cells = [...repeats.values()].sort((a, b) => Number(b) - Number(a));
  return `<div class="runs" role="img" aria-label="${esc(`${r.runsSeenBefore} of ${r.runsWithError} failed runs`)}">${cells
    .map((seen) => `<span class="${seen ? "cell seen" : "cell"}"></span>`)
    .join("")}</div>`;
}

/** Each run of a repeat failure as a dot on the report's time span. */
function timeline(g: Group, from: number, to: number): string {
  const runs = new Map<number, Failure>();
  for (const f of g.failures) if (!runs.has(f.runId) || f.passedOnRerun) runs.set(f.runId, f);
  const span = to - from;
  const dots = [...runs.values()].map((f) => {
    const x = span > 0 ? ((new Date(f.createdAt).getTime() - from) / span) * 100 : 50;
    const label = `${time(f.createdAt)} · commit ${f.headSha.slice(0, 7)} · ${f.jobName}${f.passedOnRerun ? " · passed on re-run" : ""}`;
    return `<a class="${f.passedOnRerun ? "dot rerun" : "dot"}" style="left:${x.toFixed(2)}%" href="${href(f.url)}" title="${esc(label)}" aria-label="${esc(label)}"></a>`;
  });
  return `<div class="track">${dots.join("")}</div>`;
}

function repeatRow(g: Group, i: number, from: number, to: number, now: number): string {
  const jobs = [...new Set(g.failures.map((f) => f.jobName))];
  const latest = g.failures[g.failures.length - 1];
  const step = g.step?.replace(/@[0-9a-f]{40}\b/, "");
  const badge = g.kind === "flaky" ? `<span class="badge flaky">Possibly flaky</span>` : `<span class="badge seen">Seen before</span>`;
  // Each part in its own span: in a flex row, the space after a bare "in" would be dropped.
  const where = [
    step ? `<span>in <code>${esc(step)}</code></span>` : "",
    `<span>${esc(jobs[0])}${jobs.length > 1 ? ` +${plural(jobs.length - 1, "other job")}` : ""}</span>`,
  ];
  return `
    <li class="row">
      <span class="num">${String(i + 1).padStart(2, "0")}</span>
      <div class="body">
        <p class="err">${esc(tidy(g.lines[0]))}</p>
        ${g.lines[1] ? `<p class="err more">${esc(tidy(g.lines[1]))}</p>` : ""}
        <p class="facts">${badge}<span>${facts(g, now).map(esc).join(`<span class="sep">·</span>`)}</span></p>
        ${timeline(g, from, to)}
        <p class="where">${where.filter(Boolean).join(`<span class="sep">·</span>`)}<a class="open" href="${href(latest.url)}">Latest job ↗</a></p>
      </div>
    </li>`;
}

export function html(r: Report, now = Date.now(), top = 10): string {
  const title = `AfterRed check · ${r.repo}`;
  const repeat = r.groups.filter((g) => g.kind !== "once");
  const once = r.groups.filter((g) => g.kind === "once");
  const from = r.from ? new Date(r.from).getTime() : now;
  const to = r.to ? new Date(r.to).getTime() : now;
  const notes: string[] = [];
  if (r.silent.length) notes.push(`${plural(r.silent.length, "job")} failed without an error of its own (usually a summary job waiting on others)`);
  if (r.missing) notes.push(`${plural(r.missing, "log")} GitHub no longer has`);

  // A big "0%", or a percentage of three runs, would look more certain than it is.
  const showPercent = r.runsSeenBefore > 0 && !fewRuns(r);
  let main: string;
  if (!r.jobsRead) {
    main = `<p class="empty">${r.runsRead ? "Couldn't read any failed jobs. GitHub may have deleted the logs." : "No failed runs found. Nice."}</p>`;
  } else {
    main = `
    <section class="lead${showPercent ? "" : " plain"}">
      ${showPercent ? `<p class="big">${pct(r.runsSeenBefore, r.runsWithError)}<span>%</span></p>` : ""}
      <div>
        <p class="claim">${esc(headline(r, false))}</p>
        ${runStrip(r)}
        <p class="key"><span class="cell seen"></span> error seen on another commit <span class="cell"></span> seen on this commit only</p>
      </div>
    </section>

    <section>
      <header class="sh">
        <h2>Keeps coming back <span class="count">${repeat.length}</span></h2>
        <p class="key"><span class="dot"></span> failed <span class="dot rerun"></span> failed, then passed on re-run</p>
      </header>
      ${
        repeat.length
          ? `<div class="axis"><span>${esc(time(r.from!))}</span><span>${esc(time(r.to!))}</span></div>
      <ol class="rows">${repeat.slice(0, top).map((g, i) => repeatRow(g, i, from, to, now)).join("")}</ol>
      ${repeat.length > top ? `<p class="more-note">…and ${repeat.length - top} more. Use --top to see them.</p>` : ""}`
          : `<p class="empty">Nothing keeps coming back: every failure here happened on one commit only.</p>`
      }
    </section>

    ${
      once.length
        ? `<section>
      <header class="sh">
        <h2>Seen on one commit only <span class="count">${once.length}</span></h2>
        <p class="hint">New, or not repeated yet. These are the ones most likely caused by that commit.</p>
      </header>
      <ul class="once">${once
        .map((g) => {
          const latest = g.failures[g.failures.length - 1];
          return `<li><code>${esc(tidy(g.lines[0]))}</code><a href="${href(latest.url)}">${esc(ago(g.lastSeen, now))} ↗</a></li>`;
        })
        .join("")}</ul>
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
  });
}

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

