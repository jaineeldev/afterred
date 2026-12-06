#!/usr/bin/env node
// afterred-check: which of a repo's CI failures keep coming back?

import { execFileSync, spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { check } from "./check.ts";
import { explain, explainJson, explainText, parseRunLink } from "./explain.ts";
import { explainFile, explainHtml } from "./explain-html.ts";
import { GitHub, GitHubError } from "./github.ts";
import { html, reportFile } from "./html.ts";
import { COLOURS, NO_COLOURS, headline, json, markdown, text } from "./render.ts";
import { VERSION } from "./version.ts";

const HELP = `afterred-check ${VERSION}
Which of a repo's GitHub Actions failures keep coming back?

Usage
  node src/cli.ts <owner/repo> [options]
  node src/cli.ts <link to a failed run>     explain one run

Options
  --runs <n>       How many recent failed runs to read (default 50, max 200)
  --run <id>       Explain one run: seen before?, last passed run, what changed
  --branch <name>  Only look at one branch, e.g. main
  --top <n>        How many repeat failures to list (default 10)
  --markdown       Print Markdown you can paste into an issue
  --json           Print JSON
  --html           Save the report as a web page and open it
  --no-open        With --html, save the page without opening it
  --no-cache       Don't reuse results from earlier checks
  -h, --help       Show this help
  -v, --version    Show the version

It needs a GitHub token, because GitHub only shares logs with signed-in users.
It uses $GITHUB_TOKEN or $GH_TOKEN, or the GitHub CLI's login if you have it.
A fine-grained token with "Public repositories (read-only)" access is enough
for public repos, and it can't change anything.

Examples
  node src/cli.ts vitejs/vite
  node src/cli.ts my-org/api --branch main --runs 100
  node src/cli.ts https://github.com/vitejs/vite/actions/runs/123456789
`;

function fail(message: string, code = 1): never {
  process.stderr.write(`afterred-check: ${message}\n`);
  process.exit(code);
}

function parseRepo(input: string): string | null {
  const m = input.trim().match(/^(?:https?:\/\/github\.com\/)?([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/);
  return m ? `${m[1]}/${m[2]}` : null;
}

function findToken(): string | null {
  const env = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  if (env?.trim()) return env.trim();
  try {
    const out = execFileSync("gh", ["auth", "token"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5000 });
    return out.trim() || null;
  } catch {
    return null;
  }
}

// Opens a file with the system's default app. No shell is involved, so the path can't run anything.
function openInBrowser(file: string): boolean {
  const [cmd, args] =
    process.platform === "win32" ? ["explorer.exe", [file]] : process.platform === "darwin" ? ["open", [file]] : ["xdg-open", [file]];
  try {
    const child = spawn(cmd, args, { detached: true, stdio: "ignore" });
    child.on("error", () => {});
    child.unref();
    return true;
  } catch {
    return false;
  }
}

function save(file: string, content: string): void {
  try {
    writeFileSync(file, content);
  } catch (err) {
    fail(`couldn't save the page to ${file}: ${(err as Error).message}`);
  }
}

function gitHubFail(err: unknown, notFound: string): never {
  if (err instanceof GitHubError) {
    if (err.status === 401) fail("GitHub didn't accept the token. It may have expired, or been copied with a missing character.");
    if (err.status === 404) fail(notFound);
    if (err.status === 403) fail("GitHub refused the request. If the repo is private, the token needs read access to its Actions.");
  }
  fail((err as Error).message);
}

function positiveInt(value: string | undefined, name: string, fallback: number, max: number): number {
  if (value === undefined) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) fail(`--${name} needs a whole number above 0`, 2);
  return Math.min(n, max);
}

async function main() {
  let args;
  try {
    args = parseArgs({
      allowPositionals: true,
      options: {
        runs: { type: "string" },
        run: { type: "string" },
        branch: { type: "string" },
        top: { type: "string" },
        markdown: { type: "boolean" },
        json: { type: "boolean" },
        html: { type: "boolean" },
        "no-cache": { type: "boolean" },
        "no-open": { type: "boolean" },
        help: { type: "boolean", short: "h" },
        version: { type: "boolean", short: "v" },
      },
    });
  } catch (err) {
    fail(`${(err as Error).message}\nRun afterred-check --help to see the options.`, 2);
  }
  const { values, positionals } = args;
  if (values.help) return void process.stdout.write(HELP);
  if (values.version) return void process.stdout.write(`${VERSION}\n`);
  if (!positionals.length) return void process.stdout.write(HELP);

  const link = parseRunLink(positionals[0]);
  const repo = link?.repo ?? parseRepo(positionals[0]);
  let runId: number | null = link?.run ?? null;
  if (values.run !== undefined) {
    runId = parseRunLink(values.run)?.run ?? (/^\d+$/.test(values.run.trim()) ? Number(values.run.trim()) : null);
    if (runId === null) fail(`--run needs a run's number from its link, like 123456789, or the link itself`, 2);
  }
  if (runId !== null && (values.markdown || values.branch)) fail("--markdown and --branch don't work when explaining one run yet", 2);
  if (!repo) fail(`"${positionals[0]}" doesn't look like a repo. Use owner/repo, e.g. vitejs/vite`, 2);

  const token = findToken();
  if (!token) {
    fail(
      [
        "it needs a GitHub token to read CI logs.",
        "",
        "1. Make one at https://github.com/settings/personal-access-tokens/new",
        '   Choose "Public repositories (read-only)" and add no permissions.',
        "2. Set it, then run this again:",
        '   PowerShell:   $env:GITHUB_TOKEN = "your-token"',
        '   macOS/Linux:  export GITHUB_TOKEN="your-token"',
      ].join("\n"),
    );
  }

  const runs = positiveInt(values.runs, "runs", 50, 200);
  const top = positiveInt(values.top, "top", 10, 100);
  const tty = process.stderr.isTTY;
  const status = (s: string) => tty && process.stderr.write(`\r\x1b[2K${s}`);

  const gh = new GitHub(token, (mins) => status(`GitHub's hourly limit reached. Waiting about ${mins} min, then carrying on…\n`));
  status(`Checking ${repo}…`);

  if (runId !== null) {
    let explained;
    try {
      explained = await explain(gh, repo, runId, {
        runs,
        cache: !values["no-cache"],
        onProgress: (done, total) => status(`Reading recent failures in ${repo} to compare with… ${done} of ${total}`),
      });
    } catch (err) {
      status("");
      gitHubFail(err, `couldn't find run ${runId} in ${repo}. Check the link, or whether your token can see the repo.`);
    }
    status("");
    if (values.html) {
      const file = resolve(explainFile(repo, runId));
      save(file, explainHtml(explained));
      const opening = !values["no-open"] && process.stdout.isTTY && openInBrowser(file);
      process.stdout.write(
        `${explained.verdict.title}. ${explained.verdict.reason}\nSaved it to ${file}\n${opening ? "Opening it in your browser…" : "Open it in your browser to see it."}\n`,
      );
    } else if (values.json) process.stdout.write(`${explainJson(explained)}\n`);
    else {
      const colour = process.stdout.isTTY && !process.env.NO_COLOR && process.env.TERM !== "dumb";
      process.stdout.write(explainText(explained, colour ? COLOURS : NO_COLOURS, process.stdout.columns ?? 100));
    }
    return;
  }

  let report;
  try {
    report = await check(gh, repo, {
      runs,
      jobs: 3,
      branch: values.branch ?? null,
      cache: !values["no-cache"],
      onProgress: (done, total) => status(`Reading failed runs in ${repo}… ${done} of ${total}`),
    });
  } catch (err) {
    status("");
    gitHubFail(err, `couldn't find ${repo}. Check the spelling, or whether your token can see it if it's private.`);
  }
  status("");

  if (values.html) {
    const file = resolve(reportFile(repo));
    save(file, html(report, Date.now(), top));
    // Only open a browser when a person is watching, not when a script runs it.
    const opening = !values["no-open"] && process.stdout.isTTY && openInBrowser(file);
    process.stdout.write(
      `${headline(report) || "No failed runs with an error to compare."}\nSaved the report to ${file}\n${opening ? "Opening it in your browser…" : "Open it in your browser to see it."}\n`,
    );
  } else if (values.json) process.stdout.write(`${json(report)}\n`);
  else if (values.markdown) process.stdout.write(markdown(report, Date.now(), top));
  else {
    const colour = process.stdout.isTTY && !process.env.NO_COLOR && process.env.TERM !== "dumb";
    process.stdout.write(text(report, colour ? COLOURS : NO_COLOURS, process.stdout.columns ?? 100, Date.now(), top));
  }
}

await main();
