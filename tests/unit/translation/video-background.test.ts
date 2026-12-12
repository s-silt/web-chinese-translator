import { IDBFactory, IDBKeyRange } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import { installTranslationBackground } from '../../../src/translation/background'
import { DEFAULT_TRANSLATION_CONFIG, translationConfigItem } from '../../../src/translation/config'
import { putManualPageGrant } from '../../../src/translation/manual-page'
import { isTranslationMessage } from '../../../src/translation/messages'
import { readApiKey, readAsrApiKey, writeApiKey, writeAsrApiKey } from '../../../src/translation/secrets'
import {
  TabInvocationRequired,
  type AudioService,
  type createVideoAudioManager,
} from '../../../src/translation/video-audio-manager'
import { DEFAULT_SETTINGS, settingsItem } from '../../../src/shared/settings'
import { fakeContentScripts } from '../shared/fake-scripting'

type AudioOptions = Parameters<typeof createVideoAudioManager>[0]
const capture = vi.hoisted(() => ({
  installs: 0,
  install: vi.fn((): void => {
    capture.installs++
  }),
  start: vi.fn<(id: number, url: string) => Promise<void>>(),
  stop: vi.fn<(id?: number) => Promise<void>>(),
  status: vi.fn<(id: number) => boolean>(),
  options: undefined as AudioOptions | undefined,
}))
vi.mock('../../../src/translation/video-audio-manager', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/translation/video-audio-manager')>()),
  createVideoAudioManager: (options: AudioOptions) => {
    capture.options = options
    return capture
  },
}))

const url = 'https://www.youtube.com/watch?v=synthetic'
const tabId = 7
const documentId = 'synthetic-player-document'
const textBase = 'https://model.example/v1'
const asrBase = 'https://speech.example/v1'
const config = {
  ...DEFAULT_TRANSLATION_CONFIG,
  baseUrl: textBase,
  model: 'text-model',
  asrBaseUrl: asrBase,
  asrModel: 'speech-model',
}
const removedListeners: Parameters<typeof fakeBrowser.permissions.onRemoved.addListener>[0][] = []
const addedListeners: Parameters<typeof fakeBrowser.permissions.onAdded.addListener>[0][] = []
const connectionListeners = new Set<Parameters<typeof fakeBrowser.runtime.onConnect.addListener>[0]>()

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function extension(page: string) {
  return { id: fakeBrowser.runtime.id, url: fakeBrowser.runtime.getURL(page as '/popup.html'), frameId: 0 }
}
function content() {
  return {
    id: fakeBrowser.runtime.id,
    url,
    documentId,
    frameId: 0,
    tab: { id: tabId, url, windowId: 2, incognito: false },
  }
}
function trigger(message: unknown, sender: object): Promise<unknown> {
  expect(isTranslationMessage(message)).toBe(true)
  return new Promise((resolve) => {
    void fakeBrowser.runtime.onMessage.trigger(message, sender, resolve)
  })
}
function audio(
  action: 'start' | 'stop' | 'status',
  sender: object = extension('/popup.html'),
  target = { tabId, url },
) {
  return trigger({ type: 'wt:video-audio', action, ...target }, sender)
}
function captions(text: string, sender = content()) {
  return trigger(
    {
      type: 'wt:translate',
      mode: 'auto',
      captions: true,
      pageId: 'video-page',
      requestId: 'cue-request',
      texts: [text],
    },
    sender,
  )
}

function fixture() {
  const player = { id: tabId, url, active: true, incognito: false, windowId: 2, lastAccessed: 100 }
  const tabs = [player]
  const state = { windowId: 2, documentId, documentUrl: url }
  vi.spyOn(fakeBrowser.tabs, 'query').mockImplementation(
    async (query) =>
      tabs.filter(
        (item) =>
          (!query.currentWindow || item.windowId === state.windowId) &&
          (query.windowId === undefined || item.windowId === query.windowId) &&
          (query.active === undefined || item.active === query.active),
      ) as never,
  )
  vi.spyOn(fakeBrowser.tabs, 'get').mockImplementation(async (id) => {
    const tab = tabs.find((item) => item.id === id)
    if (!tab) throw Error('Unknown synthetic tab')
    return tab as never
  })
  vi.spyOn(fakeBrowser.tabs, 'update').mockImplementation((async (id: number, update: { active?: boolean }) => {
    const selected = tabs.find((tab) => tab.id === id)
    if (!selected) throw Error('Unknown synthetic tab')
    if (update.active)
      tabs.forEach((tab) => {
        if (tab.windowId === selected.windowId) tab.active = tab.id === id
      })
    return selected
  }) as never)
  vi.spyOn(fakeBrowser.scripting, 'executeScript').mockImplementation(async (args) => {
    if (args.files) return []
    if (
      args.target.tabId !== player.id ||
      (args.target.documentIds && !args.target.documentIds.includes(state.documentId))
    )
      return []
    return [{ frameId: 0, documentId: state.documentId, result: state.documentUrl }] as never
  })
  const send = vi.spyOn(fakeBrowser.tabs, 'sendMessage').mockResolvedValue({ ok: true } as never)
  const origins = new Set(['https://www.youtube.com/*', 'https://model.example/*', 'https://speech.example/*'])
  vi.spyOn(fakeBrowser.permissions, 'contains').mockImplementation(async (query) =>
    (query.origins ?? []).every((origin) => origins.has(origin)),
  )
  let service: AudioService | undefined
  let recording: { id: number; url: string } | undefined
  capture.status.mockImplementation((id) => recording?.id === id)
  capture.start.mockImplementation(async (id, href) => {
    service = await capture.options!.getConfig(id, href)
    if (!service) throw Error('Configuration unavailable')
    recording = { id, url: href }
  })
  capture.stop.mockImplementation(async (id) => {
    if (!recording || (id !== undefined && id !== recording.id)) return
    const previous = recording
    recording = undefined
    capture.options!.onStopped?.(previous.id, previous.url)
  })
  // Every request stays within this process, including unexpected non-model traffic.
  const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    if (String(input) !== textBase + '/chat/completions') throw Error('Unexpected fixture endpoint')
    return Response.json({ choices: [{ message: { content: JSON.stringify(['译文']) } }] })
  })
  const disconnect = () => {
    if (!recording) throw Error('No open fixture recording')
    const previous = recording
    recording = undefined
    capture.options!.onStopped?.(previous.id, previous.url)
  }
  return { player, tabs, state, send, origins, fetcher, disconnect, service: () => service }
}

beforeEach(async () => {
  fakeBrowser.reset()
  vi.clearAllMocks()
  vi.stubGlobal('indexedDB', new IDBFactory())
  vi.stubGlobal('IDBKeyRange', IDBKeyRange)
  fakeContentScripts()
  await translationConfigItem.setValue(config)
  await settingsItem.setValue(DEFAULT_SETTINGS)
  vi.spyOn(fakeBrowser.contextMenus.onClicked, 'addListener').mockImplementation(() => undefined)
  vi.spyOn(fakeBrowser.commands.onCommand, 'addListener').mockImplementation(() => undefined)
  vi.spyOn(fakeBrowser.runtime.onConnect, 'addListener').mockImplementation((listener) => {
    connectionListeners.add(listener)
  })
  vi.spyOn(fakeBrowser.permissions.onAdded, 'addListener').mockImplementation((listener) => {
    addedListeners.push(listener)
  })
  removedListeners.length = 0
  vi.spyOn(fakeBrowser.permissions.onRemoved, 'addListener').mockImplementation((listener) => {
    removedListeners.push(listener)
  })
  vi.spyOn(fakeBrowser.alarms, 'create').mockResolvedValue()
  vi.spyOn(fakeBrowser.alarms, 'clear').mockResolvedValue(true as never)
  installTranslationBackground()
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('Chromium 视频后台消息', () => {
  it('媒体动作只能发给原弹窗查阅过的顶层文档，包括同 URL 的替换页面', async () => {
    const { send, state } = fixture()
    const popup = { ...extension('/popup.html'), documentId: 'toolbar-view' }
    const status = { ok: true, scene: 'vod', enabled: true, pip: false, transcript: false }
    send.mockResolvedValue(status as never)
    const request = { type: 'wt:media-action', action: 'toggle', tabId, url, documentId }
    expect(await trigger(request, popup)).toMatchObject({ ok: false })
    expect(await trigger({ type: 'wt:media-scene' }, content())).toMatchObject({ ok: false })
    expect(await trigger({ type: 'wt:media-scene' }, popup)).toMatchObject({ ...status, tabId, url })
    expect(await trigger(request, { ...popup, documentId: 'different-popup' })).toMatchObject({ ok: false })
    expect(await trigger(request, popup)).toMatchObject({ ok: true })
    const actions = () => send.mock.calls.filter((call) => (call[1] as { action?: string }).action === 'toggle')
    expect(actions()).toHaveLength(1)
    state.documentId = 'new-player-at-the-same-url'
    expect(await trigger(request, popup)).toMatchObject({ ok: false })
    expect(await trigger({ type: 'wt:media-scene' }, popup)).toMatchObject({ ok: true, documentId: state.documentId })
    expect(await trigger(request, popup)).toMatchObject({ ok: false })
    expect(actions()).toHaveLength(1)
  })

  it('页面被替换后不把在途纪要传回弹窗', async () => {
    const { send, state } = fixture()
    const popup = { ...extension('/popup.html'), documentId: 'original-popup' }
    const status = { ok: true, scene: 'meeting', enabled: true, pip: false, transcript: true }
    send.mockResolvedValue(status as never)
    expect(await trigger({ type: 'wt:media-scene' }, popup)).toMatchObject({ ok: true })
    send.mockImplementationOnce(async () => {
      state.documentId = 'next-document'
      return { ...status, markdown: 'Previous room minutes' } as never
    })
    const reply = await trigger({ type: 'wt:media-action', action: 'export', tabId, url, documentId }, popup)
    expect(reply).toMatchObject({ ok: false })
    expect(reply).not.toHaveProperty('markdown')
  })

  it('resumes only the prepared document after its missing grant and deduplicates the popup reply', async () => {
    const { origins } = fixture()
    const site = 'https://www.youtube.com/*'
    origins.delete(site)
    const sender = { ...extension('/popup.html'), documentId: 'popup-before-allow' }
    const control = (action: 'prepare' | 'start') =>
      trigger({ type: 'wt:video-audio', action, tabId, url, requestId: 'real-gesture' }, sender)
    expect(await control('prepare')).toMatchObject({ ok: true, active: false })
    expect(capture.start).not.toHaveBeenCalled()
    origins.add(site)
    for (const callback of addedListeners) callback({ origins: [site] })
    await vi.waitFor(() => expect(capture.start).toHaveBeenCalledOnce())
    expect(await control('start')).toMatchObject({ ok: true, active: true })
    expect(capture.start).toHaveBeenCalledTimes(1)
    await audio('stop')
  })
  it('continues an Options grant only from a new toolbar invocation on the original tab and document', async () => {
    const { tabs, player } = fixture()
    player.active = false
    const options = extension('/options.html'),
      optionsTab = { ...player, id: 18, url: options.url, active: true, lastAccessed: 200 }
    tabs.push(optionsTab)
    const sender = { ...options, tab: optionsTab, documentId: 'initial-options-document' }
    capture.start.mockRejectedValueOnce(new TabInvocationRequired())
    expect(
      await trigger({ type: 'wt:video-audio', action: 'prepare', tabId, url, requestId: 'options-consent' }, sender),
    ).toMatchObject({ ok: false })
    expect(player.active).toBe(true)
    const other = { ...player, id: 55, url: url + '-other', active: true }
    player.active = false
    tabs.push(other)
    const popup = { ...extension('/popup.html'), documentId: 'second-toolbar' }
    const status = { type: 'wt:video-audio', action: 'status' }
    expect(await trigger(status, popup)).toMatchObject({ ok: true, active: false, tabId: 55 })
    expect(capture.start).toHaveBeenCalledOnce()
    other.active = false
    player.active = true
    expect(await trigger(status, popup)).toMatchObject({ ok: true, active: true, tabId, url })
    expect(await trigger(status, popup)).toMatchObject({ ok: true, active: true })
    expect(capture.start).toHaveBeenCalledTimes(2)
    await audio('stop')
  })
  it.each(['cancel', 'different document'] as const)('a later grant does not revive a %s consent', async (reason) => {
    const { origins, state } = fixture()
    const site = 'https://www.youtube.com/*'
    origins.delete(site)
    const sender = { ...extension('/popup.html'), documentId: 'popup-2' }
    const control = (action: 'prepare' | 'cancel' | 'start') =>
      trigger({ type: 'wt:video-audio', action, tabId, url, requestId: 'denied-gesture' }, sender)
    expect(await control('prepare')).toMatchObject({ ok: true, active: false })
    if (reason === 'cancel') await control('cancel')
    else state.documentId = 'new-tab-document'
    origins.add(site)
    for (const callback of addedListeners) callback({ origins: [site] })
    expect(await control('start')).toMatchObject({ ok: false })
    expect(capture.start).not.toHaveBeenCalled()
    await audio('stop')
  })
  it('页面只能查询或停止自己文档的音频会话', async () => {
    fixture()
    const status = { type: 'wt:video-page-audio', action: 'status' }
    const stop = { ...status, action: 'stop' }
    expect(isTranslationMessage({ ...stop, tabId })).toBe(false)
    expect(await trigger(status, content())).toEqual({ ok: true, active: false })
    expect(await audio('start')).toMatchObject({ ok: true, active: true })
    expect(await trigger(status, content())).toEqual({ ok: true, active: true })
    expect(await trigger(stop, { ...content(), documentId: 'old-document' })).toEqual({ ok: true, active: false })
    expect(await trigger(stop, { ...content(), frameId: 1 })).toMatchObject({ ok: false })
    expect(await trigger(status, content())).toEqual({ ok: true, active: true })
    expect(await trigger(stop, content())).toEqual({ ok: true, active: false })
    expect(await audio('status')).toMatchObject({ ok: true, active: false })
  })
  it('仅自己的弹窗和设置页能控制录音，拒绝内容脚本、其他扩展和相似页面', async () => {
    fixture()
    expect(capture.installs).toBe(1)
    for (const sender of [
      content(),
      extension('/offscreen.html'),
      extension('/popup.html.backup'),
      extension('/embed/options.html'),
      { ...extension('/popup.html'), id: 'other-extension' },
      { ...extension('/options.html'), frameId: 2 },
    ]) {
      for (const action of ['start', 'stop', 'status'] as const)
        expect(await audio(action, sender)).toMatchObject({ ok: false })
    }
    expect(capture.start).not.toHaveBeenCalled()
    expect(await audio('start')).toMatchObject({ ok: true, active: true, tabId, url })
    expect(await audio('stop')).toMatchObject({ ok: true, active: false })
  })

  it('从设置页按同一窗口最近访问的标签选定目标，开始前重新验证', async () => {
    const { tabs, player } = fixture()
    player.active = false
    const options = extension('/options.html')
    const optionsTab = { ...player, id: 15, url: options.url, active: true, lastAccessed: 200 }
    const olderTab = { ...player, id: 8, url: url + '1', lastAccessed: 50 }
    const foreignTab = { ...player, id: 9, url: url + '2', windowId: 3, active: true, lastAccessed: 300 }
    tabs.push(olderTab, optionsTab, foreignTab)
    const sender = { ...options, tab: optionsTab }
    expect(await trigger({ type: 'wt:video-audio', action: 'status' }, sender)).toMatchObject({
      ok: true,
      active: false,
      tabId,
      url,
    })
    expect(await audio('start', sender, { tabId: olderTab.id, url: olderTab.url })).toMatchObject({ ok: false })
    expect(await audio('start', sender, { tabId: foreignTab.id, url: foreignTab.url })).toMatchObject({ ok: false })
    expect(capture.start).not.toHaveBeenCalled()
    expect(await audio('start', sender)).toMatchObject({ ok: true, active: true, tabId, url })
    expect(player.active).toBe(true)
    expect(capture.start).toHaveBeenCalledWith(tabId, url)
    await audio('stop')
  })

  it('拒绝过时的标签 ID、地址和其他窗口或无痕目标', async () => {
    const { player, state } = fixture()
    expect(await audio('start', undefined, { tabId: 8, url })).toMatchObject({ ok: false })
    expect(await audio('start', undefined, { tabId, url: url + '1' })).toMatchObject({ ok: false })
    state.windowId = 3
    expect(await audio('start')).toMatchObject({ ok: false })
    state.windowId = player.windowId
    player.incognito = true
    expect(await audio('start')).toMatchObject({ ok: false })
    player.incognito = false
    state.documentUrl = url + '2'
    expect(await audio('start')).toMatchObject({ ok: false })
    expect(capture.start).not.toHaveBeenCalled()
  })

  it('只向绑定的顶层文档发文字，停止后或同 URL 文档替换后丢弃晚到文字', async () => {
    const { send, state } = fixture()
    const signal = new AbortController().signal
    const feed = (text: string) => capture.options!.onText(tabId, url, text, signal)
    expect(await audio('start')).toMatchObject({ ok: true, active: true })
    await feed('Synthetic first line')
    expect(send).toHaveBeenCalledWith(
      tabId,
      { type: 'wt:video-audio-feed', url, active: true, text: 'Synthetic first line' },
      { frameId: 0, documentId },
    )
    expect(await audio('stop')).toMatchObject({ ok: true, active: false })
    await vi.waitFor(() =>
      expect(send).toHaveBeenCalledWith(
        tabId,
        { type: 'wt:video-audio-feed', url, active: false },
        { frameId: 0, documentId },
      ),
    )
    send.mockClear()
    await feed('Synthetic stopped line')
    expect(send).not.toHaveBeenCalled()
    expect(await audio('start')).toMatchObject({ ok: true, active: true })
    state.documentId = 'same-url-replacement'
    send.mockClear()
    await feed('Synthetic previous document line').catch(() => undefined)
    expect(send.mock.calls.some(([, message]) => (message as { text?: string }).text !== undefined)).toBe(false)
    await audio('stop')
  })

  it('只接受当前捕获文档的端口，并在文档端口断开时立即收回轨道', async () => {
    fixture()
    const connect = (id: string) => {
      const disconnected: Array<() => void> = []
      const port = {
        name: 'wt:video-page-session',
        sender: { ...content(), documentId: id },
        onDisconnect: { addListener: (callback: () => void) => disconnected.push(callback) },
        onMessage: { addListener: vi.fn() },
        disconnect: vi.fn(),
      }
      for (const listener of connectionListeners) listener(port as never)
      return { port, close: () => disconnected.forEach((callback) => callback()) }
    }
    expect(await audio('start')).toMatchObject({ ok: true, active: true })
    expect(connect('same-url-different-document').port.disconnect).toHaveBeenCalled()
    const active = connect(documentId)
    expect(active.port.disconnect).not.toHaveBeenCalled()
    expect(connect(documentId).port.disconnect).toHaveBeenCalled()
    active.close()
    await vi.waitFor(() => expect(capture.stop).toHaveBeenCalled())
    expect(await audio('status')).toMatchObject({ ok: true, active: false })
  })

  it('引擎意外断开后清除绑定并丢弃迟到的转写', async () => {
    const { send, disconnect } = fixture()
    expect(await audio('start')).toMatchObject({ ok: true, active: true })
    disconnect()
    await vi.waitFor(() =>
      expect(send).toHaveBeenCalledWith(
        tabId,
        { type: 'wt:video-audio-feed', active: false, url },
        { documentId, frameId: 0 },
      ),
    )
    send.mockClear()
    await capture
      .options!.onText(tabId, url, 'Late words after disconnect', new AbortController().signal)
      .catch(() => undefined)
    expect(send).not.toHaveBeenCalled()
    expect(await audio('status')).toMatchObject({ ok: true, active: false })
  })

  it('转写完成时重新核验站点权限，即使权限变更事件尚未到达', async () => {
    const { send, origins } = fixture()
    expect(await audio('start')).toMatchObject({ ok: true, active: true })
    origins.delete('https://www.youtube.com/*')
    send.mockClear()
    await capture
      .options!.onText(tabId, url, 'Late words after revocation', new AbortController().signal)
      .catch(() => undefined)
    expect(send.mock.calls.some(([, message]) => (message as { text?: string }).text !== undefined)).toBe(false)
    await audio('stop')
  })

  it('页面地址不变而转写服务已更换时，旧服务的结果不能传回页面', async () => {
    const { send } = fixture()
    expect(await audio('start')).toMatchObject({ ok: true, active: true })
    // Expose the updated storage read before Chrome delivers the corresponding change event.
    vi.spyOn(translationConfigItem, 'getValue').mockResolvedValue({
      ...config,
      asrBaseUrl: 'https://speech.example/other/v1',
    })
    send.mockClear()
    await capture
      .options!.onText(tabId, url, 'Result from the previous service', new AbortController().signal)
      .catch(() => undefined)
    expect(send.mock.calls.some(([, message]) => (message as { text?: string }).text !== undefined)).toBe(false)
    await audio('stop')
  })

  it.each(['master', 'config', 'permissions'] as const)('%s 变更使等待顶层文档核验的启动请求失效', async (cause) => {
    const { send } = fixture()
    const entered = deferred<void>()
    const release = deferred<void>()
    vi.mocked(fakeBrowser.scripting.executeScript).mockImplementationOnce(async () => {
      entered.resolve()
      await release.promise
      return [{ frameId: 0, documentId, result: url }] as never
    })
    const pending = audio('start')
    await entered.promise
    if (cause === 'master') await settingsItem.setValue({ ...DEFAULT_SETTINGS, enabled: false })
    if (cause === 'config') await translationConfigItem.setValue({ ...config, asrModel: 'different-model' })
    if (cause === 'permissions')
      removedListeners.forEach((listener) => listener({ origins: ['https://speech.example/*'] }))
    release.resolve()
    expect(await pending).toMatchObject({ ok: false })
    expect(capture.start).not.toHaveBeenCalled()
    expect(send.mock.calls.some(([, message]) => (message as { active?: boolean }).active)).toBe(false)
  })
})

describe('字幕翻译权限与转写密钥', () => {
  it('站点授权可独立启用字幕，普通自动翻译仍需要自己的开关', async () => {
    const { fetcher } = fixture()
    const modelCalls = () => fetcher.mock.calls.filter(([input]) => !String(input).startsWith('chrome-extension://'))
    expect(await trigger({ type: 'wt:page-modes' }, content())).toMatchObject({
      ok: true,
      modes: { video: true, auto: false },
    })
    expect(
      await trigger({ type: 'wt:translate', mode: 'auto', texts: ['An ordinary paragraph.'] }, content()),
    ).toMatchObject({ ok: false })
    expect(modelCalls()).toHaveLength(0)
    expect(await captions('An independently authorized synthetic caption.')).toMatchObject({
      ok: true,
      texts: ['译文'],
    })
    expect(modelCalls()).toHaveLength(1)
  })

  it('授权站点读取自己文档的播放器字幕轨无需启用整页自动翻译', async () => {
    const { origins } = fixture()
    const execute = vi.mocked(fakeBrowser.scripting.executeScript)
    execute.mockResolvedValueOnce([{ frameId: 0, documentId, result: 'synthetic-track-description' }] as never)
    expect(await trigger({ type: 'wt:video-track' }, content())).toEqual({
      ok: true,
      track: 'synthetic-track-description',
    })
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        target: { tabId, documentIds: [documentId] },
        world: 'MAIN',
        args: [url],
      }),
    )
    origins.delete('https://www.youtube.com/*')
    execute.mockClear()
    expect(await trigger({ type: 'wt:video-track' }, content())).toEqual({ ok: true, track: null })
    expect(execute).not.toHaveBeenCalled()
  })

  it('模型请求已发出时撤销站点权限，迟到的字幕结果不会返回', async () => {
    const { origins, fetcher } = fixture()
    const reply = deferred<Response>()
    fetcher.mockReturnValueOnce(reply.promise)
    const pending = captions('Synthetic sentence whose site permission expires in flight.')
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce())
    origins.delete('https://www.youtube.com/*')
    reply.resolve(Response.json({ choices: [{ message: { content: JSON.stringify(['late-translation']) } }] }))
    const result = await pending
    expect(result).toMatchObject({ ok: false })
    expect(result).not.toHaveProperty('texts')
  })

  it('本页手动授权只允许当前文档翻译字幕，录音需要持久站点权限', async () => {
    const { origins, fetcher, state } = fixture()
    origins.delete('https://www.youtube.com/*')
    expect(await captions('Synthetic caption without a grant.')).toMatchObject({ ok: false })
    await putManualPageGrant({ tabId, url, documentId, id: 'fixture-grant' })
    expect(await captions('A synthetic caption with a temporary page grant.')).toMatchObject({
      ok: true,
      texts: ['译文'],
    })
    expect(await audio('start')).toMatchObject({ ok: false })
    state.documentId = 'same-url-new-document'
    expect(await captions('The old document no longer has a grant.')).toMatchObject({ ok: false })
    expect(
      await captions('The new document has no grant yet.', { ...content(), documentId: state.documentId }),
    ).toMatchObject({ ok: false })
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('字幕授权受总开关、字幕开关、网站范围、敏感页面、文档和模型接口权限约束', async () => {
    const { fetcher, origins, player, state } = fixture()
    const sample = 'Synthetic blocked subtitle.'
    for (const patch of [
      { videoSubtitleEnabled: false },
      { excludedHosts: ['www.youtube.com'] },
      { siteScopeMode: 'include' as const, siteScopeHosts: ['elsewhere.example'] },
      { model: '' },
    ]) {
      await translationConfigItem.setValue({ ...config, ...patch })
      expect(await captions(sample)).toMatchObject({ ok: false })
    }
    await translationConfigItem.setValue(config)
    expect(await captions(sample, { ...content(), frameId: 1 })).toMatchObject({ ok: false })
    expect(await captions(sample, { ...content(), documentId: 'stale-document' })).toMatchObject({ ok: false })
    await settingsItem.setValue({ ...DEFAULT_SETTINGS, enabled: false })
    expect(await captions(sample)).toMatchObject({ ok: false })
    await settingsItem.setValue(DEFAULT_SETTINGS)
    origins.delete('https://model.example/*')
    expect(await captions(sample)).toMatchObject({ ok: false })
    origins.add('https://model.example/*')
    state.documentUrl = player.url = 'https://www.youtube.com/settings/tokens'
    const sender = content()
    expect(
      await captions(sample, { ...sender, url: player.url, tab: { ...sender.tab, url: player.url } }),
    ).toMatchObject({ ok: false })
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('异源转写端点不接收翻译密钥，独立转写密钥只交给绑定来源', async () => {
    const { service, origins } = fixture()
    await writeApiKey('fixture-translation-key', textBase)
    expect(await audio('start')).toMatchObject({ ok: true, active: true })
    expect(service()).toMatchObject({ endpoint: asrBase + '/audio/transcriptions', model: 'speech-model' })
    expect(service()?.apiKey || '').toBe('')
    await audio('stop')
    const save = { type: 'wt:save-config', patch: { asrBaseUrl: asrBase }, asrApiKey: 'fixture-speech-key' }
    expect(await trigger(save, content())).toMatchObject({ ok: false })
    const reply = await trigger(save, extension('/options.html'))
    expect(reply).toMatchObject({ ok: true })
    expect(JSON.stringify(reply)).not.toContain('fixture-speech-key')
    expect(JSON.stringify(await translationConfigItem.getValue())).not.toContain('fixture-speech-key')
    expect(await audio('start')).toMatchObject({ ok: true, active: true })
    expect(service()?.apiKey).toBe('fixture-speech-key')
    await audio('stop')
    origins.delete('https://speech.example/*')
    expect(await audio('start')).toMatchObject({ ok: false })
  })

  it('同源转写可复用翻译密钥，单独保存的同源转写密钥优先', async () => {
    const { service } = fixture()
    await writeApiKey('fixture-primary-key', textBase)
    const speech = 'https://model.example/speech/v1'
    await translationConfigItem.setValue({ ...config, asrBaseUrl: speech })
    expect(await audio('start')).toMatchObject({ ok: true, active: true })
    expect(service()).toMatchObject({ endpoint: speech + '/audio/transcriptions', apiKey: 'fixture-primary-key' })
    await audio('stop')
    expect(
      await trigger(
        { type: 'wt:save-config', patch: { asrBaseUrl: speech }, asrApiKey: 'fixture-specific-key' },
        extension('/options.html'),
      ),
    ).toMatchObject({ ok: true })
    expect(await audio('start')).toMatchObject({ ok: true, active: true })
    expect(service()?.apiKey).toBe('fixture-specific-key')
    await audio('stop')
  })

  it('保存并读回规范化的转写地址、模型和开关，留空时使用翻译端点与 whisper-1', async () => {
    const { service } = fixture()
    const options = extension('/options.html')
    const patch = {
      videoSubtitleEnabled: false,
      asrBaseUrl: ' https://SPEECH.example/gateway/v1/// ',
      asrModel: 'synthetic-transcriber',
    }
    const stored = { ...patch, asrBaseUrl: 'https://speech.example/gateway/v1' }
    expect(await trigger({ type: 'wt:save-config', patch }, options)).toMatchObject({ ok: true, config: stored })
    expect(await trigger({ type: 'wt:get-config' }, options)).toMatchObject({ ok: true, config: stored })
    expect(await translationConfigItem.getValue()).toMatchObject(stored)
    expect(await audio('start')).toMatchObject({ ok: false })
    const reset = { videoSubtitleEnabled: true, asrBaseUrl: '', asrModel: '' }
    expect(await trigger({ type: 'wt:save-config', patch: reset }, options)).toMatchObject({ ok: true, config: reset })
    expect(await audio('start')).toMatchObject({ ok: true, active: true })
    expect(service()).toMatchObject({ endpoint: textBase + '/audio/transcriptions', model: 'whisper-1' })
    await audio('stop')
  })

  it('配置写入失败后恢复翻译与转写各自的密钥和旧配置', async () => {
    fixture()
    await writeApiKey('fixture-old-main', textBase)
    await writeAsrApiKey('fixture-old-speech', asrBase)
    const write = vi.spyOn(translationConfigItem, 'setValue').mockRejectedValueOnce(Error('fixture write failed'))
    const reply = await trigger(
      {
        type: 'wt:save-config',
        patch: { baseUrl: textBase, model: 'new-model', asrBaseUrl: asrBase, asrModel: 'new-asr-model' },
        apiKey: 'fixture-new-main',
        asrApiKey: 'fixture-new-speech',
      },
      extension('/options.html'),
    )
    expect(write).toHaveBeenCalledOnce()
    expect(reply).toMatchObject({ ok: false })
    expect(await translationConfigItem.getValue()).toEqual(config)
    expect(await readApiKey(textBase)).toBe('fixture-old-main')
    expect(await readAsrApiKey(asrBase)).toBe('fixture-old-speech')
  })

  it('更换转写端点需授权新来源，拒绝时保留旧端点和绑定密钥', async () => {
    fixture()
    await writeAsrApiKey('fixture-bound-speech', asrBase)
    const newBase = 'https://ungranted.example/v1'
    const reply = await trigger(
      {
        type: 'wt:save-config',
        patch: { asrBaseUrl: newBase },
        asrApiKey: 'fixture-other-speech',
      },
      extension('/options.html'),
    )
    expect(reply).toMatchObject({ ok: false })
    expect(await translationConfigItem.getValue()).toMatchObject({ asrBaseUrl: asrBase })
    expect(await readAsrApiKey(asrBase)).toBe('fixture-bound-speech')
    await expect(readAsrApiKey(newBase)).rejects.toThrow()
  })
})
