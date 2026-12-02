# Are these the same problem?

For each pair, write `same`, `different` or `unsure` after **Answer:**.

Ask yourself: **would one fix make both failures go away?** If yes, they're the same problem, even if
the wording, numbers or job names differ a little. If they'd need two separate fixes, they're different.

Use `unsure` whenever you can't tell. That's fine, and it's better than guessing.

---

## Pair 1 · home-assistant/core

**A** · Run prek checks · 2026-11-30 · commit fd7bfd0 · [log](https://github.com/home-assistant/core/actions/runs/46343975785/job/141601998299)

```text
step: j178/prek-action@v3.1.1
prek exited with code 1
```

**B** · Run prek checks · 2026-11-30 · commit b33de87 · [log](https://github.com/home-assistant/core/actions/runs/46362048400/job/141659318322)

```text
step: j178/prek-action@v3.1.1
prek exited with code 1
```

Answer: unsure (only says the check tool exited with code 1, which hides what it actually found)

## Pair 2 · home-assistant/core

**A** · Prepare dependencies (3.14.10) · 2026-11-30 · commit 276e689 · [log](https://github.com/home-assistant/core/actions/runs/46329071460/job/141554579232)

```text
step: uv venv venv --python "${PYTHON_VERSION}"
error: No solution found when resolving dependencies
```

**B** · Prepare dependencies (3.14.10) · 2026-11-30 · commit 2bdfbf0 · [log](https://github.com/home-assistant/core/actions/runs/46356262543/job/141641073334)

```text
step: uv venv venv --python "${PYTHON_VERSION}"
error: No solution found when resolving dependencies
```

Answer: same (same dependency conflict when installing)

## Pair 3 · nodejs/node

**A** · Analyze (python) · 2026-11-30 · commit a7e1f8e · [log](https://github.com/nodejs/node/actions/runs/46328172757/job/141551660127)

```text
step: github/codeql-action/analyze@9b3254085494b55a0f7c4c2b3d2d52cc712ce370
Loaded a configuration file for version '4.39.4', but running version '4.39.1'. All steps in a workflow that use `github/codeql-action` must use the same version to work correctly. If you are using Dependabot to manage …
analyze post-action step failed: Loaded a configuration file for version '4.39.4', but running version '4.39.1'. All steps in a workflow that use `github/codeql-action` must use the same version to work correctly. If yo…
```

**B** · Analyze (javascript) · 2026-11-30 · commit a7e1f8e · [log](https://github.com/nodejs/node/actions/runs/46328172757/job/141551660385)

```text
step: github/codeql-action/analyze@9b3254085494b55a0f7c4c2b3d2d52cc712ce370
Loaded a configuration file for version '4.39.4', but running version '4.39.1'. All steps in a workflow that use `github/codeql-action` must use the same version to work correctly. If you are using Dependabot to manage …
analyze post-action step failed: Loaded a configuration file for version '4.39.4', but running version '4.39.1'. All steps in a workflow that use `github/codeql-action` must use the same version to work correctly. If yo…
```

Answer: same (same CodeQL version mismatch, same commit, just two languages)

## Pair 4 · prisma/prisma

**A** · API changes named · 2026-11-30 · commit aa5a99c · [log](https://github.com/prisma/orm/actions/runs/46342888599/job/141598405860)

```text
step: node .github/workflows/scripts/api-changes.mjs
This pull request changes the public API, and its description does not yet say why for each change.
```

**B** · API changes named · 2026-11-30 · commit 1812f23 · [log](https://github.com/prisma/orm/actions/runs/46363773157/job/141664618936)

```text
step: node .github/workflows/scripts/api-changes.mjs
This pull request changes the public API, and its description does not yet say why for each change.
```

Answer: same (same check failing for the same reason: the PR description doesn't explain the API change)

## Pair 5 · vitejs/vite

**A** · Lint: node-26, ubuntu-latest · 2026-11-27 · commit dbec361 · [log](https://github.com/vitejs/vite/actions/runs/45962362726/job/140382949249)

```text
step: pnpm run typecheck
Error: ERR_PNPM_RECURSIVE_RUN_FIRST_FAIL
× "pnpm recursive run" failed in /home/runner/work/vite/vite/packages/vite
```

**B** · Lint: node-26, ubuntu-latest · 2026-11-30 · commit f193c57 · [log](https://github.com/vitejs/vite/actions/runs/46348274141/job/141615629957)

```text
step: pnpm run typecheck
Error: ERR_PNPM_RECURSIVE_RUN_FIRST_FAIL
× "pnpm recursive run" failed in /home/runner/work/vite/vite/packages/vite
```

Answer: unsure (pnpm's wrapper error only; the real type error isn't shown, and the commits are days apart)

## Pair 6 · astral-sh/uv

**A** · all required jobs passed · 2026-11-29 · commit 55ffbb1 · [log](https://github.com/astral-sh/uv/actions/runs/46312968131/job/141505680545)

```text
step: failing=$(
check-lint: failure
```

**B** · all required jobs passed · 2026-11-29 · commit 2c1447a · [log](https://github.com/astral-sh/uv/actions/runs/46312996612/job/141505653573)

```text
step: failing=$(
check-lint: failure
```

Answer: unsure (a summary job saying lint failed; the actual lint error isn't shown)

## Pair 7 · vitejs/vite

**A** · Lint: node-26, ubuntu-latest · 2026-11-30 · commit dddf2e4 · [log](https://github.com/vitejs/vite/actions/runs/46335832570/job/141575833826)

```text
step: pnpm/setup@731dfb6463bbd11c11fd0ee11fe00ed0e36d48a1
pnpm install --no-runtime exited with status 1
```

**B** · Build&Test: node-26, windows-latest · 2026-11-30 · commit 0e537dc · [log](https://github.com/vitejs/vite/actions/runs/46350653131/job/141623232733)

```text
step: pnpm/setup@731dfb6463bbd11c11fd0ee11fe00ed0e36d48a1
pnpm install --no-runtime exited with status 1
```

Answer: different (changed 2 Dec: the full logs show one is an outdated lockfile and the other a broken lockfile)

## Pair 8 · vitejs/vite

**A** · Build&Test: node-26, windows-latest · 2026-11-27 · commit 5cdfc40 · [log](https://github.com/vitejs/vite/actions/runs/45977174257/job/140431803769)

```text
step: pnpm run test-serve-bundled
FAIL   serve-bundled  playground/hmr/__tests__/hmr.spec.ts > acceptExports > indiscriminate imports: import * > dynamic import(...) > accepts itself if all its exports are accepted
Error: Timeout waiting for browser logs. Waiting for: /hot updated/
❯ Timeout._onTimeout playground/test-utils.ts:455:9
```

**B** · Build&Test: node-26, windows-latest · 2026-11-30 · commit 1738d4f · [log](https://github.com/vitejs/vite/actions/runs/46392122053/job/141757044358)

```text
step: pnpm run test-serve-bundled
FAIL   serve-bundled  playground/hmr/__tests__/hmr.spec.ts > acceptExports > indiscriminate imports: import * > dynamic import(...) > accepts itself if all its exports are accepted
Error: Timeout waiting for browser logs. Waiting for: /hot updated/
❯ Timeout._onTimeout playground/test-utils.ts:455:9
```

Answer: same (same Windows HMR test timing out the same way)

## Pair 9 · prisma/prisma

**A** · Package Tests (2/4) · 2026-11-30 · commit 1dd77ea · [log](https://github.com/prisma/orm/actions/runs/46370991907/job/141688979956)

```text
step: pnpm coverage:packages --reporter=default --reporter=github-actions --reporter=blob --shard=2/4
TypeError: Cannot read properties of undefined (reading 'config')
```

**B** · Coverage · 2026-11-30 · commit 1dd77ea · [log](https://github.com/prisma/orm/actions/runs/46370991907/job/141694618808)

```text
step: pnpm coverage:packages:merge
TypeError: Cannot read properties of undefined (reading 'config')
```

Answer: same (same TypeError on the same commit; the coverage merge step just hits it again)

## Pair 10 · vercel/next.js

**A** · test unit (22) / build · 2026-11-28 · commit e5b0b8b · [log](https://github.com/vercel/next.js/actions/runs/46174704619/job/141070957727)

```text
step: exec node run-tests.js --type unit
test/unit/agentic-upgrade-prompts.test.ts failed due to Error: failed with code: 1
FAIL Turbopack test/unit/agentic-upgrade-prompts.test.ts
✕ reuses the current canary after checking npm with legacy guard undefined (137 ms)
```

**B** · test unit windows (22) / build · 2026-11-29 · commit d05fd39 · [log](https://github.com/vercel/next.js/actions/runs/46288911446/job/141431207265)

```text
step: exec node run-tests.js --type unit
test/unit/agentic-upgrade-prompts.test.ts failed due to Error: failed with code: 1
FAIL Turbopack test/unit/agentic-upgrade-prompts.test.ts (11.078 s)
× reuses the current canary after checking npm with legacy guard undefined (431 ms)
```

Answer: same (same test failing, only the OS and timings differ)

## Pair 11 · pnpm/pnpm

**A** · Rust CI / Test / windows · 2026-11-29 · commit ddfc18a · [log](https://github.com/pnpm/pnpm/actions/runs/46257750060/job/141330196531)

```text
step: # removing env vars is a temporary workaround for unit tests in pacquet relying on external environm
. ci:rust-test:         FAIL [   0.885s] ( 3879/18356) pnpm-cli::suite global_virtual_store::checkouts::a_second_checkout_preserves_existing_slots_and_survives_removing_the_first
. ci:rust-test:     test global_virtual_store::checkouts::a_second_checkout_preserves_existing_slots_and_survives_removing_the_first ... FAILED
. ci:rust-test:     test result: FAILED. 0 passed; 1 failed; 0 ignored; 0 measured; 4968 filtered out; finished in 0.84s
```

**B** · Rust CI / Test / windows · 2026-11-29 · commit 9d3b553 · [log](https://github.com/pnpm/pnpm/actions/runs/46292750890/job/141439860556)

```text
step: # removing env vars is a temporary workaround for unit tests in pacquet relying on external environm
. ci:rust-test:         FAIL [   0.817s] ( 3882/18371) pnpm-cli::suite global_virtual_store::checkouts::a_second_checkout_preserves_existing_slots_and_survives_removing_the_first
. ci:rust-test:     test global_virtual_store::checkouts::a_second_checkout_preserves_existing_slots_and_survives_removing_the_first ... FAILED
. ci:rust-test:     test result: FAILED. 0 passed; 1 failed; 0 ignored; 0 measured; 4972 filtered out; finished in 0.79s
```

Answer: same (same Rust test failing on two commits)

## Pair 12 · astral-sh/uv

**A** · test / cargo test on windows 1 of 3 · 2026-11-24 · commit 853ca66 · [log](https://github.com/astral-sh/uv/actions/runs/45418274975/job/138530824579)

```text
step: uv run --only-group test cargo nextest run --locked \
FAIL [   0.769s] (1241/1397) uv-lock lock::tests::missing_dependency_version_unambiguous
test lock::tests::missing_dependency_version_unambiguous ... FAILED
test result: FAILED. 0 passed; 1 failed; 0 ignored; 0 measured; 73 filtered out; finished in 0.76s
```

**B** · test / cargo test on windows 3 of 3 · 2026-11-24 · commit 853ca66 · [log](https://github.com/astral-sh/uv/actions/runs/45418274975/job/138530824600)

```text
step: uv run --only-group test cargo nextest run --locked \
FAIL [   0.649s] (1312/1386) uv-lock lock::tests::source_direct_has_subdir
test lock::tests::source_direct_has_subdir ... FAILED
test result: FAILED. 0 passed; 1 failed; 0 ignored; 0 measured; 73 filtered out; finished in 0.64s
```

Answer: different (two different tests failing)

## Pair 13 · withastro/astro

**A** · Build: ubuntu-latest · 2026-11-27 · commit 8ef6d9c · [log](https://github.com/withastro/astro/actions/runs/45931104905/job/140283677864)

```text
step: pnpm run build
command (/home/runner/work/astro/astro/packages/astro) /home/runner/setup-pnpm/node_modules/.bin/bin/pnpm run build exited (2)
```

**B** · Lint · 2026-11-27 · commit 8ef6d9c · [log](https://github.com/withastro/astro/actions/runs/45931104905/job/140283730921)

```text
step: pnpm run build --force
command (/home/runner/work/astro/astro/packages/astro) /home/runner/setup-pnpm/node_modules/.bin/bin/pnpm run build exited (2)
```

Answer: same (same build failure on the same commit, hit by two jobs)

## Pair 14 · astral-sh/uv

**A** · test / cargo test on windows 3 of 3 · 2026-11-24 · commit 9c576fb · [log](https://github.com/astral-sh/uv/actions/runs/45408995961/job/138497723793)

```text
step: uv run --only-group test cargo nextest run --locked \
FAIL [   0.588s] (1289/1384) uv-lock lock::tests::source_direct_has_subdir
test lock::tests::source_direct_has_subdir ... FAILED
test result: FAILED. 0 passed; 1 failed; 0 ignored; 0 measured; 73 filtered out; finished in 0.58s
```

**B** · test / cargo test on windows 3 of 3 · 2026-11-24 · commit 853ca66 · [log](https://github.com/astral-sh/uv/actions/runs/45418274975/job/138530824600)

```text
step: uv run --only-group test cargo nextest run --locked \
FAIL [   0.649s] (1312/1386) uv-lock lock::tests::source_direct_has_subdir
test lock::tests::source_direct_has_subdir ... FAILED
test result: FAILED. 0 passed; 1 failed; 0 ignored; 0 measured; 73 filtered out; finished in 0.64s
```

Answer: same (same test failing on two commits)

## Pair 15 · vercel/next.js

**A** · stable - aarch64-unknown-linux-gnu - node@20 · 2026-11-29 · commit 5b4dd05 · [log](https://github.com/vercel/next.js/actions/runs/46241917849/job/141289760502)

```text
step: docker buildx create --use --name next-swc-builder-buildx
#13 ERROR: process "/bin/sh -c apt-get update && apt-get install -y --no-install-recommends     curl ca-certificates     clang lld llvm pkg-config wget git xz-utils libssl-dev     crossbuild-essential-amd64 crossbuild-e…
ERROR: failed to build: failed to solve: process "/bin/sh -c apt-get update && apt-get install -y --no-install-recommends     curl ca-certificates     clang lld llvm pkg-config wget git xz-utils libssl-dev     crossbuil…
```

**B** · stable - x86_64-unknown-linux-gnu - node@20 · 2026-11-29 · commit 34aa444 · [log](https://github.com/vercel/next.js/actions/runs/46243445563/job/141285280553)

```text
step: docker buildx create --use --name next-swc-builder-buildx
#14 ERROR: process "/bin/sh -c apt-get update && apt-get install -y --no-install-recommends     curl ca-certificates     clang lld llvm pkg-config wget git xz-utils libssl-dev     crossbuild-essential-amd64 crossbuild-e…
ERROR: failed to build: failed to solve: process "/bin/sh -c apt-get update && apt-get install -y --no-install-recommends     curl ca-certificates     clang lld llvm pkg-config wget git xz-utils libssl-dev     crossbuil…
```

Answer: same (same Docker package install failing, just a different CPU target)

## Pair 16 · prisma/prisma

**A** · Migrate + deploy · 2026-11-30 · commit 84ef3da · [log](https://github.com/prisma/orm/actions/runs/46355042006/job/141637071929)

```text
step: pnpm run migrate
→ Follow the upgrade instructions: https://github.com/prisma/orm/tree/main/skills/prisma-8/upgrading/app
docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference#MIGRATION.PRECHECK_FAILED
ELIFECYCLE  Command failed with exit code 2.
```

**B** · Migrate + deploy · 2026-11-30 · commit 6d22f0d · [log](https://github.com/prisma/orm/actions/runs/46392372169/job/141757745608)

```text
step: pnpm run migrate
→ Follow the upgrade instructions: https://github.com/prisma/orm/tree/main/skills/prisma-8/upgrading/app
docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference#MIGRATION.PRECHECK_FAILED
ELIFECYCLE  Command failed with exit code 2.
```

Answer: same (same migration precheck failure)

## Pair 17 · pnpm/pnpm

**A** · Code Coverage · 2026-11-30 · commit a10fd6b · [log](https://github.com/pnpm/pnpm/actions/runs/46327949511/job/141550969259)

```text
step: # removing env vars is a temporary workaround for unit tests in pacquet relying on external environm
FAIL [   0.017s] ( 2809/22161) pnpm-cli wasm_command_inventory::every_clap_command_has_a_webcontainer_classification
test wasm_command_inventory::every_clap_command_has_a_webcontainer_classification ... FAILED
test result: FAILED. 0 passed; 1 failed; 0 ignored; 0 measured; 2605 filtered out; finished in 0.01s
```

**B** · Rust CI / Test / macos · 2026-11-30 · commit c7836a0 · [log](https://github.com/pnpm/pnpm/actions/runs/46326449682/job/141546383100)

```text
step: # removing env vars is a temporary workaround for unit tests in pacquet relying on external environm
. ci:rust-test:         FAIL [   0.043s] ( 2815/19347) pnpm-cli wasm_command_inventory::every_clap_command_has_a_webcontainer_classification
. ci:rust-test:     test wasm_command_inventory::every_clap_command_has_a_webcontainer_classification ... FAILED
. ci:rust-test:     test result: FAILED. 0 passed; 1 failed; 0 ignored; 0 measured; 2602 filtered out; finished in 0.03s
```

Answer: same (same Rust test failing in two jobs)

## Pair 18 · pnpm/pnpm

**A** · Ecosystem E2E / next · 2026-11-29 · commit 164ee7d · [log](https://github.com/pnpm/pnpm/actions/runs/46232466527/job/141253225181)

```text
step: actions/download-artifact@9000827ccba6bdab643e8b6fd33ac0654aef8333
Unable to download artifact(s): Unable to download and extract artifact: Artifact download failed after 5 retries.
```

**B** · Ecosystem E2E / astro · 2026-11-30 · commit 8b4333b · [log](https://github.com/pnpm/pnpm/actions/runs/46365495193/job/141673361358)

```text
step: actions/download-artifact@9000827ccba6bdab643e8b6fd33ac0654aef8333
Unable to download artifact(s): Unable to download and extract artifact: Artifact download failed after 5 retries.
```

Answer: same (same artifact download failing after retries)

## Pair 19 · astral-sh/uv

**A** · test-windows-trampolines / check on x86_64 · 2026-11-30 · commit 49a2a97 · [log](https://github.com/astral-sh/uv/actions/runs/46336133358/job/141577039958)

```text
step: cargo clippy --all-features --locked --target x86_64-pc-windows-msvc --tests
error: rustc 1.98.0-nightly is not supported by the following package:
```

**B** · test-windows-trampolines / test on aarch64 · 2026-11-30 · commit 49a2a97 · [log](https://github.com/astral-sh/uv/actions/runs/46336133358/job/141577040030)

```text
step: cargo build --locked --target aarch64-pc-windows-msvc
error: rustc 1.98.0-nightly is not supported by the following package:
```

Answer: same (same Rust nightly version problem on the same commit)

## Pair 20 · withastro/astro

**A** · Build: ubuntu-latest · 2026-11-30 · commit f4aeb0a · [log](https://github.com/withastro/astro/actions/runs/46350128713/job/141621496749)

```text
step: pnpm install
[ERR_PNPM_OUTDATED_LOCKFILE] Cannot install with "frozen-lockfile" because pnpm-lock.yaml is not up to date with <ROOT>/package.json
```

**B** · Build: ubuntu-latest · 2026-11-26 · commit df1b97c · [log](https://github.com/withastro/astro/actions/runs/45834876706/job/139960967437)

```text
step: pnpm install
[ERR_PNPM_OUTDATED_LOCKFILE] Cannot install with "frozen-lockfile" because pnpm-lock.yaml is not up to date with <ROOT>/packages/astro/package.json
```

Answer: different (lockfile out of date for a different package.json, four days apart)

## Pair 21 · pnpm/pnpm

**A** · Post benchmark comment · 2026-11-29 · commit 5823df5 · [log](https://github.com/pnpm/pnpm/actions/runs/46251363620/job/141310101612)

```text
step: set -eu
no open PR matches head_sha=63ccffa4a9fa83214a5c20afd6f292d0cbf15854 in pnpm/pnpm
Same-run benchmark comparison failed. See the comparison report and workflow log.
```

**B** · Post benchmark comment · 2026-11-29 · commit 96c737a · [log](https://github.com/pnpm/pnpm/actions/runs/46312386537/job/141501518806)

```text
step: set -eu
no open PR matches head_sha=ee5308a75c5e0b83909caae1f0a33599bec1be6b in pnpm/pnpm
Same-run benchmark comparison failed. See the comparison report and workflow log.
```

Answer: same (same benchmark job failing because there's no open PR)

## Pair 22 · prisma/prisma

**A** · Package Tests (3/4) · 2026-11-30 · commit 9c82723 · [log](https://github.com/prisma/orm/actions/runs/46367079833/job/141676320336)

```text
step: pnpm coverage:packages --reporter=default --reporter=github-actions --reporter=blob --shard=3/4
StructuredError: This contract was written by an earlier release of Prisma, in a format this release no longer reads. Prisma includes a tool that brings your stored contracts up to date. How to run it: https://docs.pris…
```

**B** · Coverage · 2026-11-30 · commit 9c82723 · [log](https://github.com/prisma/orm/actions/runs/46367079833/job/141682106478)

```text
step: pnpm coverage:packages:merge
StructuredError: This contract was written by an earlier release of Prisma, in a format this release no longer reads. Prisma includes a tool that brings your stored contracts up to date. How to run it: https://docs.pris…
```

Answer: same (same Prisma contract error on the same commit, shard and merge step)

## Pair 23 · prisma/prisma

**A** · Secret Detection / Gitleaks (Secrets) · 2026-11-30 · commit dae5571 · [log](https://github.com/prisma/orm/actions/runs/46345484662/job/141606668846)

```text
step: gitleaks/gitleaks-action@ff98106e4c7b2bc287b24eaf42907196329070c7
ERROR: Unexpected exit code [1]
```

**B** · Secret Detection / Gitleaks (Secrets) · 2026-11-30 · commit ac03605 · [log](https://github.com/prisma/orm/actions/runs/46390267618/job/141750677182)

```text
step: gitleaks/gitleaks-action@ff98106e4c7b2bc287b24eaf42907196329070c7
ERROR: Unexpected exit code [1]
```

Answer: unsure (gitleaks exit code only; what it found isn't shown)

## Pair 24 · vercel/next.js

**A** · Wait for preview tarball · 2026-11-29 · commit 34aa444 · [log](https://github.com/vercel/next.js/actions/runs/46243445698/job/141285273540)

```text
step: set -euo pipefail
Still waiting after 28m 14s (last response: not published yet)
Still waiting after 29m 15s (last response: not published yet)
Preview tarball for commit 34aa4446da8355ee0d946fce2b1703f4d5fd6668 was not published within 30m 0s (last response: not published yet). The tarball is published by the "upload-preview-tarballs" workflow once "build-and-…
```

**B** · Wait for preview tarball · 2026-11-29 · commit 30d0212 · [log](https://github.com/vercel/next.js/actions/runs/46243281304/job/141284762528)

```text
step: set -euo pipefail
Still waiting after 28m 17s (last response: not published yet)
Still waiting after 29m 18s (last response: not published yet)
Preview tarball for commit 30d0212521ee44bb414ba3645967b9ec932750d1 was not published within 30m 0s (last response: not published yet). The tarball is published by the "upload-preview-tarballs" workflow once "build-and-…
```

Answer: same (same timeout waiting for the preview build)

## Pair 25 · nodejs/node

**A** · x86_64-darwin: with shared libraries / build · 2026-11-29 · commit 68ad950 · [log](https://github.com/nodejs/node/actions/runs/46294711237/job/141446439404)

```text
step: nix-shell \
Error: uncaught
```

**B** · aarch64-darwin: with shared libraries / build · 2026-11-29 · commit 68ad950 · [log](https://github.com/nodejs/node/actions/runs/46294711237/job/141446439472)

```text
step: nix-shell \
Error: uncaught
```

Answer: same (same step, same commit and same message on two Mac builds)

## Pair 26 · prisma/prisma

**A** · Package Tests (2/4) · 2026-11-30 · commit efcdbe4 · [log](https://github.com/prisma/orm/actions/runs/46368522692/job/141680930071)

```text
step: pnpm coverage:packages --reporter=default --reporter=github-actions --reporter=blob --shard=2/4
AssertionError: promise resolved "{ …(2) }" instead of rejecting
Error: No check registered
```

**B** · Coverage · 2026-11-30 · commit efcdbe4 · [log](https://github.com/prisma/orm/actions/runs/46368522692/job/141686426890)

```text
step: pnpm coverage:packages:merge
AssertionError: promise resolved "{ …(2) }" instead of rejecting
Error: No check registered
```

Answer: same (same failing assertions on the same commit, shard and merge step)

## Pair 27 · astral-sh/uv

**A** · check | docs / mkdocs · 2026-11-30 · commit 51879eb · [log](https://github.com/astral-sh/uv/actions/runs/46336342137/job/141577629495)

```text
step: cargo --locked dev generate-options-reference
error[E0432]: unresolved import `tar_codec::extract`
error[E0432]: unresolved import `tar_codec::ExtractError`
error[E0425]: cannot find type `ExtractError` in crate `tar_codec`
```

**B** · check | lint / clippy on linux · 2026-11-30 · commit 51879eb · [log](https://github.com/astral-sh/uv/actions/runs/46336342137/job/141577629713)

```text
step: cargo clippy --workspace --all-targets --all-features --locked
error[E0432]: unresolved import `tar_codec::extract`
error[E0432]: unresolved import `tar_codec::ExtractError`
error[E0425]: cannot find type `ExtractError` in crate `tar_codec`
```

Answer: same (same Rust compile error on the same commit, two jobs)

## Pair 28 · vitejs/vite

**A** · Build&Test: node-20, ubuntu-latest · 2026-11-27 · commit 5926806 · [log](https://github.com/vitejs/vite/actions/runs/46039865055/job/140644670274)

```text
step: pnpm run test-build
❯ Vitest.report node_modules/.pnpm/vitest@5.1.1_@types+node@26.6.6_vite@packages+vite/node_modules/vitest/dist/chunks/cli-api.D6E8EtSi.js:14033:36
❯ TestRun.end node_modules/.pnpm/vitest@5.1.1_@types+node@26.6.6_vite@packages+vite/node_modules/vitest/dist/chunks/cli-api.D6E8EtSi.js:12442:21
[ELIFECYCLE] Command failed with exit code 1.
```

**B** · Build&Test: node-20, ubuntu-latest · 2026-11-27 · commit c63a560 · [log](https://github.com/vitejs/vite/actions/runs/45990928351/job/140478487673)

```text
step: pnpm run test-serve
❯ Vitest.report node_modules/.pnpm/vitest@5.1.1_@types+node@26.6.6_vite@packages+vite/node_modules/vitest/dist/chunks/cli-api.D6E8EtSi.js:14033:36
❯ TestRun.end node_modules/.pnpm/vitest@5.1.1_@types+node@26.6.6_vite@packages+vite/node_modules/vitest/dist/chunks/cli-api.D6E8EtSi.js:12442:21
[ELIFECYCLE] Command failed with exit code 1.
```

Answer: unsure (only Vitest's internal stack lines; the real failing test isn't shown)

## Pair 29 · vercel/next.js

**A** · Rspack integration tests / Next.js integration test (Integration) (5/12) / build · 2026-11-29 · commit fd0e5c2 · [log](https://github.com/vercel/next.js/actions/runs/46227405646/job/141235634819)

```text
step: actions/download-artifact@3e5f45b2cfb9172054b4087a40e8e0b5a5461e7c
Unable to download artifact(s): Artifact not found for name: next-swc-aarch64-unknown-linux-gnu
```

**B** · Rspack integration tests / Next.js integration test (E2E and development) (1/16) / build · 2026-11-30 · commit 14884b3 · [log](https://github.com/vercel/next.js/actions/runs/46357490598/job/141645153561)

```text
step: actions/download-artifact@3e5f45b2cfb9172054b4087a40e8e0b5a5461e7c
Unable to download artifact(s): Artifact not found for name: next-swc-aarch64-unknown-linux-gnu
```

Answer: same (same missing build artifact)

## Pair 30 · astral-sh/uv

**A** · test / cargo test on windows 1 of 3 · 2026-11-24 · commit 853ca66 · [log](https://github.com/astral-sh/uv/actions/runs/45418274975/job/138530824579)

```text
step: uv run --only-group test cargo nextest run --locked \
FAIL [   0.769s] (1241/1397) uv-lock lock::tests::missing_dependency_version_unambiguous
test lock::tests::missing_dependency_version_unambiguous ... FAILED
test result: FAILED. 0 passed; 1 failed; 0 ignored; 0 measured; 73 filtered out; finished in 0.76s
```

**B** · test / cargo test on windows 2 of 3 · 2026-11-24 · commit cf40b22 · [log](https://github.com/astral-sh/uv/actions/runs/45418137525/job/138530406913)

```text
step: uv run --only-group test cargo nextest run --locked \
FAIL [   0.527s] (1299/1392) uv-lock lock::tests::source_editable
test lock::tests::source_editable ... FAILED
test result: FAILED. 0 passed; 1 failed; 0 ignored; 0 measured; 73 filtered out; finished in 0.52s
```

Answer: different (two different tests failing)

## Pair 31 · astral-sh/uv

**A** · test / cargo test on windows 2 of 3 · 2026-11-24 · commit 530c559 · [log](https://github.com/astral-sh/uv/actions/runs/45409016725/job/138497834026)

```text
step: uv run --only-group test cargo nextest run --locked \
FAIL [   0.574s] (1280/1391) uv-lock lock::tests::source_editable
test lock::tests::source_editable ... FAILED
test result: FAILED. 0 passed; 1 failed; 0 ignored; 0 measured; 73 filtered out; finished in 0.57s
```

**B** · test / cargo test on windows 2 of 3 · 2026-11-24 · commit cf40b22 · [log](https://github.com/astral-sh/uv/actions/runs/45418137525/job/138530406913)

```text
step: uv run --only-group test cargo nextest run --locked \
FAIL [   0.527s] (1299/1392) uv-lock lock::tests::source_editable
test lock::tests::source_editable ... FAILED
test result: FAILED. 0 passed; 1 failed; 0 ignored; 0 measured; 73 filtered out; finished in 0.52s
```

Answer: same (same test failing on two commits)

## Pair 32 · withastro/astro

**A** · codspeed (1/4) · 2026-11-26 · commit f24dea6 · [log](https://github.com/withastro/astro/actions/runs/45810761728/job/139877707202)

```text
step: pnpm install
[ERR_PNPM_OUTDATED_LOCKFILE] Cannot install with "frozen-lockfile" because pnpm-lock.yaml is not up to date with <ROOT>/packages/astro/package.json
```

**B** · astro check · 2026-11-26 · commit df1b97c · [log](https://github.com/withastro/astro/actions/runs/45834876533/job/139960965401)

```text
step: pnpm install
[ERR_PNPM_OUTDATED_LOCKFILE] Cannot install with "frozen-lockfile" because pnpm-lock.yaml is not up to date with <ROOT>/packages/astro/package.json
```

Answer: same (same lockfile out of date for the same package)

## Pair 33 · withastro/astro

**A** · Test (language-tools): node-22.23.4, macos-latest · 2026-11-27 · commit fb8fc57 · [log](https://github.com/withastro/astro/actions/runs/45995514936/job/140495202012)

```text
step: pnpm test:language-tools
command (/Users/runner/work/astro/astro/packages/language-tools/language-server) /Users/runner/setup-pnpm/node_modules/.bin/bin/pnpm run test exited (1)
```

**B** · Test (language-tools): node-22.23.4, ubuntu-latest · 2026-11-27 · commit fb8fc57 · [log](https://github.com/withastro/astro/actions/runs/45995514936/job/140495202096)

```text
step: pnpm run test:language-tools:no-vs
command (/home/runner/work/astro/astro/packages/language-tools/language-server) /home/runner/setup-pnpm/node_modules/.bin/bin/pnpm run test exited (1)
```

Answer: same (same language server tests failing on the same commit, Mac and Linux)

## Pair 34 · vitejs/vite

**A** · Build&Test: node-26, windows-latest · 2026-11-30 · commit 19d86c3 · [log](https://github.com/vitejs/vite/actions/runs/46369219299/job/141682007795)

```text
step: pnpm run test-serve-bundled
FAIL   serve-bundled  playground/hmr/__tests__/hmr.spec.ts > acceptExports > indiscriminate imports: import * > dynamic import(...) > accepts itself if all its exports are accepted
Error: Timeout waiting for browser logs. Waiting for: /hot updated/
❯ Timeout._onTimeout playground/test-utils.ts:455:9
```

**B** · Build&Test: node-26, windows-latest · 2026-11-28 · commit 292e723 · [log](https://github.com/vitejs/vite/actions/runs/46114001600/job/140883643605)

```text
step: pnpm run test-serve-bundled
Error: transport was disconnected, cannot call "fetchModule"
runnerError: Error: RunnerError
FAIL   serve-bundled  playground/hmr/__tests__/hmr.spec.ts > acceptExports > indiscriminate imports: import * > dynamic import(...) > accepts itself if all its exports are accepted
```

Answer: unsure (same Windows test, but one is a timeout and the other a disconnected connection; could be one flaky cause or two)

## Pair 35 · withastro/astro

**A** · Test (integrations): windows-2025 (node@24) · 2026-11-28 · commit b39ab78 · [log](https://github.com/withastro/astro/actions/runs/46093026816/job/140818714255)

```text
step: pnpm run test:integrations
command (D:\a\astro\astro\packages\integrations\vercel) C:\Users\runneradmin\setup-pnpm\node_modules\.bin\bin\pnpm.CMD run test exited (1)
```

**B** · Test (integrations): ubuntu-latest (node@22.23.4) · 2026-11-28 · commit b39ab78 · [log](https://github.com/withastro/astro/actions/runs/46093026816/job/140818714276)

```text
step: pnpm run test:integrations
command (/home/runner/work/astro/astro/packages/integrations/vercel) /home/runner/setup-pnpm/node_modules/.bin/bin/pnpm run test exited (1)
```

Answer: same (same package's tests failing on the same commit, Windows and Linux)

## Pair 36 · nodejs/node

**A** · coverage-linux · 2026-11-29 · commit 68ad950 · [log](https://github.com/nodejs/node/actions/runs/46294711117/job/141446057618)

```text
step: pip install gcovr==7.2
error: subprocess-exited-with-error
× Getting requirements to build wheel did not run successfully.
Error: Please make sure the libxml2 and libxslt development packages are installed.
```

**B** · coverage-linux · 2026-11-29 · commit a7e1f8e · [log](https://github.com/nodejs/node/actions/runs/46324264525/job/141539289093)

```text
step: pip install gcovr==7.2
error: subprocess-exited-with-error
× Getting requirements to build wheel did not run successfully.
Error: Please make sure the libxml2 and libxslt development packages are installed.
```

Answer: same (same pip install failure for the same missing system libraries)

## Pair 37 · nodejs/node

**A** · test-macOS · 2026-11-29 · commit 68ad950 · [log](https://github.com/nodejs/node/actions/runs/46294711151/job/141446070942)

```text
step: make -C node test-ci -j1 V=1 TEST_CI_ARGS="-p actions --measure-flakiness 9"
Error: uncaught
```

**B** · x86_64-darwin: with shared libraries / build · 2026-11-29 · commit 68ad950 · [log](https://github.com/nodejs/node/actions/runs/46294711237/job/141446439404)

```text
step: nix-shell \
Error: uncaught
```

Answer: unsure (just 'Error: uncaught' from two quite different jobs)

## Pair 38 · vitejs/vite

**A** · Build&Test: node-24, ubuntu-latest · 2026-11-27 · commit dbec361 · [log](https://github.com/vitejs/vite/actions/runs/45962362726/job/140383028896)

```text
step: pnpm run test-unit
AssertionError: expected [] to have a length of 1 but got +0
AssertionError: expected undefined to be 1 // Object.is equality
TypeError: runtime.beginPayload is not a function
```

**B** · Build&Test: node-26, ubuntu-latest · 2026-11-27 · commit dbec361 · [log](https://github.com/vitejs/vite/actions/runs/45962362726/job/140383028904)

```text
step: pnpm run test-unit
TypeError: this.rolldownDevRuntime.setOutputGeneration is not a function
AssertionError: expected [] to have a length of 1 but got +0
AssertionError: expected undefined to be 1 // Object.is equality
```

Answer: same (same commit, same unit tests, overlapping assertion errors; looks like one dependency mismatch)

## Pair 39 · vitejs/vite

**A** · Lint: node-26, ubuntu-latest · 2026-11-30 · commit f193c57 · [log](https://github.com/vitejs/vite/actions/runs/46348274141/job/141615629957)

```text
step: pnpm run typecheck
Error: ERR_PNPM_RECURSIVE_RUN_FIRST_FAIL
× "pnpm recursive run" failed in /home/runner/work/vite/vite/packages/vite
```

**B** · Lint: node-26, ubuntu-latest · 2026-11-30 · commit ec5fd4c · [log](https://github.com/vitejs/vite/actions/runs/46335884106/job/141575996607)

```text
step: pnpm run build
Error: ERR_PNPM_RECURSIVE_RUN_FIRST_FAIL
× "pnpm recursive run" failed in /home/runner/work/vite/vite/packages/vite
```

Answer: unsure (pnpm's wrapper error only, in two different steps; the real error isn't shown)

## Pair 40 · pnpm/pnpm

**A** · Rust CI / Test / macos · 2026-11-30 · commit c7836a0 · [log](https://github.com/pnpm/pnpm/actions/runs/46326449682/job/141546383100)

```text
step: # removing env vars is a temporary workaround for unit tests in pacquet relying on external environm
. ci:rust-test:         FAIL [   0.043s] ( 2815/19347) pnpm-cli wasm_command_inventory::every_clap_command_has_a_webcontainer_classification
. ci:rust-test:     test wasm_command_inventory::every_clap_command_has_a_webcontainer_classification ... FAILED
. ci:rust-test:     test result: FAILED. 0 passed; 1 failed; 0 ignored; 0 measured; 2602 filtered out; finished in 0.03s
```

**B** · Rust CI / Test / windows · 2026-11-29 · commit 9d3b553 · [log](https://github.com/pnpm/pnpm/actions/runs/46292750890/job/141439860556)

```text
step: # removing env vars is a temporary workaround for unit tests in pacquet relying on external environm
. ci:rust-test:         FAIL [   0.817s] ( 3882/18371) pnpm-cli::suite global_virtual_store::checkouts::a_second_checkout_preserves_existing_slots_and_survives_removing_the_first
. ci:rust-test:     test global_virtual_store::checkouts::a_second_checkout_preserves_existing_slots_and_survives_removing_the_first ... FAILED
. ci:rust-test:     test result: FAILED. 0 passed; 1 failed; 0 ignored; 0 measured; 4972 filtered out; finished in 0.79s
```

Answer: different (two different tests failing)

## Pair 41 · pnpm/pnpm

**A** · Rust CI / Test / windows · 2026-11-29 · commit 9d3b553 · [log](https://github.com/pnpm/pnpm/actions/runs/46292750890/job/141439860556)

```text
step: # removing env vars is a temporary workaround for unit tests in pacquet relying on external environm
. ci:rust-test:         FAIL [   0.817s] ( 3882/18371) pnpm-cli::suite global_virtual_store::checkouts::a_second_checkout_preserves_existing_slots_and_survives_removing_the_first
. ci:rust-test:     test global_virtual_store::checkouts::a_second_checkout_preserves_existing_slots_and_survives_removing_the_first ... FAILED
. ci:rust-test:     test result: FAILED. 0 passed; 1 failed; 0 ignored; 0 measured; 4972 filtered out; finished in 0.79s
```

**B** · Rust CI / Test / macos · 2026-11-29 · commit 526c257 · [log](https://github.com/pnpm/pnpm/actions/runs/46252964228/job/141315179032)

```text
step: # removing env vars is a temporary workaround for unit tests in pacquet relying on external environm
. ci:rust-test:         FAIL [  11.748s] ( 3895/19315) pnpm-cli::suite deploy_peer_oracles::frozen_check_accepts_v13_publish_directory_deploy_output
. ci:rust-test:     test deploy_peer_oracles::frozen_check_accepts_v13_publish_directory_deploy_output ... FAILED
. ci:rust-test:     test result: FAILED. 0 passed; 1 failed; 0 ignored; 0 measured; 5309 filtered out; finished in 11.73s
```

Answer: different (two different tests failing)

## Pair 42 · vercel/next.js

**A** · test turbopack production (6/7) / build · 2026-11-29 · commit 8df8e08 · [log](https://github.com/vercel/next.js/actions/runs/46245220026/job/141291265256)

```text
step: export IS_TURBOPACK_TEST=1
Failed to create next instance Error: next build failed with code/signal 1
FAIL Turbopack test/e2e/app-dir/segment-cache/prefetch-static-shell/prefetch-static-shell.next-tick.test.ts (10.318 s)
✕ prefetches a fully static route with static requests only, then navigates instantly from cache (1 ms)
```

**B** · Test new and changed tests for flakes (prod) (2/5) / build · 2026-11-29 · commit 8df8e08 · [log](https://github.com/vercel/next.js/actions/runs/46245220026/job/141291265601)

```text
step: export __NEXT_EXPERIMENTAL_STRICT_ROUTE_TYPES=true
Failed to create next instance Error: next build failed with code/signal 1
FAIL Turbopack test/e2e/app-dir/segment-cache/prefetch-static-shell/prefetch-static-shell.next-tick.test.ts (10.268 s)
✕ prefetches a fully static route with static requests only, then navigates instantly from cache
```

Answer: same (same test failing on the same commit in two jobs)

## Pair 43 · home-assistant/core

**A** · verify_comment · 2026-11-30 · commit ffecf98 · [log](https://github.com/home-assistant/core/actions/runs/46333064777/job/141569197283)

```text
step: if [ -z "${COMMENT_ID}" ]; then
Agent did not emit an add_comment safe-output; no review comment was posted to the PR.
```

**B** · verify_comment · 2026-11-30 · commit e8ded26 · [log](https://github.com/home-assistant/core/actions/runs/46379993238/job/141720113607)

```text
step: if [ -z "${COMMENT_ID}" ]; then
Agent did not emit an add_comment safe-output; no review comment was posted to the PR.
```

Answer: same (same review-bot check failing the same way)

## Pair 44 · prisma/prisma

**A** · Type Check · 2026-11-30 · commit efcdbe4 · [log](https://github.com/prisma/orm/actions/runs/46368522692/job/141680929960)

```text
step: pnpm typecheck:packages
command (/home/runner/work/orm/orm/packages/9-public/@prisma/orm-better-auth) /home/runner/setup-pnpm/node_modules/.bin/store/v11/links/@/pnpm/10.27.0/1a120c049688e12cd6aba74b0e72d92e185dfcdad4f9d1ba4149728e22fce575/bin…
```

**B** · Lint · 2026-11-30 · commit 1812f23 · [log](https://github.com/prisma/orm/actions/runs/46363773228/job/141665752485)

```text
step: pnpm lint:packages
command (/home/runner/work/orm/orm/test/integration) /home/runner/setup-pnpm/node_modules/.bin/store/v11/links/@/pnpm/10.27.0/1a120c049688e12cd6aba74b0e72d92e185dfcdad4f9d1ba4149728e22fce575/bin/pnpm run lint exited (1)
```

Answer: different (type check in one package versus lint in another, on different commits)

## Pair 45 · vercel/next.js

**A** · Wait for preview tarball · 2026-11-29 · commit 34aa444 · [log](https://github.com/vercel/next.js/actions/runs/46243445698/job/141285273540)

```text
step: set -euo pipefail
Still waiting after 28m 14s (last response: not published yet)
Still waiting after 29m 15s (last response: not published yet)
Preview tarball for commit 34aa4446da8355ee0d946fce2b1703f4d5fd6668 was not published within 30m 0s (last response: not published yet). The tarball is published by the "upload-preview-tarballs" workflow once "build-and-…
```

**B** · Wait for preview tarball · 2026-11-29 · commit 5b4dd05 · [log](https://github.com/vercel/next.js/actions/runs/46241918247/job/141295714996)

```text
step: set -euo pipefail
Still waiting after 28m 29s (last response: not published yet)
Still waiting after 29m 30s (last response: not published yet)
Preview tarball for commit 5b4dd059cf1bcb92c89f504398ae71b40d2269b7 was not published within 30m 0s (last response: not published yet). The tarball is published by the "upload-preview-tarballs" workflow once "build-and-…
```

Answer: same (same timeout waiting for the preview build)

## Pair 46 · vercel/next.js

**A** · Wait for preview tarball · 2026-11-29 · commit 30d0212 · [log](https://github.com/vercel/next.js/actions/runs/46243281304/job/141284762528)

```text
step: set -euo pipefail
Still waiting after 28m 17s (last response: not published yet)
Still waiting after 29m 18s (last response: not published yet)
Preview tarball for commit 30d0212521ee44bb414ba3645967b9ec932750d1 was not published within 30m 0s (last response: not published yet). The tarball is published by the "upload-preview-tarballs" workflow once "build-and-…
```

**B** · Wait for preview tarball · 2026-11-29 · commit 5b4dd05 · [log](https://github.com/vercel/next.js/actions/runs/46241918247/job/141295714996)

```text
step: set -euo pipefail
Still waiting after 28m 29s (last response: not published yet)
Still waiting after 29m 30s (last response: not published yet)
Preview tarball for commit 5b4dd059cf1bcb92c89f504398ae71b40d2269b7 was not published within 30m 0s (last response: not published yet). The tarball is published by the "upload-preview-tarballs" workflow once "build-and-…
```

Answer: same (same timeout waiting for the preview build)

## Pair 47 · home-assistant/core

**A** · Run tests Python 3.14.10 (8) · 2026-11-30 · commit 48b45cb · [log](https://github.com/home-assistant/core/actions/runs/46375282978/job/141702173407)

```text
step: . venv/bin/activate
tests/components/monzo/test_diagnostics.py:70: AssertionError
FAILED tests/components/monzo/test_diagnostics.py::test_entry_diagnostics - assert '12345' not in '{"entry": {...ok": false}}'
```

**B** · Run tests Python 3.14.10 (lg_thinq) · 2026-11-30 · commit fd7bfd0 · [log](https://github.com/home-assistant/core/actions/runs/46343975785/job/141602286009)

```text
step: . venv/bin/activate
tests/components/lg_thinq/test_entity.py:41: AssertionError
FAILED tests/components/lg_thinq/test_entity.py::test_localized_location_names[kimchi_refrigerator] - assert None is not None
```

Answer: different (two different tests in two different integrations)

## Pair 48 · withastro/astro

**A** · Test (astro): ubuntu-latest (node@24) · 2026-11-26 · commit 7f3d1b8 · [log](https://github.com/withastro/astro/actions/runs/45864031185/job/140063436973)

```text
step: pnpm run test:astro
command (/home/runner/work/astro/astro/packages/astro) /home/runner/setup-pnpm/node_modules/.bin/bin/pnpm run test exited (1)
```

**B** · Test (astro): ubuntu-latest (node@24) · 2026-11-28 · commit c402e52 · [log](https://github.com/withastro/astro/actions/runs/46118100661/job/140896830387)

```text
step: pnpm run test:astro
command (/home/runner/work/astro/astro/packages/astro) /home/runner/setup-pnpm/node_modules/.bin/bin/pnpm run test exited (1)
```

Answer: unsure (only says the test command exited 1, two days apart; the failing test isn't shown)

## Pair 49 · withastro/astro

**A** · codspeed (3/4) · 2026-11-30 · commit f4aeb0a · [log](https://github.com/withastro/astro/actions/runs/46350127535/job/141621493011)

```text
step: pnpm install
[ERR_PNPM_OUTDATED_LOCKFILE] Cannot install with "frozen-lockfile" because pnpm-lock.yaml is not up to date with <ROOT>/package.json
```

**B** · Lint · 2026-11-30 · commit f4aeb0a · [log](https://github.com/withastro/astro/actions/runs/46350128713/job/141621542267)

```text
step: pnpm install
[ERR_PNPM_OUTDATED_LOCKFILE] Cannot install with "frozen-lockfile" because pnpm-lock.yaml is not up to date with <ROOT>/package.json
```

Answer: same (same lockfile problem on the same commit, two jobs)

## Pair 50 · withastro/astro

**A** · Test (astro): ubuntu-latest (node@24) · 2026-11-28 · commit c402e52 · [log](https://github.com/withastro/astro/actions/runs/46118100661/job/140896830387)

```text
step: pnpm run test:astro
command (/home/runner/work/astro/astro/packages/astro) /home/runner/setup-pnpm/node_modules/.bin/bin/pnpm run test exited (1)
```

**B** · Test (integrations): windows-2025 (node@24) · 2026-11-28 · commit b39ab78 · [log](https://github.com/withastro/astro/actions/runs/46093026816/job/140818714255)

```text
step: pnpm run test:integrations
command (D:\a\astro\astro\packages\integrations\vercel) C:\Users\runneradmin\setup-pnpm\node_modules\.bin\bin\pnpm.CMD run test exited (1)
```

Answer: different (core tests versus the Vercel integration tests, on different commits)
