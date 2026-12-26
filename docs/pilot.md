# Breakwater · four-agent pilot

Run `npm run build -- --pilot-replay` after installation and open `dist/index.html`. The [filtered replay](../examples/breakwater.json) contains the game and selected controller events. The build checks the reviewed file and replays the recorded decisions. No provider accounts are needed.

## What happened

On turn 34, Ghost and Nova knocked each other out. The referee had locked both attacks before applying damage. On turn 46, Viper died in the storm. Atlas won with 66 HP and zero eliminations.

## What the controller reported

| Measurement | Result |
| --- | --- |
| Workers | 2 E2B, 2 Modal |
| Strategy generation and tactical advice | 4 generation requests, 18 advice requests |
| Decisions | 160 accepted, 0 failures, 0 fallbacks |
| Slowest decision | 821 ms |
| All four workers ready | 27.719 s |
| Final cleanup confirmed | 90.108 s from controller start |

Each fighter ran a separate Python strategy. The controller requested advice every eight turns for surviving fighters. The model was outside the sandboxes. The match clock included setup and teardown. At turn 34, the last of two concurrent cleanup operations finished about 36 seconds after elimination processing began. That wait is worth measuring again before scaling.

An earlier 26-turn match switched one strategy to the handwritten baseline. It finished but failed the release check. The featured match passed the controller consistency check with no issues.

## Evidence boundary

The game verifier reconstructs positions, damage and the winner from seed 317 and the recorded actions. The controller log reports provider placements, inference slots and cleanup. The public export cannot independently prove cloud execution, isolation or billing. One match cannot establish a provider performance ranking.
