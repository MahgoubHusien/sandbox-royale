# Sandbox Royale

Watch robots race for loot and fight inside a shrinking storm. Pick a robot to see what it knew, what it did and how the referee resolved the turn.

The [four-agent pilot](docs/pilot.md) ran on two E2B and two Modal sandboxes through ComputeSDK. Four AI-generated Python strategies made 160 decisions over 46 turns. Each fighter kept its own memory. The referee recorded the battle for offline playback.

For the four-fighter rehearsal, run `node --test cloud/rehearsal.test.mjs` after setup. It executes trusted Python locally and checks persistent memory. The [operator guide](cloud/README.md) covers live runs and optional model advice.

## Watch a match

Use Node.js 24 and npm. No API key is needed.

```sh
npm ci --ignore-scripts
npm run build -- --pilot-replay
```

For eight scripted local bots instead, run `npm run build` without arguments.

Open `dist/index.html` in a WebGL 2 browser. Press play to start from spawn. Select a robot to follow it, then open **Details** to inspect a decision. Switch to **Tactical** to see the board.

## Make your own replay

```sh
npm run match -- --count 16 --seed 7 --out runs/example.json
npm run check-replay -- runs/example.json
npm run build -- runs/example.json
```

Choose 4, 8, 16 or 32 robots. The viewer also opens a match JSON directly. Verification rebuilds the game from its seed and decisions. It cannot authenticate a cloud recording.

## Render a video

With Chromium and FFmpeg installed, set `CHROME` to your browser executable. Use `npm run render -- --pilot-replay` for the recorded hybrid match. Run `npm run render -- --rehearsal` for four trusted Python fighters on the local machine. The video is labeled **Mock replay** because no remote provider participates.

For a completed cloud match, run `npm run render -- runs/<id>/match.json` with your private run ID. Keep the original fleet.json beside the match. The renderer checks both files, then writes a new folder under `artifacts/` with a standalone viewer, filtered replay and MP4. It never provisions compute. Review the outputs before sharing. The viewer disables saving imported JSON to avoid forwarding private metadata.

## Development

- `npm run verify` runs the tests, the [counter experiment](docs/cloud.md), 200 local matches, a demo build and Git privacy checks. Use a Git checkout with Python 3 on Linux or macOS.
- `npm run smoke` exercises the viewer. `npm run movie` records the current build to `dist/royale.mp4` with FFmpeg. Set `CHROME` to your Chromium executable and optionally set `FPS` (default 24).
- [Rules and results](engine/README.md) · [Architecture](docs/architecture.md) · [Cloud operator guide](cloud/README.md)

## Before contributing

Review `.githooks/`, `privacy.py` and `scripts/install-hooks.py` in a trusted checkout. Run `python3 -I scripts/install-hooks.py` once per clone and again after reviewing updates. This installs a private snapshot that checks staged files, commit messages and outgoing history. Existing custom hooks are preserved.

Run `python3 -I scripts/test-hooks.py` to exercise the checks offline. Hooks can be skipped and GitHub API writes bypass them. CI scans after upload. Keep secrets outside Git and review logs, screenshots and release files separately.
