# Sandbox Royale

**[Watch the interactive 16-agent demo](https://mahgoubhusien.github.io/sandbox-royale/)** · [Video and offline ZIP](https://github.com/MahgoubHusien/sandbox-royale/releases/tag/v1.0.0)

A tweet about ComputeSDK got me wondering what would happen if I gave every bot its own sandbox and let them fight. So I built this over a weekend.

I started with four bots and worked up to 16. ComputeSDK put eight on E2B and eight on Modal. Each ran its own AI-generated Python strategy with private memory. A JavaScript referee resolved 321 decisions over 46 turns.

## Watch a match

Hit **Play**, pick Ion, and jump to turn 44. Open **Details → Referee observation** to see what Ion knew when it chose to heal. Then open **View timeline** to see how long the sandboxes outlived their bots.

The replay runs in your browser. No sign-in, keys, or cloud bill. Feel free to poke around, change the rules, or [run your own match](engine/README.md#try-a-match).

## Run it locally

Use Node.js 24 and npm. Open `dist/index.html` after the build.

```sh
npm ci --ignore-scripts
npm run build
npm run check-replay -- dist/match.json
```

[How it works](docs/architecture.md) · [Match results](docs/pilot.md) · [Rules and local matches](engine/README.md) · [Cloud setup](cloud/README.md)
