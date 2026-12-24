# Sandbox Royale · First infrastructure experiment

Can the same controller run a stateful Python program on two different providers, retire a failed worker and clean up every known environment? Scope this milestone to trusted counter code. Keep generated code and the game out until the execution path works.

## Reproduce offline

Use Node 24, npm and Python 3 on macOS or Linux. From this directory run

    npm ci --ignore-scripts
    npm test
    npm run local

The local run starts a fresh Python subprocess per decision. Four separate working directories preserve counter.json between rounds. Local directories provide no security boundary. The included local-report.json is an actual offline run. The tests use a fake transport for lifecycle failures.

## Codex handoff

Start by reproducing the offline checks. Use a private trusted working directory. Configure COMPUTE_API_KEY through a secret manager in the execution environment. Never put it in a prompt, repo, or report. Use a dedicated test project. Review the pinned computesdk 4.2.0 package and https://docs.computesdk.com/platform/sandboxes before running.

    npm run plan

This queries one non-provisioning plan per provider. Check the returned placement, organization quota, rate, hold, Python 3 availability and lifetime support. The proposed run uses 2 small instances each on E2B and Modal, with a requested 10-minute lifetime per instance. Budget for all four at full lifetime plus fees. The plan is a snapshot, not a reservation or hard spending limit. Stop if rates or limits are unclear. Only after explicit approval of costs run

    npm run cloud -- --approve-cost

The controller rechecks plans and requests four concurrent creates. It checks actual host metadata, unique handles and reported lifetime. SDK timeout information may echo the request. Verify enforced expiration independently in the platform. Each round issues simultaneous commands with a requested 5-second timeout, then waits for all responses. The 8-minute controller cutoff is checked between rounds. Neither setting guarantees immediate cancellation. No generated code, public endpoints or model keys belong here.

## Acceptance criteria

- Four distinct handles on two confirmed hosts. All write different owner markers at /tmp/royale/counter.json inside their respective environments. This tests separate file views at that path.
- D exits with code 42 on turn 50 before incrementing. Retire D, then A, B and C each reach 100. Expect 350 attempts, 349 successes, one deliberate failure.
- Inspect runs/<uuid>/report.json. Confirm no remaining resources in the dashboard. Distinguish a destroyed status from a delete acknowledgement plus absence from the running list. Record actual cost and latency. A local or mock pass cannot satisfy the cloud gate.

## Recovery

The private manifest under runs/<uuid>/private.json holds IDs and labels. Never publish it. From the same trusted checkout and account, use the following command on an interrupted cloud run after stopping the old controller.

    npm run cleanup -- <uuid>

This retries deletion of known outstanding IDs. If a creation timed out before returning its ID, inspect the dashboard for the precise royale-<uuid>-<letter> label, reconcile it manually and verify termination. Pending creates are flagged. Never delete unrelated resources. Do not trust manifests supplied by others. Test interruption recovery separately with authorization before scaling. Network restrictions, CPU and memory limits, cost caps, orphan reconciliation and remote execution remain unverified. Next step after passing is a four-bot headless match with trusted strategies.
