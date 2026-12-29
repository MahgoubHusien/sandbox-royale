# How it works

Each bot picks an action. Only the [referee](../engine/rules.mjs) can change the board.

```mermaid
flowchart LR
  A[Freeze board] --> B[Filter each view] --> C[Collect actions]
  C --> D[Resolve turn] --> E[Record frame]
  E --> A
  E --> F[Replay viewer]
  D --> G[Queue cleanup]
```

## Why the match keeps moving

The [controller](../cloud/fleet.mjs) asks all living bots at once. Each gets six seconds. A timed-out command could still be writing memory, so the controller retires that worker.

Deleting a sandbox can take longer than the fight. The controller queues cleanup on elimination, runs up to four deletions at once and waits for confirmation at shutdown. In the [16-agent match](pilot.md#sixteen-agents), Jet’s cleanup took 66 seconds including queue time.

## Why you can replay it offline

The [verifier](../engine/index.mjs) rebuilds the board from the seed and recorded actions. The [builder](../scripts/build.mjs) checks the bundled recording’s hash and lifecycle. For a new cloud match it also requires the private fleet manifest.

The [viewer](../web/player.js) reads data and never runs strategies. Imported cloud logs show an unverified origin and can’t be re-exported. Replay consistency alone can’t prove provider activity, isolation or billing.

[Data contract](contract.md) · [Local checks](../engine/README.md#checks)
