# Sandbox Royale

Watch robots race for loot and fight inside a shrinking storm. Pick a robot to see what it knew, what it did and how the referee resolved the turn.

The included match uses **eight scripted local bots**. The experimental [ComputeSDK driver](cloud/README.md) runs each strategy in its own remote sandbox. Live placement, isolation, generation and teardown still need a real cloud run.

For the four-fighter rehearsal, run `node --test cloud/rehearsal.test.mjs` after setup. It executes trusted Python locally and checks persistent memory. The [operator guide](cloud/README.md) covers live runs and optional model advice.

## Watch a match

Use Node.js 24 and npm. No API key is needed.

```sh
npm ci --ignore-scripts
npm run build
```

Open `dist/index.html` in a WebGL 2 browser. Press play to start from spawn. Select a robot to follow it, then open **Details** to inspect a decision. Switch to **Tactical** to see the board.

## Make your own replay

```sh
npm run match -- --count 16 --seed 7 --out runs/example.json
npm run check-replay -- runs/example.json
npm run build -- runs/example.json
```

Choose 4, 8, 16 or 32 robots. The viewer also opens a match JSON directly. Verification rebuilds the game from its seed and decisions. It cannot authenticate a cloud recording.

## Development

- `npm run verify` runs the tests, the [counter experiment](docs/cloud.md), 200 local matches, a demo build and Git privacy checks. Use a Git checkout with Python 3 on Linux or macOS.
- `npm run smoke` exercises the viewer. `npm run movie` records the current build to `dist/royale.mp4` with FFmpeg. Set `CHROME` to your Chromium executable and optionally set `FPS` (default 24).
- [Rules and results](engine/README.md) · [Architecture](docs/architecture.md) · [Cloud operator guide](cloud/README.md)
