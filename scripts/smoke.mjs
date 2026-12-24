import { openViewer } from './browser.mjs'
import assert from 'node:assert/strict'
import { play } from '../engine/index.mjs'

const { page, browser } = await openViewer()
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
try {
  const click = (id) => page.locator('#' + id).click({ timeout: 6000 })
  const label = (id) => page.locator('#' + id).innerText()
  await click('play')
  await page.waitForFunction(() => document.querySelector('#seek').value > 0)
  await click('play')
  await click('card')
  assert.match(await label('facts'), /verified/)
  await click('close')
  await click('camera')
  assert.equal(await label('camera'), 'Tactical')
  const replay = await play({ seed: 12, count: 4 })
  async function upload() {
    await page.setInputFiles('#file', {
      name: 'demo.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(replay))
    })
  }
  await upload()
  await page.waitForFunction(() => document.querySelectorAll('nav button').length === 4)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.evaluate(() => window.renderTurn(0))
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)
  await page.locator('nav button').first().click()
  assert.equal(await label('camera'), 'Following')
  await page.evaluate((n) => window.renderTurn(n), replay.frames.length - 1)
  assert.match(await label('result'), /FINAL RESULT/)
  replay.frames[0].bots[0].hp = 1
  await upload()
  await page.locator('#error').waitFor({ state: 'visible', timeout: 3000 })
  assert.match(await label('error'), /verify/)
  assert.deepEqual(errors, [])
  console.log('Playback, inspector, camera, reload, mobile and rejection of modified state passed.')
} finally {
  await browser.close()
}
