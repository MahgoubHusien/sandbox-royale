import { pathToFileURL } from 'node:url'
import { pilotPlan } from './pilot.mjs'

// Model metadata requires authentication but does not generate tokens. Never
// include a provider body, exception, key or user-supplied model in diagnostics.
export async function openAIAuthError({ model, key }, request = fetch) {
  if (!key || /\s/.test(key)) return 'Missing or invalid OpenAI key.'
  if (typeof model !== 'string' || !/^[a-zA-Z0-9_-][a-zA-Z0-9._-]{0,63}$/.test(model)) {
    return 'Invalid OpenAI model.'
  }
  const signal = AbortSignal.timeout(10000)
  try {
    const response = await request('https://api.openai.com/v1/models/' + model, {
      method: 'GET', redirect: 'error', signal,
      headers: { Authorization: 'Bearer ' + key }
    })
    if (response.status === 401) return 'OpenAI authentication rejected (401).'
    if (response.status === 403) return 'OpenAI model access denied (403).'
    if (response.status === 404) return 'OpenAI model unavailable (404).'
    if (response.status === 429) return 'OpenAI rate limit or quota (429).'
    if (response.status !== 200) return 'OpenAI model lookup failed.'
    const data = await response.json()
    if (data?.object !== 'model' || data.id !== model) return 'Unexpected OpenAI model response.'
    return null
  } catch {
    return signal.aborted ? 'OpenAI model lookup timed out.' : 'OpenAI model lookup failed.'
  }
}

// Standalone check deliberately has no ComputeSDK dependency.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { model } = pilotPlan(true)
  const error = await openAIAuthError({ model, key: process.env.OPENAI_API_KEY })
  if (error) {
    console.error(error)
    process.exitCode = 1
  } else {
    console.log('OpenAI authentication and model lookup passed for', model)
  }
}
