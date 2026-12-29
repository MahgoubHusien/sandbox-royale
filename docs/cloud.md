# Test four workers before a match

Start with `npm run local`. It runs four Python counters in separate directories without sandbox isolation or cloud calls. Worker D fails on purpose at round 50. A, B and C finish round 100.

## ComputeSDK check

Use a trusted checkout and a dedicated project. Keep `COMPUTE_API_KEY` in a secret manager. Run the bundled counter only.

1. Run `npm run plan` for a preview. It reserves no capacity and sets no spending cap.
2. Check pricing, holds, quotas, Python support and expiry. Budget for four ten-minute workers plus fees.
3. **Paid** — Run `npm run cloud -- --approve-cost` only after approval. Save the run ID privately.

Expect four distinct workers split evenly across E2B and Modal. The controller checks IDs and ownership before commands. It requests a five-second command timeout and checks an eight-minute budget between rounds. In-flight calls can run longer.

Check `runs/<uuid>/report.json` for 350 attempts, 349 successes and one expected failure. Verify termination and charges in the dashboard. Absence from the running list alone doesn’t prove destruction.

## Interrupted run

Stop the controller. Set `RUN_ID` privately and run `node probe.mjs cleanup "$RUN_ID"` from the original account and trusted checkout. Use only your own `private.json`. A missing ID leaves creation unresolved. Reconcile the exact worker label in the dashboard before trying again.

[Cloud match guide](../cloud/README.md)
