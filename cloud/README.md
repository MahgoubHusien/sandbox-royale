# Run a cloud match

**Experimental.** Only the offline and mock paths have been tested. Start with the [four-worker counter](../docs/cloud.md). A failed plan or missing capability is a reason to stop. Never replace a cloud worker with a local bot.

## Inspect placement

Provide `COMPUTE_API_KEY` through a secret manager for a dedicated ComputeSDK project. Never commit it. The CLI requests managed small sandboxes split evenly between E2B and Modal. Check account rates, free-credit eligibility, CPU and disk limits, permissions, Python 3, and concurrent capacity.

```sh
npm run fleet -- plan --count 4
```

Each instance requests 15 minutes from creation. The controller checks a 13-minute elapsed budget before work and allows six seconds for each decision. These limits cannot guarantee termination of an in-flight provider request. Confirm the platform enforces expiration. The hourly cap is per instance in USD. It does not cap model fees or unrelated charges.

## Run trusted code first

Set `HOURLY_CAP` to the approved per-instance hourly ceiling. Use this command only after reviewing the plan.

```sh
npm run fleet -- run --count 4 --seed 317 --hourly-cap "$HOURLY_CAP" --approve-compute
```

Keep the printed run ID private. Successful execution writes `runs/<id>/match.json`. Check the winner with `npm run check-replay -- runs/<id>/match.json` after replacing the placeholder. Open the file in the viewer. Inspect the dashboard for any active resources, especially after cancellation.

## Generated strategies

This is a separate, optional run. Set `ROYALE_MODEL` and `OPENAI_API_KEY` in the operator environment. Choose a model compatible with Chat Completions and approve up to one request per fighter with 2,048 completion tokens each. Add both `--generated` and `--approve-model` to the run command. Each request uses the same rules. Record distinct source digests before claiming diversity.

The remote supervisor probes the same constrained execution path using trusted code before generation. It requires a clean Linux image with Python 3, bubblewrap, prlimit, working namespaces and a read-only runtime tree without secrets. Its child uses a separate network namespace and resource limits. Verify effective provider isolation and outbound restrictions independently first. Default provider images may reject this configuration. Keep the fail-closed behavior. Never run generated Python locally.

## Cleanup and scaling

After stopping the old controller, use the same trusted checkout and account. Set `RUN_ID` to the private run ID.

```sh
npm run fleet -- cleanup --run-id "$RUN_ID"
```

Recovery uses the private fleet manifest and checks ownership labels. A missing handle or unavailable terminal status can leave an unresolved result. Reconcile exact labels manually in the provider dashboard. Never publish raw manifests or logs.

Only progress to 8, 16 and 32 after a clean smaller run with distinct handles, confirmed providers, no missed actions, verified state, observed teardown and affordable cost. Record actual timings and charges separately. The counters and matches have different manifests and cleanup commands.
