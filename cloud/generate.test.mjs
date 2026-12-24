import test from 'node:test'
import assert from 'node:assert/strict'
import { generator } from './generate.mjs'
import { spawnSync } from 'node:child_process'

test('one fixed prompt, explicit model and output budget; truncated source fails closed', async () => {
  const requests = []
  const generate = generator('fixture-model', 'placeholder', async (_url, options) => {
    requests.push(JSON.parse(options.body))
    return Response.json({ choices: [{ finish_reason: 'length', message: { content: 'def decide(' } }] })
  })
  await assert.rejects(generate(), /Invalid model/)
  await assert.rejects(generate(), /Invalid model/)
  assert.deepEqual(requests[0], requests[1])
  assert.equal(requests[0].model, 'fixture-model')
  assert.equal(requests[0].max_completion_tokens, 2048)
})

test('cloud CLI refuses unapproved compute and model calls before planning', () => {
  for (const args of [[], ['--approve-compute'], ['--approve-compute','--hourly-cap','1','--generated']]) {
    const command = spawnSync(process.execPath, ['cloud/cli.mjs','run',...args], {
      encoding: 'utf8', env: { COMPUTE_API_KEY: 'fixture' }
    })
    assert.equal(command.status, 1)
    assert.match(command.stderr, /Missing approval/)
  }
})
