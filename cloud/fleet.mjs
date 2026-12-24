import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'

const runner = readFileSync(new URL('./runner.py', import.meta.url), 'utf8')
export const baseline = readFileSync(new URL('./trusted.py', import.meta.url), 'utf8')
const ttlMs = 900_000
const providers = ['e2b', 'modal']
const costPerSecond = { second: 1, minute: 60, hour: 3600 }

function options(provider, ceiling) {
  const request = { only: [provider], byok: 'off', size: 'small', timeout: ttlMs, minLifetimeMs: ttlMs }
  if (ceiling) request.maxPrice = { usd: ceiling, per: 'hour' }
  return request
}

function hourly(rate) {
  if (!Number.isFinite(rate?.usd) || rate.usd < 0 || !Object.hasOwn(costPerSecond, rate.per)) {
    throw Error('Rate unavailable')
  }
  return rate.usd * 3600 / costPerSecond[rate.per]
}

export async function plan(api, count, ceiling, pilot = false) {
  let available = Infinity
  if (![4, 8, 16, 32].includes(count)) throw Error('Invalid fleet size')
  const placements = await Promise.all(providers.map(async provider => {
    const p = await api.plan(options(provider, ceiling))
    if (!p.ok || p.placement?.provider !== provider || p.placement.source === 'own-key') {
      throw Error('Placement unavailable')
    }
    const perHour = hourly(p.rate)
    if (ceiling !== undefined && perHour > ceiling) throw Error('Rate exceeds ceiling')
    const placement = { provider, perHour, quantity: count / 2, holdEachUsd: p.requiredHoldUsd }
    if (pilot) {
      if (!Number.isFinite(p.creditBalanceUsd)) throw Error('Missing account balance')
      available = Math.min(available, p.creditBalanceUsd)
      const estimate = p.estimatedCostUsd ?? perHour / 4
      if (!Number.isFinite(estimate) || estimate < 0) throw Error('Invalid provider estimate')
      placement.estimateEachUsd = Math.max(estimate, perHour / 4)
    }
    return placement
  }))
  if (pilot) {
    const reserved = placements.reduce((sum,p) =>
      sum + Math.max(p.holdEachUsd, p.estimateEachUsd) * p.quantity, 0)
    if (!Number.isFinite(reserved) || reserved > available || reserved > count * ceiling / 4) {
      throw Error('Fleet cost or hold exceeds available pilot funds')
    }
  }
  const atQuotedRatesUsd = placements.reduce((sum, p) => sum + p.perHour * p.quantity / 4, 0)
  return { placements, ttlMs, atQuotedRatesUsd, worstComputeUsd: ceiling && ceiling * count / 4 }
}

// Wait for all in-flight work to settle before unwinding a failed setup.
async function batches(values, fn, width = 4) {
  for (let i = 0; i < values.length; i += width) {
    const batch = await Promise.allSettled(values.slice(i, i + width).map(fn))
    const failure = batch.find(x => x.status === 'rejected')
    if (failure) throw failure.reason
  }
}

function deadline(promise, ms) {
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Error('Deadline')), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

export function roster(runId, count) {
  return Array.from({ length: count }, (_, i) => {
    const id = 'S' + String(i + 1).padStart(2, '0')
    return { id, label: 'royale-' + runId + '-' + id, provider: providers[i % 2], state: 'new' }
  })
}

// Use a fixed command. Only base64 of referee-owned observation data crosses the shell.
function decideCommand(obs, generated, battle = false) {
  const input = Buffer.from(JSON.stringify(obs)).toString('base64')
  const mode = generated ? (battle ? 'battle' : 'generated') : 'trusted'
  return 'cd /tmp/royale && echo ' + input + ' | base64 -d | python3 -I -S runner.py ' + mode
}

async function install(box, id, source) {
  await box.filesystem.writeFile('/tmp/royale/strategy.py', source)
  await box.filesystem.writeFile('/tmp/royale/memory.json', JSON.stringify({ id, turn: 0, memory: {} }))
}

const fixture = id => ({
  turn: 1, size: 15, self: { id, hp: 100, armor: 0, weapon: false, medkits: 0, x: 4, y: 5 },
  zone: { x: 7, y: 7, radius: 11 }, visible: [], loot: []
})

function parse(result, obs) {
  if (result.exitCode !== 0 || result.stdout.length > 1024) throw Error('Remote command failed')
  const value = JSON.parse(result.stdout)
  if (value.id !== obs.self.id || value.turn !== obs.turn || typeof value.recovered !== 'boolean' || !value.action) throw Error('Invalid envelope')
  return value
}

export async function cleanup(api, worker, attempts = 4) {
  if (worker.state === 'new' || worker.state === 'destroyed') return
  if (!worker.handle) {
    // Unknown create outcomes must never trigger a second create.
    const matches = []
    for (const box of await api.list()) {
      if ((await box.getInfo()).metadata?.label === worker.label) matches.push(box)
    }
    if (matches.length !== 1) throw Error('Unknown create outcome')
    worker.handle = matches[0].instanceId
  }
  const current = await api.getById(worker.handle)
  if (current) {
    const info = await current.getInfo()
    if (info.metadata?.label !== worker.label) throw Error('Ownership mismatch')
    if (info.status !== 'stopped') await api.destroy(worker.handle)
  }
  for (let n = 0; n < attempts; n++) {
    const box = await api.getById(worker.handle)
    if (box) {
      const info = await box.getInfo()
      if (info.metadata?.label !== worker.label) throw Error('Ownership mismatch')
      if (info.status === 'stopped' && info.metadata?.platformStatus === 'destroyed') {
        worker.state = 'destroyed'
        return
      }
    }
    if (n + 1 < attempts) await sleep(500 * (n + 1))
  }
  throw Error('Terminal status unconfirmed')
}

export function fleet({ api, workers, checkpoint, ceiling, signal, advise, turnMs = 6000 }) {
  const started = performance.now()
  const elapsed = () => Math.round(performance.now() - started)
  const boxes = new Map()
  const lifecycle = []
  const execution = []
  const recoveries = []
  const stances = new Map()
  const blocked = new Set()
  let turn = 0
  let persistenceFailed = false

  function checkTime() {
    if (persistenceFailed || signal?.aborted || elapsed() >= ttlMs - 120_000) throw Error('Match stopped')
  }

  function record(worker, type) {
    lifecycle.push({ id: worker.id, turn, type, provider: worker.provider, ms: elapsed() })
    // A full disk must never prevent destruction of other resources.
    try {
      checkpoint()
    } catch {
      persistenceFailed = true
      if (type === 'ready') throw Error('Cannot persist run state')
    }
  }

  async function prepare(generate) {
    const generated = Boolean(generate)
    await batches(workers, async worker => {
      checkTime()
      const { id, label, provider } = worker
      worker.state = 'pending'
      checkpoint()
      const box = await api.create({ ...options(provider, ceiling), label, idempotencyKey: label,
        signal: AbortSignal.timeout(75_000) })
      worker.handle = box.instanceId
      checkpoint()
      const info = await box.getInfo()
      const meta = info.metadata
      if (!worker.handle || info.status !== 'running' || info.timeout !== ttlMs ||
          meta?.provider !== provider || meta.label !== label || meta.secrets?.length ||
          hourly(meta.placement?.rate) > ceiling) throw Error('Placement, lifetime or price mismatch')
      if ((await box.runCommand('mkdir -m 700 /tmp/royale', { timeout: 5000 })).exitCode !== 0) {
        throw Error('Workspace setup failed')
      }
      boxes.set(id, box)
      await box.filesystem.writeFile('/tmp/royale/runner.py', runner)
      await box.filesystem.writeFile('/tmp/royale/baseline.py', baseline)
      await install(box, id, baseline)
      const obs = fixture(id)
      parse(await box.runCommand(decideCommand(obs, generated), { timeout: 5000 }), obs)
      worker.state = 'probed'
      checkpoint()
    })
    if (new Set(workers.map(w => w.handle)).size !== workers.length) throw Error('Duplicate instance')
    await batches(workers, async worker => {
      checkTime()
      const { id, provider } = worker
      const box = boxes.get(id)
      const source = generated ? await generate(id) : baseline
      const digest = createHash('sha256').update(source).digest('hex')
      const kind = generated ? 'generated' : 'trusted'
      await install(box, id, source)
      const obs = fixture(id)
      parse(await box.runCommand(decideCommand(obs, generated), { timeout: 5000 }), obs)
      await box.filesystem.writeFile('/tmp/royale/memory.json', JSON.stringify({ id, turn: 0, memory: {} }))
      worker.state = 'ready'
      execution.push({ id, provider, digest, kind })
      record(worker, 'ready')
    })
  }

  async function decide(observations, next) {
    checkTime()
    if (next !== turn + 1) throw Error('Out-of-order round')
    turn = next
    // Wait for all advice before starting the shared decision deadline.
    if (advise && next >= 9 && next % 8 === 1) {
      await Promise.all(observations.map(async obs => {
        const id = obs.self.id
        if (!blocked.has(id)) stances.set(id, await advise(obs))
      }))
      checkTime()
    }
    const start = performance.now()
    const ms = () => Math.ceil(performance.now() - start)
    const results = await Promise.all(observations.map(async obs => {
      const id = obs.self.id
      const wait = status => [id, { action: { type: 'wait' }, status, ms: ms() }]
      if (blocked.has(id)) return wait('retired')
      try {
        const generated = execution.find(entry => entry.id === id).kind === 'generated'
        const view = advise ? { ...obs, stance: stances.get(id) ?? 'balanced' } : obs
        const result = await deadline(boxes.get(id).runCommand(decideCommand(view, generated, true),
          { timeout: 5000 }), Math.max(1, turnMs - ms()))
        if (ms() > turnMs) throw Error('Late response')
        const { action, recovered } = parse(result, obs)
        if (recovered && !recoveries.some(r => r.id === id)) recoveries.push({ id, turn })
        return [id, { action, status: 'ok', ms: ms() }]
      } catch {
        // A timed out command may still be running. Never submit work to this sandbox again.
        blocked.add(id)
        return wait('retired')
      }
    }))
    if (results.every(([, value]) => value.status !== 'ok')) throw Error('All workers unavailable')
    return Object.fromEntries(results)
  }

  async function retire(id) {
    const worker = workers.find(w => w.id === id)
    if (['destroyed', 'destroying', 'new'].includes(worker.state)) return
    worker.state = 'destroying'
    record(worker, 'destroying')
    try {
      await cleanup(api, worker)
    } catch {
      worker.state = 'unresolved'
    }
    record(worker, worker.state)
  }

  async function close() {
    await batches(workers, worker => retire(worker.id))
    return !persistenceFailed && workers.every(w => w.state === 'destroyed' || w.state === 'new')
  }
  return { prepare, decide, retire, close, lifecycle, execution, recoveries }
}
