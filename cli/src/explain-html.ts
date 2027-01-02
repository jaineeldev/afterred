// The web page for one explained run: the verdict first, then the evidence for it. It uses the same
// frame and colours as the repo report, and the same rules: nothing is loaded from the internet,
// everything from a log is escaped, and only links to GitHub are kept.

import { type Changes, type Explained, type Finding, type Label, MANY_COMMITS, MAX_FACTORS, baselineNote, baselineReason, factorLines, fromBaseNote, gap, noBaseline, nothingEarlier, num, runnerText, sameBranchNote, sameCodeNote, sameTestNote, targetNote } from "./explain.ts";
import { placeOf, pointerNote } from "./pointer.ts";
import { esc, href, shell, time } from "./html.ts";
import { ago, cut, day, plural, tidy } from "./render.ts";

/** The file name the page is saved as, like afterred-vitejs-vite-run-123456789.html. */
export const explainFile = (repo: string, runId: number) => `afterred-${repo.replace(/[^\w.-]+/g, "-")}-run-${runId}.html`;

const LABEL_CLASS: Record<Label, string> = {
  Confirmed: "confirmed",
  "Historical pattern": "history",
  "Possible factor": "factor",
  Unknown: "unknown",
};

const badge = (text: string, cls: string) => `<span class="badge ${cls}">${esc(text)}</span>`;
const label = (l: Label) => badge(l, LABEL_CLASS[l]);
const sep = `<span class="sep">·</span>`;
const runName = (n: number | null, id: number | null) => (n !== null ? `Run ${num(n)}` : id !== null ? `Run ${id}` : "The last passed run");

/** The changed file or line an error points at, linked to GitHub, with the line itself when it's known. */
function pointsAt(f: Finding, repo: string, sha: string, target: string): string {
  const p = f.pointsAt;
  if (!p) return "";
  const url = `https://github.com/${repo}/blob/${sha}/${p.path.split("/").map(encodeURIComponent).join("/")}${p.line === null ? "" : `#L${p.line}`}`;
  // The run's commit doesn't have main's newest version of a file, so that one isn't linked.
  const place = `<code>${esc(placeOf(p))}</code>`;
  const note = esc(pointerNote(p, target, "\0")).replace("\0", () => (p.by === "target" ? place : `<a href="${href(url)}">${place}</a>`));
  return `
        <p class="facts points">${label("Possible factor")}<span>${note}</span></p>${p.code ? `
        <pre class="changed"><span aria-hidden="true">+ </span>${esc(cut(p.code, 160))}</pre>` : ""}`;
}

function findingRow(f: Finding, i: number, now: number, earlier: boolean, repo: string, sha: string, target: string): string {
  const n = `<span class="num">${String(i + 1).padStart(2, "0")}</span>`;
  const open = `<a class="open" href="${href(f.url)}">Job log ↗</a>`;
  if (f.unreadable) {
    const why = f.unreadable === "missing" ? "GitHub no longer has this log." : f.unreadable === "unread" ? "This log couldn't be read, because GitHub didn't send it. Try again in a few minutes." : f.unreadable === "knock-on" ? "A file from another job or workflow was missing (\"Artifact not found\"), so that job probably failed first." : f.unreadable === "crashed" ? "The test runner crashed before it printed which test failed, so the real error isn't in this log." : "No error of its own. It usually failed because another job did.";
    return `
    <li class="row">${n}
      <div class="body">
        <p class="err">${esc(f.jobName)}</p>
        <p class="facts">${label("Unknown")}<span>${esc(why)}</span>${open}</p>
      </div>
    </li>`;
  }

  let status: string;
  if (f.earlierCommits) {
    const facts = [plural(f.earlierCommits, "earlier commit")];
    if (f.passedOnRerun) facts.push(`passed on re-run ${f.passedOnRerun}×`);
    if (f.firstSeen) facts.push(`first seen ${ago(f.firstSeen, now)}`);
    status = `${label("Historical pattern")}<span>${facts.map(esc).join(sep)}</span>`;
  } else if (!earlier) {
    status = `${label("Unknown")}<span>${esc(nothingEarlier(f))}</span>`;
  } else if (f.laterCommits) {
    status = `${badge("Started here", "new")}<span>then on ${esc(plural(f.laterCommits, "later commit"))}</span>`;
  } else {
    status = `${badge("New", "new")}<span>not seen on any earlier commit</span>`;
  }
  const step = f.step?.replace(/@[0-9a-f]{40}\b/, "");
  const where = [step ? `<span>in <code>${esc(step)}</code></span>` : "", `<span>${esc(f.jobName)}</span>`].filter(Boolean);
  return `
    <li class="row">${n}
      <div class="body">
        <p class="err">${esc(tidy(f.lines[0]))}</p>
        ${f.lines[1] ? `<p class="err more">${esc(tidy(f.lines[1]))}</p>` : ""}
        <p class="facts">${status}</p>${pointsAt(f, repo, sha, target)}
        ${f.sameBranchCommits ? `<p class="same-test">${esc(sameBranchNote(f.sameBranchCommits))}</p>` : ""}
        ${f.sameTestCommits ? `<p class="same-test">${esc(sameTestNote(f.sameTestCommits))}</p>` : ""}
        <p class="where">${where.join(sep)}${open}</p>
      </div>
    </li>`;
}

/** Most dots drawn above the verdict. More earlier commits than this still show the real count in words. */
const MAX_DOTS = 12;

/**
 * What sits above the verdict. When the answer rests on history (the error happened on earlier commits),
 * it draws that history: one amber dot per earlier commit, then a red one for this run. Otherwise a small
 * label says how sure the answer is, in the same words as the rest of the page.
 */
function verdictMark(e: Explained): string {
  const earlier = Math.max(0, ...e.findings.filter((f) => !f.unreadable).map((f) => f.earlierCommits));
  if (e.verdict.kind === "not-yours" && !e.sameCommitPassed && earlier > 0) {
    const dots = Array.from({ length: Math.min(earlier, MAX_DOTS) }, () => `<span class="hd"></span>`).join(`<span class="hdash"></span>`);
    const words = `${plural(earlier, "earlier commit")}, then this run`;
    return `<div class="history" role="img" aria-label="${esc(words)}">${dots}<span class="hdash"></span><span class="hd now"></span><span class="hwords">${esc(words)}</span></div>`;
  }
  const [text, cls] =
    e.verdict.kind === "not-yours" ? ["Confirmed", "pass"]
    : e.verdict.kind === "mixed" ? ["Some seen before", "amber"]
    : e.verdict.kind === "new" ? ["Not seen before", "red"]
    : ["Unknown", "muted"];
  return `<p class="kick ${cls}">Verdict · ${esc(text)}</p>`;
}

/** The two runs as a short trail: the last one that passed, the gap, then this one. Like the logo. */
function trail(e: Explained): string {
  const b = e.baseline!;
  const r = e.run;
  const ch = e.changes;
  const between = [
    b.sha === r.sha ? "same commit" : ch ? plural(ch.totalCommits, "commit") : null,
    ch ? (ch.filesCapped ? `${ch.files}+ files` : plural(ch.files, "file")) : null,
    e.target?.state === "moved" ? `+${e.target.changes!.totalCommits} on ${e.target.branch}` : e.target?.state !== "same" && ch?.fromBase ? `+${ch.fromBase.commits} from ${ch.fromBase.branch}` : null,
    gap(b.createdAt, r.createdAt),
  ].filter(Boolean) as string[];
  return `
      <div class="trail">
        <a class="stop" href="${href(b.url)}"><span class="pip pass"></span><b>${esc(runName(b.number, null))}</b><span>passed${b.onTarget ? ` on ${esc(b.onTarget)}` : ""} · ${esc(time(b.createdAt))}</span></a>
        <div class="gap"><span>${esc(between.join(" · "))}</span></div>
        <a class="stop" href="${href(r.url)}"><span class="pip fail"></span><b>${esc(runName(r.number, r.id))}</b><span>failed · ${esc(time(r.createdAt))}</span></a>
      </div>`;
}

/** Possible factors, then the newest commits. The author's name stays small: it's who to ask, not who to blame. */
function changeList(repo: string, ch: Changes): string {
  const weak = ch.totalCommits > MANY_COMMITS ? `<p class="hint">A lot changed between the two runs, so treat these as weak clues.</p>` : "";
  const factors = factorLines(ch);
  const factorList = factors.length
    ? `<ul class="factors">${factors
        .slice(0, MAX_FACTORS)
        .map((x) => `<li>${label("Possible factor")}<code>${esc(x)}</code></li>`)
        .join("")}${factors.length > MAX_FACTORS ? `<li class="hint">…and ${factors.length - MAX_FACTORS} more</li>` : ""}</ul>`
    : `<p class="plain">No dependency, lockfile or workflow changes.</p>`;
  const commits = ch.commits.length
    ? `<ul class="commits">${ch.commits
        .slice(0, 5)
        .map(
          (x) =>
            `<li><a href="${href(`https://github.com/${repo}/commit/${x.sha}`)}"><code>${esc(x.sha)}</code></a><span class="msg">${esc(cut(x.message, 90))}</span><span class="who">${esc(x.author)}</span></li>`,
        )
        .join("")}${ch.totalCommits > 5 ? `<li class="hint">…and ${ch.totalCommits - 5} more commits</li>` : ""}</ul>`
    : "";
  return `${weak}${factorList}${commits}`;
}

/** What changed on the branch a pull request merges into. */
function targetSection(e: Explained): string {
  const t = e.target;
  if (!t) return "";
  const body = t.state === "moved"
    ? `<p class="plain note">${esc(targetNote(t))}</p>${changeList(e.repo, t.changes!)}`
    : `<p class="facts">${label(t.state === "same" ? "Confirmed" : "Unknown")}<span>${esc(targetNote(t))}</span></p>`;
  return `
    <section>
      <header class="sh"><h2>What changed on ${esc(t.branch)}</h2></header>
      ${body}
    </section>`;
}

function changesSection(e: Explained): string {
  const b = e.baseline!;
  const r = e.run;
  let body: string;
  if (b.sha === r.sha) body = `<p class="plain">${esc(sameCodeNote(e))}</p>`;
  else if (!e.changes) body = `<p class="facts">${label("Unknown")}<span>${esc(e.changesProblem ?? "Couldn't read the changes.")}</span></p>`;
  else {
    const ch = e.changes;
    const notes: string[] = [];
    const note = fromBaseNote(ch, e.target, !!b.onTarget);
    if (note) notes.push(`<p class="plain note">${esc(note)}</p>`);
    if (ch.rebased) {
      notes.push(`<p class="facts">${label("Unknown")}<span>This branch was rebased or updated from another branch since that run, so the list includes commits from elsewhere.</span></p>`);
    }
    body = `${notes.join("")}${ch.totalCommits || !e.target ? changeList(e.repo, ch) : ""}`;
  }
  const rc = e.runner;
  const runner = rc
    ? `<ul class="factors runner"><li>${rc.changed ? label("Possible factor") : label("Confirmed")}<span>${
        rc.changed ? "Runner image changed:" : "Same runner image as the passed run:"
      }</span><code>${esc(runnerText(rc))}</code><span class="who">${esc(rc.job)}</span></li></ul>`
    : "";
  return `
    <section>
      <header class="sh"><h2>What changed since then</h2></header>
      ${runner}${body}
    </section>`;
}

export function explainHtml(e: Explained, now = Date.now()): string {
  const r = e.run;
  const parts: string[] = [];

  parts.push(`
    <section class="verdict ${e.verdict.kind}">
      ${verdictMark(e)}
      <p class="say">${esc(e.verdict.title)}</p>
      <p class="why">${esc(e.verdict.reason)}</p>
    </section>`);

  if (e.findings.length) {
    parts.push(`
    <section>
      <header class="sh"><h2>What failed <span class="count">${e.findings.length}</span></h2></header>
      <ol class="rows">${e.findings.map((f, i) => findingRow(f, i, now, e.history.earlier, e.repo, r.sha, e.target?.branch ?? "main")).join("")}</ol>
    </section>`);
  }

  if (e.sameCommitPassed) {
    parts.push(`
    <section>
      <header class="sh"><h2>Same commit</h2></header>
      <p class="facts">${label("Confirmed")}<span>Run ${esc(num(e.sameCommitPassed.number))} of “${esc(r.workflow)}” passed on this exact commit.</span><a class="open" href="${href(e.sameCommitPassed.url)}">Passed run ↗</a></p>
    </section>`);
  }

  if (e.failed) {
    if (!e.baseline) {
      parts.push(`
    <section>
      <header class="sh"><h2>Compared with</h2></header>
      <p class="plain">${esc(noBaseline(e).replace(/"(.*)"/, "“$1”"))}</p>
    </section>`);
    } else {
      const note = baselineNote(e);
      parts.push(`
    <section>
      <header class="sh">
        <h2>Compared with</h2>
        ${e.baseline.onTarget ? "" : `<p class="hint">${esc(baselineReason(e, `“${r.workflow}”`))}</p>`}
      </header>${e.baseline.onTarget ? `
      <p class="plain note">${esc(baselineReason(e, `“${r.workflow}”`))}</p>` : ""}
      ${trail(e)}${note ? `
      <p class="hint after">${esc(note)}</p>` : ""}
    </section>`);
      parts.push(changesSection(e), targetSection(e));
    }
  }

  const meta = [
    esc(e.repo),
    esc(r.workflow),
    `${esc(r.event)} on ${esc(r.branch)}`,
    r.title ? `“${esc(cut(r.title, 80))}”` : "",
    esc(ago(r.createdAt, now)),
    `<a href="${href(r.url)}">Open on GitHub ↗</a>`,
  ].filter(Boolean);

  const h = e.history;
  return shell({
    title: `AfterRed · ${e.repo} · ${runName(r.number, r.id).toLowerCase()}`,
    heading: runName(r.number, r.id),
    meta: meta.join(" · "),
    main: parts.join(""),
    notes: h.from && h.to ? [`History read: ${plural(h.runsRead, "failed run")}, ${day(h.from)} to ${day(h.to)}. Anything outside those dates isn't counted.`] : [],
    now,
    css: CSS,
  });
}

const CSS = `
:root { --pass: #4ADE80; --pass-line: #1F5132; --fail-line: #6B2A2A; }
@media (prefers-color-scheme: light) { :root { --pass: #15803D; --pass-line: #9AD8B0; --fail-line: #F3B4B4; } }

.verdict { margin: 36px 0 8px; padding: 30px 0 28px; border-top: 1px solid var(--line); border-bottom: 1px solid var(--line); }
.say { margin: 0 0 10px; font-size: 34px; line-height: 1.15; font-weight: 650; letter-spacing: -0.03em; }
.why { margin: 0; font-size: 17px; line-height: 1.5; color: var(--text-2); max-width: 54ch; }
.kick { margin: 0 0 14px; font: 12px var(--mono); letter-spacing: 0.08em; text-transform: uppercase; color: var(--muted); }
.kick.pass { color: var(--pass); }
.kick.amber { color: var(--amber); }
.kick.red { color: var(--red); }
.history { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin: 0 0 16px; }
.hd { flex: none; width: 9px; height: 9px; border-radius: 50%; background: var(--amber); }
.hd.now { width: 13px; height: 13px; background: var(--red); }
.hdash { flex: none; width: 8px; border-top: 2px solid var(--line-2); }
.hwords { margin-left: 8px; font: 12px var(--mono); color: var(--muted); }

.badge.confirmed { color: var(--pass); border-color: var(--pass-line); }
.badge.history { display: inline; margin: 0; color: var(--amber); border-color: var(--amber-line); }
.badge.factor { color: var(--purple); border-color: var(--purple-line); }
.badge.unknown { color: var(--muted); border-color: var(--line-2); }
.badge.new { color: var(--fail); border-color: var(--fail-line); }
.rows { border-top: 1px solid var(--line); }
section > .facts { margin-top: 0; }
.points span:not(.badge) { flex: 1 1 320px; min-width: 0; overflow-wrap: anywhere; }
.points code { font-size: 12.5px; }
.changed { margin: 8px 0 0; padding: 6px 10px; border-left: 2px solid var(--pass); font: 12.5px/1.5 var(--mono); color: var(--text); white-space: pre-wrap; overflow-wrap: anywhere; }
.changed span { color: var(--pass); }
.row .same-test { margin: 6px 0 0; font-size: 12.5px; color: var(--muted); }
section > .facts + .hint { margin-top: 8px; }
.plain { margin: 0; color: var(--text-2); font-size: 14px; }
.plain.note { margin-bottom: 12px; }
.meta a { white-space: nowrap; }

.trail { display: grid; grid-template-columns: auto 1fr auto; align-items: center; gap: 16px; padding: 18px 0; border-top: 1px solid var(--line); border-bottom: 1px solid var(--line); }
.stop { display: grid; grid-template-columns: auto auto; justify-content: start; column-gap: 10px; align-items: center; color: var(--text); }
.stop:hover { text-decoration: none; }
.stop:hover b { text-decoration: underline; }
.stop b { font-weight: 600; }
.stop span:last-child { grid-column: 2; font: 12px var(--mono); color: var(--muted); }
.pip { grid-row: span 2; width: 14px; height: 14px; border-radius: 50%; }
.pip.pass { border: 2.2px solid var(--text); }
.pip.fail { background: var(--red); width: 18px; height: 18px; }
.gap { position: relative; text-align: center; }
.gap::before { content: ""; position: absolute; left: 0; right: 0; top: 50%; border-top: 2px dashed var(--line-2); }
.gap span { position: relative; padding: 0 12px; background: var(--bg); font: 12px var(--mono); color: var(--muted); }

.factors, .commits { list-style: none; margin: 0; padding: 0; border-top: 1px solid var(--line); }
.factors li, .commits li { display: flex; gap: 12px; align-items: baseline; padding: 9px 0; border-bottom: 1px solid var(--line); font-size: 13px; min-width: 0; }
.factors code { color: var(--text-2); font-size: 12.5px; overflow-wrap: anywhere; }
.commits { margin-top: 22px; }
.commits code { font-size: 12.5px; }
.commits .msg { flex: 1; min-width: 0; color: var(--text-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.commits .who { color: var(--muted); font-size: 12.5px; white-space: nowrap; }
.runner { margin-bottom: 14px; }
.runner span:not(.badge) { color: var(--text-2); white-space: nowrap; }
.runner .who { margin-left: auto; color: var(--muted); font-size: 12.5px; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
.runner + .plain, .runner + .facts { margin-top: 0; }
.sh + .hint, section > .hint { margin: 0 0 12px; }
section > .hint.after { margin: 12px 0 0; }
li.hint { font-size: 12.5px; }

@media (max-width: 640px) {
  .say { font-size: 26px; }
  .trail { grid-template-columns: 1fr; gap: 10px; }
  .gap { text-align: left; }
  .gap::before { display: none; }
  .gap span { padding: 0 0 0 24px; }
}
`;
