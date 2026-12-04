import type { AuditRow } from './headless'

interface Totals {
  requested: number
  sampled: number
  extensionActive: number
  errors: number
  excluded: Record<string, number>
  eligibleControls: number
  changedToChinese: number
  detached: number
  expected: number
  matchedExpected: number
  pageErrors: number
  consoleErrors: number
  longTaskSupportedPages: number
  longTasks: number
  longTaskMs: number
  duringResume: number
  duringResumeMs: number
  maxLongTaskMs: number
}

export function summarize(rows: readonly AuditRow[]) {
  const sites = new Map<string, Totals>()
  const selectorCounts = new Map<string, { tested: number; hit: number; invalid: number }>()
  const missing = new Map<string, { source: string; host: string; pages: number; occurrences: number }>()
  for (const row of rows) {
    const host = new URL(row.url).hostname
    let totals = sites.get(host)
    if (!totals) {
      totals = {
        requested: 0,
        sampled: 0,
        extensionActive: 0,
        errors: 0,
        excluded: {},
        eligibleControls: 0,
        changedToChinese: 0,
        detached: 0,
        expected: 0,
        matchedExpected: 0,
        pageErrors: 0,
        consoleErrors: 0,
        longTaskSupportedPages: 0,
        longTasks: 0,
        longTaskMs: 0,
        duringResume: 0,
        duringResumeMs: 0,
        maxLongTaskMs: 0,
      }
      sites.set(host, totals)
    }
    totals.requested++
    if (row.excluded) totals.excluded[row.excluded] = (totals.excluded[row.excluded] ?? 0) + 1
    if (row.error) totals.errors++
    totals.pageErrors += row.pageErrorEvents
    totals.consoleErrors += row.consoleErrorEvents
    if (!row.controls) continue
    totals.sampled++
    totals.extensionActive += Number(row.extensionActive === true)
    totals.eligibleControls += row.controls.eligible
    totals.changedToChinese += row.controls.observedChinese
    totals.detached += row.controls.detached
    totals.expected += row.controls.expected
    totals.matchedExpected += row.controls.matchedExpected
    if (row.longTasks) {
      totals.longTaskSupportedPages++
      for (const task of row.longTasks) {
        totals.longTasks++
        totals.longTaskMs += task.duration
        totals.maxLongTaskMs = Math.max(totals.maxLongTaskMs, task.duration)
        if (task.start >= (row.timings.resumeStartMs ?? Infinity) && task.start < (row.timings.resumeEndMs ?? 0)) {
          totals.duringResume++
          totals.duringResumeMs += task.duration
        }
      }
    }
    if (row.selectors) {
      const hits = new Set(row.selectors.hits),
        invalid = new Set(row.selectors.invalid)
      for (const selector of row.selectors.tested) {
        const key = host + ' ' + selector
        const entry = selectorCounts.get(key) ?? { tested: 0, hit: 0, invalid: 0 }
        entry.tested++
        entry.hit += Number(hits.has(selector))
        entry.invalid += Number(invalid.has(selector))
        selectorCounts.set(key, entry)
      }
    }
    for (const [source, occurrences] of Object.entries(row.misses ?? {})) {
      const key = host + '\0' + source
      const item = missing.get(key) ?? { source, host, pages: 0, occurrences: 0 }
      item.pages++
      item.occurrences += occurrences
      missing.set(key, item)
    }
  }
  return {
    sites: Object.fromEntries(sites),
    selectors: Object.fromEntries([...selectorCounts].sort(([a], [b]) => a.localeCompare(b))),
    misses: [...missing.values()].sort(
      (a, b) => b.pages - a.pages || b.occurrences - a.occurrences || a.source.localeCompare(b.source),
    ),
  }
}
