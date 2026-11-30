# Fingerprinting spike

A throwaway prototype for AfterRed's riskiest idea: **can we recognise the same CI failure twice from real GitHub Actions logs?**

It downloads recent failed jobs from big public projects, pulls the error out of each log, strips what changes between runs (timestamps, ports, temp paths, commit hashes, durations), and hashes what's left. Jobs with the same hash are the same failure. The report then shows how often failures repeat, and whether the groups are right.

This is research code, not the app. It has no dependencies and isn't part of the AfterRed build.

## What you need

- **Node.js 22.18 or newer** (it runs the TypeScript files directly). Check with `node -v`.
- **A GitHub token.** GitHub only gives Actions logs to signed-in users, even for public repos. Make one that can't touch anything of yours:
  1. GitHub → **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**
  2. Name it `afterred-spike`, set it to expire in **7 days**
  3. **Repository access: Public repositories (read-only)**. Leave every permission at "No access".
  4. Generate it and copy it. Don't paste it anywhere else, and don't commit it.

## Run it

In PowerShell, from the `afterred` folder:

```powershell
$env:GITHUB_TOKEN = "paste-your-token-here"
node spike/fingerprint/collect.ts
node spike/fingerprint/analyse.ts
```

`collect.ts` takes a few minutes. It downloads up to 25 failed runs and 10 "failed, then passed on re-run" runs from each of 8 projects, about 400–600 requests, well under GitHub's limit of 5,000 an hour. Everything is cached in `spike/fingerprint/.cache/`, so running it again only fetches what's new.

`analyse.ts` writes **`spike/fingerprint/out/report.md`**. Both folders are git-ignored.

Options:

```powershell
node spike/fingerprint/collect.ts --repos vitejs/vite,prisma/prisma --runs 10 --jobs 2 --reruns 5
```

## Reading the report

- **Summary:** how many failures repeat, how many repeat across different commits, and how many "passed on re-run" failures match another failure. Those are the likely flaky tests.
- **Most repeated failures:** open a few runs in each group. Are they really the same failure?
- **Near misses:** failures with different fingerprints that look almost the same. Each one is a gap in the normalisation.
- **Spot check:** random failures. Do the extracted lines actually describe the failure?

## Tests

```powershell
node --test spike/fingerprint/lib.test.ts
```
