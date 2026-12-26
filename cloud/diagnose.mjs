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

export function rejected(error) {
  return error?.status === 400 || error?.status === 422 ||
    (error?.status == null && error?.code === 'invalid_argument')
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
      if (!rejected(error) || error?.code === 'dry_run_unsupported') return 'Comparison inconclusive.'
    }
  }
  return 'All comparison requests rejected.'
}
