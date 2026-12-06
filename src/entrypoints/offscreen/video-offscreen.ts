import { browser } from 'wxt/browser'
import workletUrl from './video-pcm-worklet?worker&url'

const port = browser.runtime.connect({ name: 'wt:offscreen-audio' })
let life = new AbortController()
let stream: MediaStream | undefined, context: AudioContext | undefined, processor: AudioWorkletNode | undefined
let started = false
function stop() {
  life.abort()
  if (processor) {
    processor.port.onmessage = null
    processor.port.close()
    processor.disconnect()
  }
  for (const track of stream?.getTracks() ?? []) track.stop()
  if (context && context.state !== 'closed') void context.close().catch(() => undefined)
  processor = undefined
  stream = undefined
  context = undefined
}
function base64(bytes: Uint8Array): string {
  const native = bytes as Uint8Array & { toBase64?(): string }
  if (native.toBase64) return native.toBase64()
  let binary = ''
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return btoa(binary)
}
async function capture(streamId: string) {
  if (started) return
  started = true
  life = new AbortController()
  const signal = life.signal
  const media = await navigator.mediaDevices.getUserMedia({
    audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId } } as MediaTrackConstraints,
    video: false,
  })
  if (signal.aborted) {
    media.getTracks().forEach((t) => t.stop())
    return
  }
  stream = media
  context = new AudioContext()
  // Chrome suppresses normal tab playback once capture starts. Restore the native-quality output first.
  const source = context.createMediaStreamSource(media)
  source.connect(context.destination)
  for (const track of media.getAudioTracks())
    track.addEventListener(
      'ended',
      () => {
        stop()
        port.disconnect()
      },
      { once: true, signal },
    )
  await context.resume()
  await context.audioWorklet.addModule(workletUrl)
  if (signal.aborted || !context) return
  processor = new AudioWorkletNode(context, 'wct-audio-frames', { numberOfInputs: 1, numberOfOutputs: 0 })
  processor.port.onmessage = ({ data }: MessageEvent<unknown>) => {
    if (!signal.aborted && data instanceof ArrayBuffer)
      port.postMessage({ type: 'clip', wav: base64(new Uint8Array(data)) })
  }
  source.connect(processor)
  port.postMessage({ type: 'ready' })
}
port.onMessage.addListener((message: unknown) => {
  if (!message || typeof message !== 'object' || !('type' in message)) return
  if (message.type === 'start' && 'streamId' in message && typeof message.streamId === 'string') {
    void capture(message.streamId).catch(() => {
      stop()
      try {
        port.postMessage({ type: 'failed' })
      } catch {
        /* worker disconnected */
      }
    })
  } else if (message.type === 'stop') stop()
})
port.onDisconnect.addListener(() => {
  stop()
  window.close()
})
window.addEventListener('pagehide', stop, { once: true })
