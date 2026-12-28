# Match rules

Each robot starts with 100 HP and empty inventory. It sees enemies and loot up to six horizontal or vertical steps away. Each turn, the referee gives every survivor a view of the same starting board.

## One turn

1. Lock attacks against opponents in range at the start. An unarmed hit deals 20 at one step. A weapon deals 30 up to four steps away. Distance is the sum of horizontal and vertical steps.
2. Move one tile north, east, south or west. Occupied cells, swaps and contested destinations block movement.
3. A heal action consumes one medkit for up to 35 HP. Each fighter automatically picks up one useful item underfoot. Armor absorbs 40 damage before HP. One weapon and one medkit fit in inventory.
4. Resolve all locked hits together. A fighter can still fire on its last turn. Check the new storm boundary after combat. The storm ignores armor.
5. Drop weapons and unused medkits from eliminated fighters. The last survivor wins. Mutual elimination or reaching turn 64 with multiple survivors is a draw.

The storm starts at the corners. After turn 8 the radius shrinks each turn until just one cell remains safe at turn 54. The center drifts in a direction determined by the seed. Storm damage starts at 4 per exposed turn, rises to 10 at turn 32 and reaches 25 at turn 48.

Illegal moves have no effect. Malformed output consumes the turn. Three consecutive execution failures or a retired driver remove the fighter. A whole round of failed executions aborts the match. Treat any infrastructure failure as a degraded run.

## Reproduce a match

From the project root, run the following with Node.js 24.

```sh
node engine/cli.mjs play --count 8 --seed 317 --out runs/demo.json
node engine/cli.mjs verify runs/demo.json
```

Use counts of 4, 8, 16 or 32 and a seed from 1 to 4294967295. The local example above shows Viper winning in 37 turns. Use `npm run build -- --local` to watch it. Local decisions use zero as the placeholder for remote latency. The default `npm run build` bundles the [16-agent recording](../docs/pilot.md#sixteen-agents) with Ion winning on turn 46. Both builds work offline.

Verification reconstructs every frame from the seeded board and checks the winner. For local runs it also regenerates the scripted decisions. For external runs it uses the recorded actions. A pass shows that the game is consistent with those actions. It cannot establish what ran remotely, who created the file, whether a lifecycle event happened or whether a measurement is accurate.

## Local results

Run `node engine/sweep.mjs` to simulate seeds 1–50 at each size. All 200 local recordings passed verification after JSON serialization. Each match included combat.

| Fighters | Mean turns | Mean turn of first hit | Mean hits | Draws per 50 |
| ---: | ---: | ---: | ---: | ---: |
| 4 | 21.66 | 6.38 | 18.40 | 12 |
| 8 | 29.56 | 4.14 | 40.60 | 7 |
| 16 | 39.28 | 2.66 | 86.62 | 9 |
| 32 | 45.62 | 2.00 | 176.30 | 5 |

Simultaneous lethal hits can produce draws, especially with four fighters. Keep those outcomes visible. These figures describe scripted behavior only. They provide no evidence about provider capacity, speed, or model quality.
