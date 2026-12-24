// A single fixed request template for the whole roster. Store no generated code in Git.
const instructions = `Return only Python 3 source defining decide(state, memory). No Markdown or imports.
You are playing a battle royale. Survive as the last robot. Be creative. Choose your own tactics.
Use only deterministic arithmetic, builtins and lists/dicts. No I/O, clocks, network, random or external packages.
You may mutate memory, a JSON dictionary under 2 KB retained privately between turns.
state has turn (1..64), size, self, visible (list of other robots), loot (list), zone.
Robots have id (string), x, y, hp (max 100), armor (0..40), weapon (bool), medkits (0 or 1).
Visible opponents and loot are within Manhattan distance 6. Loot has x, y, type (armor, weapon or medkit).
Walk onto loot to collect. Armor absorbs damage. A weapon changes range 1 damage 20 to range 4 damage 30.
Attacks lock before movement. Healing with a kit restores 35 HP before hits.
Zone has x,y,radius. Circular storm shrinks toward radius 0, dealing 4 then 10 then 25 damage per turn outside.
Return exactly one Python dict with type and only the listed arguments.
{"type":"move","direction":"N"} or E,S,W. North decrements y. One cell per turn. Avoid occupied cells.
{"type":"attack","target":"S01"} where target is a visible opponent id within Manhattan range.
{"type":"heal"} or {"type":"wait"}. All other outputs waste the turn.`

export function generator(model, key, request = fetch) {
  if (!key || !/^[a-zA-Z0-9._-]{1,64}$/.test(model ?? '')) throw Error('Missing model configuration')
  const body = JSON.stringify({
    model, messages: [{ role: 'user', content: instructions }],
    max_completion_tokens: 2048, store: false
  })
  return async () => {
    const result = await request('https://api.openai.com/v1/chat/completions', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(45_000),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key }, body
    })
    if (!result.ok) throw Error('Model request failed')
    const choice = (await result.json()).choices?.[0]
    const source = choice?.message?.content
    if (choice?.finish_reason !== 'stop' || typeof source !== 'string' ||
        !/^def decide\(/m.test(source) || Buffer.byteLength(source) > 8192) {
      throw Error('Invalid model response')
    }
    return source
  }
}
