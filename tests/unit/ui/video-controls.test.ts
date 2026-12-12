import { enableAutoUnmount, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import VideoControls from '../../../src/components/video-controls.vue'
import Popup from '../../../src/entrypoints/popup/App.vue'
import Options from '../../../src/entrypoints/options/App.vue'
import { clearToasts } from '../../../src/components/toast'
import { DEFAULT_TRANSLATION_CONFIG, type TranslationConfig } from '../../../src/translation/config'
import {
  isTranslationMessage,
  type MediaAction,
  type MediaState,
  type TranslationReply,
} from '../../../src/translation/messages'
import { MESSAGES } from '../../../src/i18n'
import zhCN from '../../../src/i18n/zh-CN'
import { settingsItem } from '../../../src/shared/settings'
import { TARGET_LANGUAGES, TARGET_LANGUAGE_NATIVE_LABEL } from '../../../src/translation/target-language'
import {
  mockContent,
  mockPermission,
  mockVersion,
  openTab,
  seedChineseUi,
  settle,
  contentWith,
  ZH_SETTINGS,
} from './helpers'

const PAGE = { tabId: 17, url: 'https://video.example/watch?v=lesson' }
const DOCUMENT_ID = '8834c3e1-47c1-4097-b619-a80117b6a861'
const CONFIG: TranslationConfig = {
  ...DEFAULT_TRANSLATION_CONFIG,
  baseUrl: 'https://translation.example/v1',
  model: 'translator',
  asrBaseUrl: 'https://speech.example/v1',
  asrModel: 'transcriber',
}
const GET_CONFIG = { type: 'wt:get-config' }
const STATUS = { type: 'wt:video-audio', action: 'status', viewId: expect.any(String) }
const ACTION = '[data-test="wt-video-audio-action"]'
const CAPTIONS = '[data-test="wt-video-captions"] [role="switch"]'
const BASE = '[data-test="wt-video-asr-base"]'
const MODEL = '[data-test="wt-video-asr-model"]'
const KEY = '[data-test="wt-video-asr-key"]'
const SAVE = '[data-test="wt-video-asr-save"]'

type AudioReply = TranslationReply<'wt:video-audio'>
type ReadStatus = () => AudioReply | Promise<AudioReply>
type SceneReply = TranslationReply<'wt:media-scene'>
interface SceneFixture {
  state(): SceneReply | Promise<SceneReply>
  act?(action: MediaAction): TranslationReply<'wt:media-action'> | Promise<TranslationReply<'wt:media-action'>>
}

function background(readStatus: ReadStatus = () => ({ ok: true, active: false, ...PAGE }), scene?: SceneFixture) {
  let config = CONFIG
  return vi.spyOn(fakeBrowser.runtime, 'sendMessage').mockImplementation(async (message: unknown) => {
    if (!isTranslationMessage(message)) throw new Error('无效的翻译消息')
    if (message.type === 'wt:media-scene' && scene) return scene.state()
    if (message.type === 'wt:media-action' && scene?.act) return scene.act(message.action)
    if (message.type === 'wt:video-audio') {
      if (message.action === 'status') return readStatus()
      return { ok: true, active: message.action === 'start', tabId: message.tabId, url: message.url }
    }
    if (message.type === 'wt:save-config') config = { ...config, ...message.patch }
    if (message.type === 'wt:get-config' || message.type === 'wt:save-config') {
      return { ok: true, config, keyState: 'ready', hasKey: true, endpointAuthorized: true }
    }
    throw new Error('视频控件发出了意外的消息')
  })
}

async function render(settings = false): Promise<VueWrapper> {
  const wrapper = mount(VideoControls, { props: { settings }, attachTo: document.body })
  await settle()
  return wrapper
}

beforeEach(() => {
  fakeBrowser.reset()
  for (const event of [fakeBrowser.permissions.onAdded, fakeBrowser.permissions.onRemoved]) {
    vi.spyOn(event, 'addListener').mockImplementation(() => {})
    vi.spyOn(event, 'removeListener').mockImplementation(() => {})
  }
})
afterEach(() => {
  clearToasts()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})
enableAutoUnmount(afterEach)

describe('scene-aware controls', () => {
  it.each([
    ['github', 'en', 'GitHub', 'More controls'],
    ['article', 'zh-TW', '文章', '更多操作'],
    ['vod', 'ja', 'オンデマンド動画', 'その他の操作'],
    ['live', 'ko', '실시간 방송', '추가 작업'],
    ['meeting', 'zh-CN', '在线会议与语音房间', '更多操作'],
  ] as const)('promotes the controls for the active %s scene', async (scene, uiLanguage, title, moreLabel) => {
    await settingsItem.setValue({ ...ZH_SETTINGS, uiLanguage })
    mockVersion()
    mockPermission(true)
    mockContent(contentWith())
    const media = scene !== 'article' && scene !== 'github'
    const url = media ? PAGE.url : scene === 'github' ? 'https://github.com/vuejs/core' : 'https://example.com/article'
    const tabId = await openTab(url)
    background(() => ({ ok: true, active: false, url, tabId }), {
      state: () => ({
        ok: true,
        scene,
        url,
        tabId,
        documentId: DOCUMENT_ID,
        enabled: media,
        pip: media,
        transcript: scene === 'meeting',
      }),
    })
    const wrapper = mount(Popup, { attachTo: document.body })
    await vi.waitFor(() => expect(wrapper.find(CAPTIONS).exists()).toBe(true))
    const primary = wrapper.get('[data-scene]')
    expect(primary.attributes('data-scene')).toBe(scene)
    expect(wrapper.findAll('[data-scene]')).toHaveLength(1)
    expect(primary.get('h2').text()).toBe(title)
    expect(primary.attributes('aria-labelledby')).toBe(primary.get('h2').attributes('id'))
    const more = wrapper.get<HTMLDetailsElement>('[data-popup-more]')
    expect(more.element.open).toBe(false)
    expect(more.get('summary').text()).toBe(moreLabel)
    expect(primary.find('[data-github-dictionary]').exists()).toBe(scene === 'github')
    for (const selector of ['[data-test="wt-translate-page"]', '[data-test="wt-open-translate"]']) {
      expect(wrapper.findAll(selector)).toHaveLength(1)
      expect(wrapper.get(selector).element.closest('details')).toBe(media ? more.element : null)
    }
    expect(wrapper.findAll(ACTION)).toHaveLength(1)
    expect(wrapper.get(ACTION).element.closest('details')).toBe(media ? null : more.element)
    if (!media) {
      expect(primary.get('[data-test="wt-translate-page"]').isVisible()).toBe(true)
      expect(wrapper.find('[data-media-action]').exists()).toBe(false)
    } else {
      const labels = MESSAGES[uiLanguage]
      const captions = primary.get(CAPTIONS)
      expect(captions.attributes('aria-checked')).toBe('true')
      expect(primary.get(`label[for="${captions.attributes('id')}"]`).text()).toBe(labels.popupCaptionMaster)
      expect(primary.get('[data-media-action="toggle"]').attributes('aria-pressed')).toBe('true')
      expect(primary.get('[data-media-action="toggle"]').text()).toBe(
        scene === 'vod' ? labels.wtVideoStop : labels.wtLiveStop,
      )
      expect(primary.find('[data-media-action="font-increase"]').exists()).toBe(scene === 'live')
      expect(primary.get<HTMLButtonElement>('[data-media-action="export"]').element.disabled).toBe(scene !== 'meeting')
      expect(primary.get(ACTION).attributes('aria-describedby')).toBe('wt-video-state wt-video-disclosure')
      expect(primary.get('#wt-video-state').attributes('role')).toBe('status')
      expect(primary.get('#wt-video-disclosure').text()).toContain(labels.wtVideoAudioHint)
    }
  })

  it('moves audio capture in and out of More when an article starts and stops playing audio', async () => {
    const url = 'https://example.com/article'
    const tabId = await openTab(url)
    const tab = await fakeBrowser.tabs.get(tabId)
    mockPermission(false)
    const request = vi.spyOn(fakeBrowser.permissions, 'request')
    const send = background(() => ({ ok: true, active: false, tabId, url }), {
      state: () => ({
        ok: true,
        scene: 'article',
        tabId,
        url,
        documentId: DOCUMENT_ID,
        enabled: false,
        pip: false,
        transcript: false,
      }),
    })
    const wrapper = mount(Popup)
    const more = wrapper.get('[data-popup-more]')
    await vi.waitFor(() => expect(more.find(ACTION).exists()).toBe(true))
    for (const audible of [true, false]) {
      await fakeBrowser.tabs.onUpdated.trigger(tabId, { audible }, { ...tab, audible })
      await vi.waitFor(() => {
        expect(wrapper.findAll(ACTION)).toHaveLength(1)
        expect(wrapper.get(ACTION).element.closest('details')).toBe(audible ? null : more.element)
      })
      expect(wrapper.get('[data-scene="article"] [data-test="wt-translate-page"]').isVisible()).toBe(true)
      expect(wrapper.find('[data-media-action]').exists()).toBe(false)
      expect(wrapper.find('[data-github-action]').exists()).toBe(false)
    }
    expect(request).not.toHaveBeenCalled()
    expect(send).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'wt:video-audio', action: 'start' }))
  })

  const meeting: Extract<TranslationReply<'wt:media-scene'>, { ok: true }> = {
    ok: true,
    ...PAGE,
    documentId: DOCUMENT_ID,
    scene: 'meeting',
    enabled: true,
    pip: true,
    transcript: true,
  }
  it('ignores a previous document that replies after the active scene has changed', async () => {
    mockVersion()
    mockPermission(true)
    await openTab(PAGE.url)
    let release!: (scene: SceneReply) => void
    const pending = new Promise<SceneReply>((resolve) => {
      release = resolve
    })
    const state = vi.fn<SceneFixture['state']>(() => meeting).mockImplementationOnce(() => pending)
    background(undefined, { state })
    const wrapper = mount(Popup)
    await vi.waitFor(() => expect(state).toHaveBeenCalledTimes(1))
    expect(wrapper.find('[data-scene]').exists()).toBe(false)
    window.dispatchEvent(new Event('focus'))
    await vi.waitFor(() => expect(wrapper.get('[data-scene]').attributes('data-scene')).toBe('meeting'))
    release({ ...meeting, scene: 'vod', tabId: 1, url: 'https://old.example/watch' })
    await settle()
    expect(wrapper.get('[data-scene]').attributes('data-scene')).toBe('meeting')
  })

  it('asks for the page and translation origins on an explicit grant, independently of audio capture', async () => {
    await seedChineseUi()
    let granted = false
    vi.spyOn(fakeBrowser.permissions, 'contains').mockImplementation(async () => granted)
    const request = vi.spyOn(fakeBrowser.permissions, 'request').mockImplementation(async () => granted)
    const send = background(undefined, { state: () => meeting })
    const wrapper = mount(VideoControls, { props: { media: meeting } })
    await settle()
    const toggle = wrapper.get<HTMLButtonElement>('[data-media-action="toggle"]')
    const grant = wrapper.get<HTMLButtonElement>('[data-media-access]')
    expect(request).not.toHaveBeenCalled()
    expect(toggle.element.disabled).toBe(true)
    grant.element.click()
    expect(request).toHaveBeenCalledWith({ origins: ['https://video.example/*', 'https://translation.example/*'] })
    await settle()
    expect(wrapper.get('[role="alert"]').text()).toBe(zhCN.wtPermissionDenied)
    expect(toggle.element.disabled).toBe(true)
    granted = true
    await grant.trigger('click')
    await settle()
    expect(toggle.element.disabled).toBe(false)
    expect(wrapper.find('[data-media-access]').exists()).toBe(false)
    granted = false
    const removed = vi.mocked(fakeBrowser.permissions.onRemoved.addListener).mock.calls.at(-1)![0]
    await removed({ origins: ['https://video.example/*'] })
    await settle()
    expect(toggle.element.disabled).toBe(true)
    expect(wrapper.get('[data-media-access]').isVisible()).toBe(true)
    expect(send).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'wt:media-action' }))
  })

  it('saves only the changed language and leaves both credentials and input translation alone', async () => {
    mockPermission(false)
    const send = background()
    const wrapper = mount(VideoControls, { props: { media: meeting }, attachTo: document.body })
    await settle()
    const source = wrapper.get<HTMLSelectElement>('[data-media-language="source"]')
    const target = wrapper.get('[data-media-language="target"]')
    expect(source.findAll('option').map((item) => item.element.value)).toEqual(['auto', ...TARGET_LANGUAGES])
    await source.setValue('de')
    await settle()
    await target.get('[data-action="more"]').trigger('click')
    await settle()
    expect(new Set(target.findAll('[role="option"]').map((item) => item.attributes('data-lang')))).toEqual(
      new Set(TARGET_LANGUAGES),
    )
    await target.get('[role="option"][data-lang="ar"]').trigger('click')
    await settle()
    expect(source.element.value).toBe('de')
    const activeChip = target.get('.ui-lang-chip[aria-pressed="true"]')
    expect(activeChip.attributes('data-lang')).toBe('ar')
    expect(activeChip.attributes('lang')).toBe('ar')
    expect(activeChip.text()).toBe(TARGET_LANGUAGE_NATIVE_LABEL.ar)
    expect(
      send.mock.calls.map(([m]) => m).filter((m) => isTranslationMessage(m) && m.type === 'wt:save-config'),
    ).toEqual([
      { type: 'wt:save-config', patch: { sourceLanguage: 'de' } },
      { type: 'wt:save-config', patch: { targetLanguage: 'ar' } },
    ])
    expect(wrapper.find('input[type="password"]').exists()).toBe(false)
  })

  it('binds toolbar actions to the displayed document and handles the two user-gesture fallbacks', async () => {
    await seedChineseUi()
    mockPermission(true)
    const markdown = '# Notes\n\n- **Ada** Hello'
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined)
    const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    try {
      const state: MediaState = { ...meeting }
      const send = background(undefined, {
        state: () => ({ ...meeting, ...state }),
        act(action) {
          if (action === 'toggle') state.enabled = !state.enabled
          if (action === 'pip') return { ok: true, gestureRequired: true }
          if (action === 'export') return { ok: true, markdown }
          return { ok: true }
        },
      })
      const wrapper = mount(VideoControls, { props: { media: meeting } })
      await settle()
      const click = async (action: MediaAction) => {
        await wrapper.get(`[data-media-action="${action}"]`).trigger('click')
        await settle()
        expect(send).toHaveBeenCalledWith({
          type: 'wt:media-action',
          action,
          ...PAGE,
          documentId: DOCUMENT_ID,
          ...(action === 'toggle' ? { enabled: !meeting.enabled } : {}),
        })
      }
      await click('pip')
      expect(wrapper.get('[data-media-feedback]').text()).toBe(zhCN.popupPipGesture)
      await click('transcript')
      await click('export')
      expect(writeText).toHaveBeenCalledWith(markdown)
      expect(wrapper.get('[data-media-feedback]').text()).toBe(zhCN.popupMinutesCopied)
      writeText.mockRejectedValueOnce(new Error('Clipboard access denied'))
      await click('export')
      expect(wrapper.get('[data-media-feedback]').text()).toBe(zhCN.popupCopyInPage)
      expect(wrapper.text()).not.toContain(markdown)
      await click('toggle')
      expect(state.enabled).toBe(false)
      await wrapper.setProps({ media: { ...meeting, documentId: undefined } })
      expect(wrapper.get<HTMLButtonElement>('[data-media-action="toggle"]').element.disabled).toBe(true)
    } finally {
      if (original) Object.defineProperty(navigator, 'clipboard', original)
      else Reflect.deleteProperty(navigator, 'clipboard')
    }
  })

  it('discards an export that arrives after a reload of the same URL', async () => {
    mockPermission(true)
    let finish!: (reply: { ok: true; markdown: string }) => void
    const reply = new Promise<{ ok: true; markdown: string }>((resolve) => {
      finish = resolve
    })
    const send = background(undefined, { state: () => meeting, act: () => reply })
    const wrapper = mount(VideoControls, { props: { media: meeting } })
    await settle()
    await wrapper.get('[data-media-action="export"]').trigger('click')
    expect(send).toHaveBeenCalledWith({ type: 'wt:media-action', action: 'export', ...PAGE, documentId: DOCUMENT_ID })
    await wrapper.setProps({ media: { ...meeting, documentId: 'a9e9bfa0-608f-4e7e-a658-b9fc4dd90e25' } })
    finish({ ok: true, markdown: 'Superseded minutes' })
    await settle()
    expect(wrapper.find('[data-media-feedback]').exists()).toBe(false)
  })

  it('keeps the ASR profile separate from capture and clears a pending key when its inherited origin changes', async () => {
    const send = background()
    const initialConfig = { ...CONFIG, asrBaseUrl: '' }
    const wrapper = mount(VideoControls, { props: { settings: true, view: 'endpoint', initialConfig } })
    await settle()
    expect(wrapper.find(ACTION).exists()).toBe(false)
    expect(wrapper.get('form').attributes('aria-labelledby')).toBe(wrapper.get('h3').attributes('id'))
    const password = wrapper.get<HTMLInputElement>(KEY).element
    password.value = 'pending-asr-secret'
    await wrapper.setProps({ initialConfig: { ...initialConfig, baseUrl: 'https://other.example/v1' } })
    expect(password.value).toBe('')
    window.dispatchEvent(new Event('focus'))
    await settle()
    expect(send).not.toHaveBeenCalledWith(STATUS)
  })
})

describe('视频字幕控件', () => {
  it('Firefox 的弹窗与设置页都不挂载视频控件，也不查询或请求音频采集', async () => {
    vi.stubEnv('FIREFOX', 'true')
    vi.stubEnv('BROWSER', 'firefox')
    await openTab(PAGE.url)
    mockVersion()
    const send = background()
    const request = vi.spyOn(fakeBrowser.permissions, 'request')
    const popup = mount(Popup)
    const options = mount(Options)
    await settle()
    window.dispatchEvent(new Event('focus'))
    await settle()
    for (const view of [popup, options]) {
      expect(view.findComponent(VideoControls).exists()).toBe(false)
      expect(view.find([ACTION, CAPTIONS, KEY].join(', ')).exists()).toBe(false)
    }
    expect(send.mock.calls.map(([message]) => message)).not.toContainEqual(
      expect.objectContaining({ type: 'wt:video-audio' }),
    )
    expect(send.mock.calls.map(([message]) => message)).not.toContainEqual(
      expect.objectContaining({ type: 'wt:media-scene' }),
    )
    expect(request).not.toHaveBeenCalled()
  })

  it('弹窗加载设置和已校验的标签页，字幕开关单独保存', async () => {
    const send = background()
    const request = vi.spyOn(fakeBrowser.permissions, 'request')
    const wrapper = await render()
    expect(send).toHaveBeenCalledWith(GET_CONFIG)
    expect(send).toHaveBeenCalledWith(STATUS)
    expect(wrapper.find(KEY).exists()).toBe(false)
    expect(wrapper.get(CAPTIONS).attributes('aria-checked')).toBe('true')
    await wrapper.get(CAPTIONS).trigger('click')
    await settle()
    expect(send).toHaveBeenCalledWith({ type: 'wt:save-config', patch: { videoSubtitleEnabled: false } })
    expect(wrapper.get(CAPTIONS).attributes('aria-checked')).toBe('false')
    expect(request).not.toHaveBeenCalled()
  })

  it('启动在点击当下申请所需权限，获准后向已校验的页面发送启动消息', async () => {
    const send = background()
    let grant!: (value: boolean) => void
    const pending = new Promise<boolean>((resolve) => {
      grant = resolve
    })
    const request = vi.spyOn(fakeBrowser.permissions, 'request').mockImplementation(() => pending)
    const wrapper = await render()
    expect(request).not.toHaveBeenCalled()
    // 原生 click 同步派发。在任何微任务之前检查，避免越过浏览器的用户手势。
    const action = wrapper.get<HTMLButtonElement>(ACTION).element
    action.click()
    action.click()
    expect(request).toHaveBeenCalledTimes(1)
    await Promise.resolve()
    const sent = send.mock.calls.map<unknown>(([message]) => message).filter(isTranslationMessage)
    const prepare = sent.find((msg) => msg.type === 'wt:video-audio' && msg.action === 'prepare')
    expect(prepare).toMatchObject({ type: 'wt:video-audio', action: 'prepare', ...PAGE, requestId: expect.any(String) })
    const start = { ...prepare, action: 'start' }
    const [permissions] = request.mock.calls[0]!
    expect([...(permissions.permissions ?? [])].sort()).toEqual(['offscreen', 'tabCapture'])
    expect([...(permissions.origins ?? [])].sort()).toEqual([
      'https://speech.example/*',
      'https://translation.example/*',
      'https://video.example/*',
    ])
    expect(send).not.toHaveBeenCalledWith(start)
    grant(true)
    await settle()
    expect(send).toHaveBeenCalledWith(start)
  })

  it('拒绝授权后不开始采集，用户可重新点击', async () => {
    await seedChineseUi()
    const send = background()
    const request = vi.spyOn(fakeBrowser.permissions, 'request').mockImplementation(async () => false)
    const wrapper = await render()
    await wrapper.get(ACTION).trigger('click')
    await settle()
    expect(request).toHaveBeenCalledTimes(1)
    expect(send.mock.calls.map(([message]) => message)).not.toContainEqual(
      expect.objectContaining({ type: 'wt:video-audio', action: 'start' }),
    )
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'cancel', ...PAGE, requestId: expect.any(String) }),
    )
    expect(wrapper.get<HTMLButtonElement>(ACTION).element.disabled).toBe(false)
    expect(wrapper.get('[role="alert"]').text()).toBe('未获得捕获标签页音频的权限。')
    expect(wrapper.get('[role="alert"]').isVisible()).toBe(true)
  })

  it('重新获得焦点后停止新页面的采集，无需再次授权', async () => {
    const nextPage = { tabId: 23, url: 'https://video.example/watch?v=next' }
    let status: AudioReply = { ok: true, active: false, ...PAGE }
    const send = background(() => status)
    const request = vi.spyOn(fakeBrowser.permissions, 'request')
    const wrapper = await render()
    send.mockClear()
    status = { ok: true, active: true, ...nextPage }
    window.dispatchEvent(new Event('focus'))
    await settle()
    expect(send).toHaveBeenCalledWith(STATUS)
    await wrapper.get(ACTION).trigger('click')
    await settle()
    expect(send).toHaveBeenCalledWith({ type: 'wt:video-audio', action: 'stop', ...nextPage })
    expect(request).not.toHaveBeenCalled()
  })

  it('后台找不到可操作页面时废弃上一次的标签页', async () => {
    let status: AudioReply = { ok: true, active: false, ...PAGE }
    const send = background(() => status)
    const request = vi.spyOn(fakeBrowser.permissions, 'request')
    const wrapper = await render()
    status = { ok: true, active: false }
    window.dispatchEvent(new Event('focus'))
    await settle()
    wrapper.get<HTMLButtonElement>(ACTION).element.click()
    await settle()
    expect(request).not.toHaveBeenCalled()
    expect(send).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'wt:video-audio', action: 'start', ...PAGE }))
  })

  it('加载时的状态晚到，仍对重新获得焦点的页面执行操作', async () => {
    const nextPage = { tabId: 31, url: 'https://video.example/live' }
    let releaseOld!: (reply: AudioReply) => void
    const pending = new Promise<AudioReply>((resolve) => {
      releaseOld = resolve
    })
    const readStatus = vi.fn<ReadStatus>(() => ({ ok: true, active: true, ...nextPage }))
    readStatus.mockImplementationOnce(() => pending)
    const send = background(readStatus)
    const request = vi.spyOn(fakeBrowser.permissions, 'request')
    const wrapper = await render()
    expect(readStatus).toHaveBeenCalledTimes(1)
    window.dispatchEvent(new Event('focus'))
    await settle()
    releaseOld({ ok: true, active: false, ...PAGE })
    await settle()
    await wrapper.get(ACTION).trigger('click')
    await settle()
    expect(send).toHaveBeenCalledWith({ type: 'wt:video-audio', action: 'stop', ...nextPage })
    expect(request).not.toHaveBeenCalled()
  })

  it('设置页从密码控件取值，清空控件，后续只修改模型时不发送密钥', async () => {
    const send = background()
    vi.spyOn(fakeBrowser.permissions, 'request').mockImplementation(async () => true)
    const wrapper = await render(true)
    expect(wrapper.get<HTMLInputElement>(BASE).element.value).toBe(CONFIG.asrBaseUrl)
    const password = wrapper.get<HTMLInputElement>(KEY).element
    expect(password.type).toBe('password')
    expect(password.value).toBe('')
    const asrBaseUrl = 'https://alternate-speech.example/v1'
    await wrapper.get(BASE).setValue(asrBaseUrl)
    await wrapper.get(MODEL).setValue('new-transcriber')
    // 模拟密码管理器只填写 DOM、不派发 input。提交时必须读取密码框当下的值。
    password.value = 'fixture-only'
    const save = wrapper.get<HTMLButtonElement>(SAVE).element
    save.click()
    save.click()
    await settle()
    expect(password.value).toBe('')
    expect(send).toHaveBeenCalledWith({
      type: 'wt:save-config',
      patch: { asrBaseUrl, asrModel: 'new-transcriber' },
      asrApiKey: 'fixture-only',
    })
    expect(
      send.mock.calls
        .map(([message]) => message)
        .filter((message) => isTranslationMessage(message) && message.type === 'wt:save-config'),
    ).toHaveLength(1)
    send.mockClear()
    await wrapper.get(MODEL).setValue('other-transcriber')
    await wrapper.get(SAVE).trigger('click')
    await settle()
    expect(send).toHaveBeenCalledWith({
      type: 'wt:save-config',
      patch: { asrBaseUrl, asrModel: 'other-transcriber' },
    })
  })

  it('识别接口留空时为主接口申请权限，显式勾选删除后再保存空密钥', async () => {
    const send = background()
    const request = vi.spyOn(fakeBrowser.permissions, 'request').mockImplementation(async () => true)
    const wrapper = await render(true)
    await wrapper.get(BASE).setValue('')
    const password = wrapper.get<HTMLInputElement>(KEY).element
    password.value = 'fixture-only'
    await wrapper.get(SAVE).trigger('click')
    await settle()
    const patch = { asrBaseUrl: '', asrModel: CONFIG.asrModel }
    expect(request.mock.calls).toEqual([[{ origins: ['https://translation.example/*'] }]])
    expect(send).toHaveBeenCalledWith({ type: 'wt:save-config', patch, asrApiKey: 'fixture-only' })
    expect(password.value).toBe('')

    send.mockClear()
    const remove = wrapper.get<HTMLInputElement>('.remove-key input[type="checkbox"]')
    await remove.setValue(true)
    expect(send).not.toHaveBeenCalled()
    await wrapper.get(SAVE).trigger('click')
    await settle()
    expect(send).toHaveBeenCalledWith({ type: 'wt:save-config', patch, asrApiKey: '' })
    expect(remove.element.checked).toBe(false)
  })

  it('拒绝新 ASR 地址的访问权限后清空密码框并取消保存', async () => {
    await seedChineseUi()
    const send = background()
    const request = vi.spyOn(fakeBrowser.permissions, 'request').mockImplementation(async () => false)
    const wrapper = await render(true)
    await wrapper.get(BASE).setValue('https://denied-speech.example/v1')
    const password = wrapper.get<HTMLInputElement>(KEY).element
    password.value = 'fixture-only'
    await wrapper.get(SAVE).trigger('click')
    await settle()
    expect(request).toHaveBeenCalledWith({ origins: ['https://denied-speech.example/*'] })
    expect(password.value).toBe('')
    expect(wrapper.get('[role="alert"]').text()).toBe('未获得站点访问授权')
    expect(wrapper.get('[role="alert"]').isVisible()).toBe(true)
    expect(send.mock.calls.map(([message]) => message)).not.toContainEqual(
      expect.objectContaining({ type: 'wt:save-config' }),
    )
  })
})
