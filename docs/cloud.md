# Run the counter experiment on ComputeSDK

The controller requests four small sandboxes, two on E2B and two on Modal. Run only the bundled counter. We haven't verified network restrictions, CPU or memory limits for generated code.

## Before you spend credits

1. Try the [offline demo](../README.md#watch-a-match) and run `npm run local` to test the counter on your machine.
2. Use a dedicated test account or project. Supply `COMPUTE_API_KEY` through a secret manager. Keep the key out of prompts, logs and Git.
3. Run `npm run plan` to preview one placement per provider without provisioning.
4. Check placement, pricing, credit holds, quotas, Python 3 availability and lifetime support against the [ComputeSDK documentation](https://docs.computesdk.com/platform/sandboxes) and your account. Budget for four full ten-minute lifetimes plus fees. The preview reserves no capacity and sets no spending cap.

## Run and verify

Once costs are approved, run `npm run cloud -- --approve-cost`. Save the printed run ID privately.

The controller checks worker IDs and ownership labels before sending counter commands. If a provider returns no usable ID, the creation stays pending. Check the exact label in the provider dashboard before another run.

The controller sends commands concurrently and waits for the round to finish. It requests a five-second command timeout and checks an eight-minute run budget between rounds. An in-flight call can outlast that budget. Confirm the ten-minute lifetime in the platform because the SDK may echo the requested value.

Check the following before reporting success.

- Verify four distinct sandbox IDs and two actual hosts. Each worker must read back its own counter at `/tmp/royale/counter.json` on successive rounds.
- Inspect `runs/<uuid>/report.json` for 350 attempts, 349 successes and one deliberate failure. D exits with code 42 on round 50. A, B and C reach 100.
- Check the provider dashboard for remaining resources. Record actual cost and latency. A delete acknowledgement and absence from the running list are weaker evidence than a confirmed destroyed status.

## Recover an interrupted run

Stop the original controller. From the same trusted checkout and account, set `RUN_ID` privately. Keep command history and terminal captures private. Use Node directly to avoid npm echoing the expanded argument.

```sh
node probe.mjs cleanup "$RUN_ID"
```

This retries deletion for known IDs in `runs/<uuid>/private.json`. Never publish that file or use a manifest supplied by someone else. If creation timed out before an ID arrived, check the dashboard for the exact label `royale-<uuid>-<letter>`. Confirm ownership before deleting anything. Verify termination and record unresolved resources. Test this recovery path before scaling up.
