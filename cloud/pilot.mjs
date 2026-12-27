// Fixed, single-match pilot. All prices are planning assumptions, never invoices.
const model = 'gpt-5.4-mini'
const hourlyCap = 0.5
const strategyTokens = 4096
const inputBytes = 8192
const overheadTokens = 256

export const pilotCounts = Object.freeze([4, 8, 16])

function checkCount(count) {
  if (!pilotCounts.includes(count)) throw Error('Invalid pilot count')
}

export function pilotPlan(hybrid, count = 4) {
  checkCount(count)
  const computeAllowance = count * hourlyCap / 4
  const modelAllowance = count * 0.075
  const calls = hybrid ? 8 * count : 0
  const input = calls * (inputBytes + overheadTokens)
  const output = hybrid ? count * (strategyTokens + 7 * 64) : 0
  const modelEstimate = (input * 0.75 + output * 4.50) / 1e6
  if (modelEstimate > modelAllowance) throw Error('Pilot inference exceeds allowance')
  return { count, model, hourlyCap, calls, strategyTokens, modelEstimate, modelAllowance, computeAllowance }
}

export function checkPilotQuote(quote, plan) {
  if (quote.ttlMs !== 900000 || !Number.isFinite(quote.computeBudgetUsd) ||
      quote.computeBudgetUsd > plan.computeAllowance || quote.placements.length !== 2) {
    throw Error('Unexpected compute quote')
  }
  let holds = 0
  for (const placement of quote.placements) {
    const hold = placement.holdEachUsd
    if (!Number.isFinite(hold) || hold < 0 || placement.quantity !== plan.count / 2) {
      throw Error('Missing or invalid credit hold')
    }
    holds += hold * placement.quantity
  }
  if (holds > plan.computeAllowance) throw Error('Credit hold exceeds allowance')
}

// Charge a slot before dispatch. An ambiguous timeout can still be billable.
export function pilotTransport(send = fetch, count = 4) {
  checkCount(count)
  let generations = 0
  let advice = 0
  return async (url, options) => {
    const payload = JSON.parse(options.body)
    if (url !== 'https://api.openai.com/v1/chat/completions' || options.redirect !== 'error' ||
        payload.model !== model || Buffer.byteLength(options.body) > inputBytes) {
      throw Error('Invalid pilot request')
    }
    const cap = payload.max_completion_tokens
    if (cap === strategyTokens && generations < count) generations++
    else if (cap === 64 && advice < count * 7) advice++
    else throw Error('Pilot request budget exhausted')
    return send(url,options)
  }
}
