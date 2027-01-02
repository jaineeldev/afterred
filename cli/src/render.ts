// Turns a report into what the person reads: plain text for the terminal, Markdown to paste into an
// issue, or JSON for scripts.

import type { Failure, Group, Report } from "./check.ts";

type Style = (s: string) => string;
export type Colours = { bold: Style; dim: Style; red: Style; purple: Style; amber: Style; green: Style };

const code = (open: number, close: number): Style => (s) => `\x1b[${open}m${s}\x1b[${close}m`;
export const COLOURS: Colours = {
  bold: code(1, 22),
  dim: code(2, 22),
  red: code(31, 39),
  purple: code(35, 39),
  amber: code(33, 39),
  green: code(32, 39),
};
const plain: Style = (s) => s;
export const NO_COLOURS: Colours = { bold: plain, dim: plain, red: plain, purple: plain, amber: plain, green: plain };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const day = (iso: string) => {
  const d = new Date(iso);
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
};

export function ago(iso: string, now = Date.now()): string {
  const mins = Math.round((now - new Date(iso).getTime()) / 60000);
  if (mins < 2) return "just now";
  if (mins < 60) return `${mins} minutes ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return hours === 1 ? "1 hour ago" : `${hours} hours ago`;
  const days = Math.round(hours / 24);
  if (days < 31) return days === 1 ? "yesterday" : `${days} days ago`;
  return `on ${day(iso)}`;
}

/** Shortens GitHub runner paths for reading: the checkout folder goes, and the runner's home becomes ~. */
export function tidy(line: string): string {
  return line
    .replace(/(?:\/home\/runner\/work|\/Users\/runner\/work|[A-Z]:[\\/]a)[\\/][^\\/\s]+[\\/][^\\/\s:'"`)]+[\\/]?/g, "")
    .replace(/(?:\/home\/runner|\/Users\/runner|[A-Z]:[\\/]Users[\\/]runneradmin)(?=[\\/])/g, "~");
}

/** A long line over at most two rows, so the end of a message (often the part that differs) still shows. */
export function wrap(s: string, width: number): string[] {
  const t = s.replace(/\s+/g, " ").trim();
  if (t.length <= width) return [t];
  const at = t.lastIndexOf(" ", width);
  const split = at > width * 0.6 ? at : width;
  return [t.slice(0, split).trimEnd(), cut(t.slice(split), width)];
}

export const pct = (n: number, d: number) => (d ? Math.round((n / d) * 100) : 0);
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const cut = (s: string, width: number) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > width ? `${t.slice(0, Math.max(width - 1, 10))}…` : t;
};

export function scope(r: Report) {
  return r.branch ? `branch ${r.branch}` : "all branches";
}

// Below this many failed runs, a percentage says very little, so the report says so.
export const FEW_RUNS = 10;
export const fewRuns = (r: Report) => r.runsWithError > 0 && r.runsWithError < FEW_RUNS;

export function headline(r: Report, withPercent = true): string {
  const n = r.runsWithError;
  if (!n) return "";
  const few = fewRuns(r) ? " That's too few runs to say much yet." : "";
  if (!r.runsSeenBefore) {
    const none = n === 1
      ? "The 1 failed run had an error that didn't happen on any other commit."
      : `None of the ${n} failed runs had an error that also happened on another commit.`;
    return none + few;
  }
  const percent = withPercent && !fewRuns(r) ? ` (${pct(r.runsSeenBefore, n)}%)` : "";
  return `${r.runsSeenBefore} of ${plural(n, "failed run")}${percent} failed with an error that also happened on another commit.${few}`;
}

/** Why the headline counts fewer runs than were read, when it does. */
export function otherRuns(r: Report): string {
  const k = r.runsRead - r.runsWithError;
  if (k <= 0 || !r.runsWithError) return "";
  const which = k === 1 ? "The other failed run" : `The other ${k} failed runs`;
  // Name only the reasons that really apply to those runs.
  const first = (fs: Failure[]) => fs.filter((f) => !f.passedOnRerun);
  const matched = new Set(first(r.groups.flatMap((g) => g.failures)).map((f) => f.runId));
  const other = (fs: Failure[]) => first(fs).filter((f) => !matched.has(f.runId));
  const [silent, knockOn, crashed, noLog] = [r.silent, r.knockOn, r.crashed, r.noLog].map(other);
  const why: string[] = [];
  if (silent.length) why.push("summary jobs");
  if (knockOn.length) why.push("knock-on failures");
  if (crashed.length) why.push("test runners that crashed before saying which test failed");
  if (noLog.some((f) => !f.unread)) why.push("logs GitHub no longer has");
  if (noLog.some((f) => f.unread)) why.push("logs that couldn't be read");
  if (new Set([...silent, ...knockOn, ...crashed, ...noLog].map((f) => f.runId)).size < k) why.push("runs with no failed job to read");
  const list = why.length > 1 ? `${why.slice(0, -1).join(", ")} or ${why[why.length - 1]}` : why[0];
  return `${which} had no error of ${k === 1 ? "its" : "their"} own to match: only ${list}.`;
}

/** Jobs whose real error can't be read. A log is only called gone when GitHub said so. */
export function logNotes(r: Report): string[] {
  const notes: string[] = [];
  if (r.crashed.length) notes.push(`${plural(r.crashed.length, "job")} whose test runner crashed before it printed which test failed ("${cut(tidy(r.crashed[0].extracted!.lines[0]), 60)}")`);
  if (r.missing) notes.push(`${plural(r.missing, "log")} GitHub no longer has`);
  if (r.unread) notes.push(`${plural(r.unread, "log")} that couldn't be read (GitHub didn't send ${r.unread === 1 ? "it, or it was" : "them, or they were"} too big)`);
  return notes;
}

/** What to say when there are no failed jobs to report on. */
export const nothingRead = (r: Report) =>
  r.runsRead
    ? `Found ${plural(r.runsRead, "failed run")}, but no failed jobs could be read. GitHub may not have answered, so try again in a few minutes.`
    : "No failed runs found.";

/** A pass that isn't counted as a sign of a flaky test, because the machine changed too. */
export const otherImageNote = (g: Group) => `passed ${g.passedOtherImage}× on a different runner image`;

/**
 * The two signs a repeat can show, kept apart. The same error on an earlier commit helps with triage, but something
 * broken fails on every commit too. Only failing and passing on the same code suggests it's flaky.
 */
export const signs = (g: Group) => ({ seenBefore: g.commits > 1, possiblyFlaky: g.kind === "flaky" });

export function facts(g: Group, now: number): string[] {
  const out = [plural(g.commits, "commit"), plural(g.runs, "run")];
  if (g.passedOnRerun) out.push(`passed on re-run ${g.passedOnRerun}×`);
  if (g.passedSameCommit) out.push(`same commit passed ${g.passedSameCommit}×`);
  if (g.passedOtherImage) out.push(otherImageNote(g));
  out.push(`last ${ago(g.lastSeen, now)}`);
  if (g.firstSeen !== g.lastSeen) out.push(`first ${ago(g.firstSeen, now)}`);
  return out;
}

/** Re-runs are read too, but they aren't failed runs, so they're counted on their own. */
export const rerunNote = (r: Report) => (r.rerunsRead ? ` Also read ${plural(r.rerunsRead, "run")} that passed on a re-run.` : "");

export function text(r: Report, c: Colours = NO_COLOURS, width = 100, now = Date.now(), top = 10): string {
  const w = Math.max(60, Math.min(width, 140)) - 6;
  const out: string[] = [];
  out.push(`${c.bold("AfterRed check")} ${c.dim("·")} ${c.bold(r.repo)} ${c.dim(`(${scope(r)})`)}`);

  if (!r.jobsRead) {
    out.push("", r.runsRead ? nothingRead(r) : c.green(`${nothingRead(r)} Nice.`), "");
    return out.join("\n");
  }

  out.push(c.dim(`Read ${plural(r.runsRead, "failed run")} and ${plural(r.jobsRead, "failed job")}, ${day(r.from!)} to ${day(r.to!)}.${rerunNote(r)}`), "");
  if (r.runsWithError) out.push(c.bold(headline(r)), ...(otherRuns(r) ? [c.dim(otherRuns(r))] : []), "");

  const repeat = r.groups.filter((g) => g.kind !== "once");
  const once = r.groups.filter((g) => g.kind === "once");

  if (repeat.length) {
    out.push(c.bold("KEEPS COMING BACK"));
    repeat.slice(0, top).forEach((g, i) => {
      const s = signs(g);
      const badges = [s.seenBefore ? c.amber("seen before") : "", s.possiblyFlaky ? c.purple("possibly flaky") : ""].filter(Boolean).join(c.dim(" + "));
      const jobs = [...new Set(g.failures.map((f) => f.jobName))];
      const [first, more] = wrap(tidy(g.lines[0]), w);
      out.push(` ${c.bold(String(i + 1).padStart(2))}  ${first}`);
      if (more) out.push(`     ${more}`);
      if (g.lines[1]) out.push(`     ${c.dim(cut(tidy(g.lines[1]), w))}`);
      out.push(`     ${badges} ${c.dim("·")} ${facts(g, now).join(c.dim(" · "))}`);
      // Actions pinned to a commit read better without the 40-character hash.
      const step = g.step?.replace(/@[0-9a-f]{40}\b/, "");
      const jobList = cut(jobs[0], 50) + (jobs.length > 1 ? ` +${plural(jobs.length - 1, "other job")}` : "");
      const where = [step ? `in "${cut(step, 50)}"` : "", jobList];
      out.push(`     ${c.dim(where.filter(Boolean).join(" · "))}`);
      out.push(`     ${c.dim(g.failures[g.failures.length - 1].url)}`, "");
    });
    if (repeat.length > top) out.push(c.dim(`     …and ${repeat.length - top} more. Use --top to see them.`), "");
  } else {
    out.push(c.green("Nothing keeps coming back: every failure here happened on one commit only."), "");
  }

  if (once.length) {
    out.push(`${c.bold("SEEN ON ONE COMMIT ONLY")} ${c.dim(`(${once.length})`)}`);
    out.push(c.dim("  New, or not repeated yet. These are the ones most likely caused by that commit."));
    for (const g of once.slice(0, 5)) {
      out.push(`  ${c.red("•")} ${cut(tidy(g.lines[0]), w - 22)} ${c.dim(`· ${ago(g.lastSeen, now)}`)}`);
    }
    if (once.length > 5) out.push(c.dim(`    …and ${once.length - 5} more`));
    out.push("");
  }

  const notes: string[] = [];
  if (r.silent.length) notes.push(`${plural(r.silent.length, "job")} failed without an error line AfterRed could find (usually a summary or gate job)`);
  if (r.knockOn.length) notes.push(`${plural(r.knockOn.length, "job")} failed only because a file another job should have made wasn't there ("Artifact not found"), usually because that job failed first`);
  notes.push(...logNotes(r));
  if (notes.length) out.push(c.dim(`Not counted: ${notes.join("; ")}.`));
  out.push(c.dim("Patterns, not proof. Logs were read on this computer and nothing was sent anywhere else."), "");
  return out.join("\n");
}

export function markdown(r: Report, now = Date.now(), top = 10): string {
  const esc = (s: string) => s.replace(/\|/g, "\\|").replace(/`/g, "'");
  const out: string[] = [`## AfterRed check: ${r.repo}`, ""];
  if (!r.jobsRead) return [...out, nothingRead(r), ""].join("\n");
  out.push(`${plural(r.runsRead, "failed run")} on ${scope(r)}, ${day(r.from!)} to ${day(r.to!)}.${rerunNote(r)} ${r.runsWithError ? `**${headline(r)}** ${otherRuns(r)}`.trim() : ""}`, "");
  const repeat = r.groups.filter((g) => g.kind !== "once").slice(0, top);
  if (repeat.length) {
    out.push(`| | Error | Commits | Passed with no code change | Last seen |`, `|---|---|---|---|---|`);
    repeat.forEach((g, i) => {
      const latest = g.failures[g.failures.length - 1];
      out.push(`| ${i + 1} | \`${esc(cut(tidy(g.lines[0]), 120))}\` | ${g.commits} | ${[g.passedOnRerun + g.passedSameCommit || "", g.passedOtherImage ? `${g.passedOtherImage} on a different runner image` : ""].filter(Boolean).join(", ") || "–"} | [${ago(g.lastSeen, now)}](${latest.url}) |`);
    });
    out.push("");
  }
  out.push(`<sub>Made with [afterred-check](https://github.com/jaineeldev/afterred). Patterns, not proof.</sub>`, "");
  return out.join("\n");
}

export function json(r: Report): string {
  return JSON.stringify(
    {
      ...r,
      groups: r.groups.map(({ failures, ...g }) => ({
        ...g,
        failures: failures.map(({ extracted, ...f }) => f),
      })),
      silent: r.silent.map(({ extracted, ...f }) => f),
      knockOn: r.knockOn.map(({ extracted, ...f }) => f),
      crashed: r.crashed.map(({ extracted, ...f }) => f),
    },
    null,
    2,
  );
}
