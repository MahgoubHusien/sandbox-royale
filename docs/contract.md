# Shared engineering contract

One controller runs an entire match. Each participant submits one action per turn. The referee alone changes the world. The replay viewer never runs agent code or contacts a provider.

## Ownership

- Engine owns engine/ including tests, offline CLI and replay verification. Cloud owns cloud/ including tests and CLI. Scene owns web/world.js. Lead owns renderer, delivery, integration and docs.
- Reviewers reproduce failures against a clean checkout before release. Keep local, mock and cloud evidence separate. A failed gate should provide the smallest counterexample. Add a test for every new failure class.

## Interfaces

Use native ESM with Node 24. engine/index.mjs exports async play({count,seed,mode,driver}) returning replay. count 4, 8, 16 or 32. seed is a positive integer. mode is local, mock or cloud. Default local driver uses trusted scripted strategies. External drivers implement async decide(observations,turn) taking an array of living bots' observations, returning an object keyed by bot id with values {action,ms,status}. Use status ok for success, otherwise a wait with reason. The referee calls optional driver.retire(id,turn) on death. The cloud driver records destroying on that turn and queues cleanup. The terminal record uses the turn current at confirmation, which can be later. Cloud caller handles final cleanup in finally and attaches lifecycle array after play. Host never executes generated programs.

Replay JSON has version 1, mode, seed, size (square board), roster (array of {id,name,strategy}), frames, winner (id or null), lifecycle. IDs are S01 to S32. First names Viper, Ghost, Atlas, Nova, Echo, Flint, Pearl, Bolt. frames[0] is spawn. Each frame has {turn,bots,loot,zone,decisions,events}. bots includes dead at hp 0, each {id,x,y,hp,weapon,armor,medkits}. Coordinates integers 0..size-1, x east and y south. loot entries {x,y,type}. zone {x,y,radius} uses Euclidean distance. decisions keyed by id as above. events include {type:'hit',actor,target,damage}, {type:'death',target,actor} with nullable actor, {type:'loot',actor,item}, {type:'heal',actor}. Lifecycle entries {id,turn,type,provider,ms} use type ready, destroying, destroyed or unresolved. No live IDs in public files. maxTeardownMs measures the longest interval from destroying to destroyed, including queue time. finalCleanupWaitMs measures the interval from the last destroying event until all confirmations arrived.

Observation {turn,size,self,visible,loot,zone} uses the same shapes and only nearby opponents and loot. Actions {type:'move',direction:'N'|'E'|'S'|'W'}, {type:'attack',target:id}, {type:'heal'} or {type:'wait'}. Walk onto loot to collect. Python signature decide(state, memory) returns action and mutates private JSON memory in place.
