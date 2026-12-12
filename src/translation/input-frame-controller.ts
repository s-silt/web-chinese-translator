import { browser } from 'wxt/browser'
import { translateMessage, type MessageKey, type MessageParams } from '../i18n/surface'
import { languageEnvironment } from '../shared/language-env'
import { resolveUiLanguage, type UiLanguage } from '../shared/locale'
import { getSettings, watchSettings } from '../shared/settings'
import { closePageSession, sendTranslationMessage } from './client'
import {
  DEFAULT_TRANSLATION_CONFIG,
  getTranslationConfig,
  INPUT_AUTO_REPLACE_DELAY_DEFAULT,
  watchTranslationConfig,
  type TranslationConfig,
} from './config'
import { translationOutputChanged } from './config-impact'
import type { DocumentEditorRequest, DocumentEditorResult } from './document-editor'
import { createDocumentInputTranslation, type DocumentInputWatcher } from './document-input'
import { createId } from './id'
import { currentInputFrameTopUrl, inputFrameUrl } from './input-frame'
import { DEFAULT_INPUT_REPLACE_KEY } from './input-hotkey'
import { createInputTranslation, type InputTranslationOptions, type InputTranslationWatcher } from './input-translation'
import type { LanguageCode } from './language-catalog'
import {
  chipLanguages,
  DEFAULT_LANGUAGE_PREFERENCES,
  getLanguagePreferences,
  languagePreferencesItem,
  recordLanguageUse,
  sanitizeLanguagePreferences,
  siteLanguage,
  suggestedLanguages,
  type LanguagePreferences,
} from './language-preferences'
import type { InputLearningHooks } from './learning-input-coach'
import type { LearningMessage, LearningReply } from './learning-messages'
import {
  DEFAULT_LEARNING_SETTINGS,
  getLearningSettings,
  watchLearningSettings,
  type LearningSettings,
} from './learning-settings'
import {
  isContentTranslationMessage,
  type ContentTranslationReply,
  type PageModes,
  type PageTranslationStatus,
  type TranslationMessage,
  type TranslationReply,
} from './messages'
import { watchPageLifecycle } from './page-lifecycle'
import { isExcludedSite, isSensitivePage } from './page-policy'
import { isSiteScopeAllowed } from './site-scope'
import type { TargetLanguage } from './target-language'
import { DEFAULT_SURFACE_PREFERENCES, type SurfacePreferences } from './ui-surface'

const SINGLETON_KEY = Symbol.for('webTranslate.instance')
const MODES_RETRY_MS = 1000
const MAX_MODES_RETRIES = 5
const INVALIDATION_CHECK_MS = 3000

export interface PageTranslationController {
  dispose(): void
  refresh(): void
  healthy(): boolean
}

function isExtensionContextValid(): boolean {
  try {
    return browser.runtime.id !== undefined
  } catch {
    return false
  }
}

function createInputFrameInstance(): PageTranslationController {
  let config: TranslationConfig | undefined
  let modes: PageModes = { enabled: false, fixed: false, auto: false, selection: false, smart: false }
  let inputTranslation: InputTranslationWatcher | undefined
  let documentInput: DocumentInputWatcher | undefined
  let invalidationTimer: ReturnType<typeof setInterval> | undefined
  let modesRetryTimer: ReturnType<typeof setTimeout> | undefined
  let modesRetries = 0
  let reloadEpoch = 0
  let disposed = false
  let suspended = false
  let lastError = ''
  let uiLanguage: UiLanguage = resolveUiLanguage('auto', languageEnvironment())
  let surfacePreferences: SurfacePreferences = { ...DEFAULT_SURFACE_PREFERENCES, language: uiLanguage }
  let learningSettings: LearningSettings = DEFAULT_LEARNING_SETTINGS
  let languagePrefs: LanguagePreferences = DEFAULT_LANGUAGE_PREFERENCES
  let prefsReady = false
  let appliedReadingLanguage: TargetLanguage | undefined
  let appliedInputLanguage: TargetLanguage | undefined
  let resolveReady!: () => void
  const ready = new Promise<void>((resolve) => {
    resolveReady = resolve
  })

  function disposeIfInvalidated(): boolean {
    if (isExtensionContextValid()) return false
    dispose()
    return true
  }

  async function sendMessage<M extends TranslationMessage>(message: M): Promise<TranslationReply<M['type']>> {
    const reply = await sendTranslationMessage(message)
    if (!reply.ok && reply.code === 'disconnected' && disposeIfInvalidated()) {
      return { ok: false, error: '', code: 'cancelled' }
    }
    return reply
  }

  function t(key: MessageKey, params?: MessageParams): string {
    return translateMessage(uiLanguage, key, params)
  }

  function currentFrameHost(): string {
    if (location.hostname !== '') return location.hostname
    const topUrl = currentInputFrameTopUrl()
    const resolved = topUrl === undefined ? undefined : inputFrameUrl(topUrl, location.href)
    if (resolved === undefined) return ''
    try {
      return new URL(resolved).hostname
    } catch {
      return ''
    }
  }

  function siteInputLanguage(): LanguageCode | undefined {
    if (!prefsReady) return undefined
    const host = currentFrameHost()
    return host === '' ? undefined : siteLanguage(languagePrefs, host, 'input')
  }

  function resolveEffectiveReading(cfg: TranslationConfig | undefined = config, m: PageModes = modes): TargetLanguage {
    if (prefsReady) {
      const host = currentFrameHost()
      const siteReading = host === '' ? undefined : siteLanguage(languagePrefs, host, 'reading')
      if (siteReading !== undefined) return siteReading
    }
    return m.readingLanguage ?? cfg?.targetLanguage ?? 'zh-CN'
  }

  async function sendLearningMessage(message: LearningMessage): Promise<LearningReply> {
    try {
      const reply = (await browser.runtime.sendMessage(message)) as LearningReply | undefined
      return reply ?? { ok: false, error: 'no reply', disconnected: true }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error), disconnected: true }
    }
  }

  function saveLanguageUse(code: LanguageCode): void {
    void sendLearningMessage({ type: 'wt:learn-lang-use', code })
      .then((reply) => {
        if (disposed) return
        if (reply.ok && reply.prefs) {
          languagePrefs = sanitizeLanguagePreferences(reply.prefs)
          prefsReady = true
          return
        }
        if (!reply.ok && reply.disconnected) {
          return recordLanguageUse(code).then((next) => {
            if (disposed) return
            languagePrefs = next
            prefsReady = true
          })
        }
      })
      .catch(() => undefined)
  }

  const inputHooks: InputLearningHooks = {
    chips: (current) => chipLanguages(languagePrefs, current, suggestedLanguages(resolveEffectiveReading())),
    get coach() {
      if (!learningSettings.coach) return undefined
      return async (draft: string, translation: string, target: LanguageCode) => {
        const reply = await sendLearningMessage({
          type: 'wt:learn-coach',
          requestId: createId(),
          draft,
          translation,
          target,
          ui: uiLanguage,
        })
        return reply.ok ? (reply.tip ?? '') : ''
      }
    },
    used(code) {
      if (!inputTranslationOn()) return
      saveLanguageUse(code)
    },
  }

  function inputFrameLiveAllowed(): boolean {
    if (config === undefined || !config.inputTranslationEnabled) return false
    const topUrl = currentInputFrameTopUrl()
    if (topUrl === undefined) return false
    const frameUrl = inputFrameUrl(topUrl, location.href) ?? location.href
    if (!isSiteScopeAllowed(topUrl, config) || !isSiteScopeAllowed(frameUrl, config)) return false
    if (isExcludedSite(topUrl, config.excludedHosts) || isExcludedSite(frameUrl, config.excludedHosts)) return false
    if (isSensitivePage(topUrl) || isSensitivePage(frameUrl)) return false
    return true
  }

  function inputTranslationOn(): boolean {
    if (document.hidden || !modes.enabled || modes.input !== true || suspended) return false
    return inputFrameLiveAllowed()
  }

  function status(): PageTranslationStatus {
    return {
      supported: modes.enabled && inputTranslationOn(),
      fixed: false,
      auto: false,
      paused: false,
      capped: false,
      budgetCapped: false,
      failed: 0,
      error: lastError,
    }
  }

  function ensureInputTranslation(): void {
    if (inputTranslation !== undefined) return
    const triggers = {
      triggerMode: () => config?.inputTriggerMode ?? DEFAULT_TRANSLATION_CONFIG.inputTriggerMode,
      triggerHotkey: () => config?.inputTriggerHotkey ?? DEFAULT_TRANSLATION_CONFIG.inputTriggerHotkey,
    }
    const translate: InputTranslationOptions['translate'] = async (
      texts,
      requestId,
      manualInput,
      inputTargetLanguage,
    ) => {
      if (!inputTranslationOn()) return { ok: false, error: t('wtInputUnavailable') }
      const effectiveInputTarget = inputTargetLanguage ?? siteInputLanguage()
      return sendMessage({
        type: 'wt:translate',
        mode: 'input',
        texts,
        requestId,
        ...(manualInput ? { manualInput: true } : {}),
        ...(effectiveInputTarget !== undefined ? { inputTargetLanguage: effectiveInputTarget } : {}),
      })
    }
    const iconUrl = browser.runtime.getURL('/icon/48.png' as Parameters<typeof browser.runtime.getURL>[0])
    inputTranslation = createInputTranslation({
      autoPreview: () => config?.autoInteractionEnabled !== false,
      sourceLanguage: () => config?.inputSourceLanguage ?? 'auto',
      targetLanguage: () => siteInputLanguage() ?? config?.inputTargetLanguage ?? 'en',
      learning: inputHooks,
      uiLanguage: () => uiLanguage,
      replaceKey: () => config?.inputReplaceKey ?? DEFAULT_INPUT_REPLACE_KEY,
      replaceMode: () => config?.inputReplaceMode ?? 'auto',
      autoReplaceDelayMs: () => config?.inputAutoReplaceDelayMs ?? INPUT_AUTO_REPLACE_DELAY_DEFAULT,
      ...triggers,
      translate,
      cancel: (requestId) => {
        void sendTranslationMessage({ type: 'wt:cancel-assist', requestId })
      },
      t: (key, params) => t(key, params),
      appearance: () => surfacePreferences,
      iconUrl,
    })
    if (documentInput === undefined) {
      documentInput = createDocumentInputTranslation({
        enabled: inputTranslationOn,
        autoReplaceDelayMs: () => config?.inputAutoReplaceDelayMs ?? INPUT_AUTO_REPLACE_DELAY_DEFAULT,
        ...triggers,
        translate,
        cancel: (requestId) => {
          void sendTranslationMessage({ type: 'wt:cancel-assist', requestId })
        },
        editor: async (request: DocumentEditorRequest): Promise<DocumentEditorResult> => {
          const message: TranslationMessage =
            request.action === 'read'
              ? { type: 'wt:document-input', elementId: request.elementId, action: 'read' }
              : {
                  type: 'wt:document-input',
                  elementId: request.elementId,
                  action: 'replace',
                  expectedText: request.expectedText ?? '',
                  text: request.text ?? '',
                }
          const reply = await sendMessage(message)
          return reply.ok && reply.editor !== undefined ? reply.editor : { status: 'failed' }
        },
        t: (key, params) => t(key, params),
        appearance: () => surfacePreferences,
        iconUrl,
        sourceLanguage: () => config?.inputSourceLanguage ?? 'auto',
        targetLanguage: () => siteInputLanguage() ?? config?.inputTargetLanguage ?? 'en',
      })
    }
  }

  function disposeInteractionFeatures(): void {
    inputTranslation?.dispose()
    inputTranslation = undefined
    documentInput?.dispose()
    documentInput = undefined
  }

  function syncWatchers(): void {
    if (disposed || suspended) return
    if (inputTranslationOn()) ensureInputTranslation()
    else disposeInteractionFeatures()
  }

  function reloadAndStart(): void {
    void reload()
  }

  async function reload(): Promise<boolean> {
    const epoch = ++reloadEpoch
    clearTimeout(modesRetryTimer)
    const previousConfig = config ?? DEFAULT_TRANSLATION_CONFIG
    try {
      const [nextConfig, nextSettings, modesReply] = await Promise.all([
        getTranslationConfig(),
        getSettings(),
        sendMessage({ type: 'wt:page-modes' }),
      ])
      if (disposed || suspended || epoch !== reloadEpoch) return false
      const previousUiLanguage = uiLanguage
      uiLanguage = resolveUiLanguage(nextSettings.uiLanguage, languageEnvironment())
      surfacePreferences = { uiStyle: nextSettings.uiStyle, theme: nextSettings.theme, language: uiLanguage }
      if (previousUiLanguage !== uiLanguage) {
        disposeInteractionFeatures()
      }
      if (!modesReply.ok && modesReply.code === 'disconnected') {
        if (modesRetries < MAX_MODES_RETRIES) {
          modesRetries += 1
          modesRetryTimer = setTimeout(reloadAndStart, MODES_RETRY_MS)
          return false
        }
        lastError = t('wtSettingsReadFailed')
      } else {
        lastError = ''
      }
      modesRetries = 0
      const rawModes =
        modesReply.ok && modesReply.modes !== undefined
          ? modesReply.modes
          : { enabled: false, fixed: false, auto: false, selection: false, smart: false }
      const nextModes: PageModes = {
        enabled: rawModes.enabled,
        fixed: false,
        auto: false,
        selection: false,
        smart: false,
        floating: false,
        input: rawModes.input === true,
        ...(rawModes.readingLanguage === undefined ? {} : { readingLanguage: rawModes.readingLanguage }),
      }
      const nextReadingLanguage = resolveEffectiveReading(nextConfig, nextModes)
      const readingLanguageChanged =
        appliedReadingLanguage !== undefined && nextReadingLanguage !== appliedReadingLanguage
      appliedReadingLanguage = nextReadingLanguage
      const nextInputTarget = siteInputLanguage() ?? nextConfig.inputTargetLanguage
      const inputTargetChanged = appliedInputLanguage !== undefined && nextInputTarget !== appliedInputLanguage
      appliedInputLanguage = nextInputTarget
      const connectionChanged =
        translationOutputChanged(previousConfig, nextConfig) || readingLanguageChanged || inputTargetChanged
      if (
        connectionChanged ||
        nextConfig.inputTranslationEnabled !== previousConfig.inputTranslationEnabled ||
        nextConfig.inputTargetLanguage !== previousConfig.inputTargetLanguage ||
        nextConfig.inputSourceLanguage !== previousConfig.inputSourceLanguage ||
        nextConfig.inputReplaceKey !== previousConfig.inputReplaceKey ||
        nextConfig.inputReplaceMode !== previousConfig.inputReplaceMode ||
        nextConfig.inputAutoReplaceDelayMs !== previousConfig.inputAutoReplaceDelayMs ||
        nextConfig.inputTriggerMode !== previousConfig.inputTriggerMode ||
        nextConfig.inputTriggerHotkey !== previousConfig.inputTriggerHotkey ||
        nextConfig.autoInteractionEnabled !== previousConfig.autoInteractionEnabled ||
        nextModes.input !== modes.input
      ) {
        disposeInteractionFeatures()
      }
      config = nextConfig
      modes = nextModes
      syncWatchers()
      return true
    } catch {
      if (disposed || suspended || epoch !== reloadEpoch || disposeIfInvalidated()) return false
      modes = { enabled: false, fixed: false, auto: false, selection: false, smart: false }
      disposeInteractionFeatures()
      lastError = t('wtSettingsReadFailed')
      return false
    } finally {
      resolveReady()
    }
  }

  function stopInstance(): void {
    reloadEpoch += 1
    clearTimeout(modesRetryTimer)
    modes = { enabled: false, fixed: false, auto: false, selection: false, smart: false }
    disposeInteractionFeatures()
  }

  const messageListener = (
    message: unknown,
    sender: { id?: string; tab?: unknown },
    sendResponse: (reply?: unknown) => void,
  ): true | undefined => {
    if (!isContentTranslationMessage(message)) return undefined
    if (disposeIfInvalidated() || sender.id !== browser.runtime.id || sender.tab !== undefined) return undefined
    if (message.type === 'wt:stop-input-frame') {
      stopInstance()
      sendResponse({ ok: true } satisfies ContentTranslationReply<'wt:stop-input-frame'>)
      return true
    }
    if (message.type === 'wt:refresh-input-frame') {
      void ready.then(() => {
        void reload().then(() => {
          sendResponse({ ok: true } satisfies ContentTranslationReply<'wt:refresh-input-frame'>)
        })
      })
      return true
    }
    if (message.type !== 'wt:refresh' && message.type !== 'wt:stop' && message.type !== 'wt:status') {
      return undefined
    }
    if (message.type === 'wt:stop') {
      stopInstance()
      sendResponse({ ok: true } satisfies ContentTranslationReply<'wt:stop'>)
      return true
    }
    void ready.then(() => {
      if (message.type === 'wt:refresh') {
        void reload().then((ok) => {
          sendResponse(
            (ok
              ? { ok: true }
              : { ok: false, error: t('wtSettingsReadFailed') }) satisfies ContentTranslationReply<'wt:refresh'>,
          )
        })
        return
      }
      sendResponse({ ok: true, status: status() } satisfies ContentTranslationReply<'wt:status'>)
    })
    return true
  }

  function syncInvalidationTimer(): void {
    if (disposed || suspended || document.hidden) {
      clearInterval(invalidationTimer)
      invalidationTimer = undefined
    } else {
      invalidationTimer ??= setInterval(disposeIfInvalidated, INVALIDATION_CHECK_MS)
    }
  }

  const lifecycleDispose = watchPageLifecycle({
    onNavigate() {
      if (disposed) return
      lastError = ''
      appliedReadingLanguage = undefined
      appliedInputLanguage = undefined
      modes = { enabled: false, fixed: false, auto: false, selection: false, smart: false }
      disposeInteractionFeatures()
      reloadAndStart()
    },
    onSuspend() {
      reloadEpoch += 1
      clearTimeout(modesRetryTimer)
      suspended = true
      syncInvalidationTimer()
      closePageSession()
      disposeInteractionFeatures()
    },
    onResume() {
      if (disposed) return
      suspended = false
      syncInvalidationTimer()
      reloadAndStart()
    },
    onUnload() {
      dispose()
    },
  })

  const unwatchConfig = watchTranslationConfig((next, previous) => {
    const styleOnly =
      previous.bilingualStyle !== next.bilingualStyle &&
      JSON.stringify({ ...previous, bilingualStyle: next.bilingualStyle }) === JSON.stringify(next)
    if (!styleOnly) disposeInteractionFeatures()
    void reload()
  })

  const unwatchSettings = watchSettings((next) => {
    surfacePreferences = { ...surfacePreferences, uiStyle: next.uiStyle, theme: next.theme }
    disposeInteractionFeatures()
    void reload()
  })

  const unwatchLearningSettings = watchLearningSettings((next) => {
    learningSettings = next
  })

  const unwatchLanguagePrefs = languagePreferencesItem.watch((next) => {
    if (disposed) return
    const prevInput = siteInputLanguage()
    const prevReading = resolveEffectiveReading()
    languagePrefs = sanitizeLanguagePreferences(next)
    prefsReady = true
    if (!suspended && (siteInputLanguage() !== prevInput || resolveEffectiveReading() !== prevReading)) {
      void reload()
    }
  })

  void Promise.all([
    getLearningSettings().catch(() => DEFAULT_LEARNING_SETTINGS),
    getLanguagePreferences().catch(() => DEFAULT_LANGUAGE_PREFERENCES),
  ]).then(([s, p]) => {
    if (disposed) return
    const prevInput = siteInputLanguage()
    learningSettings = s
    languagePrefs = p
    prefsReady = true
    if (!suspended && siteInputLanguage() !== prevInput) {
      void reload()
    }
  })

  let lastHidden: boolean | undefined
  function onVisibilityChange(): void {
    if (disposed || suspended || document.hidden === lastHidden) return
    lastHidden = document.hidden
    syncInvalidationTimer()
    syncWatchers()
  }
  const visibilityEvents = new AbortController()
  document.addEventListener('visibilitychange', onVisibilityChange, {
    signal: visibilityEvents.signal,
    capture: true,
  })
  syncInvalidationTimer()

  function dispose(): void {
    if (disposed) return
    disposed = true
    visibilityEvents.abort()
    closePageSession()
    clearTimeout(modesRetryTimer)
    clearInterval(invalidationTimer)
    reloadEpoch += 1
    for (const unwatch of [unwatchConfig, unwatchSettings, unwatchLearningSettings, unwatchLanguagePrefs]) {
      try {
        unwatch()
      } catch {
        void 0
      }
    }
    disposeInteractionFeatures()
    lifecycleDispose()
    try {
      browser.runtime.onMessage.removeListener(messageListener)
    } catch {
      void 0
    }
    const scope = globalThis as Record<symbol, unknown>
    delete scope[SINGLETON_KEY]
  }

  browser.runtime.onMessage.addListener(messageListener)

  void reload()

  return {
    dispose,
    refresh() {
      if (disposed || disposeIfInvalidated()) return
      void reload()
    },
    healthy() {
      return !disposed && isExtensionContextValid()
    },
  }
}

export async function startInputFrameTranslation(): Promise<PageTranslationController | undefined> {
  if (window.top === window || currentInputFrameTopUrl() === undefined) return undefined
  const scope = globalThis as Record<symbol, PageTranslationController | undefined>
  const existing = scope[SINGLETON_KEY]
  if (existing !== undefined) {
    if (existing.healthy()) return existing
    existing.dispose()
  }
  const instance = createInputFrameInstance()
  scope[SINGLETON_KEY] = instance
  return instance
}
