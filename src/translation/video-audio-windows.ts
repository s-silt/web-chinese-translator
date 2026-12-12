import {
  allocatePcm16Wav,
  isSpeechFrame,
  MAX_DURATION_SECONDS,
  Pcm16Resampler,
  TARGET_SAMPLE_RATE,
  WAV_BYTES_PER_SAMPLE,
  WAV_HEADER_BYTES,
} from './video-audio-pcm'

const PRE_ROLL = (160 * TARGET_SAMPLE_RATE) / 1000
const MIN_VOICED = (100 * TARGET_SAMPLE_RATE) / 1000
const QUIET_TAIL = (280 * TARGET_SAMPLE_RATE) / 1000
const MIN_WINDOW = 2 * TARGET_SAMPLE_RATE
const MAX_WINDOW = MAX_DURATION_SECONDS * TARGET_SAMPLE_RATE

/** A 160ms pre-roll preserves initial consonants. Close on a short pause after 2s, force a cut at 4s. */
export function createAudioWindows(rate: number, send: (wav: Uint8Array<ArrayBuffer>) => void) {
  const ring = new Uint8Array(MAX_WINDOW * WAV_BYTES_PER_SAMPLE)
  const pcm = new DataView(ring.buffer)
  let next = 0
  let pre = 0
  let samples = 0
  let voiced = 0
  let quiet = 0
  let speech = false

  function append(value: number): void {
    pcm.setInt16(next * WAV_BYTES_PER_SAMPLE, value, true)
    if (++next === MAX_WINDOW) next = 0
    if (samples === 0) {
      if (!speech) {
        pre = Math.min(pre + 1, PRE_ROLL)
        return
      }
      samples = pre
      pre = 0
    }
    samples++
    if (speech) {
      voiced++
      quiet = 0
    } else quiet++
    if (samples < MAX_WINDOW && (samples < MIN_WINDOW || quiet < QUIET_TAIL)) return
    if (voiced >= MIN_VOICED) {
      const wav = allocatePcm16Wav(samples)
      const start = ((next - samples + MAX_WINDOW) % MAX_WINDOW) * WAV_BYTES_PER_SAMPLE
      const bytes = samples * WAV_BYTES_PER_SAMPLE
      const first = Math.min(bytes, ring.length - start)
      wav.set(ring.subarray(start, start + first), WAV_HEADER_BYTES)
      if (first < bytes) wav.set(ring.subarray(0, bytes - first), WAV_HEADER_BYTES + first)
      send(wav)
    }
    samples = 0
    voiced = 0
    quiet = 0
  }

  // Low-rate live input interpolates from the preceding sample without looking ahead.
  const resampler = new Pcm16Resampler(rate, append, 0)
  return (frame: Float32Array) => {
    if (!frame.length || frame.length > rate / 10) return
    speech = isSpeechFrame(frame)
    resampler.push(frame)
  }
}
