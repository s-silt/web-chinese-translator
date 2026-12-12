export interface LiveUpdate {
  id: number
  revision: number
  speaker: string
  text: string
  phase: 'draft' | 'commit'
}

// Source time is monotonic wall time in milliseconds, including audio-only calls.
export function createLiveDraft() {
  let sequence = 0
  let turn:
    | {
        id: number
        utterance?: string
        speaker: string
        text: string
        prior: string
        changed: number
        sent: string
        sentAt: number
        revision: number
      }
    | undefined
  const recent = new Map<string, { text: string; at: number; utterance?: string }>()
  function emit(text: string, phase: LiveUpdate['phase']): LiveUpdate {
    const t = turn!
    return { id: t.id, revision: ++t.revision, speaker: t.speaker, text, phase }
  }
  function commit(now: number): LiveUpdate[] {
    if (!turn) return []
    const update = emit(turn.text, 'commit')
    recent.delete(turn.speaker)
    recent.set(turn.speaker, { text: turn.text, at: now, utterance: turn.utterance })
    if (recent.size > 32) recent.delete(recent.keys().next().value!)
    turn = undefined
    return [update]
  }
  function tick(now: number): LiveUpdate[] {
    if (!turn || !Number.isFinite(now)) return []
    const age = now - turn.changed
    if (age >= 980 || (age >= 230 && /[.!?。！？]["'”’）)]*$/u.test(turn.text))) return commit(now)
    if (now - turn.sentAt < 280) return []
    const words = turn.text.split(/\s+/u),
      previous = turn.prior.split(/\s+/u)
    // Up to five trailing words may still be rewritten. Only translate an unchanged prefix.
    let count = 0
    while (count < words.length - 5 && words[count] === previous[count]) count++
    const text = words.slice(0, count).join(' ')
    if (!text || text === turn.sent || (turn.sent && !text.startsWith(turn.sent + ' '))) return []
    turn.sentAt = now
    turn.sent = text
    return [emit(text, 'draft')]
  }
  function observe(speaker: string, input: string, final: boolean, now: number, utterance?: string): LiveUpdate[] {
    if (!Number.isFinite(now) || input.length > 1500 || speaker.length > 128) return []
    let text = input.replace(/\s+/gu, ' ').trim()
    if (!text) return []
    const prior = recent.get(speaker)
    if (prior && prior.utterance === utterance && now - prior.at < 3000) {
      if (prior.text === text && (!turn || turn.speaker !== speaker || turn.utterance !== utterance)) return []
      if (text.startsWith(prior.text + ' ')) text = text.slice(prior.text.length + 1)
    }
    const updates = turn && (turn.speaker !== speaker || turn.utterance !== utterance) ? commit(now) : []
    if (!turn) {
      turn = {
        id: ++sequence,
        utterance,
        speaker,
        text,
        prior: '',
        changed: now,
        sent: '',
        sentAt: -Infinity,
        revision: 0,
      }
    } else if (turn.text !== text) {
      turn.prior = turn.text
      turn.text = text
      turn.changed = now
    }
    updates.push(...(final ? commit(now) : tick(now)))
    return updates
  }
  return {
    observe,
    tick,
    pending: () => Boolean(turn),
    reset() {
      turn = undefined
      recent.clear()
    },
  }
}
