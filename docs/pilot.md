# Breakwater match notes

## Sixteen agents

[Watch the replay](https://mahgoubhusien.github.io/sandbox-royale/) · [Filtered JSON](../examples/breakwater-16.json)

Ion and Nova were the last two standing by turn 35. On turn 44, Ion healed from 45 to 80 HP while armor absorbed Nova’s shot. Ion won on turn 46 with 60 HP.

| Controller record | Result |
| --- | --- |
| Workers | 8 E2B, 8 Modal |
| Model calls | 16 strategies, 31 tactical suggestions, all successful |
| Decisions | 321 accepted, no failures or fallbacks |
| Latency | 242 ms median, 507 ms p95, 3,420 ms peak |
| All ready | 118.817 s |
| Last cleanup queued | 152.960 s |
| All 16 confirmed destroyed | 213.290 s |

Ten decisions took over a second, all in the first six turns. Cleanup added 60.330 seconds after the last request. Select Jet in **View timeline** to see the longest retirement, 66.405 seconds including queue time.

Two earlier attempts stopped before play, one on authentication and one on a strategy check. Both fleets reported clean teardown.

## Earlier matches

| Replay | Winner | Turns | Decisions | Generation / advice calls | All destroyed |
| --- | --- | ---: | ---: | ---: | ---: |
| [4 agents](../examples/breakwater.json) | Atlas, 66 HP | 46 | 160 | 4 / 18 | 90.108 s |
| [8 agents](../examples/breakwater-8.json) | Nova, 40 HP | 48 | 251 | 8 / 25 | 107.614 s |

The first pilot paused play while workers shut down. The later matches overlap cleanup with play.

## What was verified

All three games replay from seed 317. The 16-agent export matched the private match and fleet assessment. Separate checks matched the lifecycle and inference journals. These are controller records. They don’t independently establish provider isolation or actual charges.
