import { openViewer } from './browser.mjs'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { play } from '../engine/index.mjs'
import { validateLifecycle } from '../web/lifecycle.js'

const { page, browser } = await openViewer()
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
try {
  const click = (id) => page.locator('#' + id).click({ timeout: 6000 })
  const label = (id) => page.locator('#' + id).innerText()
  assert.equal(await page.locator('#save').isEnabled(), true)
  const bundled = JSON.parse(readFileSync(join(process.env.ROYALE_OUTPUT || 'dist', 'match.json')))
  const download = page.waitForEvent('download', { timeout: 6000 })
  await click('save')
  const saved = readFileSync(await (await download).path())
  assert.ok(isDeepStrictEqual(JSON.parse(saved), bundled), 'Saved replay differs from the built export')
  assert.equal(await page.locator('nav button').count(), bundled.roster.length)
  await click('play')
  await page.waitForFunction(() => document.querySelector('#seek').value > 0)
  await click('play')
  await click('card')
  assert.match(await label('facts'), /verified/)
  await click('close')
  await click('camera')
  assert.equal(await label('camera'), 'Tactical')
  if (bundled.mode === 'cloud' && bundled.roster.length === 16) {
    // The featured duel changes from healing to attacking on consecutive turns.
    if (bundled.frames[44]?.decisions.S12?.action.type === 'heal') {
      await page.evaluate(() => window.renderTurn(44))
      await page.locator('#roster button').nth(11).click()
      await click('card')
      assert.match(await label('facts'), /Turn 44/)
      assert.match(await label('action'), /"type": "heal"/)
      assert.match(await label('caption'), /Healing/i)
      await click('close')
    }
    await page.evaluate(n => window.renderTurn(n), bundled.frames.length - 1)
    const winner = bundled.roster.find(b => b.id === bundled.winner)
    assert.equal(await page.locator('#result strong').textContent(), winner ? winner.name + ' wins' : 'Draw')
    assert.match(await label('totals'), /16 destroyed/)
    await click('timings')
    assert.equal(await page.locator('#workers details').count(), 16)
    await page.locator('#timing form button').click()
    // Even an identical file loses bundled status when it comes from the file picker.
    await page.setInputFiles('#file', { name: 'saved.json', mimeType: 'application/json', buffer: saved })
    await page.waitForFunction(() => document.querySelector('#save').disabled)
    await page.evaluate(n => window.renderTurn(n), bundled.frames.length - 1)
    assert.match(await label('result'), /NO OFFICIAL RESULT/)
    assert.equal(await page.locator('#timings').isVisible(), false)
  }
  const replay = await play({ seed: 12, count: 4 })
  async function upload() {
    await page.setInputFiles('#file', {
      name: 'demo.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(replay))
    })
  }
  await upload()
  // The bundled pilot also has four robots. Wait for the asynchronous import.
  await page.waitForFunction(() => document.querySelector('#save').disabled &&
    document.querySelector('#mode').textContent === 'LOCAL REPLAY' &&
    document.querySelectorAll('nav button').length === 4)
  assert.equal(await page.locator('#save').isDisabled(), true)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.evaluate(() => window.renderTurn(0))
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)
  await page.locator('nav button').first().click()
  assert.equal(await label('camera'), 'Following')
  await page.evaluate((n) => window.renderTurn(n), replay.frames.length - 1)
  assert.match(await label('result'), /FINAL RESULT/)
  assert.equal(await page.locator('#fleet').isVisible(), false)
  // Synthetic metadata tests presentation only, never cloud execution.
  replay.mode = 'mock'
  for (const bot of replay.roster) bot.strategy = 'Remote Python'
  await upload()
  await page.waitForFunction(() => document.querySelector('#mode').textContent === 'MOCK REPLAY')
  assert.equal(await page.locator('#fleet').isVisible(), false)
  replay.mode = 'cloud'
  const worker = { id: 'S01', provider: 'modal' }
  const turn = replay.frames.length - 1
  replay.lifecycle = [
    { ...worker, type: 'ready', turn: 0, ms: 50 },
    { ...worker, type: 'destroying', turn, ms: 5000 },
    { ...worker, type: 'unresolved', turn, ms: 6000 }
  ]
  await upload()
  await page.locator('#fleet').waitFor({ state: 'visible', timeout: 5000 })
  await page.evaluate((n) => window.renderTurn(n), turn)
  assert.equal(await page.locator('#save').isDisabled(), true)
  assert.match(await label('fleet'), /unverified origin/)
  assert.equal(await page.locator('#timings').isVisible(), false)
  assert.match(await label('result'), /NO OFFICIAL RESULT/)
  assert.match(await label('totals'), /0 destroyed · 1 unresolved · 3 unknown/)
  await page.evaluate(() => window.renderTurn(0))
  assert.match(await label('totals'), /1 ready · 0 destroyed · 3 unknown/)
  const [ready, , unresolved] = replay.lifecycle
  assert.throws(() => validateLifecycle({ ...replay, lifecycle: [ready, unresolved] }), /lifecycle/)
  assert.throws(
    () => validateLifecycle({ ...replay, execution: [{ ...worker, provider: 'e2b' }] }),
    /placement/
  )
  replay.frames[0].bots[0].hp = 1
  await upload()
  await page.locator('#error').waitFor({ state: 'visible', timeout: 3000 })
  assert.match(await label('error'), /verify/)
  assert.deepEqual(errors, [])
  console.log(
    'Playback, inspector, camera, reload, mobile, lifecycle display and rejection of modified state passed.'
  )
} finally {
  await browser.close()
}
