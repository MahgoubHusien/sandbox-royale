# Working on Sandbox Royale

## Design and code

- Follow the language's idioms and the repository's formatting. Use concrete names, small functions and explicit inputs and outputs. Comment on surprising decisions and constraints.
- Keep provider calls in the controller. Keep game rules independent of provider APIs and rendering. The renderer reads recorded events and never provisions compute.
- Prefer the simplest design that meets the current requirement. Introduce a new abstraction, service or dependency only when it solves a specific problem.
- Make resource ownership clear. Cover partial failures and cleanup in tests. Never run generated strategies on the host.

## Writing for readers

- Start a README with what the project does today, how to try it and the expected result. Mark planned features clearly.
- Use short sentences and concrete examples. Use technical terms when they add precision and explain unfamiliar ones in context.
- Move operational details to linked guides. Keep agent instructions here. Verify pasted commands from a fresh checkout when possible.
- Distinguish local, simulated and cloud results. Only claim what the evidence supports.

## Changes and checks

- Check Git status and the diff before editing. Preserve unrelated changes. Work on a topic branch.
- Commit one coherent change at a time with its regression tests. Separate unrelated refactors, fixes and docs. Use short imperative subjects prefixed with feat, fix, test, docs, refactor or chore.
- Run `npm test` and, for controller changes, `npm run local`. Stage only intended changes. Review `git diff --cached`, then run `git diff --cached --check` and `python3 privacy.py`.
- Keep credentials, private manifests, dependency folders and raw runs out of Git. Repeat the privacy check before release. Review screenshots, logs and public artifacts separately.
- Obtain authorization for cloud usage and external changes. Keep the repo private until the owner approves publication. Do not rewrite shared history or merge without authorization.
- Group related commits in a pull request when authorized. Report commit hashes, checks and unresolved risks.

## Milestone review

- The builder owns a scoped change and its regression tests. At changes to lifecycle, game rules, or release behavior, ask an independent read-only reviewer to find a counterexample. If unavailable, label the review as self-review. Keep cloud credentials out of review contexts.
- Run `npm run verify` and `npm run smoke` in a Git checkout before delivery. The first checks game rules, mocks, local counters, replay determinism and privacy. The second needs Chromium. Keep these checks independent of cloud credits.
- Use docs/contract.md as the shared interface. Report the measured result, the strongest remaining uncertainty and the next action. Avoid claiming provenance from replay consistency.

## Security and privacy review

Before release or changes to credentials, remote execution, Git hooks or automation, request two independent read-only reviews. Give reviewers only the relevant files and sanitized evidence. Keep secrets and raw logs out of their context.

- Security reviewer checks who can run code, access credentials, change permissions, create resources or spend credits.
- Privacy reviewer checks tracked files, history, metadata, artifacts and logs for secrets, personal information and nonpublic material.

Record the scope and counterexamples. Fix confirmed issues and test them before release. If either review is unavailable, disclose the gap. These are human or agent review assignments, not automated GitHub checks.
