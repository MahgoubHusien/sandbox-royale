# Sandbox Royale

**[Watch the interactive 16-agent demo](https://mahgoubhusien.github.io/sandbox-royale/)** · [Video and offline ZIP](https://github.com/MahgoubHusien/sandbox-royale/releases/tag/v1.0.0)

I saw someone use ComputeSDK to run 100 DeepSeek agents in 100 sandboxes across 30+ providers. Each agent designed one building. Together they made a 3D city.

So I spent a weekend building a battle royale where every bot gets its own sandbox.

I started with four bots and worked up to 16. ComputeSDK placed eight on E2B and eight on Modal. Each ran its own AI-generated Python strategy with private memory. The bots picked moves in parallel, and a JavaScript referee resolved 321 decisions over 46 turns.

## Watch a match

Hit **Play**, pick Ion, and jump to turn 44. Open **Details → Referee observation** to see what Ion knew when it chose to heal. Then open **View timeline** to see how long the sandboxes outlived their bots.

The controller confirmed all 16 workers were destroyed. The 3D viewer just needs the recording, so you can watch without signing in or using API keys. Feel free to [run your own match](engine/README.md#try-a-match).

## Run it locally

Use Node.js 24 and npm. Open `dist/index.html` after the build.

```sh
npm ci --ignore-scripts
npm run build
npm run check-replay -- dist/match.json
```

[How it works](docs/architecture.md) · [Match results](docs/pilot.md) · [Rules and local matches](engine/README.md) · [Cloud setup](cloud/README.md)
