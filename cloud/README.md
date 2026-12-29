# Run a cloud match

Just want to watch? [Play the 16-agent replay](https://mahgoubhusien.github.io/sandbox-royale/) for free.

**Cloud matches cost money.** Use a trusted checkout, Node 24, Python 3 and `npm ci --ignore-scripts`. Start with the [counter test](../docs/cloud.md). Set spending controls at the provider. Stop after any failed check or unresolved cleanup.

## Credentials

Use a secret manager or the launcher’s hidden prompt. Never paste keys into commands, logs or Git.

| Stage | Key |
| --- | --- |
| `auth` | `OPENAI_API_KEY` |
| `plan`, `trusted`, `isolation` | `COMPUTE_API_KEY` |
| `hybrid` | Both |

On macOS, add `--keychain` to read only the required login Keychain items. Create generic passwords under account `sandbox-royale` with service names `sandbox-royale-compute` and `sandbox-royale-openai`. Use a trusted PATH. A failed read stops the launcher.

## Check access and preview

```sh
python3 -I scripts/pilot.py auth
python3 -I scripts/pilot.py plan
```

Auth reads OpenAI model metadata without generating tokens. Direct OpenAI runs repeat that check before provisioning. It doesn’t guarantee generation access, quota or billing. The plan previews four workers without starting them.

## Four-agent pilot

Run **one paid stage at a time**. Check charges and confirm teardown after each.

| Stage | Command |
| --- | --- |
| Handwritten strategies | `python3 -I scripts/pilot.py trusted --approve-cost` |
| Test restrictions on one worker per provider | `python3 -I scripts/pilot.py isolation --approve-cost` |
| Generate strategies and request tactical advice | `python3 -I scripts/pilot.py hybrid --approve-cost` |

Verify provider isolation, outbound restrictions and expiry separately. Use a clean Linux image with Python 3, Bubblewrap, prlimit and working namespaces. If Bubblewrap is missing, test `--supply-bwrap` during isolation first. It verifies and extracts a pinned Debian package on Linux amd64 with dpkg-deb. Never disable restrictions or run generated code locally.

## Scale to eight or sixteen fighters

Pass the smaller match first. Add `--count 8` or `--count 16` to the plan and hybrid commands. Isolation stays at four. Check both provider quotes before each launch.

| Fighters | E2B / Modal | Compute allowance | Hybrid model allowance | Max generation / advice calls |
| --- | --- | ---: | ---: | ---: |
| 4 | 2 / 2 | $0.50 | $0.30 | 4 / 28 |
| 8 | 4 / 4 | $1.00 | $0.60 | 8 / 56 |
| 16 | 8 / 8 | $2.00 | $1.20 | 16 / 112 |

Each worker requests 15 minutes at up to $0.50/hour. The [model estimate](pilot.mjs) assumes GPT-5.4 mini, 4,096 completion tokens per strategy and 64 per suggestion. Check current prices. Allowances exclude taxes, overruns and repeat launches.

If ComputeSDK rejects the server price cap, `--accept-local-cap` checks managed quotes locally and creates workers sequentially. **Charges can start before validation.** Preview with the same flag first. Leave it off if you need a server cap.

## What runs

Each fighter gets its own sandbox, Python strategy and private memory. Before play, the restricted child tests `decide(state, memory)` on the opening board, an empty view and a combat scenario. Memory resets after setup. A failed probe stops the launch without regenerating code.

Survivors get advice on turns 9, 17, 25, 33, 41, 49 and 57. The controller sends the filtered view and previous stance. Credentials go in service authentication headers, never in prompts or worker inputs.

A missed suggestion keeps the previous stance. A strategy failure can trigger one restricted baseline fallback. A lost command response retires the worker. Any of these disqualifies the match.

## Verify or recover

Set `RUN_ID` privately. Keep terminal captures, shell history, manifests and logs private. Use Node directly to avoid npm echoing arguments.

- **Assess offline** — `node cloud/cli.mjs assess --run-id "$RUN_ID"` checks the match and fleet manifest. Inspect `failures.json` and `inference.json` for setup failures.
- **Recover** — Stop the controller first. With the same trusted checkout, account and ComputeSDK key, run `node cloud/cli.mjs cleanup --run-id "$RUN_ID"`. Use only your own manifest. A failed write or deletion returns an error after the remaining workers are attempted.
- **Confirm** — Reconcile unresolved labels and actual charges in the dashboard. Check every worker before another launch. Cleanup runs four at a time with 60 seconds per job after dispatch.
- **Export** — After a clean assessment, run `node scripts/render.mjs "runs/$RUN_ID/match.json"`. Keep the original `fleet.json` beside it. [Review outputs before sharing](../engine/README.md#render-and-share).

## Direct controller

For a custom plan, run `npm run fleet -- plan --count 4`. Set `HOURLY_CAP` to your approved per-worker USD rate. The following command **starts paid workers**.

```sh
npm run fleet -- run --count 4 --seed 317 --hourly-cap "$HOURLY_CAP" --approve-compute
```

The work budget is 13 minutes for 4 or 8 workers, 11 for 16 and 7 for 32. Each decision gets six seconds. In-flight requests can outlast deadlines.

For paid inference, set `ROYALE_MODEL` and add `--generated --approve-model` or `--hybrid --approve-model`. Direct generation allows 2,048 completion tokens per fighter. Set a separate model spending limit. The optional `ROYALE_GATEWAY=ngrok` uses `NGROK_AI_KEY` and skips the OpenAI preflight. Verify gateway compatibility and pricing first.
