# Run a cloud match

**Experimental.** Hybrid matches with four, eight and sixteen fighters have completed on E2B and Modal. Run `npm run build` to watch the [16-agent recording](../docs/pilot.md#sixteen-agents) offline. Its controller accepted 321 decisions and confirmed all 16 workers destroyed. To operate a new fleet, start with the [four-worker counter](../docs/cloud.md). Stop if a plan fails or a capability is missing. Never replace a cloud worker with a local bot.

## Check OpenAI access without starting workers

Run `python3 -I scripts/pilot.py auth` with `OPENAI_API_KEY` supplied by your secret manager. If the variable is absent, the launcher prompts privately in an interactive terminal. For the macOS login Keychain, run `python3 -I scripts/pilot.py auth --keychain` instead.

The check makes one [model metadata request](https://developers.openai.com/api/reference/resources/models/methods/retrieve/) for the pilot model. It uses no ComputeSDK credentials and generates no tokens. A successful lookup confirms authentication and model visibility. Chat Completions permission, available quota and billing remain untested.

Direct OpenAI hybrid and generated runs repeat this check with the selected model and key before requesting compute quotes. A rejected key, missing model read permission, timeout or unexpected response stops the run before provisioning. Fix the cause and run the standalone check again. Compute-only plans, trusted runs, isolation checks and the separate ngrok gateway skip this lookup.

## Four-fighter pilot (default)

Use a trusted checkout with Node 24, Python 3 and `npm ci --ignore-scripts`. Run each stage separately from the repository root. The launcher reads credentials from an operator secret manager via environment variables or prompts privately in a terminal. Never put keys in command arguments, chat or Git.

1. Run `python3 -I scripts/pilot.py plan`. Only the ComputeSDK key is needed. This previews two E2B and two Modal placements and prints the hybrid inference estimate without launching workers.
2. Run `python3 -I scripts/pilot.py trusted --approve-cost` to test four handwritten Python fighters. Check the report, actual charges and teardown in the provider dashboard.
3. Run `python3 -I scripts/pilot.py isolation --approve-cost` to test the restricted runtime with handwritten code. This checks the full pilot budget, then starts at most one worker per provider. It stops on the first failure and attempts cleanup. It needs no model key. A pass confirms runtime compatibility only.
4. Once isolation is confirmed, run `python3 -I scripts/pilot.py hybrid --approve-cost` for a separate match using direct OpenAI inference. It also needs an OpenAI key. Do not proceed after an unresolved or degraded run.

If the image lacks Bubblewrap, add `--supply-bwrap` to the isolation check and use the same flag for hybrid only after that check passes. The controller downloads [Debian's amd64 package](https://packages.debian.org/bookworm/amd64/bubblewrap/download) once before provisioning. Both sides verify its pinned SHA-256. The worker extracts it inside its private workspace without installing packages globally. This requires Linux x86-64, dpkg-deb, compatible libraries and namespace support. Stop on a failed probe. Never disable restrictions to make a match run.

If ComputeSDK rejects `maxPrice` and the comparison returns managed rates, you can add `--accept-local-cap` to a pilot command. Try `python3 -I scripts/pilot.py plan --accept-local-cap` first. Paid runs still require `--approve-cost`.

This option sends no server price limit. Each run checks fresh managed quotes, holds and balance. Workers start one at a time. A higher rate or unexpected placement stops setup and triggers cleanup. Charges can accrue before that check. Leave the option off if you require a server price limit.

Each paid invocation requests 15 minutes per sandbox and checks a combined $0.50 compute allowance before creating workers. The hybrid pilot allows four strategy calls of up to 4,096 completion tokens each and up to 28 stance calls of 64 tokens each. An incomplete strategy stops setup. Failure labels exclude response bodies and generated code. No automatic retries. Its $0.30 model allowance assumes GPT-5.4 mini at $0.75 per million input tokens and $4.50 per million output tokens. Requests are limited to 8 KiB each with a 256-token overhead estimate. Confirm current rates before use.

## Scale to eight or sixteen fighters

Confirm the smaller match passed and all workers closed. Check remaining credits. Use `--count 8` for the first scale test, then preview sixteen before paying for a new run.

```sh
python3 -I scripts/pilot.py plan --count 16 --accept-local-cap
```

| Fighters | E2B / Modal | Compute allowance | Model allowance | Generation / advice limits |
| --- | --- | --- | --- | --- |
| 8 | 4 / 4 | $1.00 | $0.60 | 8 / 56 |
| 16 | 8 / 8 | $2.00 | $1.20 | 16 / 112 |

Check both quotes. The paid command repeats the checks. Each sandbox gets 15 minutes from creation. Local checks cannot prevent charges before placement validation. The isolation test still probes one worker per provider.

```sh
python3 -I scripts/pilot.py hybrid --count 16 --approve-cost --accept-local-cap --supply-bwrap
```

Strategy setup runs in batches of four after all workers pass the restricted baseline. Each candidate must define one plain `decide(state, memory)` function. Put helpers inside it. The restricted Python child checks the signature and rejects import statements before executing the candidate. Bubblewrap and the resource limits remain mandatory.

Each worker tests three decisions with memory carried across them. The first uses its filtered opening view. The second has no visible opponents or loot. The third puts an injured, armed fighter next to an opponent and an armor pickup. The last two views are synthetic. These checks use no additional model calls. The controller validates each reply and resets memory before play.

If a check fails, the controller stops that candidate, waits for the rest of its batch and closes the fleet. It never retries generation or substitutes a fallback during setup. After cleanup, inspect `failures.json` in the private run directory. Each entry records the fighter ID, provider, stage and, when applicable, the failed check (`opening`, `empty` or `combat`). Compare with `inference.json` to distinguish model failures from rejected candidates. A successful generation only means the controller received a candidate.

The child can choose its own exit status. Treat error categories as hints. An unknown exit still stops setup. The report excludes source, tracebacks, worker output and handles. Keep the run directory private. Check all terminal states in `fleet.json` and `lifecycle.json` before considering another run.

Eliminations start background cleanup. The controller waits for confirmations at shutdown. Compare `maxTeardownMs` and `finalCleanupWaitMs`, then check every handle was destroyed. With sixteen workers, the controller stops starting setup operations and turns after eleven minutes to leave four minutes for cleanup. Four deletions can run at a time with a 60-second deadline each. An in-flight request can still finish later. A timeout or an ownership mismatch leaves the run unresolved.

These are per-run checks. They cannot cap the account bill, taxes, top-ups, provider overruns or repeated launches. Set provider spending controls separately. Keep private run IDs for cleanup. Set `RUN_ID` privately and use Node directly for commands that take it. npm can echo expanded arguments. Protect shell history, process listings and terminal captures. After checking the report, build the replay with `node scripts/build.mjs "runs/$RUN_ID/match.json"`.

## Inspect placement

Provide `COMPUTE_API_KEY` through a secret manager for a dedicated ComputeSDK project. Never commit it. The CLI requests managed small sandboxes split evenly between E2B and Modal. Check account rates, free-credit eligibility, CPU and disk limits, permissions, Python 3, and concurrent capacity.

```sh
npm run fleet -- plan --count 4
```

Each instance requests 15 minutes from creation. The controller reserves time for shutdown. Its work budget is 13 minutes for four or eight workers, 11 minutes for sixteen and 7 minutes for thirty-two. Each decision has a six-second deadline. These limits cannot guarantee termination of an in-flight provider request. Confirm the platform enforces expiration. The hourly cap is per instance in USD. It does not cap model fees or unrelated charges.

## Run trusted code first

Set `HOURLY_CAP` to the approved per-instance hourly ceiling. Use this command only after reviewing the plan.

```sh
npm run fleet -- run --count 4 --seed 317 --hourly-cap "$HOURLY_CAP" --approve-compute
```

Keep the printed run ID private. Successful execution writes `runs/<id>/match.json`. Set `RUN_ID` privately and check the winner with `node engine/cli.mjs verify "runs/$RUN_ID/match.json"`. Open the file in the viewer. Inspect the dashboard for any active resources, especially after cancellation.

## Generated strategies

This is a separate, optional run. Set `ROYALE_MODEL` and `OPENAI_API_KEY` in the operator environment. Choose a model compatible with Chat Completions and approve up to one request per fighter with 2,048 completion tokens each. Add both `--generated` and `--approve-model` to the run command. Each request uses the same rules. Record distinct source digests before claiming diversity.

The remote supervisor probes the same constrained execution path using trusted code before generation. It requires a clean Linux image with Python 3, bubblewrap, prlimit, working namespaces and a read-only runtime tree without secrets. Its child uses a separate network namespace and resource limits. Verify effective provider isolation and outbound restrictions independently first. Default provider images may reject this configuration. Keep the fail-closed behavior. Never run generated Python locally.

## Cleanup and scaling

After stopping the old controller, use the same trusted checkout and account. Set `RUN_ID` to the private run ID.

```sh
node cloud/cli.mjs cleanup --run-id "$RUN_ID"
```

Recovery uses the private fleet manifest and checks ownership labels. It continues through the remaining workers if cleanup or a journal write fails, then exits with an error. A missing handle or unavailable terminal status can leave an unresolved result. Reconcile exact labels manually in the provider dashboard. Never publish raw manifests or logs.

Only progress to 8, 16 and 32 after a clean smaller run with distinct handles, confirmed providers, no missed actions, verified state, observed teardown and affordable cost. Record actual timings and charges separately. The counters and matches have different manifests and cleanup commands.

## Optional hybrid mode

Use `--hybrid --approve-model` in place of `--generated --approve-model` after the trusted run passes. Hybrid mode already includes initial strategy generation. The controller asks the same model for a stance on turns 9, 17, 25, 33, 41, 49 and 57. Each request includes the fighter's filtered view and previous stance. The controller sends the gateway key in an authentication header. The prompt excludes credentials and private Python memory.

For four fighters, the ceiling is four generation calls plus 28 advice calls. Outside the fixed pilot, output limits are 2,048 and 64 tokens respectively. Input tokens also cost money. Configure an external spending limit before approving a run. OpenAI is the default. To use ngrok AI Gateway instead, set `ROYALE_GATEWAY=ngrok`, supply `NGROK_AI_KEY` through a secret manager and choose an available `ROYALE_MODEL`. This mode uses only the ngrok credential. Gateway compatibility and credit coverage still require confirmation.

Advice runs concurrently before the decision clock starts. A failed request spends its slot and leaves the previous stance in place. Generated Python can ignore advice. A confirmed child failure during play allows one switch to the restricted baseline with fresh memory. A lost remote response retires the worker to avoid overlapping commands. Any of these failures disqualifies the run from promotion.

## Check a completed run offline

From the same checkout, run the following with the private run ID. This needs no credentials.

```sh
node cloud/cli.mjs assess --run-id "$RUN_ID"
```

A successful fallback still returns an action. The failed-decision count can be zero even when a generated strategy stopped. The report lists the fighter, switch turn, successful baseline decisions and failure category. Older runs show `unknown` because they did not store a cause. A fallback or missing recovery log blocks promotion.

The checker compares match.json with fleet.json. It verifies gameplay, distinct handles, expected placements, decisions, inference slots and reported teardown. It cannot authenticate provider records. Keep the run directory private. Review verification.json and metrics.json before sharing any aggregate figures. Billing stays unknown until reconciled separately.

## Optional macOS Keychain setup

In Keychain Access, create two generic password items in the login keychain. Use account `sandbox-royale` for both. Set the item names to `sandbox-royale-compute` and `sandbox-royale-openai`. Enter each key directly into its password field. Use a trusted checkout and PATH.

To replace the OpenAI key, edit the password of `sandbox-royale-openai` in Keychain Access, save it and run `python3 -I scripts/pilot.py auth --keychain`. Approve access only for the intended check.

With `--keychain`, the launcher reads only from the login keychain. The authentication check reads only OpenAI. The preview reads only ComputeSDK. Hybrid reads both. Access failures stop the launcher. The launcher passes the keys to the local Node controller through its environment.

```sh
python3 -I scripts/pilot.py plan --count 16 --accept-local-cap --keychain
```

Review both quotes and confirm prior runs are closed before starting one paid match.

```sh
python3 -I scripts/pilot.py hybrid --count 16 --approve-cost --accept-local-cap --supply-bwrap --keychain
```

Keep the run ID and raw logs private. Stop on failure and reconcile cleanup before retrying.
