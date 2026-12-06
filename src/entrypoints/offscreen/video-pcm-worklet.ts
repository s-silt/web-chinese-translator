import { createAudioWindows } from '../../translation/video-audio-windows'

// AudioWorkletGlobalScope exposes its own sample rate and message port.
declare const sampleRate: number
declare class AudioWorkletProcessor {
  readonly port: MessagePort
}
declare function registerProcessor(name: string, processor: typeof AudioWorkletProcessor): void

class AudioFrames extends AudioWorkletProcessor {
  private readonly longFrame = new Float32Array(Math.ceil(sampleRate / 50))
  private readonly shortFrame = this.longFrame.subarray(0, Math.floor(sampleRate / 50))
  private readonly remainder = sampleRate % 50
  private phase = 0
  private frame = this.nextFrame()
  private readonly submit = createAudioWindows(sampleRate, ({ buffer }) => this.port.postMessage(buffer, [buffer]))
  private used = 0

  // At e.g. 11025 Hz, alternate 220 and 221 samples to keep 50 VAD decisions per second.
  private nextFrame(): Float32Array {
    this.phase += this.remainder
    if (this.phase < 50) return this.shortFrame
    this.phase -= 50
    return this.longFrame
  }

  process(inputs: Float32Array[][]): boolean {
    const channels = inputs[0]
    if (!channels?.[0]) return true
    for (let i = 0; i < channels[0].length; i++) {
      let mono = 0
      for (let c = 0; c < channels.length; c++) mono += channels[c]?.[i] ?? 0
      this.frame[this.used++] = mono / channels.length
      if (this.used === this.frame.length) {
        this.submit(this.frame)
        this.frame = this.nextFrame()
        this.used = 0
      }
    }
    return true
  }
}
registerProcessor('wct-audio-frames', AudioFrames)
