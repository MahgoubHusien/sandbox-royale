import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { pathToFileURL } from 'node:url'
export async function openViewer(width = 1280, height = 720, capture = false) {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME || '/usr/bin/chromium',
    args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader']
  })
  const page = await browser.newPage({ viewport: { width, height } })
  page.on('pageerror', (e) => console.error(e.message))
  await page.goto(pathToFileURL(join(process.env.ROYALE_OUTPUT || 'dist', 'index.html')).href + (capture ? '#capture' : ''))
  await page.waitForFunction(() => window.renderTurn !== undefined, null, { timeout: 12000 })
  return { page, browser }
}
