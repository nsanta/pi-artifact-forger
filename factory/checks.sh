#!/usr/bin/env bash
# The repo's checks. Exit 0 only when the branch is fit to review.
#
# The gate runs this script from the main checkout with the job's worktree as
# the working directory. Keep it fast, deterministic and non-interactive: no
# watch modes, no prompts, nothing that rewrites files.
#
# pi-artifact-forger is a pi package with no build step: the design contract
# (resources/artifact-forger/_template.html) is tested with vitest + happy-dom
# (tests/kit.test.ts, tests/print.test.ts), the agent / skill / package
# contracts are pinned by text tests, and the scripts are type-checked and
# linted. tests/export.test.ts skips itself without Python Playwright + network,
# so a fresh worktree runs determinously. examples/ are generated output
# (npm run make-examples), not a check: regenerating rewrites files and needs
# the network.
set -euo pipefail

npm ci --prefer-offline
npm audit --audit-level=high
npm run typecheck
npm run lint
npm test
