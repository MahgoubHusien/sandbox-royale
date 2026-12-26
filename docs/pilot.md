# Breakwater match records

## Eight agents

Run `npm run build -- --eight-replay` and open `dist/index.html`. Select **View timeline** to inspect the [recorded sandbox events](../examples/breakwater-8.json). Nova eliminated Bolt, Pearl and Ghost, winning on turn 48 with 40 HP.

| Controller measurement | Result |
| --- | --- |
| Workers | 4 E2B, 4 Modal |
| Model requests | 8 strategy generations, 25 tactical advice requests |
| Decisions | 251 accepted, 0 failures, 0 recoveries |
| Decision time, nearest rank | Median 225 ms, p95 379 ms, maximum 3,473 ms |
| All workers ready | 48.913 s from start |
| Last cleanup dispatched | 73.443 s from start |
| All eight confirmed destroyed | 107.614 s from start |

Four decisions exceeded one second. All four occurred in turns 1 and 2, across both providers. The remaining turns peaked at 526 ms. The recording does not explain the initial delay.

The controller began closing Flint's sandbox on turn 29. The match reached turn 48 before confirmation arrived 36.527 seconds later. Overlapping cleanup kept play moving. Shutdown still waited 34.171 seconds after the last dispatch. These operations overlap, so adding their durations would overstate the total wait.

## Four-agent pilot

Run `npm run build -- --pilot-replay` after installation and open `dist/index.html`. The [filtered replay](../examples/breakwater.json) contains the game and selected controller events. The build checks the reviewed file and replays the recorded decisions. No provider accounts are needed.

### What happened

On turn 34, Ghost and Nova knocked each other out. The referee had locked both attacks before applying damage. On turn 46, Viper died in the storm. Atlas won with 66 HP and zero eliminations.

### What the controller reported

| Measurement | Result |
| --- | --- |
| Workers | 2 E2B, 2 Modal |
| Strategy generation and tactical advice | 4 generation requests, 18 advice requests |
| Decisions | 160 accepted, 0 failures, 0 fallbacks |
| Slowest decision | 821 ms |
| All four workers ready | 27.719 s |
| Final cleanup confirmed | 90.108 s from controller start |

Each fighter ran a separate Python strategy. The controller requested advice every eight turns for surviving fighters. The model was outside the sandboxes. The match clock included setup and teardown. At turn 34, the last of two concurrent cleanup operations finished about 36 seconds after elimination processing began. The original controller waited for both confirmations before taking the next turn.

An earlier 26-turn match switched one strategy to the handwritten baseline. It finished but failed the release check. The featured match passed the controller consistency check with no issues.

## Evidence boundary

The game verifier reconstructs positions, damage and the winner from seed 317 and the recorded actions. The controller log reports provider placements, inference slots and cleanup. The public export cannot independently prove cloud execution, isolation or billing. One match cannot establish a provider performance ranking.


## Teardown latency

The controller now starts retirement on elimination and overlaps up to four cleanups with play. Shutdown waits for every cleanup. Missing confirmation still blocks a clean result.

In one offline regression check, both versions replayed these 46 turns using recorded actions and a mock transport with 36-second deletes for Ghost and Nova. The gap from the last turn 34 command to the first turn 35 command fell from 36,041 ms to 3.4 ms. Both runs produced the same winner, left zero mock workers and took about 36.1 seconds including shutdown. This measures scheduling only. It says nothing about how quickly a provider deletes a worker.

Each cleanup job has 60 seconds from dispatch. If an SDK call outlasts that deadline, the controller records unresolved and frees the slot. A request already sent can still complete at the provider. Reconcile unresolved workers before launching another match.
