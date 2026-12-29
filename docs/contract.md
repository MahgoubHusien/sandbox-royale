# Engine interface

Node 24, native ESM. [`play({count, seed, mode, driver})`](../engine/index.mjs) returns a replay. Choose 4, 8, 16 or 32 bots and a positive 32-bit seed.

## One decision

`local` uses scripted bots. In `mock` and `cloud`, the driver implements `async decide(observations, turn)`. Return one `{action, ms, status}` per living bot, keyed by ID. Use `ok` for success. Failures become waits.

| Python interface | Fields |
| --- | --- |
| `decide(state, memory)` | Return one action and update private JSON memory in place |
| State | `turn, size, self, visible, loot, zone` and optional `stance` |
| Actions | `{type: 'move', direction: 'N'}` (N/E/S/W), `{type: 'attack', target: 'S01'}`, `{type: 'heal'}`, `{type: 'wait'}` |

The referee filters opponents and loot, then resolves all decisions together. Never run generated code on the host.

## Replay v1

- Root fields are `version, mode, seed, size, roster, frames, winner, lifecycle`. Roster entries have `id, name, strategy`. IDs run from S01 to S32. A draw has a null winner.
- Frame zero is spawn. Each frame stores `turn, bots, loot, zone, decisions, events`.
- Bots have `id, x, y, hp, weapon, armor, medkits`. Dead bots stay at zero HP. Loot has `x, y, type`. Coordinates start at zero, east and south positive. The circular zone has `x, y, radius`.
- Events record hits, deaths, pickups, healing and storm damage. See [resolution order](../engine/README.md#one-turn).

## Worker lifecycle

The referee calls `driver.retire(id, turn)` on elimination. The cloud driver queues cleanup and records `{id, turn, type, provider, ms}`. A worker goes from ready to destroying, then destroyed or unresolved. Confirmation can arrive on a later turn.

Close remaining workers in `finally`. `maxTeardownMs` includes queue time. `finalCleanupWaitMs` starts at the last cleanup request. Keep live worker handles private.
