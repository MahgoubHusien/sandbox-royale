import { build } from 'esbuild'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { publicReplay } from '../cloud/export.mjs'
import { play } from '../engine/index.mjs'

const read = (p) => readFileSync(p, 'utf8')
async function loadReplay(path) {
  if (!path) return publicReplay(await play({ seed: 317, count: 8 }))
  try {
    const input = JSON.parse(read(path))
    const workers = input.mode === 'cloud'
      ? JSON.parse(read(join(dirname(path), 'fleet.json')))
      : undefined
    return publicReplay(input, workers)
  } catch {
    // Native JSON and filesystem errors can include private values and paths.
    throw Error('Replay export refused. Verify the match and its original fleet records.')
  }
}

const replay = await loadReplay(process.argv[2])
const { outputFiles } = await build({
  entryPoints: ['web/player.js'],
  bundle: true,
  write: false,
  minify: true,
  legalComments: 'inline',
  define: { BUILTIN_REPLAY: JSON.stringify(replay) }
})
const html = read('web/index.html')
  .replace('/*STYLE*/', () => read('web/style.css'))
  .replace('/*SCRIPT*/', () => outputFiles[0].text.replace(/<\/script/gi, '<\\/script'))
const output = process.env.ROYALE_OUTPUT || 'dist'
mkdirSync(output, { recursive: true })
writeFileSync(join(output, 'index.html'), html + '<!-- ' + read('node_modules/three/LICENSE') + ' -->')
writeFileSync(join(output, 'match.json'), JSON.stringify(replay))
console.log('Built replay ·', replay.mode, '· seed', replay.seed)
