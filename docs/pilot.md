# Breakwater match records

## Sixteen agents

Run `npm run build` and open `dist/index.html` to watch the default match. Run `npm run check-replay -- dist/match.json` to reconstruct all 46 turns from seed 317. Both commands work without cloud credentials after installation.

**Ion won with 60 HP.** On turn 20, Pearl and Tide eliminated each other. By turn 35 only Nova and Ion remained. On turn 44, Ion used a medkit to go from 45 to 80 HP while armor absorbed Nova’s 30 damage. On turn 45 the two exchanged hits and the storm left Nova at 15 HP. Ion’s final shot landed on turn 46.

| Controller measurement | Result |
| --- | --- |
| Workers | 16 distinct handles, 8 E2B and 8 Modal |
| Strategies | 16 distinct source digests |
| Model requests | 16 strategy generations and 31 tactical advice requests, all successful |
| Decisions | 321 accepted, 0 failures, 0 strategy recoveries |
| Decision time, nearest rank | Median 242 ms, p95 507 ms, maximum 3,420 ms |
| All workers ready | 118.817 s from start |
| Last cleanup requested | 152.960 s from start |
| All 16 confirmed destroyed | 213.290 s from start, 0 unresolved |
| Longest individual cleanup | 66.405 s including queue time |
| Shutdown wait after last cleanup request | 60.330 s |

Ten decisions took more than a second, all within the first six turns. Select Jet in **View timeline** to inspect the longest cleanup. The controller queued it on turn 19 at 143.847 s and confirmed destruction at 210.252 s. At most four cleanups run concurrently. The 60-second deadline starts when a job leaves the queue, so the recorded interval can exceed 60 seconds.

The [filtered recording](../examples/breakwater-16.json) matched a fresh export from the completed run. The offline assessment used the private match and fleet manifest to check the game, worker identities, placements, inference slots and cleanup. A separate comparison matched the lifecycle and inference journals to the records in the match. Each generated program had a distinct source digest. Different programs can still use similar tactics. Actual charges have not been reconciled.

Two earlier 16-agent attempts stopped before gameplay. OpenAI rejected authentication in the first. In the second, a generated strategy failed its restricted opening check. The controller confirmed teardown of both fleets. The featured match passed authentication and all three [strategy checks](../cloud/README.md#scale-to-eight-or-sixteen-fighters).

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

In one offline regression check, both versions replayed the four-agent pilot’s 46 turns using recorded actions and a mock transport with 36-second deletes for Ghost and Nova. The gap from the last turn 34 command to the first turn 35 command fell from 36,041 ms to 3.4 ms. Both runs produced the same winner, left zero mock workers and took about 36.1 seconds including shutdown. This measures scheduling only. It says nothing about how quickly a provider deletes a worker.

Each cleanup job has 60 seconds from dispatch. If an SDK call outlasts that deadline, the controller records unresolved and frees the slot. A request already sent can still complete at the provider. Reconcile unresolved workers before launching another match.
