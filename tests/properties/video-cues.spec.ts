import fc from 'fast-check'
import { describe, expect, it, vi } from 'vitest'
import { createRollingStabilizer, groupCues, projectCues } from '../../src/translation/video-cue-rule'
import { createVideoPlayback } from '../../src/translation/video-playback'
import { createPlayerSurface } from '../../src/translation/player-surface'
import { readPlayerCues } from '../../src/translation/player-source'

vi.mock('../../src/translation/player-surface', () => ({ createPlayerSurface: vi.fn() }))
vi.mock('../../src/translation/player-source', () => ({ readPlayerCues: vi.fn(), watchPlayerSource: () => () => {} }))

async function settleJobs() {
  // Let the source promise, translation promise and dispatch finally-handler each run.
  for (let i = 0; i < 10; i++) await Promise.resolve()
}

describe('video cue rule invariants', () => {
  it('covers every Unicode code point once and preserves every ordered source interval', () => {
    const duration = fc.integer({ min: 1, max: 3500 })
    const glyph = fc.constantFrom('中', 'A', '𠮷', '👋', '。', ' ', 'e', '\u0301')
    fc.assert(
      fc.property(
        fc.array(fc.tuple(duration, fc.integer({ min: 0, max: 800 })), { minLength: 1, maxLength: 5 }),
        fc.array(glyph, { maxLength: 40 }),
        fc.tuple(fc.nat(6), fc.nat(6), fc.nat(6)),
        (intervals, chars, weights) => {
          let end = 0
          const cues = intervals.map(([length, gap]) => {
            const startMs = end + gap
            end = startMs + length
            return { startMs, endMs: end, text: 'source words', wordOffsetsMs: [Math.floor(length / 3)] }
          })
          const target = chars.join('')
          const pieces = projectCues(cues, target, weights)
          expect(pieces.map((p) => p.text).join('')).toBe(target)
          expect(pieces.map((p) => [p.startMs, p.endMs])).toEqual(cues.map((p) => [p.startMs, p.endMs]))
          // These single-codepoint Han/punctuation units can be cut independently.
          if (chars.length >= pieces.length && chars.every((ch) => ['中', '𠮷', '。'].includes(ch))) {
            expect(pieces.every((p) => [...p.text].length > 0)).toBe(true)
          }
          expect(groupCues(cues).flat()).toEqual(cues)
        },
      ),
      { numRuns: 180 },
    )
  })

  it('commits a revised prefix once even when ASR replays hypotheses and idle ticks', () => {
    const word = fc.constantFrom('the', 'compiler', 'is', 'ready', 'now', 'the')
    fc.assert(
      fc.property(fc.array(word, { minLength: 1, maxLength: 20 }), fc.nat(5), (words, repeats) => {
        const rolling = createRollingStabilizer()
        const emitted: string[] = []
        let time = 0
        const update = (text: string) => emitted.push(...rolling.update(text, ++time, 0))
        for (let end = 1; end <= words.length; end++) {
          const prefix = words.slice(0, end)
          update([...prefix.slice(0, -1), 'draft'].join(' '))
          for (let n = 0; n <= repeats; n++) update(prefix.join(' '))
        }
        time += 1000
        emitted.push(...rolling.tick(time))
        for (let n = 0; n <= repeats; n++) update(words.join(' '))
        emitted.push(...rolling.tick(time + 1000))
        expect(emitted).toEqual([words.join(' ')])
        rolling.reset()
        expect(rolling.tick(time + 2000)).toEqual([])
      }),
      { numRuns: 100 },
    )
  })

  it('aborts prior work and renders only the latest playback epoch across event storms', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.constantFrom('seeking', 'seeked', 'ratechange'), { minLength: 1, maxLength: 20 }),
        fc.boolean(),
        async (events, disposeBeforeReply) => {
          const video = document.createElement('video')
          video.style.visibility = 'visible'
          document.body.append(video)
          let clock = 1
          Object.defineProperties(video, { currentTime: { get: () => clock }, paused: { get: () => false } })
          vi.spyOn(video, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 10, 320, 180))
          vi.mocked(readPlayerCues).mockImplementation(async () => [
            { startMs: clock * 1000, endMs: (clock + 1) * 1000, text: `Source ${clock}.` },
          ])
          const rendered: string[] = []
          let toggle: ((on: boolean) => void) | undefined
          vi.mocked(createPlayerSurface).mockImplementation((_video, _labels, apply) => {
            toggle = apply
            return {
              setEnabled() {},
              render(cue) {
                if (cue) rendered.push(cue.text)
              },
              refresh() {},
              status: () => ({ enabled: true, pip: false, transcript: false }),
              action: async () => ({ ok: false }),
              dispose() {},
            }
          })
          const calls: Array<{ signal: AbortSignal; finish: (texts: string[]) => void; texts: string[] }> = []
          const player = createVideoPlayback({
            labels: { start: 'Start', stop: 'Stop' },
            readTrack: async () => undefined,
            translate: (texts, signal) => new Promise((resolve) => calls.push({ signal, finish: resolve, texts })),
          })
          try {
            expect(toggle).toBeDefined()
            toggle!(true)
            await settleJobs()
            expect(calls).toHaveLength(1)
            for (const event of events) {
              clock++
              video.dispatchEvent(new Event(event))
              await settleJobs()
            }
            expect(calls[0]!.signal.aborted).toBe(true)
            expect(calls).toHaveLength(1)
            calls[0]!.finish(['过期字幕'])
            await settleJobs()
            expect(calls).toHaveLength(2)
            expect(calls[1]!.texts).toEqual([`Source ${clock}.`])
            if (disposeBeforeReply) player.dispose()
            expect(calls[1]!.signal.aborted).toBe(disposeBeforeReply)
            calls[1]!.finish(['当前字幕'])
            await settleJobs()
            expect(rendered).toEqual(disposeBeforeReply ? [] : [`Source ${clock}.\n当前字幕`])
          } finally {
            if (!disposeBeforeReply) player.dispose()
            video.remove()
          }
        },
      ),
      { numRuns: 45 },
    )
  })
})
