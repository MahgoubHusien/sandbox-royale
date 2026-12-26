// Build both outputs from one input, never from a previous demo in dist/.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { rehearse } from '../cloud/rehearsal.mjs'

const [source, ...rest] = process.argv.slice(2)
if (!source || rest.length) throw Error('Specify one match file, --eight-replay, --pilot-replay or --rehearsal')
mkdirSync('artifacts', { recursive: true })
const output = mkdtempSync(resolve('artifacts', 'render-'))
let input = ['--pilot-replay', '--eight-replay'].includes(source) ? source : resolve(source)
if (source === '--rehearsal') {
  input = join(output, 'rehearsal.json')
  writeFileSync(input, JSON.stringify(await rehearse()))
}
const env = { PATH: process.env.PATH, ROYALE_OUTPUT: output }
for (const key of ['CHROME', 'FPS', 'LANG', 'TMPDIR']) {
  if (process.env[key]) env[key] = process.env[key]
}
function run(...args) {
  try {
    execFileSync(process.execPath, args, { env, stdio: 'inherit' })
  } catch {
    process.exit(1)
  }
}
run('scripts/build.mjs', input)
run('scripts/movie.mjs')
console.log('Review the HTML, JSON and video in', output)
