// Build both outputs from one input, never from a previous demo in dist/.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { rehearse } from '../cloud/rehearsal.mjs'

async function main() {
  const [source, ...rest] = process.argv.slice(2)
  if (source === '' || rest.length) {
    console.error('Specify at most one replay file or demo option.')
    process.exitCode = 1
    return
  }
  mkdirSync('artifacts', { recursive: true })
  const output = mkdtempSync(join('artifacts', 'render-'))
  // Let the builder own the default recording and the list of reviewed options.
  let input = process.argv.slice(2)
  if (source === '--rehearsal') {
    const path = join(output, 'rehearsal.json')
    writeFileSync(path, JSON.stringify(await rehearse()))
    input = [path]
  }
  const env = { PATH: process.env.PATH, ROYALE_OUTPUT: output }
  for (const key of ['CHROME', 'FPS', 'LANG', 'TMPDIR']) {
    if (process.env[key]) env[key] = process.env[key]
  }
  // Browser and encoder errors can contain private paths and command lines.
  const options = { env, stdio: ['ignore', 'inherit', 'pipe'] }
  execFileSync(process.execPath, ['scripts/build.mjs', ...input], options)
  execFileSync(process.execPath, ['scripts/movie.mjs'], options)
  console.log('Review the HTML, JSON and video in', output)
}

main().catch(() => {
  console.error('Render failed. Check the replay, Chromium, FFmpeg and output directory.')
  process.exitCode = 1
})
