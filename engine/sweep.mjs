// Fixed seeds make behavior changes visible without comparing wall times.
import { play, verify } from './index.mjs'

for (const count of [4, 8, 16, 32]) {
  const runs = 50
  let turns = 0
  let hits = 0
  let draws = 0
  let firstContact = 0
  let withContact = 0
  for (let seed = 1; seed <= runs; seed++) {
    const replay = await play({count, seed})
    verify(JSON.parse(JSON.stringify(replay)))
    turns += replay.frames.length - 1
    if (!replay.winner) draws++
    const attacks = replay.frames.filter(frame => frame.events.some(e => e.type === 'hit'))
    if (attacks.length) {
      firstContact += attacks[0].turn
      withContact++
    }
    hits += attacks.reduce((sum, frame) => sum + frame.events.filter(e => e.type === 'hit').length, 0)
  }
  console.log(JSON.stringify({
    mode: 'local', count, runs, draws, withContact,
    meanTurns: turns / runs,
    meanHits: hits / runs,
    meanFirstHitTurn: withContact ? firstContact / withContact : null
  }))
}
