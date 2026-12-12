import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

class TestProcessor {
  readonly clips: ArrayBuffer[] = []
  readonly port = {
    postMessage: (buffer: ArrayBuffer, transfer: Transferable[]) => {
      expect(buffer).toBeInstanceOf(ArrayBuffer)
      expect(transfer).toHaveLength(1)
      expect(transfer[0]).toBe(buffer)
      this.clips.push(structuredClone(buffer, { transfer }))
      expect(buffer.byteLength).toBe(0)
    },
  }
}

type Processor = TestProcessor & { process(inputs: Float32Array[][]): boolean }
let Registered: new () => Processor

beforeAll(async () => {
  vi.stubGlobal('AudioWorkletProcessor', TestProcessor)
  vi.stubGlobal('registerProcessor', (name: string, processor: typeof Registered) => {
    expect(name).toBe('wct-audio-frames')
    Registered = processor
  })
  try {
    await import('../../../src/entrypoints/offscreen/video-pcm-worklet')
  } finally {
    vi.unstubAllGlobals()
  }
})
afterEach(() => {
  vi.unstubAllGlobals()
})

function start(rate: number): Processor {
  vi.stubGlobal('sampleRate', rate)
  return new Registered()
}

function render(processor: Processor, samples: number, signal: (i: number) => number, rightGain = 1): void {
  const left = new Float32Array(128)
  const right = new Float32Array(128)
  const inputs = [[left, right]]
  for (let start = 0; start < samples; start += left.length) {
    const length = Math.min(left.length, samples - start)
    for (let i = 0; i < length; i++) {
      const value = signal(start + i)
      left[i] = value
      right[i] = value * rightGain
    }
    processor.process(length === left.length ? inputs : [[left.subarray(0, length), right.subarray(0, length)]])
  }
}

const silence = () => 0
const tone = (rate: number) => (i: number) => 0.4 * Math.sin((2 * Math.PI * 400 * i) / rate)

describe('registered tab capture worklet', () => {
  it('posts nothing for idle input, rejected noise, cancelled stereo or a transient', () => {
    const rate = 48000
    const processor = start(rate)
    expect(processor.process([[]])).toBe(true)
    render(processor, 5 * rate, silence)
    render(processor, 5 * rate, (i) => (i % 2 ? 0.5 : -0.5))
    render(processor, 5 * rate, tone(rate), -1)
    render(processor, 0.08 * rate, tone(rate))
    render(processor, 5 * rate, silence)
    expect(processor.clips).toHaveLength(0)
  })

  it('transfers one clip with 160 ms of pre-roll and a 280 ms tail across a ring wrap', () => {
    const rate = 48000
    const processor = start(rate)
    render(processor, 3.8 * rate, silence)
    render(processor, 2 * rate, tone(rate), 0)
    render(processor, 0.26 * rate, silence)
    expect(processor.clips).toHaveLength(0)
    render(processor, 0.02 * rate, silence)
    expect(processor.clips).toHaveLength(1)
    const view = new DataView(processor.clips[0]!)
    const sample = (i: number) => view.getInt16(44 + 2 * i, true)
    expect(view.byteLength).toBe(44 + 2 * (2560 + 32000 + 4480))
    expect(sample(2559)).toBe(0)
    expect(Math.abs(sample(2560 + 10) - 0.2 * 32767)).toBeLessThan(50)
    expect(Math.abs(sample(2560 + 32000 - 10) + 0.2 * 32768)).toBeLessThan(50)
    expect(sample(2560 + 32000)).toBe(0)
    render(processor, 5 * rate, silence)
    expect(processor.clips).toHaveLength(1)
  })

  it('holds short speech until the two-second minimum', () => {
    const rate = 16000
    const processor = start(rate)
    render(processor, 0.2 * rate, tone(rate))
    render(processor, 1.78 * rate, silence)
    expect(processor.clips).toHaveLength(0)
    render(processor, 0.02 * rate, silence)
    expect(processor.clips).toHaveLength(1)
    expect(processor.clips[0]!.byteLength).toBe(64044)
  })

  it.each([8000, 11025, 44100, 48000, 192000])('keeps 400 Hz pitch in successive four-second WAVs at %i Hz', (rate) => {
    const processor = start(rate)
    render(processor, 8 * rate, tone(rate))
    expect(processor.clips).toHaveLength(2)
    for (const clip of processor.clips) {
      const view = new DataView(clip)
      expect(view.byteLength).toBe(128044)
      expect(view.getUint32(0)).toBe(0x52494646) // RIFF
      expect(view.getUint32(4, true)).toBe(clip.byteLength - 8)
      expect(view.getUint32(8)).toBe(0x57415645) // WAVE
      expect(view.getUint16(20, true)).toBe(1)
      expect(view.getUint16(22, true)).toBe(1)
      expect(view.getUint32(24, true)).toBe(16000)
      expect(view.getUint16(34, true)).toBe(16)
      expect(view.getUint32(40, true)).toBe(128000)
      let cycles = 0
      for (let i = 46; i < clip.byteLength; i += 2) {
        if (view.getInt16(i - 2, true) <= 0 && view.getInt16(i, true) > 0) cycles++
      }
      expect(Math.abs(cycles - 1600)).toBeLessThanOrEqual(1)
    }
  })
})
