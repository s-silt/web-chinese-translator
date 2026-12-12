export const TARGET_SAMPLE_RATE = 16000
const MIN_SAMPLE_RATE = 8000
const MAX_SAMPLE_RATE = 192000
export const MAX_DURATION_SECONDS = 4

export const WAV_HEADER_BYTES = 44
const WAV_FMT_CHUNK_SIZE = 16
const WAV_PCM_FORMAT = 1
const WAV_MONO_CHANNELS = 1
const WAV_BITS_PER_SAMPLE = 16
export const WAV_BYTES_PER_SAMPLE = WAV_BITS_PER_SAMPLE / 8

const PCM16_MIN = -0x8000
const PCM16_MAX = 0x7fff

const SPEECH_MIN_RMS = 0.01
const SPEECH_MIN_ZCR = 0.002
const SPEECH_MAX_ZCR = 0.3

function sanitizeSample(sample: number): number {
  return Number.isFinite(sample) ? sample : 0
}

function floatToPcm16(sample: number): number {
  const finite = sanitizeSample(sample)
  if (finite <= -1) {
    return PCM16_MIN
  }
  if (finite >= 1) {
    return PCM16_MAX
  }
  return Math.round(finite < 0 ? finite * 0x8000 : finite * 0x7fff)
}

function writeAscii(view: DataView, offset: number, text: string): void {
  for (let i = 0; i < text.length; i++) {
    view.setUint8(offset + i, text.charCodeAt(i))
  }
}

function validateSampleRate(rate: number): void {
  if (!Number.isInteger(rate) || rate < MIN_SAMPLE_RATE || rate > MAX_SAMPLE_RATE) {
    throw new RangeError(`Sample rate must be an integer between ${MIN_SAMPLE_RATE} and ${MAX_SAMPLE_RATE} Hz.`)
  }
}

/** Integer ticks carry fractional area-average bins and interpolation positions across frames. */
export class Pcm16Resampler {
  private phase = 0
  private weightedSum = 0

  constructor(
    private readonly rate: number,
    private readonly emit: (pcm: number) => void,
    private previous?: number,
  ) {
    validateSampleRate(rate)
  }

  push(samples: Float32Array): void {
    if (this.rate === TARGET_SAMPLE_RATE) {
      for (let i = 0; i < samples.length; i++) this.emit(floatToPcm16(samples[i] ?? 0))
      return
    }
    if (this.rate < TARGET_SAMPLE_RATE) {
      for (let i = 0; i < samples.length; i++) {
        const current = sanitizeSample(samples[i] ?? 0)
        if (this.previous !== undefined) {
          while (this.phase < TARGET_SAMPLE_RATE) {
            const fraction = this.phase / TARGET_SAMPLE_RATE
            this.emit(floatToPcm16(Math.fround(this.previous + (current - this.previous) * fraction)))
            this.phase += this.rate
          }
          this.phase -= TARGET_SAMPLE_RATE
        }
        this.previous = current
      }
      return
    }

    // An input sample spans TARGET_SAMPLE_RATE ticks, an output bin spans rate ticks.
    for (let i = 0; i < samples.length; i++) {
      const current = sanitizeSample(samples[i] ?? 0)
      const remaining = this.rate - this.phase
      if (remaining > TARGET_SAMPLE_RATE) {
        this.weightedSum += current * TARGET_SAMPLE_RATE
        this.phase += TARGET_SAMPLE_RATE
      } else {
        this.emit(floatToPcm16(Math.fround((this.weightedSum + current * remaining) / this.rate)))
        this.phase = TARGET_SAMPLE_RATE - remaining
        this.weightedSum = current * this.phase
      }
    }
  }

  /** Normalize the final partial bin, or hold the last sample of a finite input. */
  tail(): number {
    const value =
      this.rate > TARGET_SAMPLE_RATE && this.phase > 0 ? this.weightedSum / this.phase : (this.previous ?? 0)
    return floatToPcm16(Math.fround(value))
  }
}

export function allocatePcm16Wav(sampleCount: number): Uint8Array<ArrayBuffer> {
  const dataByteLength = sampleCount * WAV_BYTES_PER_SAMPLE
  const buffer = new ArrayBuffer(WAV_HEADER_BYTES + dataByteLength)
  const view = new DataView(buffer)

  const byteRate = TARGET_SAMPLE_RATE * WAV_MONO_CHANNELS * WAV_BYTES_PER_SAMPLE
  const blockAlign = WAV_MONO_CHANNELS * WAV_BYTES_PER_SAMPLE

  writeAscii(view, 0, 'RIFF')
  view.setUint32(4, WAV_HEADER_BYTES - 8 + dataByteLength, true)
  writeAscii(view, 8, 'WAVE')

  writeAscii(view, 12, 'fmt ')
  view.setUint32(16, WAV_FMT_CHUNK_SIZE, true)
  view.setUint16(20, WAV_PCM_FORMAT, true)
  view.setUint16(22, WAV_MONO_CHANNELS, true)
  view.setUint32(24, TARGET_SAMPLE_RATE, true)
  view.setUint32(28, byteRate, true)
  view.setUint16(32, blockAlign, true)
  view.setUint16(34, WAV_BITS_PER_SAMPLE, true)

  writeAscii(view, 36, 'data')
  view.setUint32(40, dataByteLength, true)

  return new Uint8Array(buffer)
}

export function encodeAudioWav(samples: Float32Array, sampleRate: number): Uint8Array<ArrayBuffer> {
  validateSampleRate(sampleRate)
  if (samples.length > sampleRate * MAX_DURATION_SECONDS) {
    throw new RangeError(`Audio duration exceeds maximum of ${MAX_DURATION_SECONDS} seconds.`)
  }

  const count = samples.length ? Math.max(1, Math.round((samples.length * TARGET_SAMPLE_RATE) / sampleRate)) : 0
  const wav = allocatePcm16Wav(count)
  const view = new DataView(wav.buffer)
  let offset = WAV_HEADER_BYTES
  function append(pcm: number): void {
    view.setInt16(offset, pcm, true)
    offset += WAV_BYTES_PER_SAMPLE
  }
  const resampler = new Pcm16Resampler(sampleRate, append)
  resampler.push(samples)
  while (offset < wav.length) append(resampler.tail())
  return wav
}

export function isSpeechFrame(samples: Float32Array): boolean {
  const length = samples.length
  if (length < 2) {
    return false
  }

  let sumSquares = 0
  let zeroCrossings = 0
  let previousNonZeroSign = 0

  for (let i = 0; i < length; i++) {
    const sample = sanitizeSample(samples[i] ?? 0)
    sumSquares += sample * sample

    if (sample > 0) {
      if (previousNonZeroSign < 0) {
        zeroCrossings++
      }
      previousNonZeroSign = 1
    } else if (sample < 0) {
      if (previousNonZeroSign > 0) {
        zeroCrossings++
      }
      previousNonZeroSign = -1
    }
  }

  const rms = Math.sqrt(sumSquares / length)
  const zcr = zeroCrossings / (length - 1)

  return rms >= SPEECH_MIN_RMS && zcr >= SPEECH_MIN_ZCR && zcr <= SPEECH_MAX_ZCR
}
