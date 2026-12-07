<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.svg">
    <img src="assets/logo-light.svg" alt="AfterRed" width="420">
  </picture>
</p>

<p align="center"><strong>Your CI failed. Was it your change, or the flaky test again?</strong></p>

<p align="center">
  AfterRed is a free, open-source desktop app that will tell you.<br>
  Think Sentry, but for GitHub Actions failures.<br>
  <em>Status: early. The desktop app is targeted for a public alpha in June 2027.<br>
  You can already try <a href="#try-it-now-afterred-check">afterred-check</a>, which finds the failures in any repo that keep coming back.</em>
</p>

---

## The problem

A GitHub Actions run goes red. You open an 18,000-line log, scroll for the error, and then start guessing. Did my commit break it? Is that the flaky test again? What's different from yesterday's green run?

GitHub shows you one run at a time. It doesn't tell you whether you've seen this failure before, and it deletes logs after its retention period (90 days by default), so the history you'd need is often gone.

For errors in a live app, tools like Sentry solved this years ago: they group identical errors and tell you which are new and which keep coming back. CI failures rarely get the same treatment, especially in free tools.

## Try it now: afterred-check

`afterred-check` is the first working piece of AfterRed. Point it at any repo and it reads the recent failed runs, matches failures that are the same problem coming back, and tells you which ones keep happening.

```sh
git clone https://github.com/jaineeldev/afterred
cd afterred/cli
node src/cli.ts vitejs/vite
```

You need Node.js 22.18 or newer and a read-only GitHub token. The [afterred-check README](cli/README.md) covers both in a couple of minutes.

Add `--html` and it saves the report as a page you can open in your browser. Here's the real report for Vite's failed runs from 27 to 30 November 2026:

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/afterred-check-report-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="assets/afterred-check-report-light.png">
  <img alt="afterred-check report for vitejs/vite: 16 of 25 failed runs (64%) failed with an error that also happened on another commit. A bar splits the failed runs into 10 possibly flaky, 6 that keep coming back and 9 on one commit only. Under Still failing, the top repeat is a Windows hmr.spec.ts test that timed out waiting for browser logs on 11 commits and passed with no code change once, with its error, the commit it first appeared on and a chart of failures per day." src="assets/afterred-check-report-light.png" width="760">
</picture>

The same Windows test timed out on 11 different commits in 3 days, and once it passed just by re-running. If you'd pushed one of them, it probably wasn't your change.

### Ask about one failed run

Paste the link to a failed run instead, and it answers the question for that run: was it your change?

```sh
node src/cli.ts https://github.com/owner/repo/actions/runs/123456789 --html
```

It checks whether the same error already happened on earlier commits, finds the last run of the same workflow and branch that passed, and lists what changed in between: dependency versions, lockfiles, workflow files and the runner image GitHub used. For a pull request, it lists only the pull request's own changes, not everything that came in from main. Here's the real page for a Vite pull request run from 4 December 2026:

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/afterred-check-explain-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="assets/afterred-check-explain-light.png">
  <img alt="afterred-check explaining Vite run #33938: Probably not your change. The Windows hmr.spec.ts timeout already happened on 4 earlier commits and went away on a re-run twice. Below it, the last passed run, #33937, two hours earlier, and what changed since: 1 commit and 2 files in the pull request, 180 commits from main left out, and the Windows runner image was updated." src="assets/afterred-check-explain-light.png" width="760">
</picture>

The pull request probably didn't cause it: the same timeout was already failing on other commits. Between the two runs, the branch only picked up 180 commits from main, and GitHub updated the Windows runner image. The image change is listed as a possible factor, not a cause.

## What AfterRed will do

AfterRed runs **after** GitHub Actions, on your own computer. It doesn't run your tests or replace pull requests. It answers one question when a run goes red: **was it your change, or something that was already broken?**

- **Gives you a verdict first.** For example, *Probably not your change*, with the evidence: how often this exact failure has happened before, and whether a re-run fixed it.
- **Compares with the last run that passed.** It picks the right baseline (same workflow, branch and event), explains why it chose it, and lets you change it.
- **Shows what changed.** Commits, lockfile and dependency versions, job durations and the runner image, each labelled by how sure it is: *Confirmed*, *Possible factor*, *Historical pattern* or *Unknown*.
- **Remembers failures.** It fingerprints each failure so it can tell you whether it's new, has been seen before, or is possibly intermittent, with links to the earlier runs.
- **Keeps the evidence.** Logs you've looked at are stored locally, so they're still there after GitHub deletes them.

## What it will look like

![AfterRed run workspace: a verdict card saying Probably not your change above the job timeline and failing log, with findings about what changed on the right](assets/afterred-mockup-main.png)

**Run workspace.** The verdict comes first: this failure has happened 7 times in 30 days and usually passes on re-run, so it's probably not your change. Below it, the run compared with the last one that passed, the error in the log, and what changed.

![AfterRed failure history: one failure's page showing it was seen 7 times in 30 days, a strip of the days it happened, every run it failed in, and what those runs have in common](assets/afterred-mockup-failure.png)

**Failure history.** Like an issue in Sentry, but for a CI failure: every time it happened, whether a re-run fixed it, and what the runs have in common.

*These are concept mockups with sample data. The desktop app isn't built yet.*

## Principles

- **Local-first.** Your data stays on your machine. No account, no server, no telemetry.
- **Read-only.** It uses a GitHub App with read-only access to Actions, contents and metadata. It can't change your code.
- **Explainable.** Every finding shows its evidence and how confident it is. No AI guessing in the core.
- **Free.** Apache-2.0, with no paid tier planned.

## Roadmap

| Phase | Dates | Focus |
|---|---|---|
| V0.0 Validation | Dec 2026 – Jan 2027 | Talk to developers, prove failure fingerprinting works on real logs. **Started:** see below, and try [afterred-check](cli/README.md) |
| V0.1 Foundation | Jan – Feb 2027 | Project setup, GitHub sign-in, local storage |
| V0.2 Alpha build | Feb – Jun 2027 | Run workspace, baseline comparison, failure memory |
| **Public alpha** | **Jun 2027** | **First version you can install** |
| V0.3 | Jul – Oct 2027 | "Did my fix work?", performance, workflow security checks |
| V1.0 | Feb 2028 | Polish and stable release |

Dates may move: this is built alongside full-time university study.

### What the first test found

Before building the app, I checked whether fingerprinting works on real logs. I took the last 25 failed runs from each of 8 big open-source projects (Vite, Next.js, Prisma, Astro, pnpm, uv, Home Assistant and Node.js) and matched their failures.

In about **6 out of 10 failed runs (117 of 195)**, the error had already happened on a different commit. So most of the time, a red run in these projects is an old problem coming back, not something new. The code is in [spike/fingerprint](spike/fingerprint).

## Help shape it

The most useful thing right now is hearing how CI failures actually go for you.

- **[Tell me about a CI failure you investigated](https://github.com/jaineeldev/afterred/issues/new?template=ci-failure-story.yml)**, especially one you'd seen before.
- **Star or watch the repo** to follow progress.
- **[Suggest an idea](https://github.com/jaineeldev/afterred/issues/new?template=idea.yml)** if there's something you'd want it to do.

Please don't paste secrets, tokens or logs from private repositories.

## Planned stack

Electron, React, TypeScript, Tailwind, SQLite (better-sqlite3), Octokit, worker threads for log processing, and a pure TypeScript `core` package for the comparison and fingerprinting logic. Tested with Vitest and Playwright.

## Licence

[Apache-2.0](LICENSE). Contributions are accepted under the [Developer Certificate of Origin](CONTRIBUTING.md#sign-off).

---

Built by [Jaineel Khatri](https://jaineel.dev)
