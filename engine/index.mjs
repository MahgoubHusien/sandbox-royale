import { initial, observation, resolve, result, distance, radius } from './rules.mjs'
export { observation }

const names = 'Viper Ghost Atlas Nova Echo Flint Pearl Bolt Sable Dune Cinder Ion Pilot Kiwi Tide Jet Comet Aspen Quartz Vega Gizmo Blaze Arrow Zinc Mango Surf Finch Onyx Mako Coral Sol Pike'.split(' ')
const styles = ['Hunter', 'Scavenger', 'Sentinel', 'Skirmisher']
const directions = [['N',0,-1], ['S',0,1], ['W',-1,0], ['E',1,0]]

function choose({self, loot, visible, zone, size, turn}) {
  const index = Number(self.id.slice(1)) - 1
  const style = styles[index % styles.length]
  const range = self.weapon ? 4 : 1
  const fromMe = (a,b) => distance(a,self) - distance(b,self)
  const rivals = visible.slice().sort(fromMe)
  const inRange = rivals.filter(b => distance(self,b) <= range)
  if (style === 'Hunter') inRange.sort((a,b) => a.hp - b.hp)
  if (self.hp <= 55 && self.medkits && (!inRange.length || inRange[0].hp > 30)) return {type:'heal'}
  if (inRange.length && (radius(zone,self) <= zone.radius || self.hp > 25)) {
    return {type:'attack', target: inRange[0].id}
  }
  const gear = loot.filter(item => (
    (item.type === 'weapon' && !self.weapon) ||
    (item.type === 'armor' && !self.armor) ||
    (item.type === 'medkit' && !self.medkits)
  ) && radius(item,zone) < zone.radius).sort(fromMe)
  if (style === 'Scavenger') gear.sort((a,b) => Number(b.type === 'weapon') - Number(a.type === 'weapon'))
  const hunt = style === 'Hunter' || (style === 'Skirmisher' && self.weapon)
  // Fighters without a visible target patrol different points along the ring.
  const angle = index * 2.4 + turn * 0.14
  const orbit = Math.min(size / 3, Math.max(0, zone.radius - 2))
  const patrol = {x: zone.x + orbit * Math.cos(angle), y: zone.y + orbit * Math.sin(angle)}
  const danger = radius(zone,self) >= zone.radius - 1
  const destination = danger ? zone
    : (hunt && rivals[0]) || gear[0] || (style !== 'Sentinel' && rivals[0]) || patrol
  const vacant = directions.map(([direction, dx, dy]) => ({
    direction, x: self.x + dx, y: self.y + dy
  })).filter(p => p.x >= 0 && p.x < size && p.y >= 0 && p.y < size && !rivals.some(b => !distance(p,b)))
  const cost = p => radius(destination,p) + 2 * Math.max(0, radius(zone,p) - zone.radius)
  if (!vacant.length || (zone.radius <= 1 && !distance(self,zone))) return {type:'wait'}
  const pick = (turn + index) % vacant.length
  const ranked = [...vacant.slice(pick), ...vacant.slice(0,pick)].sort((a,b) => cost(a) - cost(b))
  return {type:'move', direction: ranked[0].direction}
}

function localDecisions(views) {
  return Object.fromEntries(views.map(view => [view.self.id, {action: choose(view), ms: 0, status: 'ok'}]))
}

function start(count, seed, mode) {
  if (!['local','cloud','mock'].includes(mode)) throw new Error('Unknown execution mode')
  const {frame, size} = initial(count, seed)
  const roster = frame.bots.map(({id},i) => ({
    id, name: names[i], strategy: mode === 'local' ? styles[i % styles.length] : 'Remote Python'
  }))
  return {version: 1, mode, seed, size, roster, frames: [frame], winner: null, lifecycle: []}
}

function views(frame, size) {
  return frame.bots.filter(b => b.hp).map(b => observation(frame, b.id, size))
}

export async function play({count = 8, seed = 42, mode = 'local', driver} = {}) {
  if (mode === 'local' ? driver != null : typeof driver?.decide !== 'function') {
    throw new Error('External drivers require mock or cloud mode')
  }
  const replay = start(count, seed, mode)
  let frame = replay.frames[0]
  while (result(frame) === undefined) {
    const inputs = views(frame, replay.size)
    const outputs = driver ? await driver.decide(inputs, frame.turn + 1) : localDecisions(inputs)
    frame = resolve(replay, outputs)
    if (!Object.values(frame.decisions).some(d => d.status === 'ok')) throw new Error('All drivers failed')
    replay.frames.push(frame)
    const deaths = frame.events.filter(e => e.type === 'death')
    if (driver?.retire) await Promise.all(deaths.map(e => driver.retire(e.target, frame.turn)))
  }
  replay.winner = result(frame)
  return replay
}

function equal(a,b) {
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every(k => Object.hasOwn(b,k) && equal(a[k],b[k]))
}

// Rebuild every state from the seed and accepted actions, independent of recorded positions.
export function verify(replay) {
  if (replay.version !== 1 || !Array.isArray(replay.roster) || !Array.isArray(replay.frames)) {
    throw new Error('Unsupported replay')
  }
  const expected = start(replay.roster.length, replay.seed, replay.mode)
  if (expected.size !== replay.size || !equal(expected.roster, replay.roster)) throw new Error('Roster or size mismatch')
  let frame = expected.frames[0]
  for (const recorded of replay.frames) {
    if (!equal(frame, recorded)) throw new Error('Frame mismatch at turn ' + frame.turn)
    if (frame.turn + 1 === replay.frames.length) break
    if (result(frame) !== undefined) throw new Error('Extra turns after match end')
    const decisions = replay.mode === 'local'
      ? localDecisions(views(frame, expected.size))
      : replay.frames[frame.turn + 1].decisions
    frame = resolve(expected, decisions)
    if (!Object.values(frame.decisions).some(d => d.status === 'ok')) throw new Error('All drivers failed')
    expected.frames.push(frame)
  }
  if (result(frame) === undefined || result(frame) !== replay.winner) throw new Error('Incomplete replay or winner mismatch')
  return true
}
