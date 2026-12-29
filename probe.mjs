import { compute } from 'computesdk'
import { refusal } from './cloud/diagnose.mjs'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout as sleep } from 'node:timers/promises'
const exec = promisify(execFile)
const script = readFileSync(new URL('./counter.py', import.meta.url), 'utf8')
const providers = ['e2b', 'modal', 'e2b', 'modal']
const api = compute.instances
const options = (name) => ({ only: [name], size: 'small', timeout: 600000, minLifetimeMs: 600000 })
const check = (ok, msg) => {
  if (!ok) throw Error(msg)
}
export function host(info) {
  const provider = info.provider === 'platform' ? info.metadata?.provider : info.provider
  return providers.includes(provider) ? provider : undefined
}
export async function batch(items, fn) {
  const results = await Promise.allSettled(items.map(async (x) => fn(x)))
  const bad = results.find((x) => x.status === 'rejected')
  if (bad) throw bad.reason
}
export function validate(w, t, result) {
  if (w.alias === 'D' && t === 50) {
    check(result.exitCode === 42 && result.stderr.trim() === 'EXPECTED_FAULT', 'fault not confirmed')
    return 'expected failure'
  }
  check(result.exitCode === 0, 'command failed')
  const data = JSON.parse(result.stdout)
  check(data.owner === w.alias && data.count === t, 'wrong owner or sequence')
  return 'ok'
}
function save(path, data) {
  writeFileSync(path + '.tmp', JSON.stringify(data, null, 2) + '\n', { mode: 0o600, flush: true })
  renameSync(path + '.tmp', path)
}
const amount = (value) => Number.isFinite(value) && value >= 0 ? value : undefined

export async function plan(client = api) {
  let ok = true
  for (const name of providers.slice(0, 2)) {
    const p = await client.plan(options(name))
    const confirmed = p.ok === true && p.placement?.provider === name
    const rate = p.rate
    // Provider responses may include private account data, even in errors.
    console.log({
      requested: name,
      quantity: 2,
      placement: confirmed ? name : undefined,
      ok: confirmed,
      reason: confirmed ? undefined : refusal(p.reason),
      rate: amount(rate?.usd) !== undefined && ['second', 'minute', 'hour'].includes(rate.per)
        ? { usd: rate.usd, per: rate.per } : undefined,
      estimatedUsdEach: amount(p.estimatedCostUsd),
      holdUsdEach: amount(p.requiredHoldUsd)
    })
    ok &&= confirmed
  }
  check(ok, 'Placement unavailable or unconfirmed')
}
async function step(w, t, box) {
  if (box) {
    // The arguments come only from the fixed internal roster and integer turn.
    const cmd =
      'mkdir -p /tmp/royale && cd /tmp/royale && python3 - ' +
      w.alias +
      ' ' +
      t +
      " <<'PY'\n" +
      script +
      '\nPY'
    return box.runCommand(cmd, { timeout: 5000 })
  }
  try {
    const r = await exec('python3', ['-c', script, w.alias, String(t)], {
      cwd: w.dir,
      timeout: 5000,
      // Apple's Python launcher can add warnings to the expected fault without TMPDIR.
      env: { PATH: process.env.PATH, TMPDIR: w.dir }
    })
    return { ...r, exitCode: 0 }
  } catch (e) {
    return { exitCode: e.code, stderr: e.stderr }
  }
}
const usableId = (id) => typeof id === 'string' && id.length > 0 && !/\s/.test(id)

export async function retire(w, box, commit, api) {
  if (w.cleaned) return
  if (w.dir) rmSync(w.dir, { recursive: true, force: true })
  else if (w.id) {
    check(usableId(w.id), 'Invalid counter worker ID')
    const current = box ?? (await api.getById(w.id))
    check(
      current?.instanceId === w.id && w.label && (await current.getInfo()).metadata?.label === w.label,
      'Ownership mismatch'
    )
    await api.destroy(w.id)
    // A delete response alone is insufficient evidence of termination.
    for (let n = 0; n < 6; n++) {
      if (box) {
        const info = await box.getInfo().catch(() => null)
        if (info?.metadata?.platformStatus === 'destroyed' && info.status === 'stopped') {
          w.confirmation = 'destroyed status'
          break
        }
      }
      const live = await api.list()
      if (!live.some((x) => x.instanceId === w.id)) {
        w.confirmation = 'delete acknowledged and absent from running list'
        break
      }
      await sleep(1000)
    }
    check(w.confirmation, 'cleanup unresolved')
  } else if (w.pending || w.label) throw Error('unknown creation outcome, inspect run label in dashboard')
  else return
  w.cleaned = true
  commit()
}
export async function run(cloud, client = api, root = 'runs') {
  const id = randomUUID(),
    dir = root + '/' + id
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const roster = providers.map((provider, i) => ({
    alias: 'ABCD'[i],
    requested: cloud ? provider : 'local',
    count: 0
  }))
  const m = { id, cloud, roster },
    boxes = new Map(),
    events = []
  const commit = () => save(dir + '/private.json', m)
  const start = performance.now()
  let stop = false,
    complete = false
  for (const signal of ['SIGINT', 'SIGTERM'])
    process.once(signal, () => {
      stop = true
    })
  if (client === api) console.log('Run', id, cloud ? 'cloud' : 'local processes only')
  commit()
  try {
    await batch(roster, async (w) => {
      if (!cloud) {
        w.dir = mkdtempSync(tmpdir() + '/royale-')
        return
      }
      const label = 'royale-' + id + '-' + w.alias
      w.pending = true
      w.label = label
      commit()
      const b = await client.create({ ...options(w.requested), label, idempotencyKey: label })
      // Leave the creation pending if a provider returned no usable handle.
      const handle = b?.instanceId
      check(usableId(handle), 'Missing counter worker ID')
      w.id = handle
      w.pending = false
      boxes.set(w.alias, b)
      commit()
      const info = await b.getInfo()
      check(info.metadata?.label === label, 'Ownership mismatch')
      w.actual = host(info)
      w.timeout = info.timeout
      commit()
      check(
        w.actual === w.requested && info.status === 'running' && w.timeout === 600000,
        'placement or timeout mismatch'
      )
    })
    if (cloud) check(new Set(roster.map((w) => w.id)).size === 4, 'duplicate handles')
    for (let t = 1; t <= 100; t++) {
      check(!stop && performance.now() - start < 480000, 'stopped or run budget reached')
      await batch(
        roster.filter((w) => !w.cleaned),
        async (w) => {
          const then = performance.now()
          const r = await step(w, t, boxes.get(w.alias))
          const status = validate(w, t, r)
          events.push({ alias: w.alias, turn: t, status, ms: Math.round(performance.now() - then) })
          if (status === 'ok') w.count++
        }
      )
      if (t === 50) await retire(roster[3], boxes.get('D'), commit, client)
      if (t % 25 === 0)
        console.log(
          'Round',
          t,
          roster.map((x) => x.count)
        )
    }
    complete = true
  } finally {
    const cleanup = await Promise.allSettled(
      roster.map((w) => retire(w, boxes.get(w.alias), commit, client))
    )
    commit()
    const passed = complete && roster.every((w) => w.cleaned)
    const ms = events.map((e) => e.ms).sort((a, b) => a - b)
    const summary = {
      mode: client !== api ? 'mock' : cloud ? 'cloud' : 'local subprocesses, no isolation claim',
      passed,
      elapsedMs: Math.round(performance.now() - start),
      attempts: events.length,
      successful: events.filter((e) => e.status === 'ok').length,
      expectedFailures: events.filter((e) => e.status === 'expected failure').length,
      p50Ms: ms[Math.ceil(ms.length * 0.5) - 1],
      p95Ms: ms[Math.ceil(ms.length * 0.95) - 1],
      workers: roster.map(({ alias, actual, count, cleaned, confirmation }) => ({
        alias,
        actual,
        count,
        cleaned,
        confirmation
      }))
    }
    save(dir + '/report.json', { summary, events })
    console.log(summary)
    check(
      cleanup.every((x) => x.status === 'fulfilled'),
      'cleanup needs review'
    )
  }
}
async function main() {
  const [mode, arg] = process.argv.slice(2)
  if (mode === 'local') return run(false)
  check(['plan', 'cloud', 'cleanup'].includes(mode), 'Use local, plan, cloud or cleanup')
  check(process.env.COMPUTE_API_KEY, 'Missing COMPUTE_API_KEY')
  if (mode === 'cleanup') {
    check(/^[a-f0-9-]{36}$/.test(arg), 'Supply run UUID')
    const path = 'runs/' + arg + '/private.json',
      m = JSON.parse(readFileSync(path))
    check(m.cloud && m.id === arg, 'Not a cloud run')
    check(Array.isArray(m.roster) && m.roster.length === 4, 'Invalid manifest')
    m.roster.forEach((w, i) =>
      check(
        w.alias === 'ABCD'[i] && (!w.id || w.label === 'royale-' + arg + '-' + w.alias),
        'Invalid ownership label'
      )
    )
    return batch(m.roster, (w) =>
      retire(
        { ...w, dir: undefined },
        null,
        () => {
          w.cleaned = true
          save(path, m)
        },
        api
      )
    )
  }
  if (mode === 'cloud')
    check(arg === '--approve-cost', 'Review plan first, then explicitly approve cost')
  await plan()
  if (mode === 'cloud') await run(true)
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
  main().catch(() => {
    console.error('Probe failed. Review private run state and provider configuration.')
    process.exitCode = 1
  })
