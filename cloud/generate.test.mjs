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
  for (const args of [['--approve-compute','--hourly-cap','1','--hybrid'], [], ['--approve-compute'], ['--approve-compute','--hourly-cap','1','--generated']]) {
    const command = spawnSync(process.execPath, ['cloud/cli.mjs','run',...args], {
      encoding: 'utf8', env: { COMPUTE_API_KEY: 'fixture' }
    })
    assert.equal(command.status, 1)
    assert.match(command.stderr, /Missing approval/)
  }
})

import { broker } from './generate.mjs'

test('inference slots are consumed before dispatch, even on failure', async () => {
  let calls = 0
  const b = broker({ model: 'fixture', key: 'test', ids: ['S01'], hybrid: true,
    request: async () => { calls++; throw Error('provider failure') } })
  await assert.rejects(b.strategy('S01'))
  await assert.rejects(b.strategy('S01'), /slot/)
  await assert.rejects(b.strategy('S02'), /slot/)
  assert.equal(calls, 1)
})

test('fixed advice windows retain only each fighter’s last valid stance', async () => {
  const answers = ['def decide(state,memory): pass','def decide(state,memory): pass','hunt','loot','bad']
  const b = broker({ model: 'fixture', key: 'test', ids: ['a','b'], hybrid: true,
    request: async () => Response.json({ choices: [{ finish_reason: 'stop', message: { content: answers.shift() } }] }) })
  await Promise.all(['a','b'].map(b.strategy))
  const ask = (id, turn) => b.advise({ self: { id }, turn })
  assert.deepEqual(await Promise.all([ask('a',9),ask('b',9)]), ['hunt','loot'])
  assert.equal(await ask('a',17), 'hunt')
  for (const turn of [1,9,17,18,65]) await assert.rejects(ask('a',turn), /slot/)
  assert.equal(b.records.length, 5)
  assert.equal(b.records.at(-1).status,'fallback')
})

import { modelConfig } from './generate.mjs'

test('ngrok routes both requests to the fixed gateway with its own credential', async () => {
  const env = { ROYALE_GATEWAY: 'ngrok', ROYALE_MODEL: 'example', OPENAI_API_KEY: 'other' }
  assert.throws(() => modelConfig(env), /Missing/)
  assert.throws(() => modelConfig({ ...env, ROYALE_GATEWAY: 'arbitrary' }), /Unknown/)
  const routes = []
  const b = broker({ ...modelConfig({ ...env, NGROK_AI_KEY: 'demo' }), ids: ['a'], hybrid: true,
    request: async (url, opts) => {
      routes.push([url, opts.headers.Authorization, opts.redirect])
      const content = routes.length === 1 ? 'def decide(state,memory): pass' : 'hunt'
      return Response.json({ choices: [{ finish_reason: 'stop', message: { content } }] })
    } })
  await b.strategy('a')
  assert.equal(await b.advise({ self: { id: 'a' }, turn: 9 }), 'hunt')
  assert.deepEqual(routes, Array(2).fill(['https://gateway.ngrok.ai/v1/chat/completions','Bearer demo','error']))
})
