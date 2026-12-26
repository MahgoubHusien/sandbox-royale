// The server owns every state transition. Positions are integer cells.
const sizes = new Map([[4, 15], [8, 19], [16, 25], [32, 31]])
const steps = new Map([['N', [0, -1]], ['E', [1, 0]], ['S', [0, 1]], ['W', [-1, 0]]])
export const MAX_TURN = 64
export const distance = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y)
export const radius = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)
const key = p => p.x + ',' + p.y

function randomSource(seed) {
  let n = seed
  return () => {
    n = (Math.imul(n, 1664525) + 1013904223) >>> 0
    return n / 2 ** 32
  }
}

export function zoneAt(size, seed, turn) {
  const center = (size - 1) / 2
  const progress = Math.min(1, Math.max(0, (turn - 8) / 46))
  const shift = Math.floor(size / 7)
  return {
    x: center + Math.round(shift * (seed & 1 ? 1 : -1) * progress),
    y: center + Math.round(shift * (seed & 2 ? 1 : -1) * progress),
    radius: Math.ceil(Math.SQRT2 * center) * (1 - progress)
  }
}

export function initial(count, seed) {
  const size = sizes.get(count)
  if (!size || !Number.isInteger(seed) || seed < 1 || seed > 0xffffffff) {
    throw new Error('Expected 4, 8, 16 or 32 fighters and a positive 32-bit seed')
  }
  const random = randomSource(seed)
  const center = (size - 1) / 2
  const start = random() * Math.PI * 2
  const bots = Array.from({length: count}, (_, i) => {
    const theta = start + i * 2 * Math.PI / count
    return {
      id: 'S' + String(i + 1).padStart(2, '0'),
      x: center + Math.round((center - 1) * Math.cos(theta)),
      y: center + Math.round((center - 1) * Math.sin(theta)),
      hp: 100, weapon: false, armor: 0, medkits: 0
    }
  })
  const occupied = new Set(bots.map(key))
  const loot = []
  while (loot.length < count * 2) {
    const cell = {x: Math.floor(random() * size), y: Math.floor(random() * size)}
    if (occupied.has(key(cell)) || radius(cell, {x: center, y: center}) > center) continue
    occupied.add(key(cell))
    loot.push({...cell, type: ['weapon', 'armor', 'medkit'][loot.length % 3]})
  }
  const frame = {turn: 0, bots, loot, zone: zoneAt(size, seed, 0), decisions: {}, events: []}
  return {size, frame}
}

// Do not expose mutable references, even to the trusted local driver.
export function observation(frame, id, size) {
  const self = frame.bots.find(b => b.id === id && b.hp)
  if (!self) throw new Error('No living fighter with this ID')
  const nearby = item => distance(item, self) <= 6
  return structuredClone({
    turn: frame.turn + 1, size, self, zone: frame.zone,
    visible: frame.bots.filter(b => b.id !== id && b.hp && nearby(b)),
    loot: frame.loot.filter(nearby)
  })
}

const statuses = new Set(['ok', 'timeout', 'retired', 'error', 'invalid'])
const allowed = {move: 'direction', attack: 'target', heal: null, wait: null}

export function sanitize(decision) {
  const ms = Number.isFinite(decision?.ms) && decision.ms >= 0 ? decision.ms : 0
  const wait = status => ({status, ms, action: {type: 'wait'}})
  if (!statuses.has(decision?.status)) return wait('invalid')
  if (decision.status !== 'ok') return wait(decision.status)
  const action = decision.action
  if (typeof action?.type !== 'string' || !Object.hasOwn(allowed, action.type)) return wait('invalid')
  const field = allowed[action.type]
  if (Object.keys(action).length !== (field ? 2 : 1)) return wait('invalid')
  if (field === 'direction' && !steps.has(action.direction)) return wait('invalid')
  if (field === 'target' && !(typeof action.target === 'string' && /^S(0[1-9]|[12]\d|3[0-2])$/.test(action.target))) return wait('invalid')
  return {status: 'ok', ms, action: field ? {type: action.type, [field]: action[field]} : {type: action.type}}
}

function collect(bot, loot, events) {
  const index = loot.findIndex(item => item.x === bot.x && item.y === bot.y && (
    (item.type === 'weapon' && !bot.weapon) ||
    (item.type === 'armor' && !bot.armor) ||
    (item.type === 'medkit' && !bot.medkits)
  ))
  if (index === -1) return
  const [item] = loot.splice(index, 1)
  if (item.type === 'weapon') bot.weapon = true
  if (item.type === 'armor') bot.armor = 40
  if (item.type === 'medkit') bot.medkits = 1
  events.push({type: 'loot', actor: bot.id, item: item.type})
}

function failedThreeTimes(frames, id, status) {
  return status !== 'ok' && frames.length >= 3 &&
    frames.at(-1).decisions[id].status !== 'ok' && frames.at(-2).decisions[id].status !== 'ok'
}

export function resolve({frames, size, seed}, outputs) {
  const previous = frames.at(-1)
  const turn = previous.turn + 1
  const zone = zoneAt(size, seed, turn)
  const bots = previous.bots.map(bot => ({...bot}))
  const loot = previous.loot.slice()
  const living = bots.filter(bot => bot.hp > 0)
  const decisions = {}
  const events = []
  const occupied = new Set(living.map(key))
  const destinations = new Map()
  const hits = new Map()
  const retired = new Set()

  // Lock targets before moving anything. Contested cells stay empty.
  for (const bot of living) {
    const {id} = bot
    const decision = sanitize(outputs?.[id])
    decisions[id] = decision
    const {action, status} = decision
    if (status === 'retired' || failedThreeTimes(frames, id, status)) retired.add(id)
    if (action.type === 'move') {
      const [dx, dy] = steps.get(action.direction)
      const cell = {x: bot.x + dx, y: bot.y + dy}
      const k = key(cell)
      if (cell.x < 0 || cell.y < 0 || cell.x >= size || cell.y >= size || occupied.has(k)) continue
      destinations.set(k, destinations.has(k) ? null : {bot, cell})
    }
    if (action.type === 'attack') {
      const target = living.find(b => b.id === action.target)
      if (!target || target === bot || distance(bot, target) > (bot.weapon ? 4 : 1)) continue
      const damage = bot.weapon ? 30 : 20
      if (!hits.has(target.id)) hits.set(target.id, [])
      hits.get(target.id).push({type: 'hit', actor: id, target: target.id, damage})
    }
  }
  for (const move of destinations.values()) {
    if (move) Object.assign(move.bot, move.cell)
  }
  for (const bot of living) {
    const {id} = bot
    if (decisions[id].action.type === 'heal' && bot.medkits && bot.hp < 100) {
      bot.hp = Math.min(100, bot.hp + 35)
      bot.medkits--
      events.push({type: 'heal', actor: id})
    }
    collect(bot, loot, events)
  }
  for (const bot of living) {
    const {id, x, y} = bot
    const strikes = hits.get(id) ?? []
    events.push(...strikes)
    const incoming = strikes.reduce((n, hit) => n + hit.damage, 0)
    bot.hp = Math.max(0, bot.hp - Math.max(0, incoming - bot.armor))
    bot.armor = Math.max(0, bot.armor - incoming)
    let cause = 'combat'
    if (retired.has(id)) {
      bot.hp = 0
      cause = 'retired'
    } else if (bot.hp && radius(bot, zone) > zone.radius) {
      const damage = Math.min(bot.hp, turn < 32 ? 4 : turn < 48 ? 10 : 25)
      bot.hp -= damage
      events.push({type: 'storm', target: id, damage})
      cause = 'storm'
    }
    if (!bot.hp) {
      // Multiple simultaneous attackers share the elimination.
      const actor = cause === 'combat' && strikes.length === 1 ? strikes[0].actor : null
      events.push({type: 'death', target: id, actor, cause})
      if (bot.weapon) loot.push({x, y, type: 'weapon'})
      if (bot.medkits) loot.push({x, y, type: 'medkit'})
      Object.assign(bot, {weapon: false, armor: 0, medkits: 0})
    }
  }
  return {turn, bots, loot, zone, decisions, events}
}

export function result(frame) {
  const alive = frame.bots.filter(b => b.hp > 0)
  if (!alive.length) return null
  if (alive.length === 1) return alive[0].id
  if (frame.turn >= MAX_TURN) return null
  return undefined
}
