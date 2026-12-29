// Only emit locally defined labels. SDK messages can contain request data.
const fields = [
  ['maxPrice', /max.?price|price cap/i],
  ['orderType', /order.?type|limit order/i],
  ['minLifetimeMs', /min.?lifetime|minimum lifetime/i],
  ['timeoutMs', /timeout|time limit/i],
  ['size', /\bsize\b|memoryMb|cpus/i],
  ['only', /\bonly\b|provider.?order/i],
  ['byok', /byok|own.key/i],
  ['routing', /rout(er|ing)|override|strategy/i],
  ['provider', /provider/i],
  ['region', /region/i],
  ['dryRun', /dry.?run/i]
]

const invalidRequest = 'Request rejected. Check the provider, size, routing and lifetime options.'

export function refusal(code, status) {
  if (code === 'no_provider_configured') return 'No configured provider. Check managed routing.'
  if (code === 'market_cap_required') return 'Market requires a price cap.'
  if (code === 'market_access_required' || code === 'market_lane_not_approved') return 'Market access required.'
  if (code === 'limit_not_met' || code === 'above_protection_limit') return 'Price limit not met.'
  if (status === 401 || ['unauthorized', 'unauthenticated', 'invalid_api_key'].includes(code))
    return 'Authentication rejected. Check the ComputeSDK key.'
  if (status === 403 || code === 'forbidden') return 'Permission denied. Check project access.'
  if (status === 402 || code === 'insufficient_credits') return 'Insufficient ComputeSDK credits.'
  if (status === 429 || code === 'rate_limited') return 'Rate limited. Retry the preview later.'
  if (status >= 500 && status < 600) return 'ComputeSDK service error. Retry the preview later.'
  if (code === 'no_market_capacity') return 'No market capacity for this placement.'
  if (code === 'dry_run_unsupported') return 'Dry run unsupported. Check the dashboard for leftover resources.'
  if (['max_price_exceeded','price_too_high'].includes(code)) return 'Provider rate exceeds the ceiling.'
  if (status === 400 || status === 422 || code === 'invalid_argument')
    return invalidRequest
  return 'No eligible placement confirmed for this size, price and lifetime.'
}

// Only a validation error can justify another dry run. Some billing and
// permission failures also use HTTP 400 or 422.
export function validationRejected(error) {
  return (error?.status === 400 || error?.status === 422 || error?.status == null) &&
    refusal(error?.code, error?.status) === invalidRequest
}

function validationFields(error) {
  let detail = ''
  try {
    detail = JSON.stringify([error.message, error.details, error.body]).slice(0, 8192)
  } catch {
    // Unexpected error structures should still yield the safe status.
  }
  return fields.filter(([, pattern]) => pattern.test(detail)).map(([name]) => name)
}

export function pricingRejected(error) {
  const names = validationFields(error)
  return names.includes('maxPrice') && names.includes('orderType')
}

export function validationHint(error) {
  const origin = error.status === 400 ? 'HTTP 400' : error.status === 422 ? 'HTTP 422' : 'SDK validation'
  const hints = validationFields(error)
  return origin + (hints.length ? ' · mentions ' + hints.join(', ') : ' · no field identified')
}

// These requests never feed the quote used by create(). Stop on rate limits,
// authentication failures, network failures or unsupported dry runs.
export async function comparePreview(api, options) {
  const variants = []
  if (options.maxPrice) variants.push(['explicit limit order', { ...options, orderType: 'limit' }])
  for (const key of ['minLifetimeMs', 'size']) {
    const variant = { ...options }
    delete variant[key]
    variants.push(['without ' + key, variant])
  }
  for (const [label, variant] of variants) {
    try {
      const result = await api.plan({ ...variant, signal: AbortSignal.timeout(10000) })
      if (typeof result?.ok !== 'boolean') return 'Comparison inconclusive.'
      return 'First valid request ' + label + (result.ok ? ' (quoted).' : ' (placement declined).')
    } catch (error) {
      if (!validationRejected(error)) return 'Comparison inconclusive.'
    }
  }
  return 'All comparison requests rejected.'
}
