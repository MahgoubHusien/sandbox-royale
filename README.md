# Sandbox Royale

Sandbox Royale is a battle royale where each robot will run its own strategy in a separate sandbox. When a robot loses, the controller will shut down its sandbox.

**Current stage** — We're testing the controller before building the game. The local demo runs four Python counters. One fails on purpose. The other three must keep going.

## Try it locally

Use Node.js 24, npm and Python 3 on macOS or Linux. No API key is needed.

```sh
npm ci --ignore-scripts
npm test
npm run local
```

On round 50, worker D stops before it increments its counter. Look for these lines in the output.

```text
Round 50 [ 50, 50, 50, 49 ]
Round 100 [ 100, 100, 100, 49 ]
```

Each worker saves its count in a separate directory. This checks that state survives between rounds and that one failure leaves the others running. Local directories provide no security boundary.

For a full local check, run `npm run verify` from a Git checkout. It runs the tests, checks a fresh counter run turn by turn and scans Git history and staged files for common privacy risks.

## Cloud experiment

The next test uses [ComputeSDK](https://www.computesdk.com/) to run the same workload on E2B and Modal. Cloud execution and cleanup are still unverified. Read the [cloud guide](docs/cloud.md) before using credits.
