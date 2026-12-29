// Reconstruct only what the file reports. A death does not imply successful teardown.
const transitions = {
  unknown: ['ready'],
  ready: ['destroying'],
  destroying: ['destroyed', 'unresolved'],
  unresolved: ['destroying'],
  destroyed: []
}

export function validateLifecycle({ roster, frames, lifecycle, execution = [] }) {
  const ids = new Set(roster.map((bot) => bot.id))
  const placements = new Map()
  const previous = new Map()
  if (!Array.isArray(lifecycle) || !Array.isArray(execution)) throw Error('Missing records')
  function checkPlacement({ id, provider }) {
    if (
      !ids.has(id) ||
      !['e2b', 'modal'].includes(provider) ||
      (placements.has(id) && placements.get(id) !== provider)
    )
      throw Error('Invalid placement')
    placements.set(id, provider)
  }
  for (const entry of execution) {
    if (placements.has(entry.id)) throw Error('Repeated placement')
    checkPlacement(entry)
  }
  for (const event of lifecycle) {
    checkPlacement(event)
    const { id, type, turn, ms } = event
    const last = previous.get(id)
    if (
      !transitions[last?.type ?? 'unknown'].includes(type) ||
      !Number.isSafeInteger(ms) ||
      ms < (last?.ms ?? 0) ||
      !Number.isInteger(turn) ||
      turn < (last?.turn ?? 0) ||
      turn >= frames.length ||
      (type === 'ready' && turn !== 0)
    )
      throw Error('Invalid lifecycle')
    previous.set(id, event)
  }
}

export function fleetSummary(replay, turn) {
  const states = new Map()
  for (const event of replay.lifecycle) {
    if (event.turn <= turn) states.set(event.id, event.type)
  }
  const counts = { ready: 0, destroying: 0, destroyed: 0, unresolved: 0 }
  for (const type of states.values()) counts[type]++
  const unknown = replay.roster.length - states.size
  const parts = [counts.ready + ' ready', counts.destroyed + ' destroyed']
  if (counts.destroying) parts.push(counts.destroying + ' pending')
  if (counts.unresolved) parts.push(counts.unresolved + ' unresolved')
  if (unknown) parts.push(unknown + ' unknown')
  return parts.join(' · ')
}
