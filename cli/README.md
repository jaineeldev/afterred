# afterred-check

Which of your GitHub Actions failures keep coming back?

`afterred-check` reads a repo's recent failed CI runs, finds the error in each failed job's log, and groups the failures that are the same problem happening again. So you can tell the flaky test that's failed on ten commits from the failure your change just caused.

It isn't on npm yet, so for now you run it from this repo:

```sh
git clone https://github.com/jaineeldev/afterred
cd afterred/cli
node src/cli.ts vitejs/vite
```

Here's what it printed for Vite on 30 November 2026:

```
AfterRed check · vitejs/vite (all branches)
Read 30 failed runs and 47 failed jobs, 28 Nov to 30 Nov.

17 of 30 failed runs (57%) failed with an error that also happened on another commit.

KEEPS COMING BACK
  1  FAIL serve-bundled playground/hmr/__tests__/hmr.spec.ts > acceptExports > indiscriminate impor…
     Error: Timeout waiting for browser logs. Waiting for: /hot updated/
     seen before · 7 commits · 7 runs · last 26 minutes ago · first 3 days ago
     in "pnpm run test-serve-bundled" · Build&Test: node-26, windows-latest
     https://github.com/vitejs/vite/actions/runs/46401037402/job/141789340723
```

The same Windows test timed out on 7 different commits in 3 days. If you'd just pushed one of them, that's not your change.

It's the first piece of [AfterRed](https://github.com/jaineeldev/afterred), a free, open-source desktop app for GitHub Actions failures that's in the works.

## What you need

- **Node.js 22.18 or newer.** Check with `node -v`.
- **Git**, to download the repo.
- **A GitHub token.** GitHub only shares CI logs with signed-in users, even for public repos. If you use the [GitHub CLI](https://cli.github.com) and are logged in, that's used automatically. Otherwise make a [fine-grained token](https://github.com/settings/personal-access-tokens/new):
  - For **public repos**, choose *Public repositories (read-only)* and add no permissions.
  - For **your own private repos**, choose the repos and give *Actions: read-only*.

  Then set it before running:

  ```powershell
  $env:GITHUB_TOKEN = "your-token"     # PowerShell
  ```

  ```sh
  export GITHUB_TOKEN="your-token"     # macOS and Linux
  ```

There's nothing to install. It uses only what comes with Node.

## Options

| Option | What it does |
|---|---|
| `--runs <n>` | How many recent failed runs to read. Default 50, up to 200. |
| `--run <id>` | Explain one run instead (see below). You can also just paste the run's link. |
| `--branch <name>` | Only look at one branch, like `main`. |
| `--top <n>` | How many repeat failures to list. Default 10. |
| `--markdown` | Print a Markdown table to paste into an issue. |
| `--json` | Print JSON, for scripts. |
| `--html` | Save the report as a web page, like `afterred-vitejs-vite.html`, in the current folder, and open it in your browser. It puts what's still failing first, shows each repeat's error, the jobs and commit it first appeared on, a chart of failures per day and every occurrence, and loads nothing from the internet. Works with `--run` too. |
| `--no-open` | With `--html`, save the page without opening it. |
| `--no-cache` | Don't reuse results from earlier checks. |

## Explain one run

Paste the link to a failed run (or one of its jobs) to ask about just that run:

```sh
node src/cli.ts https://github.com/owner/repo/actions/runs/123456789
```

It gives a short answer first, like *Probably not your change*, then the evidence behind it:

- **What failed,** and whether each error already happened on earlier commits, or went away on a re-run.
- **Points at a change:** if an error names a line that the pull request changed, or that changed since the last passed run, it shows you that line. It has to match the file and line exactly. If only the file matches, it says that instead. It's a good place to start, not proof of the cause.
- **Same commit:** whether the failed job passed on this exact commit in another run of the same workflow.
- **Compared with:** the last run of the same workflow, branch and event that passed before this one. The failed job has to have passed in it too, so runs where it was skipped are left out. For a pull request, it only uses runs from that same pull request, even if an older one had the same branch name. If no run of the pull request has passed yet, it compares with the last passed run on the branch it merges into (usually main) and lists everything in the pull request.
- **What changed since then:** the commits in between, plus any dependency versions (from `package.json` and `requirements*.txt`), lockfiles or workflow files they changed. For a pull request, only its own commits and files are listed here, so a branch that was updated from main doesn't bury them under everything else.
- **What changed on main** (pull requests only): GitHub doesn't test a pull request on its own. It merges it with main (or whatever branch it's aimed at) and tests the result, so a new commit on main can break a pull request that hasn't changed. Commits that were part of the failed run but not the passed one are listed separately. If the logs don't say which version of main was tested, it says so. Commits show their author, like on GitHub, but the tool never says a person caused a failure.
- **Runner image:** GitHub updates the machines it runs jobs on about once a week. If the failed job ran on a newer image than the same job in the passed run (say `ubuntu-24.04 20261116.376.1 → 20261122.23.1`), it's listed first, because that can break a build when no code changed. Self-hosted and third-party runners don't name their image, so they're skipped.

Each finding says how sure it is: **Confirmed**, **Historical pattern**, **Possible factor** or **Unknown**. It first reads the failed runs leading up to that one (and a few just after it), so there's something to compare with, and the first time takes about as long as a normal check. If nothing from before the run can be read, it says it can't tell whether the error is new.

Add `--html` to save it as a web page, like `afterred-owner-repo-run-123456789.html`, and open it in your browser. It shows the answer at the top, then each failed job, the passing run and the failed one side by side, and what changed in between. Like the report, it loads nothing from the internet. Add `--json` for scripts.

## How it works

1. It asks GitHub for the repo's most recent failed runs, plus recent runs that only went green on a re-run.
2. For each failed job (up to 3 per run), it downloads the log and finds the lines that describe the failure: GitHub's own error annotations first, then lines that look like errors, then the last lines of the step that failed.
3. It strips out what changes from run to run, like times, ports, temporary folders, commit hashes and line numbers, and hashes the rest into a fingerprint.
4. Failures with the same fingerprint are the same problem. If one has happened on more than one commit, it **keeps coming back**. If the same job ever passed with no code change (on a re-run, or in another run of the same workflow on the same commit), it's **possibly flaky**. These are two separate signs, and an error can show both. Something that's simply broken fails on every commit too, so coming back is never enough to be called flaky.
5. A pass only counts towards "possibly flaky" if nothing shows it was on a different runner image. GitHub may have updated the machine in between, and that could be why it passed. Those passes are still shown, with the reason.
6. Sometimes the test runner itself crashes while printing its results, so the log never says which test failed. Vitest 5.1 does this on Node 20. Different failures would all look the same, so those jobs aren't matched, and the report says how many there were.

It's a pattern, not proof, so it says so.

## Privacy

Everything runs on your computer. Logs go straight from GitHub to you and nowhere else. To make the next check faster, it keeps only the extracted error lines and the runner image's name, not whole logs, in your cache folder (`%LOCALAPPDATA%\afterred-check` on Windows, `~/Library/Caches/afterred-check` on macOS, `~/.cache/afterred-check` on Linux). Delete that folder whenever you like.

## Working on it

```sh
cd cli
npm install
npm test                     # unit tests
npm run dev -- vitejs/vite   # same as node src/cli.ts vitejs/vite
npm run build                # compile to dist/, for publishing
```

`dev/preview.ts` prints a report from logs the [fingerprint spike](../spike/fingerprint) already downloaded, with no token needed.

### Publishing to npm (not done yet)

Once it's on npm, anyone can run it with `npx afterred-check owner/repo` and Node 20 or newer, without cloning.

1. Bump the version in `package.json` and `src/version.ts`.
2. `npm publish` runs the tests and the build first.

## Licence

Apache-2.0
