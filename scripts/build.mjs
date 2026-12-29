import { build } from 'esbuild'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { publicReplay } from '../cloud/export.mjs'
import { createHash } from 'node:crypto'
import { verify, play } from '../engine/index.mjs'
import { validateLifecycle } from '../web/lifecycle.js'

const read = (p) => readFileSync(p, 'utf8')
const examples = new Map([
  ['--sixteen-replay', {
    file: 'breakwater-16.json',
    sha256: 'e6946c90860f5baf6e07c1d105850f6b1f0225ee5abd37c27f18a8d45f98bd97'
  }],
  ['--pilot-replay', {
    file: 'breakwater.json',
    sha256: '55db428a9047814c8e9e76213da097ca6f975165276e2727d1acce96fd678f90'
  }],
  ['--eight-replay', {
    file: 'breakwater-8.json',
    sha256: '8df2e93f4b4dead4ca45a0d9ee1e45be3fd8a9cc6a74c01c1612d8d619ab0c7d'
  }]
])

class ReplayError extends Error {}

async function loadReplay(path = '--sixteen-replay') {
  if (path === '--local') return publicReplay(await play({ seed: 317, count: 8 }))
  // Only reviewed exports may bypass the private fleet manifest check.
  const example = examples.get(path)
  if (example) {
    const raw = readFileSync(new URL('../examples/' + example.file, import.meta.url))
    const digest = createHash('sha256').update(raw).digest('hex')
    if (digest !== example.sha256) {
      throw new ReplayError('Bundled pilot export changed. Review it before rendering.')
    }
    const replay = JSON.parse(raw)
    verify(replay)
    validateLifecycle(replay)
    return replay
  }
  try {
    const input = JSON.parse(read(path))
    const workers = input.mode === 'cloud'
      ? JSON.parse(read(join(dirname(path), 'fleet.json')))
      : undefined
    return publicReplay(input, workers)
  } catch {
    // Native JSON and filesystem errors can include private values and paths.
    throw new ReplayError('Replay export refused. Verify the match and its original fleet records.')
  }
}

async function main() {
  const [source, ...rest] = process.argv.slice(2)
  if (source === '' || rest.length) throw new ReplayError('Specify at most one replay file or demo option.')
  const replay = await loadReplay(source)
  const { outputFiles } = await build({
    entryPoints: ['web/player.js'],
    bundle: true,
    logLevel: 'silent',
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
}

main().catch(error => {
  console.error(error instanceof ReplayError ? error.message : 'Viewer build failed. Check the inputs and output directory.')
  process.exitCode = 1
})
