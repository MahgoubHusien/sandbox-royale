import { downloadBubblewrap } from './bubblewrap.mjs'
import { compute } from 'computesdk'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { randomUUID, createHash } from 'node:crypto'
import { parseArgs } from 'node:util'
import { play, verify } from '../engine/index.mjs'
import { fleet, plan, PlanError, recoverFleet, roster } from './fleet.mjs'
import { assess } from './evidence.mjs'
import { checkPilotQuote, pilotCounts, pilotPlan, pilotTransport } from './pilot.mjs'
import { broker, modelConfig } from './generate.mjs'
import { openAIAuthError } from './auth.mjs'

function save(path, value) {
  const tmp = path + '.tmp'
  writeFileSync(tmp, JSON.stringify(value) + '\n', { mode: 0o600, flush: true })
  renameSync(tmp, path)
}

const api = compute.instances
const string = { type: 'string' }
const boolean = { type: 'boolean' }

async function recover(id) {
  if (!/^[0-9a-f-]{36}$/.test(id ?? '')) throw Error()
  const path = 'runs/' + id + '/fleet.json'
  const workers = JSON.parse(readFileSync(path, 'utf8'))
  if (![4, 8, 16, 32].includes(workers.length)) throw Error()
  const expected = roster(id, workers.length)
  for (const [i, worker] of workers.entries()) {
    if (worker.label !== expected[i].label || worker.id !== expected[i].id) throw Error()
  }
  const clean = await recoverFleet(api, workers, () => save(path, workers))
  for (const worker of workers) console.log(worker.id, worker.state)
  if (!clean) fail('Cleanup or journal update failed. Reconcile the private manifest with the provider dashboard.')
}

async function main() {
  const [command, ...args] = process.argv.slice(2)
  const { values: opts } = parseArgs({ args, options: {
    count: string, seed: string, 'hourly-cap': string, 'run-id': string,
    'supply-bwrap': boolean, 'isolation-only': boolean,
    'accept-local-cap': boolean, pilot: boolean, hybrid: boolean, generated: boolean, 'approve-compute': boolean, 'approve-model': boolean
  } })
  const isolation = opts['isolation-only']
  if (isolation && (!opts.pilot || command !== 'run' || opts.generated || opts.hybrid || opts['approve-model'])) {
    return fail('Isolation check requires a compute-only pilot.')
  }
  if (opts['supply-bwrap'] && (!opts.pilot || command !== 'run' || !(isolation || opts.hybrid))) {
    return fail('Supplying Bubblewrap requires an isolation or hybrid pilot.')
  }
  const localCap = Boolean(opts['accept-local-cap'])
  if (localCap && (!opts.pilot || !['plan','run'].includes(command))) {
    return fail('Local price checks require a bounded pilot.')
  }
  if (command === 'assess') {
    const id = opts['run-id']
    if (!/^[0-9a-f-]{36}$/.test(id ?? '')) throw Error()
    const load = name => JSON.parse(readFileSync('runs/' + id + '/' + name + '.json', 'utf8'))
    const report = assess(load('match'), load('fleet'))
    console.log(JSON.stringify(report))
    if (!report.passed) process.exitCode = 1
    return
  }
  if (opts.hybrid) opts.generated = true
  if (!process.env.COMPUTE_API_KEY) return fail('Set COMPUTE_API_KEY in the operator environment')
  if (opts.pilot && (process.env.COMPUTE_PLATFORM_URL || process.env.BENCHMARKS_PLATFORM_URL)) {
    return fail('Pilot requires the default ComputeSDK platform')
  }
  if (command === 'cleanup') return recover(opts['run-id'])
  const count = Number(opts.count ?? 4)
  const seed = Number(opts.seed ?? 1)
  const ceiling = opts['hourly-cap'] === undefined ? undefined : Number(opts['hourly-cap'])
  if (!['plan','run'].includes(command) || ![4,8,16,32].includes(count) ||
      !Number.isInteger(seed) || seed < 1 || seed > 0xffffffff ||
      (ceiling !== undefined && (!Number.isFinite(ceiling) || ceiling <= 0))) {
    return fail('Check command, count, seed or hourly cap in cloud/README.md')
  }
  if (opts.pilot && (!pilotCounts.includes(count) || (isolation && count !== 4))) {
    return fail('Pilot count must be 4, 8 or 16. Isolation requires 4.')
  }
  const pilot = opts.pilot ? pilotPlan(opts.hybrid, count) : null
  if (pilot && (ceiling !== pilot.hourlyCap || (opts.generated && !opts.hybrid))) {
    return fail('Invalid pilot configuration')
  }
  const model = pilot?.model ?? process.env.ROYALE_MODEL
  if (command === 'run' && (!opts['approve-compute'] || !ceiling ||
      (opts.generated && !opts['approve-model']))) return fail('Missing approval or hourly cap')
  const runId = randomUUID()
  const workers = roster(runId, count)
  let inference
  if (command === 'run' && opts.generated) {
    const config = pilot
      ? {
          model, key: process.env.OPENAI_API_KEY, gateway: 'openai',
          request: pilotTransport(fetch, pilot.count), strategyTokens: pilot.strategyTokens
        }
      : modelConfig(process.env)
    if (config.gateway === 'openai') {
      const error = await openAIAuthError(config)
      if (error) return fail(error + ' No workers requested.')
    }
    inference = broker({ ...config, ids: workers.map(w => w.id), hybrid: opts.hybrid })
  }
  let quote
  try {
    if (localCap) console.warn('Local price checks only. Creation can incur charges before validation.')
    quote = await plan(api, count, ceiling, {
      pilot: Boolean(pilot), diagnose: command === 'plan' && !localCap, localCap
    })
  } catch (error) {
    if (error instanceof PlanError) return fail('Plan stopped before launch.\n' + error.message)
    throw error
  }
  if (pilot) {
    if (!isolation) console.log(pilot)
    checkPilotQuote(quote, pilot)
  }
  const maxModelRequests = opts.hybrid ? count * 8 : opts.generated ? count : 0
  if (isolation) {
    console.log({ maxWorkers: 2, maxModelRequests: 0, atQuotedRatesUsd: quote.atQuotedRatesUsd / 2 })
  } else {
    console.log(quote)
    console.log({ count, seed, maxModelRequests, maxTurns: 64 })
  }
  if (command === 'plan') return

  let bubblewrap
  if (opts['supply-bwrap']) {
    try {
      bubblewrap = await downloadBubblewrap()
    } catch {
      return fail('Could not download and verify the pinned Debian package. No workers requested.')
    }
  }
  const dir = 'runs/' + runId
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  console.log('Private run ID', runId)
  const checkpoint = () => save(dir + '/fleet.json', workers)
  const controller = new AbortController()
  for (const event of ['SIGINT','SIGTERM']) process.once(event, () => controller.abort())
  checkpoint()
  const driver = fleet({
    api, workers, checkpoint, ceiling, seed, bubblewrap, advise: inference?.advise, signal: controller.signal,
    managedQuote: localCap ? quote : undefined
  })
  let replay, clean
  let phase = 'worker setup'
  try {
    if (isolation) {
      await driver.probeIsolation()
      return
    }
    await driver.prepare(inference?.strategy)
    phase = 'battle'
    replay = await play({ count, seed, mode: 'cloud', driver })
    phase = 'replay verification'
    verify(replay)
  } catch {
    for (const { id, provider, stage, probe } of driver.failures) {
      if (stage !== 'strategy generation') console.error([id, provider, probe, stage].filter(Boolean).join(' · '))
    }
    const failures = inference?.records.filter(r => r.type === 'generation' && r.status === 'failed') ?? []
    for (const record of failures) console.error('Strategy generation · ' + record.id + ' · ' + record.reason)
    if (driver.failures.filter(f => f.stage === 'strategy generation').length > failures.length) {
      console.error('Strategy generation stopped before a result was recorded.')
    }
    return fail('Stopped during ' + phase + '. Model slots used: ' + (inference?.records.length ?? 0))
  } finally {
    clean = await driver.close()
    save(dir + '/lifecycle.json', driver.lifecycle)
    save(dir + '/inference.json', inference?.records ?? [])
    if (driver.failures.length) save(dir + '/failures.json', driver.failures)
    if (!clean) fail('Inspect outstanding resources. Run cleanup with the private run ID.')
    else {
      console.log('Controller confirmed destroyed workers:', workers.filter(w => w.state === 'destroyed').length)
      if (isolation && !process.exitCode) console.log('Restricted baseline passed on E2B and Modal. No model calls.')
    }
  }
  replay.lifecycle = driver.lifecycle
  replay.execution = driver.execution
  if (inference) replay.model = model
  replay.hybrid = Boolean(opts.hybrid)
  replay.inference = inference?.records ?? []
  replay.recoveries = driver.recoveries
  replay.cleanupConfirmed = clean
  const digest = createHash('sha256').update(JSON.stringify(replay)).digest('hex')
  for (const worker of workers) worker.replayDigest = digest
  checkpoint()
  save(dir + '/match.json', replay)
  const report = assess(replay, workers)
  save(dir + '/verification.json', report)
  save(dir + '/metrics.json', { ...report.metrics, quotedComputeUsd: quote.atQuotedRatesUsd,
    billedComputeUsd: null, billedInferenceUsd: null })
  console.dir(report, { depth: null })
  if (!clean || !report.passed) process.exitCode = 1
}

function fail(message) {
  console.error(message)
  process.exitCode = 1
}

// SDK errors can contain request metadata. Do not forward raw exceptions to logs.
main().catch(() => fail('Cloud operation failed. Check provider configuration and private run state.'))
