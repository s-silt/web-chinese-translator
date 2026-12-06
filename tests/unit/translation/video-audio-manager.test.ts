import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { encodeAudioWav } from '../../../src/translation/video-audio-pcm'
import {
  createVideoAudioManager,
  transcribeAudio,
  transcriptionEndpoint,
} from '../../../src/translation/video-audio-manager'

const env = vi.hoisted(() => {
  function event<T extends unknown[]>() {
    const callbacks = new Set<(...args: T) => void>()
    return {
      addListener(fn: (...args: T) => void) {
        callbacks.add(fn)
      },
      fire(...args: T) {
        for (const fn of callbacks) fn(...args)
      },
      clear() {
        callbacks.clear()
      },
    }
  }
  const env = {
    connect: event<[ReturnType<typeof port>]>(),
    removed: event<[number]>(),
    updated: event<[number, { url?: string; status?: string }]>(),
    activated: event<[{ tabId: number; windowId: number }]>(),
    revoked: event<[object]>(),
    contexts: 0,
    active: 1,
    ports: [] as ReturnType<typeof port>[],
    stream: vi.fn(async () => 'fake-id'),
    allow: vi.fn(async () => true),
  }
  function port() {
    const onMessage = event<[unknown]>(),
      onDisconnect = event<[]>()
    return {
      name: 'wt:offscreen-audio',
      sender: { id: 'extension', url: 'chrome-extension://extension/offscreen.html' },
      onMessage,
      onDisconnect,
      disconnect: vi.fn(() => onDisconnect.fire()),
      postMessage: vi.fn((msg: { type: string }) => {
        if (msg.type === 'start') onMessage.fire({ type: 'ready' })
      }),
    }
  }
  return { ...env, port }
})
vi.mock('wxt/browser', () => ({
  browser: {
    runtime: {
      id: 'extension',
      getURL: () => 'chrome-extension://extension/',
      onConnect: env.connect,
      ContextType: { OFFSCREEN_DOCUMENT: 'OFFSCREEN_DOCUMENT' },
      getContexts: async () => (env.contexts ? [{}] : []),
    },
    tabs: {
      get: async (id: number) => ({
        id,
        url: 'https://video.test/watch/' + id,
        active: id === env.active,
        windowId: 7,
      }),
      onRemoved: env.removed,
      onUpdated: env.updated,
      onActivated: env.activated,
    },
    offscreen: {
      Reason: { USER_MEDIA: 'USER_MEDIA' },
      async createDocument() {
        env.contexts = 1
        const p = env.port()
        env.ports.push(p)
        env.connect.fire(p)
      },
      async closeDocument() {
        env.contexts = 0
      },
    },
    permissions: { contains: env.allow, onRemoved: env.revoked },
    tabCapture: { getMediaStreamId: env.stream },
  },
}))
const endpoint = 'http://127.0.0.1:8000/v1/audio/transcriptions'
const page = (id: number) => 'https://video.test/watch/' + id
const clip = () => Buffer.from(encodeAudioWav(new Float32Array(32000), 16000)).toString('base64')
const response = (text: string) => new Response(JSON.stringify({ text }))

describe('tab audio owner', () => {
  beforeEach(() => {
    for (const e of [env.connect, env.removed, env.updated, env.activated, env.revoked]) e.clear()
    env.contexts = 0
    env.active = 1
    env.ports.length = 0
    env.stream.mockClear()
    env.allow.mockResolvedValue(true)
  })
  afterEach(() => vi.unstubAllGlobals())
  it('checks a silent capture from the worker and retires a disappearing document without sending heartbeats', async () => {
    vi.useFakeTimers()
    const manager = createVideoAudioManager({
      getConfig: async () => ({ endpoint, model: 'whisper-1' }),
      onText: async () => {},
    })
    try {
      manager.install()
      await manager.start(1, page(1))
      const port = env.ports[0]!
      await vi.advanceTimersByTimeAsync(60_000)
      expect(manager.status(1)).toBe(true)
      expect(port.postMessage.mock.calls.map(([message]) => message.type)).toEqual(['start'])
      env.contexts = 0
      await vi.advanceTimersByTimeAsync(20_000)
      expect(manager.status(1)).toBe(false)
    } finally {
      await manager.stop()
      vi.useRealTimers()
    }
  })
  it('stops and reports overload instead of silently replacing a queued speech clip', async () => {
    const stopped = vi.fn(),
      notify = vi.fn()
    const fetcher = vi.fn(
      (_url: unknown, args: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          args.signal!.addEventListener('abort', () => reject(Error('cancelled')), { once: true })
        }),
    )
    vi.stubGlobal('fetch', fetcher)
    const manager = createVideoAudioManager({
      getConfig: async () => ({ endpoint, model: 'whisper-1' }),
      onText: notify,
      onStopped: stopped,
    })
    manager.install()
    await manager.start(1, page(1))
    const speech = { type: 'clip', wav: clip() },
      p = env.ports[0]!
    p.onMessage.fire(speech)
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce())
    p.onMessage.fire(speech)
    p.onMessage.fire(speech)
    await vi.waitFor(() => expect(stopped).toHaveBeenCalledWith(1, page(1), 'overload'))
    expect(fetcher.mock.calls[0]![1].signal!.aborted).toBe(true)
    expect(env.contexts).toBe(0)
    expect(notify).not.toHaveBeenCalled()
  })
  it('limits requests to the configured transcription endpoint and disallows redirects, cookies and main-model headers', async () => {
    for (const bad of [
      'http://remote.test/v1/audio/transcriptions',
      'https://u:p@host.test/v1/audio/transcriptions',
      'https://host.test/v1/audio/transcriptions?token=a',
      'https://host.test/v1/chat/completions',
    ])
      expect(transcriptionEndpoint(bad)).toBeUndefined()
    const fetcher = vi.fn(async () => response(' received '))
    vi.stubGlobal('fetch', fetcher)
    const signal = new AbortController().signal
    expect(await transcribeAudio({ endpoint, model: 'whisper-1' }, new Blob(['clip']), signal)).toBe('received')
    expect(fetcher).toHaveBeenCalledWith(
      new URL(endpoint),
      expect.objectContaining({ method: 'POST', credentials: 'omit', redirect: 'error' }),
    )
    expect(fetcher).not.toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ headers: expect.anything() }))
  })
  it('serializes capture starts, ignores a retired port and aborts pending uploads on navigation', async () => {
    let resolveFetch!: (r: Response) => void
    const fetcher = vi.fn(
      (_u: unknown, _o: RequestInit) =>
        new Promise<Response>((r) => {
          resolveFetch = r
        }),
    )
    vi.stubGlobal('fetch', fetcher)
    const notify = vi.fn(async () => {}),
      stopped = vi.fn()
    const m = createVideoAudioManager({
      getConfig: async () => ({ endpoint, model: 'whisper-1' }),
      onText: notify,
      onStopped: stopped,
    })
    m.install()
    await Promise.all([m.start(1, page(1)), m.start(1, page(1))])
    expect(env.stream).toHaveBeenCalledTimes(1)
    const old = env.ports[0]!
    old.onMessage.fire({ type: 'clip', wav: clip() })
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1))
    const signal = fetcher.mock.calls[0]![1].signal!
    env.active = 2
    await m.start(2, page(2))
    expect(signal.aborted).toBe(true)
    expect(m.status(1)).toBe(false)
    expect(m.status(2)).toBe(true)
    old.onMessage.fire({ type: 'clip', wav: clip() })
    resolveFetch(response('stale'))
    await Promise.resolve()
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(notify).not.toHaveBeenCalled()
    env.updated.fire(2, { url: page(2) + '?next' })
    await vi.waitFor(() => expect(env.contexts).toBe(0))
    expect(stopped.mock.calls).toEqual([
      [1, page(1)],
      [2, page(2)],
    ])
  })
  it('refuses a missing grant and closes on permission removal or loss of the offscreen port', async () => {
    const m = createVideoAudioManager({
      getConfig: async () => ({ endpoint, model: 'whisper-1' }),
      onText: async () => {},
    })
    m.install()
    env.allow.mockResolvedValue(false)
    await expect(m.start(1, page(1))).rejects.toThrow()
    expect(env.stream).not.toHaveBeenCalled()
    env.allow.mockResolvedValue(true)
    await m.start(1, page(1))
    env.revoked.fire({ permissions: ['tabCapture'] })
    await vi.waitFor(() => expect(env.contexts).toBe(0))
    await m.start(1, page(1))
    env.ports.at(-1)!.disconnect()
    await vi.waitFor(() => expect(env.contexts).toBe(0))
    expect(m.status(1)).toBe(false)
  })
})
