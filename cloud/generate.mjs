// A single fixed request template for the whole roster. Store no generated code in Git.
const instructions = `Return only one plain Python 3 function starting with def decide(state, memory):
Put any helpers inside decide. No Markdown, imports, decorators, type hints, defaults or top-level statements.
Keep the complete implementation under 60 short lines and 4,000 bytes. No comments or explanation.
You are playing a battle royale. Survive as the last robot. Be creative. Choose your own tactics.
Use only deterministic arithmetic, builtins and lists/dicts. No I/O, clocks, network, random or external packages.
Evaluate multiple possible moves each turn. Track sightings in memory. Use state.get("stance", "balanced") to adapt tactics: hunt, loot, retreat or balanced.
You may mutate memory, a JSON dictionary under 2 KB retained privately between turns.
state has turn (1..64), size (integer board width), self, visible (list of other robots), loot (list), zone.
Visible, loot and filtered target or move lists can each be empty. Guard every index, min and max. Return {"type":"wait"} if no move is available.
Access fields as dictionary keys, never as attributes. Use numeric sort keys. Never compare dicts to break ties.
Memory starts empty and round-trips through JSON each turn. Store only short lists, dicts with string keys and finite JSON values. Do not use sets or tuple keys.
Robots have id (string), x, y, hp (max 100), armor (0..40), weapon (bool), medkits (0 or 1).
Visible opponents and loot are within Manhattan distance 6. Loot has x, y, type (armor, weapon or medkit).
Walk onto loot to collect. Armor absorbs damage. A weapon changes range 1 damage 20 to range 4 damage 30.
Attacks lock before movement. Healing with a kit restores 35 HP before hits.
Zone has x,y,radius. Circular storm shrinks toward radius 0, dealing 4 then 10 then 25 damage per turn outside.
When called, decide must return exactly one action dict with type and only the listed arguments.
{"type":"move","direction":"N"} or E,S,W. North decrements y. One cell per turn. Avoid occupied cells.
{"type":"attack","target":"S01"} where target is a visible opponent id within Manhattan range.
{"type":"heal"} or {"type":"wait"}. All other outputs waste the turn.
Your response must be the complete Python function, not an action.`

const endpoints = new Map([
  ['openai', 'https://api.openai.com/v1/chat/completions'],
  ['ngrok', 'https://gateway.ngrok.ai/v1/chat/completions']
])

export function modelConfig(env) {
  const gateway = env.ROYALE_GATEWAY ?? 'openai'
  if (!endpoints.has(gateway)) throw Error('Unknown inference gateway')
  const key = gateway === 'ngrok' ? env.NGROK_AI_KEY : env.OPENAI_API_KEY
  if (!key) throw Error('Missing gateway credential')
  return { gateway, key, model: env.ROYALE_MODEL }
}

const httpReasons = new Map([
  [400, 'request rejected (400)'], [401, 'authentication rejected (401)'],
  [403, 'access denied (403)'], [404, 'model or endpoint unavailable (404)'],
  [429, 'rate limit or quota (429)']
])

// Only locally defined reasons may reach the terminal or inference journal.
class GenerationError extends Error {}

function strategySource(choice) {
  if (choice?.finish_reason === 'length') throw new GenerationError('completion token limit reached')
  if (choice?.message?.refusal || choice?.finish_reason === 'content_filter') {
    throw new GenerationError('model declined the request')
  }
  const content = choice?.message?.content
  if (choice?.finish_reason !== 'stop' || typeof content !== 'string' || !content.trim()) {
    throw new GenerationError('missing or incomplete response')
  }
  if (Buffer.byteLength(content) > 8192) throw new GenerationError('strategy exceeds 8192 bytes')
  const text = content.trim()
  const fence = /^```(?:python|py)?[ \t]*\r?\n([\s\S]*?)\r?\n```$/i.exec(text)
  const source = fence ? fence[1] : text
  if (source.includes('```') || source.includes('\0') || !/^def[ \t]+decide[ \t]*\(/.test(source)) {
    throw new GenerationError('invalid strategy format')
  }
  return source
}

export function generator(model, key, request = fetch, gateway = 'openai', strategyTokens = 2048) {
  if (!endpoints.has(gateway)) throw Error('Unknown inference gateway')
  if (!key || !/^[a-zA-Z0-9._-]{1,64}$/.test(model ?? '')) throw Error('Missing model configuration')
  const body = JSON.stringify({
    model, messages: [{ role: 'user', content: instructions }],
    max_completion_tokens: strategyTokens, store: false
  })
  return async () => {
    const signal = AbortSignal.timeout(45_000)
    try {
      const result = await request(endpoints.get(gateway), {
        method: 'POST', redirect: 'error', signal,
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key }, body
      })
      if (!result.ok) {
        const reason = httpReasons.get(result.status) ??
          (result.status >= 500 ? 'model service error' : 'model request rejected')
        throw new GenerationError(reason)
      }
      return strategySource((await result.json())?.choices?.[0])
    } catch (error) {
      if (error instanceof GenerationError) throw error
      if (signal.aborted || error?.name === 'TimeoutError') throw new GenerationError('model timeout')
      if (error instanceof SyntaxError) throw new GenerationError('invalid response JSON')
      throw new GenerationError('model transport failure')
    }
  }
}

// The broker never accepts a prompt, URL or memory blob from a sandbox.
export function broker({ model, key, ids, hybrid, request = fetch, gateway = 'openai', strategyTokens }) {
  const generate = generator(model, key, request, gateway, strategyTokens)
  const slots = new Map(ids.map(id => [id, new Set()]))
  const records = []
  const plans = new Map()

  function reserve(id, turn) {
    const used = slots.get(id)
    if (!used || used.has(turn) || !Number.isInteger(turn) || turn < 0 ||
        turn > 64 || (turn && (!hybrid || !used.has(0) || turn < 9 || turn % 8 !== 1))) {
      throw Error('Invalid inference slot')
    }
    used.add(turn)
    const record = { id, turn, type: turn ? 'advice' : 'generation', status: 'fallback' }
    records.push(record)
    return record
  }

  async function strategy(id) {
    const record = reserve(id, 0)
    try {
      const source = await generate()
      record.status = 'ok'
      return source
    } catch (error) {
      record.status = 'failed'
      record.reason = error instanceof GenerationError ? error.message : 'unknown generation failure'
      throw error
    }
  }

  async function advise(view) {
    const { self, turn } = view
    const record = reserve(self.id, turn)
    const previous = plans.get(self.id) ?? 'balanced'
    try {
      const result = await request(endpoints.get(gateway), {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
        body: JSON.stringify({
          model, store: false, max_completion_tokens: 64,
          messages: [
            { role: 'system', content: 'Choose a battle royale stance for the next eight turns. Survive the shrinking zone. Reply with one word: hunt, loot, retreat or balanced.' },
            { role: 'user', content: JSON.stringify({ previous, view }) }
          ]
        })
      })
      if (!result.ok) throw Error()
      const choice = (await result.json()).choices?.[0]
      const plan = choice?.message?.content.trim()
      if (choice?.finish_reason !== 'stop' || !['hunt','loot','retreat','balanced'].includes(plan)) throw Error()
      plans.set(self.id, plan)
      record.status = 'ok'
      return plan
    } catch {
      return previous
    }
  }

  return { strategy, advise: hybrid ? advise : undefined, records }
}
