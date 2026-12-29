import {mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import {dirname} from 'node:path'
import {parseArgs} from 'node:util'
import {play, verify} from './index.mjs'

const [command, ...args] = process.argv.slice(2)
let replay
try {
  if (command === 'play') {
    const {values} = parseArgs({
      args,
      options: {
        count: {type: 'string', default: '8'},
        seed: {type: 'string', default: '317'},
        out: {type: 'string', default: 'runs/demo.json'}
      }
    })
    replay = await play({count: Number(values.count), seed: Number(values.seed)})
    verify(replay)
    mkdirSync(dirname(values.out), {recursive: true})
    writeFileSync(values.out, JSON.stringify(replay) + '\n')
    console.log('Local replay saved.')
  } else if (command === 'verify' && args.length === 1) {
    replay = JSON.parse(readFileSync(args[0], 'utf8'))
    verify(replay)
  } else {
    console.error('Use play [--count 8 --seed 262 --out runs/demo.json] or verify <file>')
    process.exit(1)
  }
} catch {
  // Native errors can include a private filename or excerpts of the input.
  console.error(command === 'play'
    ? 'Local replay creation failed. Check the options and output directory.'
    : 'Replay verification failed. Check the file and recorded game state.')
  process.exit(1)
}

console.log({
  verified: 'game state and outcome only',
  mode: replay.mode,
  seed: replay.seed,
  count: replay.roster.length,
  turns: replay.frames.length - 1,
  outcome: replay.roster.find(b => b.id === replay.winner)?.name ?? 'Draw'
})
