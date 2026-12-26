import { join } from 'node:path'
import { openViewer } from './browser.mjs'
import { readFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
const output = process.env.ROYALE_OUTPUT || 'dist'
const { frames } = JSON.parse(readFileSync(join(output, 'match.json')))
const fps = Number(process.env.FPS || 24)
if (!Number.isInteger(fps) || fps < 1 || fps > 60) throw Error('FPS must be 1–60')
const { page, browser } = await openViewer(1280, 720, true)
const ff = spawn(
  'ffmpeg',
  [
    '-y',
    '-loglevel',
    'error',
    '-f',
    'image2pipe',
    '-framerate',
    String(fps),
    '-c:v',
    'mjpeg',
    '-i',
    '-',
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-crf',
    '17',
    '-movflags',
    '+faststart',
    join(output, 'royale.mp4')
  ],
  { stdio: ['pipe', 'inherit', 'inherit'] }
)
const exit = once(ff, 'close')
try {
  const end = frames.length - 1
  for (let k = 1; k <= end + 1; k++) {
    const events = frames[k]?.events || []
    const secs =
      k > end
        ? 2
        : events.some((e) => e.type === 'death')
          ? 1.2
          : events.some((e) => e.type === 'hit')
            ? 0.7
            : 0.32
    const n = Math.ceil(fps * secs)
    for (let i = 0; i < n; i++) {
      await page.evaluate((t) => window.renderTurn(t), k - 1 + i / n)
      const bytes = await page.screenshot({ type: 'jpeg', quality: 93 })
      if (!ff.stdin.write(bytes)) await once(ff.stdin, 'drain')
    }
    console.log('Rendered segment', k, 'of', end + 1)
  }
} finally {
  ff.stdin.end()
  await browser.close()
}
if ((await exit)[0] !== 0) throw Error('Video encoding failed')
