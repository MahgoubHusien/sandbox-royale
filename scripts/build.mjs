import { build } from 'esbuild'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { publicReplay } from '../cloud/export.mjs'
import { play } from '../engine/index.mjs'

const read = (p) => readFileSync(p, 'utf8')
const input = process.argv[2] ? JSON.parse(read(process.argv[2])) : await play({ seed: 317, count: 8 })
const workers = input.mode === 'cloud'
  ? JSON.parse(read(join(dirname(process.argv[2]), 'fleet.json')))
  : undefined
const replay = publicReplay(input, workers)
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
mkdirSync('dist', { recursive: true })
writeFileSync('dist/index.html', html + '<!-- ' + read('node_modules/three/LICENSE') + ' -->')
writeFileSync('dist/match.json', JSON.stringify(replay))
console.log('Built dist/index.html ·', replay.mode, '· seed', replay.seed)
