import { timingReport, showTiming } from './timing.js'
import { validateLifecycle, fleetSummary } from './lifecycle.js'
import { createArena } from './arena.js'
import { colorOf } from './robots.js'
import { observation, verify } from '../engine/index.mjs'

const $ = (s) => document.querySelector(s)
const el = (id) => $('#' + id)
const text = (id, s) => {
  if (el(id).textContent !== s) el(id).textContent = s
}
const capture = location.hash === '#capture'
const reduced = matchMedia('(prefers-reduced-motion:reduce)').matches
let importedReplay = false
let replay,
  arena,
  t = 0,
  end,
  focus = null,
  selected = null,
  mode = reduced ? 'wide' : 'auto',
  playing = false,
  rate = 1,
  poster = true
const bot = (id) => replay.roster.find((b) => b.id === id)
const name = (id) => bot(id)?.name || 'Storm'
const icon = (i) =>
  `<svg viewBox="0 0 32 28" fill="currentColor" aria-hidden="true"><path d="M8 8 5 2m19 6 3-6" stroke="currentColor" stroke-width="2"/><rect x="2" y="6" width="28" height="20" rx="6"/><rect x="6" y="10" width="20" height="11" rx="4" fill="#121f35"/>${i % 3 === 1 ? '<circle cx="16" cy="15.5" r="3.6"/>' : '<rect x="10" y="13" width="3" height="5" rx="1"/><rect x="19" y="13" width="3" height="5" rx="1"/>'}</svg>`

function eventText(e) {
  switch (e.type) {
    case 'death':
      return name(e.target) + ' out  ·  ' + (e.actor ? name(e.actor) : e.cause)
    case 'hit':
      return name(e.actor) + ' → ' + name(e.target) + '  /  ' + e.damage + ' damage'
    case 'loot':
      return name(e.actor) + ' picked up ' + e.item
    case 'storm':
      return name(e.target) + ' lost ' + e.damage + ' HP to storm'
    case 'heal':
      return name(e.actor) + ' used a medkit'
  }
}
function inspect(frame, id) {
  const row = frame.bots.find((b) => b.id === id),
    before = replay.frames[frame.turn - 1]
  const decision = frame.decisions[id]
  text('identity', name(id) + ' · ' + id)
  text(
    'facts',
    `${row.hp} HP  ·  ${row.armor} armor  ·  ${row.medkits} kit\n${row.weapon ? 'Armed' : 'Unarmed'}  /  ${replay.mode === 'mock' ? 'Simulated' : bot(id).strategy}\nSeed ${replay.seed}  ·  Turn ${frame.turn}\nGame state verified`
  )
  text(
    'action',
    decision
      ? JSON.stringify(decision.action, null, 2) +
          '\n' +
          decision.status +
          (replay.mode === 'local' ? '' : ' · ' + decision.ms + ' ms')
      : frame.turn
        ? 'Eliminated'
        : 'Awaiting first turn'
  )
  text(
    'view',
    decision ? JSON.stringify(observation(before, id, replay.size), null, 2) : 'No decision this turn'
  )
  text('feed', frame.events.map(eventText).join('\n') || 'No encounters')
  const rows =
    replay.mode === 'cloud' ? replay.lifecycle.filter((e) => e.id === id && e.turn <= frame.turn) : []
  text(
    'log',
    replay.mode === 'local'
      ? 'Scripted local bot. No remote sandbox or language model used.'
      : replay.mode === 'mock'
        ? 'Simulated transport.'
        : 'Recorded metadata · unverified origin\n' +
          (Array.isArray(replay.recoveries) && replay.recoveries.some(r => r?.id === id && r.turn <= frame.turn)
            ? 'Fallback strategy active\n' : '') +
          rows.map((e) => e.provider + ' · ' + e.type + ' · ' + e.ms + ' ms').join('\n')
  )
}
let lastCard = ''
function draw() {
  if (selected && !replay.frames[Math.min(end, Math.floor(t))].bots.find((b) => b.id === selected)?.hp)
    reset()
  const { frame, actor, other, projected, wide } = arena.draw(t, mode, selected, poster)
  focus = actor
  const row = frame.bots.find((b) => b.id === actor)
  const idx = replay.roster.indexOf(bot(actor))
  const tag = el('tag'),
    j = replay.roster.findIndex((b) => b.id === other)
  const point = projected[j]
  tag.hidden =
    wide ||
    !point ||
    !frame.bots[j].hp ||
    point.z > 1 ||
    Math.abs(point.x) > 0.86 ||
    Math.abs(point.y) > 0.72
  if (!tag.hidden) {
    text('tag', name(other))
    tag.style.left = (point.x + 1) * 50 + '%'
    tag.style.top = (1 - point.y) * 50 + '%'
    tag.style.setProperty('--health', frame.bots[j].hp + '%')
    tag.style.setProperty('--bot', colorOf(j))
  }
  const turn = frame.turn
  el('seek').value = t
  el('result').hidden = t < end
  if (lastCard === actor + '/' + turn + '/' + Math.floor(t)) return
  lastCard = actor + '/' + turn + '/' + Math.floor(t)
  frame.bots.forEach((b, i) => {
    const button = el('roster').children[i]
    button.className = (b.hp ? '' : 'out ') + (b.id === actor ? 'selected' : '')
    button.title = name(b.id) + ' · ' + b.hp + ' HP'
    button.setAttribute('aria-label', button.title)
  })
  const n = frame.bots.filter((b) => b.hp).length
  if (replay.mode === 'cloud') text('totals', fleetSummary(replay, turn))
  text('alive', n + ' ALIVE')
  text('stamp', 'T ' + String(turn).padStart(2, '0') + ' / ' + end)
  text('hp', row.hp ? row.hp + ' HP' : 'OUT')
  text('name', name(actor))
  el('avatar').innerHTML = icon(idx)
  el('avatar').style.setProperty('--bot', colorOf(idx))
  const action = replay.frames[Math.min(end, Math.floor(t) + 1)].decisions[actor]?.action
  const state =
    action?.type === 'attack'
      ? 'Attacked ' + name(action.target)
      : { move: 'Moving', heal: 'Healing', wait: 'Holding' }[action?.type] || 'Ready'
  const provider =
    replay.mode === 'cloud'
      ? replay.execution?.find((e) => e.id === actor)?.provider || 'Unknown'
      : replay.mode === 'mock'
        ? 'Simulated'
        : bot(actor).strategy
  text('caption', actor + '  /  ' + provider + '  ·  ' + (row.hp ? state : 'Eliminated'))
  const death = replay.frames
    .slice(Math.max(0, turn - 1), turn + 1)
    .flatMap((f) => f.events)
    .filter((e) => e.type === 'death')
    .at(-1)
  text('news', death && turn !== end ? eventText(death) : '')

  if (turn === end) {
    const outcome = replay.winner ? name(replay.winner) + ' wins' : 'Draw'
    const cloud = replay.mode === 'cloud'
    const degraded = cloud && (
      importedReplay ||
      replay.cleanupConfirmed !== true ||
      !Array.isArray(replay.recoveries) || replay.recoveries.length ||
      !Array.isArray(replay.inference) || replay.inference.some(record => record?.status !== 'ok') ||
      replay.lifecycle.filter(event => event.type === 'destroyed').length !== replay.roster.length ||
      replay.frames.some(frame => Object.values(frame.decisions).some(d => d.status !== 'ok' || d.ms > 6000))
    )
    $('#result strong').textContent = degraded ? 'No official result' : outcome
    $('#result span').textContent =
      replay.roster.length + ' robots  /  ' + turn + ' turns  /  ' + (cloud ? 'unverified cloud log' : replay.mode)
  }
  if (!$('aside').hidden) inspect(frame, actor)
}
function setPlaying(v) {
  playing = v
  el('play').innerHTML =
    '<svg viewBox="0 0 20 20" fill="currentColor"><path d="' +
    (v ? 'M4 2h4v16H4zm8 0h4v16h-4z' : 'M4 2l14 8-14 8z') +
    '"/></svg>'
  el('play').setAttribute('aria-label', v ? 'Pause' : 'Play')
}
function reset() {
  selected = null
  mode = reduced ? 'wide' : 'auto'
  text('camera', mode === 'wide' ? 'Tactical' : 'Director')
}
function follow(id) {
  selected = id
  mode = 'follow'
  poster = false
  text('camera', 'Following')
  draw()
}
function load(r, imported = false) {
  verify(r)
  if (r.mode === 'cloud') validateLifecycle(r)
  // Imported files have no trusted export step or private fleet manifest.
  importedReplay = imported
  el('save').disabled = imported
  el('save').title = imported ? 'Only the bundled replay is available for export' : ''
  el('fleet').hidden = r.mode !== 'cloud'
  const timing = !imported && timingReport(r)
  el('timings').hidden = !timing || capture
  el('timings').onclick = timing ? () => {
    setPlaying(false)
    showTiming(timing)
  } : null
  arena?.dispose()
  replay = r
  end = r.frames.length - 1
  arena = createArena(el('stage'), r, capture)
  el('seek').max = end
  el('roster').replaceChildren()
  el('roster').className = r.roster.length > 8 ? 'large' : ''
  r.roster.forEach((b, i) => {
    const button = document.createElement('button')
    button.innerHTML = icon(i)
    button.style.setProperty('--bot', colorOf(i))
    button.onclick = () => follow(b.id)
    el('roster').append(button)
  })
  text('mode', r.mode === 'cloud' ? 'CLOUD LOG*' : r.mode.toUpperCase() + ' REPLAY')
  $('aside').hidden = true
  reset()
  lastCard = ''
  setPlaying(false)
  poster = true
  const hero =
    r.frames.find((f) => f.turn >= 5 && f.events.some((e) => e.actor === 'S01' && e.type === 'hit')) ||
    r.frames.find((f) => f.events.some((e) => e.type === 'hit'))
  t = hero ? hero.turn - 0.49 : 0
  draw()
}
function seek(value) {
  poster = false
  t = Math.min(end, Math.max(0, value))
  draw()
}
function toggle() {
  if (t >= end || poster) seek(0)
  setPlaying(!playing)
}
function details() {
  setPlaying(false)
  $('aside').hidden = false
  lastCard = ''
  draw()
}
el('play').onclick = toggle
el('info').onclick = el('card').onclick = details
el('close').onclick = () => {
  $('aside').hidden = true
}
el('reset').onclick = () => {
  $('aside').hidden = true
  reset()
  seek(0)
  setPlaying(true)
}
el('seek').oninput = (e) => {
  setPlaying(false)
  seek(+e.target.value)
}
el('back').onclick = () => {
  setPlaying(false)
  seek(Math.ceil(t) - 1)
}
el('next').onclick = () => {
  setPlaying(false)
  seek(Math.floor(t) + 1)
}
el('speed').onclick = () => {
  rate = rate === 2 ? 0.5 : rate * 2
  text('speed', rate + '×')
}
el('camera').onclick = () => {
  mode = mode === 'auto' ? 'wide' : 'auto'
  selected = null
  poster = false
  text('camera', mode === 'auto' ? 'Director' : 'Tactical')
  draw()
}
el('stage').onclick = (e) => {
  const id = arena.pick(e.clientX, e.clientY)
  if (id) follow(id)
  else toggle()
}
el('save').onclick = () => {
  if (importedReplay) return
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([JSON.stringify(replay)], { type: 'application/json' }))
  a.download = 'royale-' + replay.seed + '.json'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}
el('load').onclick = () => el('file').click()
el('file').onchange = async (e) => {
  const file = e.target.files[0]
  if (!file) return
  try {
    if (file.size > 5000000) throw Error()
    load(JSON.parse(await file.text()), true)
  } catch {
    showError('Could not verify this replay. Choose a valid match JSON.')
  }
  e.target.value = ''
}
function showError(s) {
  text('error', s)
  el('error').hidden = false
  setTimeout(() => (el('error').hidden = true), 5500)
}
window.onkeydown = (e) => {
  if (el('timing').open) return
  if (e.key === 'Escape') $('aside').hidden = true
  if (e.target.matches('input,button,summary')) return
  if (e.code === 'Space') {
    e.preventDefault()
    toggle()
  }
  if (e.key === 'ArrowLeft') el('back').click()
  if (e.key === 'ArrowRight') el('next').click()
}
window.onresize = () => {
  arena?.resize()
  if (arena) draw()
}
let previous = 0
function tick(ms) {
  if (playing) {
    const busy = replay.frames[Math.floor(t) + 1]?.events.some((e) => e.type === 'hit')
    seek(t + Math.min(0.17, (ms - previous) / 1000) * rate * (busy ? 0.72 : 1.85))
    if (t === end) setPlaying(false)
  }
  previous = ms
  requestAnimationFrame(tick)
}
try {
  if (capture) document.body.classList.add('capture')
  load(BUILTIN_REPLAY)
  if (!capture) requestAnimationFrame(tick)
  window.renderTurn = (value) => {
    poster = false
    t = value
    draw()
  }
} catch (e) {
  text('error', 'This viewer needs WebGL 2. Open in a recent desktop browser.')
  el('error').hidden = false
  throw e
}
