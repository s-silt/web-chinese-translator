import { describe, expect, it } from 'vitest'
import { createRollingStabilizer, projectCues, type Cue } from '../../../src/translation/video-cue-rule'

const source: Cue[] = Array.from({ length: 5 }, (_, index) => ({
  startMs: index * 1000,
  endMs: (index + 1) * 1000,
  text: 'source',
}))

describe('caption boundaries', () => {
  it('emits successive disjoint completed hypotheses once without word timestamps', () => {
    const rule = createRollingStabilizer()
    for (const [i, text] of ['A.', 'B.', 'Another sentence.'].entries()) {
      const now = i * 1000
      expect(rule.update(text, now)).toEqual([])
      expect(rule.tick(now + 200)).toEqual([text])
      expect(rule.update(text, now + 400)).toEqual([])
    }
  })

  it.each(['W3C', 'Node.js', 'C++', 'e\u0301', '👩🏽‍💻', '🇨🇳', '1️⃣'])(
    'never splits %s even when there are fewer legal cuts than source intervals',
    (token) => {
      const text = '中' + token + '文'
      const fragments = projectCues(source, text, [1, 1, 1]).map((cue) => cue.text)
      expect(fragments.join('')).toBe(text)
      expect(fragments.some((fragment) => fragment.includes(token))).toBe(true)
    },
  )

  it('rejects oversized arrays before reading even their first element', () => {
    const unreadable = {
      get() {
        throw Error('Traversed oversized input')
      },
    }
    const cues = Object.defineProperty(new Array<Cue>(6), 0, unreadable)
    const offsets = Object.defineProperty(new Array<number>(6001), 0, unreadable)
    expect(() => projectCues(cues, '词', [1, 1, 1])).toThrow(RangeError)
    expect(() => projectCues([{ ...source[0]!, wordOffsetsMs: offsets }], '词', [1, 1, 1])).toThrow(RangeError)
  })
})
