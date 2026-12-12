import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createVideoPlayback } from '../../../src/translation/video-playback'
import { readPlayerCues, type PlayerCue } from '../../../src/translation/player-source'
import { createPlayerSurface } from '../../../src/translation/player-surface'

vi.mock('../../../src/translation/player-source', () => ({
  readPlayerCues: vi.fn(),
  watchPlayerSource: () => () => {},
}))
vi.mock('../../../src/translation/player-surface', () => ({ createPlayerSurface: vi.fn() }))

async function settle() {
  for (let turn = 0; turn < 12; turn++) await Promise.resolve()
}

function fixture(read: (ms: number) => PlayerCue[], initialMs = 500) {
  const video = document.createElement('video')
  document.body.append(video)
  let ms = initialMs
  Object.defineProperties(video, { currentTime: { get: () => ms / 1000 }, paused: { get: () => false } })
  vi.spyOn(video, 'getBoundingClientRect').mockReturnValue(new DOMRect(5, 5, 320, 180))
  vi.mocked(readPlayerCues).mockImplementation(async () => read(ms))
  const renders: string[] = []
  let toggle!: (value: boolean) => void
  vi.mocked(createPlayerSurface).mockImplementation((_video, _labels, fn) => {
    toggle = fn
    return {
      setEnabled() {},
      render(cue) {
        if (cue) renders.push(cue.text)
      },
      refresh() {},
      status: () => ({ enabled: true, pip: false, transcript: false }),
      action: async () => ({ ok: false }),
      dispose() {},
    }
  })
  const calls: { texts: string[]; signal: AbortSignal; reply(texts: string[]): void }[] = []
  const player = createVideoPlayback({
    labels: { start: 'Start', stop: 'Stop' },
    readTrack: async () => undefined,
    translate: (texts, signal) => new Promise((reply) => calls.push({ texts, signal, reply })),
  })
  toggle(true)
  return {
    calls,
    renders,
    seek(time: number) {
      ms = time
      video.dispatchEvent(new Event('seeked'))
    },
    dispose() {
      player.dispose()
      video.remove()
    },
  }
}

describe('caption transport recovery', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('retains successful rows, retries only empty translations with bounded backoff', async () => {
    const f = fixture(() => [
      { startMs: 0, endMs: 4000, text: 'First.' },
      { startMs: 4000, endMs: 8000, text: 'Second.' },
    ])
    try {
      await settle()
      expect(f.calls[0]!.texts).toEqual(['First.', 'Second.'])
      f.calls[0]!.reply(['第一。', ''])
      await settle()
      expect(f.renders).toEqual(['First.\n第一。'])
      await vi.advanceTimersByTimeAsync(999)
      expect(f.calls).toHaveLength(1)
      await vi.advanceTimersByTimeAsync(2)
      expect(f.calls[1]!.texts).toEqual(['Second.'])
      f.calls[1]!.reply([''])
      await settle()
      await vi.advanceTimersByTimeAsync(3000)
      expect(f.calls[2]!.texts).toEqual(['Second.'])
      f.calls[2]!.reply([''])
      await settle()
      await vi.advanceTimersByTimeAsync(15_000)
      expect(f.calls).toHaveLength(3)
    } finally {
      f.dispose()
    }
  })

  it('resumes from an expired shorter overlapping cue to the covering longer cue', async () => {
    const f = fixture(
      () => [
        { startMs: 0, endMs: 10_000, text: 'Long.' },
        { startMs: 2000, endMs: 3000, text: 'Short.' },
      ],
      4200,
    )
    try {
      await settle()
      expect(f.calls[0]!.texts).toEqual(['Long.'])
      f.calls[0]!.reply(['长句。'])
      await settle()
      expect(f.renders).toEqual(['Long.\n长句。'])
      f.seek(2600)
      await settle()
      expect(f.calls[1]!.texts).toEqual(['Short.'])
    } finally {
      f.dispose()
    }
  })

  it('can pass one lost old reply while bounding outstanding work through another seek storm', async () => {
    const f = fixture((ms) => [{ startMs: ms, endMs: ms + 1000, text: 'Cue ' + ms }])
    try {
      await settle()
      f.seek(3000)
      await settle()
      await vi.advanceTimersByTimeAsync(600)
      expect(f.calls).toHaveLength(2)
      expect(f.calls[0]!.signal.aborted).toBe(true)
      for (let i = 0; i < 50; i++) {
        f.seek(5000 + i * 2000)
        await settle()
      }
      await vi.advanceTimersByTimeAsync(2500)
      expect(f.calls).toHaveLength(2)
      f.calls[0]!.reply(['过期'])
      await settle()
      await vi.advanceTimersByTimeAsync(550)
      expect(f.calls).toHaveLength(3)
      expect(f.calls[2]!.texts).toEqual(['Cue 103000'])
      f.calls[2]!.reply(['最新'])
      f.calls[1]!.reply(['过期'])
      await settle()
      expect(f.renders).toEqual(['Cue 103000\n最新'])
    } finally {
      f.dispose()
    }
  })
})
