// The timeline describes the entire recorded match, independent of the playhead.
export function timingReport(match) {
  if (match.mode !== 'cloud') return null
  const workers = []
  for (const bot of match.roster) {
    const events = match.lifecycle.filter(event => event.id === bot.id)
    // A single bar cannot represent retries or incomplete observations.
    if (events.map(e => e.type).join() !== 'ready,destroying,destroyed') return null
    const [ready, start, done] = events
    workers.push({
      name: bot.name, provider: ready.provider,
      ready: ready.ms, start: start.ms, done: done.ms, turn: start.turn
    })
  }
  const end = Math.max(...workers.map(w => w.done))
  const times = match.frames.flatMap(f => Object.values(f.decisions).map(d => d.ms))
  if (!end || !times.length || times.some(ms => !Number.isSafeInteger(ms) || ms < 0)) return null
  times.sort((a, b) => a - b)
  const percentile = p => times[Math.ceil(times.length * p) - 1]
  return {
    workers, end, count: times.length,
    median: percentile(0.5), p95: percentile(0.95), peak: times.at(-1),
    tail: end - Math.max(...workers.map(w => w.start))
  }
}

const seconds = ms => (ms / 1000).toFixed(2) + ' s'

export function showTiming(report) {
  const dialog = document.querySelector('#timing')
  const { workers, end, count, median, p95, peak, tail } = report
  dialog.querySelector('h3').textContent = count + ' decisions across the full match'
  dialog.querySelector('#latency').textContent =
    'Median ' + median + ' ms   ·   P95 ' + p95 + ' ms   ·   Max ' + peak + ' ms'
  const list = dialog.querySelector('#workers')
  list.replaceChildren()
  for (const worker of workers) {
    const details = document.createElement('details')
    const row = document.createElement('summary')
    const label = document.createElement('span')
    const track = document.createElement('span')
    const duration = document.createElement('span')
    label.textContent = worker.name + ' / ' + worker.provider
    track.className = 'track'
    for (const time of [worker.ready, worker.start, worker.done]) {
      const bar = document.createElement('i')
      bar.style.width = (100 * time / end) + '%'
      track.append(bar)
    }
    duration.textContent = seconds(worker.done - worker.start)
    const info = document.createElement('p')
    info.textContent = 'Ready at ' + seconds(worker.ready) + ' · Cleanup on turn ' + worker.turn +
      ' at ' + seconds(worker.start) + ' · Confirmed at ' + seconds(worker.done)
    row.append(label, track, duration)
    details.append(row, info)
    list.append(details)
  }
  dialog.querySelector('#tail').textContent = seconds(end) + ' from start to final confirmation. ' +
    seconds(tail) + ' elapsed after the last cleanup request.'
  dialog.showModal()
}
