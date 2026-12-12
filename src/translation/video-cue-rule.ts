/** One rolling hypothesis per logical ASR window. Supply media time in milliseconds and reset on seek/navigation. */
export function createRollingStabilizer(punctuationMs = 100, pauseMs = 360) {
  let previous: string[] = [],
    pending: string[] = []
  let origin = 0,
    committed = 0,
    lastChange = 0,
    boundarySince = 0
  let boundary = ''
  const terminal = /[.!?。！？]["'”’）)]*$/u
  function tick(now: number): string[] {
    if (!pending.length) return []
    // A changing tail must not reset the dwell of an unchanged sentence ending.
    const stop = pending.findIndex((word) => terminal.test(word)) + 1
    const candidate = pending.slice(0, stop).join(' ')
    if (candidate !== boundary) {
      boundary = candidate
      boundarySince = now
    }
    let count = now - lastChange >= pauseMs ? pending.length : stop && now - boundarySince >= punctuationMs ? stop : 0
    // Bound memory and dispatch long unpunctuated speech without losing words.
    let chars = 0
    for (let i = 0; i < pending.length; i++) {
      chars += pending[i]!.length + Number(i > 0)
      if (chars > 6000) {
        count = i
        break
      }
    }
    if (!count) return []
    const text = pending.splice(0, count).join(' ')
    committed += count
    boundary = ''
    return [text]
  }
  function update(text: string, now: number, droppedWords?: number): string[] {
    if (text.length > 6000) throw new RangeError('ASR window too large')
    const next = text.trim().split(/\s+/u).filter(Boolean)
    if (droppedWords !== undefined) {
      if (!Number.isInteger(droppedWords) || droppedWords < 0 || droppedWords > previous.length)
        throw new RangeError('Invalid window shift')
      origin += droppedWords
      previous = previous.slice(droppedWords)
    }
    let common = 0
    while (common < next.length && previous[common] === next[common]) common++
    if (common !== previous.length || common !== next.length) {
      if (droppedWords === undefined && !common && previous.length && next.length) {
        // Without word timestamps infer left clipping from the longest suffix/prefix in linear time.
        const fallback = new Int32Array(next.length)
        let match = 0
        for (let i = 1; i < next.length; i++) {
          while (match && next[match] !== next[i]) match = fallback[match - 1]!
          if (next[match] === next[i]) match++
          fallback[i] = match
        }
        match = 0
        for (const word of previous) {
          while (match && next[match] !== word) match = fallback[match - 1]!
          if (next[match] === word) match++
        }
        if (match) {
          origin += previous.length - match
          common = match
        } else if (committed >= origin + previous.length) origin = committed
      }
      pending.splice(
        Math.max(0, origin + common - committed),
        Infinity,
        ...next.slice(Math.max(common, committed - origin)),
      )
      previous = next
      lastChange = now
    }
    return tick(now)
  }
  return {
    update,
    tick,
    reset() {
      previous = []
      pending = []
      origin = 0
      committed = 0
      boundary = ''
      lastChange = 0
      boundarySince = 0
    },
  }
}

export interface Cue {
  startMs: number
  endMs: number
  text: string
  wordOffsetsMs?: readonly number[]
}

function validate(cues: readonly Cue[]) {
  let end = 0
  for (const cue of cues) {
    if (
      !Number.isSafeInteger(cue.startMs) ||
      !Number.isSafeInteger(cue.endMs) ||
      cue.startMs < end ||
      cue.endMs <= cue.startMs ||
      cue.text.length > 6000 ||
      !cue.text.trim() ||
      (cue.wordOffsetsMs?.length ?? 0) > 6000 ||
      cue.wordOffsetsMs?.some((ms) => !Number.isSafeInteger(ms))
    )
      throw new RangeError('Invalid source cue')
    end = cue.endMs
  }
}

export function groupCues(cues: readonly Cue[]): Cue[][] {
  validate(cues)
  const groups: Cue[][] = []
  let group: Cue[] = [],
    chars = 0
  for (const cue of cues) {
    const last = group.at(-1)
    if (
      !last ||
      group.length >= 5 ||
      /[.!?。！？]$/u.test(last.text.trimEnd()) ||
      cue.startMs - last.endMs > 650 ||
      chars + 1 + cue.text.length > 6000
    ) {
      group = []
      groups.push(group)
      chars = 0
    }
    chars += Number(group.length > 0) + cue.text.length
    group.push(cue)
  }
  return groups
}

const graphemes = new Intl.Segmenter('und', { granularity: 'grapheme' })
function atoms(text: string): string[] {
  const identifiers = text.matchAll(/[A-Za-z0-9_$]+(?:[./:-][A-Za-z0-9_$]+)*(?:\+\+|#)?/g)
  let span = identifiers.next().value
  const units: string[] = []
  for (const { index, segment } of graphemes.segment(text)) {
    while (span && index >= span.index + span[0].length) span = identifiers.next().value
    if (span && index > span.index) units[units.length - 1] += segment
    else units.push(segment)
  }
  return units
}

/** Choose monotone cuts between grapheme clusters and complete identifiers. Ties prefer the earliest predecessor. */
export function projectCues(cues: readonly Cue[], translation: string, weights: readonly number[]): Cue[] {
  if (
    cues.length > 5 ||
    translation.length > 6000 ||
    weights.length !== 3 ||
    !weights.every((n) => Number.isSafeInteger(n) && n >= 0 && n <= 1_000_000) ||
    (!cues.length && translation)
  )
    throw new RangeError('Invalid projection')
  validate(cues)
  if (!cues.length) return []
  const points = atoms(translation),
    n = points.length,
    m = cues.length
  const positions = [0]
  for (const unit of points) positions.push(positions.at(-1)! + [...unit].length)
  const start = cues[0]!.startMs,
    span = cues[m - 1]!.endMs - start
  const tokens = cues.map((c) => c.wordOffsetsMs?.length || c.text.trim().split(/\s+/u).length)
  const total = tokens.reduce((a, b) => a + b, 0),
    step = Number(n >= m)
  let costs = new Float64Array(n + 1).fill(Infinity),
    tokenCount = 0
  costs[0] = 0
  const parents: Int32Array[] = []
  for (let i = 1; i < m; i++) {
    const cue = cues[i]!
    tokenCount += tokens[i - 1]!
    const elapsed = cue.startMs - start + Math.max(0, Math.min(cue.endMs - cue.startMs, cue.wordOffsetsMs?.[0] ?? 0))
    const byTime = Math.floor((1000 * elapsed) / span),
      byTokens = Math.floor((1000 * tokenCount) / total)
    const next = new Float64Array(n + 1).fill(Infinity),
      parent = new Int32Array(n + 1)
    let best = (i - 1) * step
    for (let k = i * step; k <= n - (m - i) * step; k++) {
      if (costs[k - step]! < costs[best]!) best = k - step
      const fraction = Math.floor((1000 * positions[k]!) / (positions[n] || 1))
      next[k] =
        costs[best]! +
        weights[0]! * Math.abs(fraction - byTime) +
        weights[1]! * Math.abs(fraction - byTokens) +
        (/[，。！？；：、,.!?;:\s]$/u.test(points[k - 1] ?? '') ? 0 : 100 * weights[2]!)
      parent[k] = best
    }
    parents.push(parent)
    costs = next
  }
  let cut = costs.indexOf(Math.min(...costs))
  const cuts = [n]
  for (let j = parents.length - 1; j >= 0; j--) {
    cuts.unshift(cut)
    cut = parents[j]![cut]!
  }
  cuts.unshift(0)
  return cues.map(({ startMs, endMs }, i) => ({ startMs, endMs, text: points.slice(cuts[i], cuts[i + 1]).join('') }))
}
