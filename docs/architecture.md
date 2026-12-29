# How one turn works

```mermaid
flowchart TD
    A[Referee freezes board] --> B[Filter one view per fighter]
    B --> C{Driver}
    C --> D[Local scripts]
    C --> E[ComputeSDK]
    E --> F[One Python sandbox per bot]
    D --> G[Validate decisions]
    F --> G
    G --> H[Resolve simultaneous actions]
    H --> I[Record match]
    H --> J[Retire eliminated bots]
    I --> K[Offline verifier]
    K --> L[3D replay and video]
```

The controller gives every survivor the same decision window. A delayed response cannot rewrite an earlier turn. The remote driver retires a timed-out worker because its command may still be mutating private memory. This sacrifices a fighter to prevent overlapping commands. Mark the run degraded if any decision fails.

One cloud sandbox lasts for one fighter's match. The trusted Python supervisor stores a bounded dictionary between turns. The referee owns positions, inventory and hit points. The only cross-player interaction is through validated actions. One model generates strategies before play. Optional hybrid mode requests tactical advice every eight turns. The controller authenticates directly with each service. Fighters receive their strategy and filtered observations. The controller keeps credentials out of worker inputs and model prompts.

The [interface contract](contract.md) connects the referee, driver and viewer. The match ends after at most 64 turns. Infrastructure deadlines use elapsed wall time. The director compresses quiet turns and slows eliminations independently. Replays use the recorded health and event sequence even if the visuals interpolate movement.

## What a reviewer can check

1. Change a recorded position. Verification must fail at that frame.
2. Check one hit against the previous board. A target can move away during that turn because the referee locks hits first.
3. Compare an elimination with the recorded cleanup events. An eliminated fighter can still have an unresolved resource.
4. Never infer a provider ranking from a match. Repeating the same fixture across providers is a portability check. A strategy win is a different measurement.

## Evidence and limits

The default viewer embeds the [16-agent Breakwater recording](pilot.md#sixteen-agents). The builder checks the reviewed file’s SHA-256, replays the game and validates the lifecycle records. It never provisions workers. A cloud replay supplied by file path must pass assessment with its matching private fleet manifest before the builder exports selected fields. The browser treats files opened through its file picker as imports, even if they match the bundled recording.

The local sweep covers seeds 1–50 at each roster size. Mock transports exercise create failures, deadlines, ownership checks and cleanup. The local counter deliberately fails one worker. None of those exercises proves remote isolation.

Before a public demo, verify actual placements, deadlines, isolation controls, teardown and billing in the provider dashboards. The filtered replay includes fighter aliases, actions, game events, provider names, timings and model request outcomes. It omits worker handles, run IDs, source code, strategy digests and private memory. A report with unknown execution provenance must remain labeled as such.

## Four-fighter rehearsal

Run `node --test cloud/rehearsal.test.mjs` to repeat the seed 317 rehearsal. Four local Python fighters completed 19 turns and 64 decisions. Separate directories let the test check each memory file across interpreter restarts. They provide no isolation. No generated code or cloud services participate.

The trusted planner evaluates at most 161 route states, four steps deep. It treats visible opponents as stationary and replans each turn. This bounds the work but can miss an ambush. Generated code has a separate CPU and memory limit. Distinct source digests alone cannot establish different tactics.

A replay proves consistency with the recorded actions. An independent reviewer found that a failed checkpoint could be forgotten during teardown. The report now requires an explicit clean journal and cleanup result. The viewer withholds victory on reported recovery or incomplete cleanup. A lost sandbox still cannot resume from a remote checkpoint. Repeat a degraded match before promotion.
