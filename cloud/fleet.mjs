import { comparePreview, pricingRejected, rejected, validationHint } from './diagnose.mjs'
import { pilotCounts } from './pilot.mjs'
import { initial, observation, sanitize } from '../engine/rules.mjs'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'

const runner = readFileSync(new URL('./runner.py', import.meta.url), 'utf8')
export const baseline = readFileSync(new URL('./trusted.py', import.meta.url), 'utf8')
const ttlMs = 900_000
const cleanupConcurrency = 4

// Leave time for every queue wave if the entire fleet retires at once.
export function cleanupReserveMs(count, cleanupMs) {
  return Math.max(120_000, Math.ceil(count / cleanupConcurrency) * cleanupMs)
}

const providers = ['e2b', 'modal']
const costPerSecond = { second: 1, minute: 60, hour: 3600 }

function options(provider, ceiling) {
  const request = { only: [provider], byok: 'off', size: 'small', timeout: ttlMs, minLifetimeMs: ttlMs }
  if (ceiling) request.maxPrice = { usd: ceiling, per: 'hour' }
  return request
}

function hourly(rate) {
  if (!Number.isFinite(rate?.usd) || rate.usd < 0 ||
      typeof rate.per !== 'string' || !Object.hasOwn(costPerSecond, rate.per)) {
    throw Error('Rate unavailable')
  }
  const value = rate.usd * 3600 / costPerSecond[rate.per]
  if (!Number.isFinite(value)) throw Error('Rate unavailable')
  return value
}

// Only fixed, locally controlled messages may cross the CLI boundary.
export class PlanError extends Error {}

function refusal(code, status) {
  if (code === 'no_provider_configured') return 'No configured provider. Check managed routing.'
  if (code === 'market_cap_required') return 'Market requires a price cap.'
  if (code === 'market_access_required' || code === 'market_lane_not_approved') return 'Market access required.'
  if (code === 'limit_not_met' || code === 'above_protection_limit') return 'Price limit not met.'
  if (status === 401 || ['unauthorized', 'unauthenticated', 'invalid_api_key'].includes(code))
    return 'Authentication rejected. Check the ComputeSDK key.'
  if (status === 403 || code === 'forbidden') return 'Permission denied. Check project access.'
  if (status === 402 || code === 'insufficient_credits') return 'Insufficient ComputeSDK credits.'
  if (status === 429 || code === 'rate_limited') return 'Rate limited. Retry the preview later.'
  if (status >= 500 && status < 600) return 'ComputeSDK service error. Retry the preview later.'
  if (code === 'no_market_capacity') return 'No market capacity for this placement.'
  if (code === 'dry_run_unsupported') return 'Dry run unsupported. Check the dashboard for leftover resources.'
  if (['max_price_exceeded','price_too_high'].includes(code)) return 'Provider rate exceeds the ceiling.'
  if (status === 400 || status === 422 || code === 'invalid_argument')
    return 'Request rejected. Check the provider, size, routing and lifetime options.'
  return 'No eligible placement confirmed for this size, price and lifetime.'
}

async function preview(api, request, diagnose) {
  try {
    return { p: await api.plan({ ...request, signal: AbortSignal.timeout(30000) }) }
  } catch (error) {
    if (['TimeoutError', 'AbortError'].includes(error?.name)) throw new PlanError('Preview timed out.')
    if (error instanceof TypeError && !error.status) throw new PlanError('Network or SDK request failed.')
    if (rejected(error) && error?.code !== 'dry_run_unsupported') {
      const reason = refusal(error?.code, error?.status)
      const hint = validationHint(error)
      if (!reason.startsWith('Request rejected.')) throw new PlanError(hint + ' · ' + reason)
      if (diagnose && request.maxPrice && pricingRejected(error)) {
        // Remove only the order cap. Never use this request for creation.
        const managed = { ...request }
        delete managed.maxPrice
        try {
          const { p } = await preview(api, managed, false)
          return { p, diagnostic: true }
        } catch (retry) {
          if (!(retry instanceof PlanError)) throw retry
          throw new PlanError(hint + ' · Without maxPrice: ' + retry.message)
        }
      }
      const comparison = diagnose ? await comparePreview(api, request) : ''
      throw new PlanError([hint, comparison].filter(Boolean).join(' · '))
    }
    throw new PlanError(refusal(error?.code, error?.status))
  }
}

async function quoteProvider(api, provider, count, ceiling, { pilot, diagnose, localCap }) {
  const request = options(provider, localCap ? undefined : ceiling)
  const { p, diagnostic } = await preview(api, request, pilot && diagnose && !localCap)
  if (p?.ok !== true) throw new PlanError(refusal(p?.reason))
  if (p.placement?.provider !== provider) throw new PlanError('Requested provider was not confirmed.')
  if (p.placement.source === 'own-key' || ((diagnostic || localCap) && p.placement.source !== 'house')) {
    throw new PlanError('Expected a managed placement.')
  }
  let perHour
  try {
    perHour = hourly(p.rate)
  } catch {
    throw new PlanError('Rate unavailable.')
  }
  if (ceiling !== undefined && perHour > ceiling) throw new PlanError('Rate exceeds ceiling.')
  const placement = { provider, perHour, quantity: count / 2 }
  // Quotes reach the terminal. Never forward arbitrary provider fields.
  if (Number.isFinite(p.requiredHoldUsd) && p.requiredHoldUsd >= 0) placement.holdEachUsd = p.requiredHoldUsd
  if (pilot) {
    if (!Number.isFinite(p.creditBalanceUsd)) throw new PlanError('Missing account balance.')
    if (placement.holdEachUsd === undefined) throw new PlanError('Missing or invalid credit hold.')
    const estimate = p.estimatedCostUsd ?? perHour / 4
    if (!Number.isFinite(estimate) || estimate < 0) throw new PlanError('Invalid provider estimate.')
    placement.estimateEachUsd = Math.max(estimate, perHour / 4)
  }
  return { placement, balance: p.creditBalanceUsd, diagnostic }
}

function quoteLabel({ placement, diagnostic }) {
  const mode = diagnostic ? 'Preview without maxPrice' : 'Quote accepted'
  return mode + ' · $' + placement.perHour + '/hour per worker'
}

export async function plan(api, count, ceiling, settings = {}) {
  const { pilot, localCap } = settings
  if (localCap && (!pilot || !pilotCounts.includes(count) || ceiling !== 0.5)) throw new PlanError('Invalid local cap pilot.')
  if (![4, 8, 16, 32].includes(count)) throw Error('Invalid fleet size')
  const results = await Promise.allSettled(
    providers.map(provider => quoteProvider(api, provider, count, ceiling, settings))
  )
  if (results.some(r => r.status === 'rejected')) {
    const lines = results.map((r, i) => {
      const detail = r.status === 'fulfilled' ? quoteLabel(r.value)
        : r.reason instanceof PlanError ? r.reason.message : 'Preview failed.'
      return providers[i] + ' · ' + detail
    })
    throw new PlanError(lines.join('\n'))
  }
  const placements = results.map(r => r.value.placement)
  if (pilot) {
    const available = Math.min(...results.map(r => r.value.balance))
    const reserved = placements.reduce((sum,p) =>
      sum + Math.max(p.holdEachUsd, p.estimateEachUsd) * p.quantity, 0)
    if (!Number.isFinite(reserved) || reserved > count * ceiling / 4)
      throw new PlanError('Combined quote or hold exceeds the pilot funds limit.')
    if (reserved > available) throw new PlanError('Insufficient available funds for the full fleet.')
  }
  const atQuotedRatesUsd = placements.reduce((sum, p) => sum + p.perHour * p.quantity / 4, 0)
  if (results.some(r => r.value.diagnostic)) {
    throw new PlanError([
      ...results.map(r => r.value.placement.provider + ' · ' + quoteLabel(r.value)),
      count + ' workers for 15 minutes at quoted rates: $' + atQuotedRatesUsd.toFixed(4),
      'Paid launch blocked. ComputeSDK rejected the capped request.'
    ].join('\n'))
  }
  return { placements, ttlMs, atQuotedRatesUsd, computeBudgetUsd: ceiling && ceiling * count / 4,
    localCap: Boolean(localCap) }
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
function decideCommand(obs, mode, bubblewrap) {
  const runtime = bubblewrap && mode !== 'trusted' ? '--supplied ' : ''
  const input = Buffer.from(JSON.stringify(obs)).toString('base64')
  return 'cd /tmp/royale && echo ' + input + ' | base64 -d | python3 -I -S runner.py ' + runtime + mode
}

// Diagnostics are untrusted. Never forward arbitrary worker text.
const probeFailures = new Map([
  ['syntax', 'strategy syntax error'],
  ['missing-key', 'strategy accessed a missing key'],
  ['empty-index', 'strategy index out of range'],
  ['name', 'strategy used an undefined name'],
  ['type', 'strategy type error'],
  ['arithmetic', 'strategy arithmetic error'],
  ['interface', 'expected one plain decide(state, memory) function'],
  ['import', 'strategy contains an import'],
  ['serialization', 'action or memory is not finite JSON'],
  ['value', 'strategy value error'],
  ['attribute', 'strategy attribute error'],
  ['recursion', 'strategy recursion limit reached'],
  ['allocation', 'strategy memory allocation failed'],
  ['assertion', 'strategy assertion failed'],
  ['exception', 'unclassified strategy exception'],
  ['child-timeout', 'strategy test timed out'],
  ['child-failure', 'restricted strategy process failed'],
  ['memory-limit', 'strategy memory exceeded 2 KiB'],
  ['action-limit', 'strategy action exceeded 256 bytes'],
  ['invalid-output', 'invalid strategy output']
])

// Turns 2 and 3 are synthetic. Only turn 1 contains observed board data.
// Carry memory across the checks to exercise the same JSON boundary as play.
function candidateViews(opening) {
  const { self, size } = opening
  const center = Math.floor(size / 2)
  const empty = { ...opening, turn: 2, visible: [], loot: [] }
  const opponent = self.id === 'S01' ? 'S02' : 'S01'
  const combat = {
    ...empty, turn: 3,
    self: { ...self, x: center, y: center, hp: 35, medkits: 1, weapon: true },
    visible: [{ ...self, id: opponent, x: center + 1, y: center }],
    loot: [{ type: 'armor', x: center, y: center - 1 }]
  }
  return [['opening', opening], ['empty', empty], ['combat', combat]]
}

const recoveryReasons = new Set(['memory-limit', 'action-limit', 'child-timeout', 'child-failure', 'invalid-output'])

export function recoveryLabel(reason) {
  return recoveryReasons.has(reason) ? reason : 'unknown'
}

function parse(result, obs) {
  if (result.exitCode !== 0 || result.stdout.length > 1024) throw Error('Remote command failed')
  let value
  try {
    value = JSON.parse(result.stdout)
  } catch {
    throw Error('Invalid worker JSON')
  }
  if (value.id !== obs.self.id || value.turn !== obs.turn || typeof value.recovered !== 'boolean' || !value.action) throw Error('Invalid envelope')
  return value
}

export async function cleanup(api, worker, attempts = 4, timeoutMs = 60_000) {
  // The SDK has no cancellation parameter for these calls. Race each await
  // separately so a late response cannot resume cleanup or change the journal.
  const end = performance.now() + timeoutMs
  function call(start) {
    const remaining = end - performance.now()
    if (remaining <= 0) throw Error('Cleanup deadline')
    return deadline(start(), remaining)
  }
  if (worker.state === 'new' || worker.state === 'destroyed') return
  if (!worker.handle) {
    // Unknown create outcomes must never trigger a second create.
    const matches = []
    for (const box of await call(() => api.list())) {
      if ((await call(() => box.getInfo())).metadata?.label === worker.label) matches.push(box)
    }
    if (matches.length !== 1) throw Error('Unknown create outcome')
    worker.handle = matches[0].instanceId
  }
  const current = await call(() => api.getById(worker.handle))
  if (current) {
    const info = await call(() => current.getInfo())
    if (info.metadata?.label !== worker.label) throw Error('Ownership mismatch')
    if (info.status !== 'stopped') await call(() => api.destroy(worker.handle))
  }
  for (let n = 0; n < attempts; n++) {
    const box = await call(() => api.getById(worker.handle))
    if (box) {
      const info = await call(() => box.getInfo())
      if (info.metadata?.label !== worker.label) throw Error('Ownership mismatch')
      if (info.status === 'stopped' && info.metadata?.platformStatus === 'destroyed') {
        worker.state = 'destroyed'
        return
      }
    }
    if (n + 1 < attempts) await call(() => sleep(500 * (n + 1)))
  }
  throw Error('Terminal status unconfirmed')
}

// A journal failure must not leave the rest of a validated fleet running.
export async function recoverFleet(api, workers, checkpoint) {
  let clean = true
  for (const worker of workers) {
    try {
      await cleanup(api, worker)
    } catch {
      worker.state = 'unresolved'
      clean = false
    }
    try {
      checkpoint()
    } catch {
      clean = false
    }
  }
  return clean
}

export function fleet({ api, workers, checkpoint, ceiling, signal, seed = 1, advise, managedQuote, bubblewrap, turnMs = 6000, cleanupMs = 60_000, setupMs = 75_000 }) {
  const opening = initial(workers.length, seed)
  const rates = new Map()
  if (managedQuote) {
    if (!managedQuote.localCap || ceiling !== 0.5 || !pilotCounts.includes(workers.length) || managedQuote.ttlMs !== ttlMs) {
      throw Error('Invalid managed pilot')
    }
    for (const provider of providers) {
      const placement = managedQuote.placements.find(p => p.provider === provider)
      const rate = placement?.perHour
      if (!Number.isFinite(rate) || rate < 0 || rate > ceiling ||
          placement.quantity !== workers.length / 2 ||
          workers.filter(w => w.provider === provider).length !== placement.quantity) throw Error('Invalid managed rate')
      rates.set(provider, rate)
    }
  }
  const stopAt = ttlMs - cleanupReserveMs(workers.length, cleanupMs)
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

  function checkTime(requiredMs = 0) {
    if (persistenceFailed || signal?.aborted || elapsed() + requiredMs >= stopAt) throw Error('Match stopped')
  }

  // Race individual operations so a late result cannot resume setup after cleanup.
  function setupCall(start) {
    checkTime()
    const remaining = Math.min(setupMs, stopAt - elapsed())
    if (remaining <= 0) throw Error('Setup deadline')
    return deadline(start(remaining), remaining)
  }

  function upload(box, file, value) {
    return setupCall(() => box.filesystem.writeFile('/tmp/royale/' + file, value))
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

  function decisionView(obs) {
    return advise ? { ...obs, stance: stances.get(obs.self.id) ?? 'balanced' } : obs
  }

  function openingView(id) {
    return decisionView(observation(opening.frame, id, opening.size))
  }

  const stages = new Map()
  const activeProbe = new Map()
  const failures = []
  async function track(worker, task) {
    try {
      await task()
    } catch {
      const stage = stages.get(worker) ?? 'setup'
      const failure = { id: worker.id, provider: worker.provider, stage }
      if (activeProbe.has(worker)) failure.probe = activeProbe.get(worker)
      failures.push(failure)
      throw Error('Worker setup failed · ' + stage)
    }
  }

  async function provision(worker, generated) {
    return track(worker, async () => {
      stages.set(worker, 'create')
      checkTime()
      const { id, label, provider } = worker
      worker.state = 'pending'
      checkpoint()
      const box = await setupCall(ms => api.create({ ...options(provider, managedQuote ? undefined : ceiling), label, idempotencyKey: label,
        signal: AbortSignal.timeout(ms) }))
      worker.handle = box.instanceId
      stages.set(worker, 'creation checkpoint')
      checkpoint()
      stages.set(worker, 'placement and rate validation')
      const info = await setupCall(() => box.getInfo())
      const meta = info.metadata
      if (!worker.handle || info.status !== 'running' || info.timeout !== ttlMs ||
          meta?.provider !== provider || meta.label !== label || meta.secrets?.length ||
          (managedQuote && meta.placement?.source !== 'house') ||
          hourly(meta.placement?.rate) > (rates.get(provider) ?? ceiling)) throw Error('Placement, lifetime or price mismatch')
      stages.set(worker, 'workspace setup')
      if ((await setupCall(() => box.runCommand('mkdir -m 700 /tmp/royale', { timeout: 5000 }))).exitCode !== 0) {
        throw Error('Workspace setup failed')
      }
      boxes.set(id, box)
      await upload(box, 'runner.py', runner)
      await upload(box, 'baseline.py', baseline)
      if (generated && bubblewrap) {
        stages.set(worker, 'restricted runtime upload')
        await upload(box, 'bwrap.deb.b64', bubblewrap)
      }
      await upload(box, 'strategy.py', baseline)
      await upload(box, 'memory.json', JSON.stringify({ id, turn: 0, memory: {} }))
      const obs = openingView(id)
      stages.set(worker, generated ? 'restricted baseline probe' : 'baseline probe')
      const result = await setupCall(() => box.runCommand(decideCommand(obs, generated ? 'preflight' : 'trusted', bubblewrap), { timeout: bubblewrap ? 15000 : 5000 }))
      if (generated && result.exitCode === 0) {
        const issues = new Map([
          ['unsupported-arch', 'Bubblewrap archive requires Linux amd64'],
          ['missing-extractor', 'dpkg-deb missing or not executable'],
          ['bad-archive', 'Bubblewrap archive verification failed'],
          ['unpack-failed', 'Bubblewrap extraction failed'],
          ['runtime-failed', 'Bubblewrap cannot start on this image'],
          ['namespace-denied', 'restricted namespace setup denied'],
          ['missing-bwrap', 'bubblewrap missing or not executable'],
          ['missing-prlimit', 'prlimit missing or not executable'],
          ['missing-python3', '/usr/bin/python3 missing or not executable'],
          ['permission-denied', 'restricted child permission denied'],
          ['child-timeout', 'restricted child timed out'],
          ['child-failed', 'restricted child failed to execute baseline'],
          ['invalid-output', 'invalid restricted baseline output']
        ])
        const issue = issues.get(result.stdout.trim())
        if (issue) {
          stages.set(worker, issue)
          throw Error('Isolation preflight failed')
        }
      }
      parse(result, obs)
      worker.state = 'probed'
      checkpoint()
    })
  }

  async function probeIsolation() {
    // Keep the original manifest for recovery. Only start one worker per provider.
    for (const provider of providers) {
      await provision(workers.find(w => w.provider === provider), true)
    }
  }

  async function prepare(generate) {
    const generated = Boolean(generate)
    await batches(workers, worker => provision(worker, generated), managedQuote ? 1 : 4)
    if (new Set(workers.map(w => w.handle)).size !== workers.length) throw Error('Duplicate instance')
    await batches(workers, worker => track(worker, async () => {
      stages.set(worker, 'strategy generation')
      checkTime()
      const { id, provider } = worker
      const box = boxes.get(id)
      const source = generated ? await setupCall(() => generate(id)) : baseline
      const digest = createHash('sha256').update(source).digest('hex')
      const kind = generated ? 'generated' : 'trusted'
      stages.set(worker, 'strategy upload')
      await upload(box, 'strategy.py', source)
      stages.set(worker, 'strategy memory initialization')
      const empty = JSON.stringify({ id, turn: 0, memory: {} })
      await upload(box, 'memory.json', empty)
      const opening = openingView(id)
      const checks = generated ? candidateViews(opening) : [['opening', opening]]
      for (const [name, obs] of checks) {
        activeProbe.set(worker, name)
        stages.set(worker, 'strategy probe command')
        const result = await setupCall(() => box.runCommand(decideCommand(obs, kind, bubblewrap), { timeout: 5000 }))
        stages.set(worker, 'strategy probe response')
        if (generated && result.exitCode === 0 && typeof result.stdout === 'string' && result.stdout.length <= 1024) {
          const issue = probeFailures.get(result.stdout.trim())
          if (issue) {
            stages.set(worker, issue)
            throw Error('Strategy probe failed')
          }
        }
        const probe = parse(result, obs)
        if (probe.recovered) throw Error('Unexpected probe recovery')
        stages.set(worker, 'invalid strategy action')
        if (sanitize({status: 'ok', action: probe.action}).status !== 'ok') throw Error('Invalid probe action')
      }
      activeProbe.delete(worker)
      stages.set(worker, 'strategy memory reset')
      await upload(box, 'memory.json', empty)
      stages.set(worker, 'ready checkpoint')
      worker.state = 'ready'
      execution.push({ id, provider, digest, kind })
      record(worker, 'ready')
    }))
  }

  async function decide(observations, next) {
    checkTime(turnMs)
    if (next !== turn + 1) throw Error('Out-of-order round')
    turn = next
    // Wait for all advice before starting the shared decision deadline.
    if (advise && next >= 9 && next % 8 === 1) {
      // Keep the entire decision window available even on advice turns.
      const remaining = stopAt - elapsed() - turnMs
      if (remaining <= 0) throw Error('Match stopped')
      await Promise.all(observations.map(async obs => {
        const id = obs.self.id
        if (!blocked.has(id)) stances.set(id, await deadline(advise(obs), remaining))
      }))
      checkTime(turnMs)
    }
    const start = performance.now()
    const ms = () => Math.ceil(performance.now() - start)
    const results = await Promise.all(observations.map(async obs => {
      const id = obs.self.id
      const wait = status => [id, { action: { type: 'wait' }, status, ms: ms() }]
      if (blocked.has(id)) return wait('retired')
      try {
        const generated = execution.find(entry => entry.id === id).kind === 'generated'
        const view = decisionView(obs)
        const result = await deadline(boxes.get(id).runCommand(decideCommand(view, generated ? 'battle' : 'trusted', bubblewrap),
          { timeout: 5000 }), Math.max(1, turnMs - ms()))
        if (ms() > turnMs) throw Error('Late response')
        const { action, recovered, recoveryReason } = parse(result, obs)
        if (recovered && !recoveries.some(r => r.id === id)) {
          recoveries.push({ id, turn, reason: recoveryLabel(recoveryReason) })
        }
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

  // Retire at the elimination turn. Provider confirmation may arrive many
  // turns later. Keep at most four active cleanup jobs across the fleet.
  const pending = []
  const drains = []
  let active = 0

  async function drain() {
    active++
    try {
      while (pending.length) {
        const worker = pending.shift()
        try {
          await cleanup(api, worker, 4, cleanupMs)
        } catch {
          worker.state = 'unresolved'
        }
        record(worker, worker.state)
      }
    } finally {
      active--
    }
  }

  function retire(id) {
    const worker = workers.find(w => w.id === id)
    if (['destroyed', 'destroying', 'unresolved', 'new'].includes(worker.state)) return
    blocked.add(id)
    worker.state = 'destroying'
    record(worker, 'destroying')
    pending.push(worker)
    if (active < cleanupConcurrency) drains.push(drain())
  }

  async function close() {
    for (const worker of workers) retire(worker.id)
    await Promise.all(drains)
    return !persistenceFailed && workers.every(w => w.state === 'destroyed' || w.state === 'new')
  }
  return { prepare, probeIsolation, failures, decide, retire, close, lifecycle, execution, recoveries }
}
