# Sandbox Royale

Watch 16 robots race for loot and fight inside a shrinking storm. In the default match, **Ion beats Nova on turn 46 with 60 HP left.** Follow either robot to see the board from its perspective and inspect the referee’s decisions.

ComputeSDK placed eight fighters on E2B and eight on Modal. Each ran its own generated Python strategy with private memory. The controller recorded 321 accepted decisions, no failures or strategy recoveries, and confirmation that all 16 workers were destroyed. [Read the match report](docs/pilot.md#sixteen-agents).

## Watch a match

If you have the demo bundle, open `index.html` in a WebGL 2 browser. The viewer runs offline. No API keys, model calls or cloud workers are needed.

To build the same viewer from source, use Node.js 24 and npm.

```sh
npm ci --ignore-scripts
npm run build
npm run check-replay -- dist/match.json
```

The verifier should report 16 fighters, seed 317, 46 turns and Ion as the winner. Open `dist/index.html` and press **Play**. Select Ion and open **Details** on turn 44 to see how a medkit and armor changed the final duel. Open **View timeline** to see when each sandbox started closing and when its provider confirmed teardown.

| Demo | Build command |
| --- | --- |
| 16-agent hybrid recording | `npm run build` or `npm run build -- --sixteen-replay` |
| Eight-agent recording | `npm run build -- --eight-replay` |
| Four-agent pilot | `npm run build -- --pilot-replay` |
| Eight scripted local bots | `npm run build -- --local` |

Each build replaces the viewer and replay in `dist/`. The [filtered recording](examples/breakwater-16.json) contains the decisions and selected controller events. Verification reconstructs the game from the seed and recorded actions. It cannot independently authenticate cloud activity, isolation or billing.

## Make your own replay

```sh
npm run match -- --count 16 --seed 7 --out runs/example.json
npm run check-replay -- runs/example.json
npm run build -- runs/example.json
```

This simulates a new match locally. Choose 4, 8, 16 or 32 robots. The viewer also opens a match JSON directly. Imported cloud recordings carry an unverified origin label and cannot be re-exported from the viewer.

## Render a video

With Chromium and FFmpeg (including `libx264`) installed, set `CHROME` to your browser executable. Run `npm run render` for a silent MP4 of the 16-agent match. The demo options above work with `render` too. Run `npm run render -- --rehearsal` for four trusted Python fighters on the local machine. The video is labeled **Mock replay** because no remote provider participates.

For a completed cloud match, run `npm run render -- runs/<id>/match.json` with your private run ID. Keep the original fleet.json beside the match. The renderer checks both files, then writes a new folder under `artifacts/` with a standalone viewer, filtered replay and MP4. It never provisions compute. Review the outputs before sharing. The viewer disables saving imported JSON to avoid forwarding private metadata.

## Development

- `npm run verify` runs the tests, the local [counter experiment](docs/cloud.md), 200 simulated matches, the default build, replay verification and Git privacy checks. Use a Git checkout with Python 3 on Linux or macOS.
- `npm run smoke` exercises the viewer. `npm run movie` records the current build to `dist/royale.mp4` with FFmpeg. Set `CHROME` to your Chromium executable and optionally set `FPS` (default 24).
- [Rules and results](engine/README.md) · [Architecture](docs/architecture.md) · [Cloud operator guide](cloud/README.md)

## Before contributing

Review `.githooks/`, `privacy.py` and `scripts/install-hooks.py` in a trusted checkout. Run `python3 -I scripts/install-hooks.py` once per clone and again after reviewing updates. This installs a private snapshot that checks staged files, commit messages and outgoing history. Existing custom hooks are preserved.

Run `python3 -I scripts/test-hooks.py` to exercise the checks offline. Hooks can be skipped and GitHub API writes bypass them. CI scans after upload. Keep secrets outside Git and review logs, screenshots and release files separately.
