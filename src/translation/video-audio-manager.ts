import { browser, type Browser } from 'wxt/browser'
import { hostPermissionPattern } from './config'

export interface AudioService {
  endpoint: string
  model: string
  /** Supplied by the background's ASR-specific, origin-bound credential lookup. */
  apiKey?: string
}
export class TabInvocationRequired extends Error {}
interface AudioOptions {
  getConfig(tabId: number, url: string): Promise<AudioService | undefined>
  onText(tabId: number, url: string, text: string, signal: AbortSignal): Promise<void>
  onStopped?(tabId: number, url: string, problem?: 'overload' | 'service'): void
}

export function transcriptionEndpoint(value: string): URL | undefined {
  try {
    const url = new URL(value)
    const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
    if (
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !url.pathname.endsWith('/audio/transcriptions') ||
      (url.protocol !== 'https:' && !(local && url.protocol === 'http:'))
    )
      return
    return url
  } catch {
    return
  }
}

function wavBlob(encoded: string): Blob {
  if (encoded.length > 171_000) throw Error('Invalid audio clip')
  const native = Uint8Array as typeof Uint8Array & { fromBase64?(value: string): Uint8Array<ArrayBuffer> }
  const bytes = native.fromBase64 ? native.fromBase64(encoded) : Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0))
  const view = new DataView(bytes.buffer)
  if (
    bytes.length < 64_044 ||
    bytes.length > 128_044 ||
    bytes.length % 2 ||
    view.getUint32(0) !== 0x52494646 || // RIFF
    view.getUint32(8) !== 0x57415645 || // WAVE
    view.getUint32(12) !== 0x666d7420 || // fmt
    view.getUint32(36) !== 0x64617461 || // data
    view.getUint32(4, true) !== bytes.length - 8 ||
    view.getUint32(16, true) !== 16 ||
    view.getUint16(20, true) !== 1 ||
    view.getUint16(22, true) !== 1 ||
    view.getUint32(24, true) !== 16_000 ||
    view.getUint16(34, true) !== 16 ||
    view.getUint32(40, true) !== bytes.length - 44
  )
    throw Error('Invalid WAV encoding')
  return new Blob([bytes], { type: 'audio/wav' })
}

export async function transcribeAudio(service: AudioService, clip: Blob, signal: AbortSignal): Promise<string> {
  const endpoint = transcriptionEndpoint(service.endpoint)
  if (!endpoint || !service.model.trim() || service.model.length > 200) throw Error('Invalid transcription service')
  const body = new FormData()
  body.set('file', clip, 'clip.wav')
  body.set('model', service.model)
  body.set('response_format', 'json')
  const response = await fetch(endpoint, {
    method: 'POST',
    body,
    signal: AbortSignal.any([signal, AbortSignal.timeout(25_000)]),
    ...(service.apiKey ? { headers: { Authorization: 'Bearer ' + service.apiKey } } : {}),
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-store',
    referrerPolicy: 'no-referrer',
  })
  if (!response.ok || !response.body) {
    await response.body?.cancel()
    throw Error('ASR HTTP ' + response.status)
  }
  const reader = response.body.getReader(),
    decoder = new TextDecoder()
  let raw = '',
    size = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > 32_768) {
        await reader.cancel()
        throw Error('ASR reply too large')
      }
      raw += decoder.decode(value, { stream: true })
    }
  } finally {
    reader.releaseLock()
  }
  const reply: unknown = JSON.parse(raw + decoder.decode())
  if (
    !reply ||
    typeof reply !== 'object' ||
    !('text' in reply) ||
    typeof reply.text !== 'string' ||
    reply.text.length > 1500
  )
    throw Error('Invalid ASR reply')
  return reply.text.trim()
}

function latch<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { resolve, promise }
}
async function waitFor<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted()
  let fail!: () => void
  const cancelled = new Promise<never>((_r, reject) => {
    fail = () => reject(Error('Audio capture stopped or timed out'))
    signal.addEventListener('abort', fail, { once: true })
  })
  try {
    return await Promise.race([p, cancelled])
  } finally {
    signal.removeEventListener('abort', fail)
  }
}

type Port = Browser.runtime.Port
interface Session {
  tabId: number
  windowId: number
  url: string
  endpoint: string
  controller: AbortController
  connected: ReturnType<typeof latch<Port>>
  prepared: ReturnType<typeof latch<boolean>>
  port?: Port
  ready: boolean
  busy: boolean
  latest?: Blob
  problem?: 'overload' | 'service'
  healthTimer?: ReturnType<typeof setTimeout>
}
export function createVideoAudioManager(options: AudioOptions) {
  let session: Session | undefined, desired: { tabId: number; url: string } | undefined
  let barrier = Promise.resolve(),
    starting = Promise.resolve(),
    installed = false
  const offscreen = () => new URL('offscreen.html', browser.runtime.getURL('/')).href
  const contexts = () =>
    browser.runtime.getContexts({
      documentUrls: [offscreen()],
      contextTypes: [browser.runtime.ContextType.OFFSCREEN_DOCUMENT],
    })
  function serial(operation: () => Promise<void>) {
    const job = barrier.then(operation)
    barrier = job.catch(() => undefined)
    return job
  }
  function abort(s: Session) {
    s.controller.abort()
    clearTimeout(s.healthTimer)
    s.latest = undefined
    try {
      s.port?.postMessage({ type: 'stop' })
      s.port?.disconnect()
    } catch {
      /* already gone */
    }
  }
  async function close() {
    const old = session
    session = undefined
    if (old) abort(old)
    try {
      if (browser.offscreen && (await contexts()).length) await browser.offscreen.closeDocument()
    } finally {
      if (old?.ready) {
        if (old.problem) options.onStopped?.(old.tabId, old.url, old.problem)
        else options.onStopped?.(old.tabId, old.url)
      }
    }
  }
  function stop(tabId?: number) {
    if (tabId !== undefined && desired?.tabId !== tabId) return Promise.resolve()
    desired = undefined
    if (session) abort(session)
    return serial(close)
  }
  // During a long silence the worklet emits nothing. Check the offscreen context
  // from the owning service worker, without dispatching a task to either document.
  function checkCapture(s: Session) {
    if (session !== s || s.controller.signal.aborted) return
    s.healthTimer = setTimeout(async () => {
      const alive = await contexts().then(
        (found) => found.length > 0,
        () => false,
      )
      if (session !== s || s.controller.signal.aborted) return
      if (alive) checkCapture(s)
      else void stop(s.tabId).catch(() => undefined)
    }, 20_000)
  }
  async function drain(s: Session, clip: Blob) {
    if (s.busy) {
      if (!s.latest) s.latest = clip
      else {
        s.problem = 'overload'
        void stop(s.tabId).catch(() => undefined)
      }
      return
    }
    s.busy = true
    const { signal } = s.controller
    try {
      const config = await options.getConfig(s.tabId, s.url)
      const tab = await browser.tabs.get(s.tabId)
      signal.throwIfAborted()
      if (config?.endpoint !== s.endpoint || tab.url !== s.url || !tab.active) {
        void stop(s.tabId).catch(() => undefined)
        return
      }
      const text = await transcribeAudio(config, clip, signal)
      signal.throwIfAborted()
      if (text) await options.onText(s.tabId, s.url, text, signal)
    } catch {
      if (!signal.aborted) {
        s.problem = 'service'
        void stop(s.tabId).catch(() => undefined)
      }
    } finally {
      s.busy = false
      const next = s.latest
      s.latest = undefined
      if (next && !signal.aborted) void drain(s, next)
    }
  }
  function connect(port: Port) {
    if (port.name !== 'wt:offscreen-audio') return
    const s = session,
      sender = port.sender
    if (
      !s ||
      s.controller.signal.aborted ||
      s.port ||
      sender?.id !== browser.runtime.id ||
      sender.url !== offscreen() ||
      sender.tab !== undefined
    ) {
      port.disconnect()
      return
    }
    s.port = port
    port.onDisconnect.addListener(() => {
      void browser.runtime.lastError
      if (session === s && !s.controller.signal.aborted) void stop(s.tabId).catch(() => undefined)
    })
    port.onMessage.addListener((message: unknown) => {
      if (
        session !== s ||
        s.controller.signal.aborted ||
        !message ||
        typeof message !== 'object' ||
        !('type' in message)
      )
        return
      if (message.type === 'ready') s.prepared.resolve(true)
      if (message.type === 'failed') s.prepared.resolve(false)
      if (message.type === 'clip' && s.ready && 'wav' in message && typeof message.wav === 'string') {
        try {
          void drain(s, wavBlob(message.wav))
        } catch {
          void stop(s.tabId).catch(() => undefined)
        }
      }
    })
    s.connected.resolve(port)
  }
  function install() {
    if (installed) return
    installed = true
    browser.runtime.onConnect.addListener(connect)
    // An interrupted worker never silently resumes a recording.
    void serial(close).catch(() => undefined)
    browser.tabs.onRemoved.addListener((id) => {
      if (desired?.tabId === id) void stop(id).catch(() => undefined)
    })
    browser.tabs.onUpdated.addListener((id, info) => {
      if (desired?.tabId === id && (info.status === 'loading' || (info.url !== undefined && info.url !== desired.url)))
        void stop(id).catch(() => undefined)
    })
    browser.tabs.onActivated.addListener(({ tabId, windowId }) => {
      if (session && session.tabId !== tabId && session.windowId === windowId)
        void stop(session.tabId).catch(() => undefined)
    })
    browser.permissions.onRemoved.addListener(() => {
      if (desired) void stop().catch(() => undefined)
    })
  }
  function start(tabId: number, url: string) {
    if (desired?.tabId === tabId && desired.url === url) return starting
    const request = { tabId, url }
    desired = request
    if (session) abort(session)
    starting = serial(async () => {
      try {
        await close()
        const config = await options.getConfig(tabId, url),
          tab = await browser.tabs.get(tabId)
        const endpoint = config && transcriptionEndpoint(config.endpoint)
        if (
          !endpoint ||
          !tab.active ||
          tab.url !== url ||
          !/^https?:\/\//.test(url) ||
          !(await browser.permissions.contains({
            permissions: ['tabCapture', 'offscreen'],
            origins: [hostPermissionPattern(endpoint.href)],
          }))
        )
          throw Error('Capture or transcription service permission unavailable')
        if (desired !== request) throw Error('Capture superseded')
        const s: Session = {
          tabId,
          windowId: tab.windowId,
          url,
          endpoint: config!.endpoint,
          controller: new AbortController(),
          connected: latch<Port>(),
          prepared: latch<boolean>(),
          ready: false,
          busy: false,
        }
        session = s
        const timeout = AbortSignal.any([s.controller.signal, AbortSignal.timeout(15_000)])
        await browser.offscreen.createDocument({
          url: 'offscreen.html',
          reasons: [browser.offscreen.Reason.USER_MEDIA],
          justification: 'Capture and transcribe audio from the tab explicitly selected in the extension popup.',
        })
        const port = await waitFor(s.connected.promise, timeout)
        const streamId = await browser.tabCapture.getMediaStreamId({ targetTabId: tabId }).catch((error) => {
          // The first toolbar invocation can precede Chrome's first optional tabCapture grant.
          if (error instanceof Error && /not been invoked.*activeTab/i.test(error.message))
            throw new TabInvocationRequired()
          throw error
        })
        timeout.throwIfAborted()
        port.postMessage({ type: 'start', streamId })
        if (!(await waitFor(s.prepared.promise, timeout))) throw Error('Unable to start tab audio')
        timeout.throwIfAborted()
        s.ready = true
        checkCapture(s)
      } catch (error) {
        if (desired === request) desired = undefined
        await close()
        throw error
      }
    })
    return starting
  }
  return {
    install,
    start,
    stop,
    status: (id: number) => session?.tabId === id && session.ready && !session.controller.signal.aborted,
  }
}
