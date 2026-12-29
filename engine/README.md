# Match rules

Each bot starts at 100 HP and sees six steps away. Count horizontal and vertical steps for sight and attacks.

## One turn

1. Lock attacks before movement. A punch deals 20 damage at one step. A weapon deals 30 up to four steps away.
2. Move one tile. Occupied tiles, swaps and contested destinations block moves.
3. Heal up to 35 HP with a medkit, then pick up useful loot. Each bot can carry a weapon, 40 armor and one kit.
4. Apply hits together. Both bots can die. Storm damage bypasses armor and rises from 4 to 10 on turn 32 and 25 on turn 48. The safe zone shrinks from turn 9 to 54.
5. Drop weapons and unused kits. The last survivor wins. Zero survivors or multiple survivors after turn 64 means a draw.

Invalid output wastes a turn. Three consecutive failures or retirement eliminate a bot. If everyone fails, the match aborts.

## Try a match

Node 24, from the project root. Run `npm ci --ignore-scripts` once.

```sh
npm run match -- --count 16 --seed 7 --out runs/example.json
npm run check-replay -- runs/example.json
npm run build -- runs/example.json
```

Open `dist/index.html`. Try 4, 8, 16 or 32 bots and a positive 32-bit seed. Local bots use scripted strategies.

For the recorded matches, use `npm run build` for 16 or append `-- --eight-replay` or `-- --pilot-replay` for 8 or 4. Use `-- --local` for eight scripted bots.

## Render and share

Set `CHROME` to Chromium and install FFmpeg with libx264. Run `npm run render` for a silent MP4. The build flags work here too. Add `-- --rehearsal` for four trusted Python fighters using mock transport.

Share only the reviewed `index.html`, `match.json` and `royale.mp4` from one fresh render. Skip the checkout and old output directories. They can contain private runs or stale files.

## Checks

- `npm run verify` runs tests, a local counter, 200 simulated matches, replay verification and Git privacy checks. Use Python 3 and a Git checkout on Linux or macOS.
- `npm run smoke` checks the viewer in Chromium.
- Review `.githooks/`, `privacy.py` and `scripts/install-hooks.py` before running `python3 -I scripts/install-hooks.py`. Reinstall after updates. Test with `python3 -I scripts/test-hooks.py`. Hooks can be bypassed. Review artifacts separately.

## Scripted results

50 seeds per roster. These measure game behavior only.

| Fighters | Mean turns | Mean turn of first hit | Mean hits | Draws per 50 |
| ---: | ---: | ---: | ---: | ---: |
| 4 | 21.66 | 6.38 | 18.40 | 12 |
| 8 | 29.56 | 4.14 | 40.60 | 7 |
| 16 | 39.28 | 2.66 | 86.62 | 9 |
| 32 | 45.62 | 2.00 | 176.30 | 5 |
