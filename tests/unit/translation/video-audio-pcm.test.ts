import { describe, expect, it } from 'vitest'
import { encodeAudioWav, isSpeechFrame } from '../../../src/translation/video-audio-pcm'
import { createAudioWindows } from '../../../src/translation/video-audio-windows'

const tone = (rate: number, seconds: number) =>
  Float32Array.from({ length: Math.round(rate * seconds) }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 400 * i) / rate))

describe('tab audio PCM', () => {
  it.each([8000, 16000, 44100, 48000])('preserves a tone in canonical 16 kHz mono WAV from %i Hz', (rate) => {
    const encoded = encodeAudioWav(tone(rate, 2), rate)
    const view = new DataView(encoded.buffer)
    expect(encoded.length).toBe(64_044)
    expect(view.getUint32(24, true)).toBe(16000)
    expect(view.getUint16(22, true)).toBe(1)
    expect(view.getUint16(34, true)).toBe(16)
    let positive = 0
    for (let i = 46; i < encoded.length; i += 2)
      if (view.getInt16(i - 2, true) <= 0 && view.getInt16(i, true) > 0) positive++
    expect(Math.abs(positive - 800)).toBeLessThan(2)
  })
  it('rejects out-of-range frames and encodes invalid sample amplitudes as silence', () => {
    expect(() => encodeAudioWav(new Float32Array(16001 * 4), 16000)).toThrow(RangeError)
    expect(() => encodeAudioWav(new Float32Array(2), 0)).toThrow(RangeError)
    const b = new DataView(encodeAudioWav(Float32Array.from([-2, NaN, 2]), 16000).buffer)
    expect([44, 46, 48].map((i) => b.getInt16(i, true))).toEqual([-32768, 0, 32767])
  })
  it('drops silence and high-ZCR noise, keeps pre-roll and sends only bounded voice windows', () => {
    const frames: Uint8Array[] = []
    const rate = 48000
    const push = createAudioWindows(rate, (frame) => frames.push(frame))
    const silence = new Float32Array(960),
      speech = tone(rate, 0.02)
    expect(isSpeechFrame(Float32Array.from({ length: 960 }, (_, i) => (i % 2 ? 0.5 : -0.5)))).toBe(false)
    for (let i = 0; i < 220; i++) push(silence)
    expect(frames).toHaveLength(0)
    for (let i = 0; i < 135; i++) push(speech)
    for (let i = 0; i < 40; i++) push(silence)
    expect(frames).toHaveLength(1)
    expect(frames[0]!.length).toBeGreaterThan(64_000)
    expect(frames[0]!.length).toBeLessThan(128_044)
    for (let i = 0; i < 200; i++) push(speech)
    expect(frames).toHaveLength(2)
    expect(frames[1]!.length).toBe(128_044)
  })
})
