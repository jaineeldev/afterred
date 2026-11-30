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
  <em>Status: planning. There's no code to run yet. Public alpha is targeted for June 2027.</em>
</p>

---

## The problem

A GitHub Actions run goes red. You open an 18,000-line log, scroll for the error, and then start guessing. Did my commit break it? Is that the flaky test again? What's different from yesterday's green run?

GitHub shows you one run at a time. It doesn't tell you whether you've seen this failure before, and it deletes logs after its retention period (90 days by default), so the history you'd need is often gone.

For errors in a live app, tools like Sentry solved this years ago: they group identical errors and tell you which are new and which keep coming back. CI failures rarely get the same treatment, especially in free tools.

## What AfterRed will do

AfterRed runs **after** GitHub Actions, on your own computer. It doesn't run your tests or replace pull requests. It answers one question when a run goes red: **was it your change, or something that was already broken?**

- **Compares with the last run that passed.** It picks the right baseline (same workflow, branch and event), explains why it chose it, and lets you change it.
- **Shows what changed.** Commits, lockfile and dependency versions, job durations and the runner image, each labelled by how sure it is: *Confirmed*, *Possible factor*, *Historical pattern* or *Unknown*.
- **Remembers failures.** It fingerprints each failure so it can tell you whether it's new, has been seen before, or is possibly intermittent, with links to the earlier runs.
- **Keeps the evidence.** Logs you've looked at are stored locally, so they're still there after GitHub deletes them.

## What it will look like

![AfterRed run workspace: recent runs on the left, a job timeline and the failing log in the middle, and findings about what changed on the right](assets/afterred-mockup-main.png)

**Run workspace.** A failed run compared with the last one that passed: which job failed and how much slower it was, the error lines in the log, and findings about what changed, each labelled by how sure it is.

![AfterRed runs list: failed runs first, each tagged New failure, Seen before, Possibly intermittent or Previously resolved](assets/afterred-mockup-runs.png)

**Runs list.** Failed runs first, each tagged from your local failure history.

*These are concept mockups with sample data. Nothing is built yet.*

## Principles

- **Local-first.** Your data stays on your machine. No account, no server, no telemetry.
- **Read-only.** It uses a GitHub App with read-only access to Actions, contents and metadata. It can't change your code.
- **Explainable.** Every finding shows its evidence and how confident it is. No AI guessing in the core.
- **Free.** Apache-2.0, with no paid tier planned.

## Roadmap

| Phase | Dates | Focus |
|---|---|---|
| V0.0 Validation | Dec 2026 – Jan 2027 | Talk to developers, prove failure fingerprinting works on real logs |
| V0.1 Foundation | Jan – Feb 2027 | Project setup, GitHub sign-in, local storage |
| V0.2 Alpha build | Feb – Jun 2027 | Run workspace, baseline comparison, failure memory |
| **Public alpha** | **Jun 2027** | **First version you can install** |
| V0.3 | Jul – Oct 2027 | "Did my fix work?", performance, workflow security checks |
| V1.0 | Feb 2028 | Polish and stable release |

Dates may move: this is built alongside full-time university study.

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
