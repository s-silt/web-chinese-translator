import { isGitHubPageState, type GitHubPageAction, type GitHubPageState } from '../shared/messages'
import type { MediaAction, MediaStatus } from './live-media'
import {
  isBilingualStyle,
  isDisplayMode,
  isInputAutoReplaceDelay,
  isInputReplaceMode,
  isInputTriggerMode,
  normalizeInputTriggerHotkey,
  isModelList,
  isModelId,
  normalizeBaseUrl,
  isModelProfileList,
  isPageCharLimit,
  isPromptGlossaryList,
  isTranslationStyle,
  type TranslationConfig,
} from './config'
import { isPersistentCacheStats, type PersistentCacheStats } from './persistent-cache'
import { isUsageStatsSnapshot, type UsageStatsSnapshot } from './usage-stats'
import { BUILTIN_DICTIONARY_META, MAX_FIXED_ENTRIES } from './dictionaries/index'
import { normalizeHotkey } from './input-hotkey'
import { isSiteScopeMode } from './site-scope'
import { isSourceLanguage, isTargetLanguage, type SourceLanguage, type TargetLanguage } from './target-language'
import { isPageContext, isPageId, type PageContext } from './reading-context'
import { documentFormOfBrowserUrl } from './page-lifecycle'
import { isAssistInput, isSiteHost, parseAssistResult, type AssistInput, type AssistResult } from './intent'
import { isFailureCode, type FailureCode } from './failure'
import type { ChatReplacementStatus } from './chat-input'
import type { DiscordReplacementStatus } from './discord-input'
import { isDocumentEditorResult, type DocumentEditorResult } from './document-editor'
import { isApiType, isTemperature, normalizeCustomHeaders, normalizeRequestParams } from './request-options'

export type TranslationConfigPatch = Partial<
  Omit<TranslationConfig, 'autoOrigins' | 'siteScopeHosts' | 'customHeadersRevision'>
>

/** 页面生命周期端口的名称前缀，后接会话 ID。 */
export const PAGE_PORT_PREFIX = 'wt:page:'
export const TEXT_STREAM_PORT = 'wt:text-stream'

export const NO_SELECTION_ERROR = '请先选中要翻译的文字'
export const SENSITIVE_FRAME_ERROR = '敏感页面中的嵌入内容暂不支持翻译'
export const TRANSLATION_CONFIG_CHANGED_ERROR = '翻译设置已变化'
export const TRANSLATION_PERMISSION_REMOVED_ERROR = '翻译所需的访问权限已撤销'
/** 快捷键「翻译本页 / 恢复原文」：页面既没在翻译也没有暂停的翻译 */
export const NOTHING_TO_TOGGLE_ERROR = '本页没有可切换的翻译'

export interface PageModes {
  readonly video?: boolean
  readonly enabled: boolean
  readonly hover?: boolean
  readonly fixed: boolean
  readonly auto: boolean
  readonly selection: boolean
  readonly smart: boolean
  readonly floating?: boolean
  readonly input?: boolean
  readonly readingLanguage?: TargetLanguage
  /** fixed === true 时页面可立即用于词典替换的完整词条表（含 COMMON_UI 底表）。 */
  readonly fixedEntries?: Readonly<Record<string, string>>
}

export type PageAction = 'restore' | 'resume' | 'retry-failed'
export type { MediaAction } from './live-media'
export type MediaScene = 'github' | 'article' | 'vod' | 'live' | 'meeting'
export interface MediaState extends MediaStatus {
  scene: MediaScene
}
export interface MediaActionResult {
  gestureRequired?: boolean
  markdown?: string
}

export type TranslationMessage =
  | { type: 'wt:media-scene' }
  | { type: 'wt:media-action'; action: MediaAction; tabId: number; url: string; documentId: string; enabled?: boolean }
  | { type: 'wt:get-config' }
  | { type: 'wt:page-modes' }
  | { type: 'wt:video-track' }
  | { type: 'wt:video-page-audio'; action: 'status' | 'stop' }
  | {
      type: 'wt:video-audio'
      action: 'status' | 'prepare' | 'cancel' | 'start' | 'stop'
      tabId?: number
      url?: string
      requestId?: string
      viewId?: string
    }
  | {
      type: 'wt:save-config'
      patch: TranslationConfigPatch
      expectedGlossary?: TranslationConfig['promptGlossary']
      expectedInputProfile?: { id: string; baseUrl: string }
      apiKey?: string
      asrApiKey?: string
      customHeaders?: Readonly<Record<string, string>>
      expectedConnection?: { baseUrl: string; model: string; requestOptionsKey?: string }
    }
  | { type: 'wt:set-site-auto'; origin: string; enabled: boolean }
  | { type: 'wt:set-site-excluded'; host: string; excluded: boolean }
  | { type: 'wt:set-site-scope-host'; host: string; listed: boolean }
  | { type: 'wt:clear-key' }
  | { type: 'wt:clear-cache' }
  | { type: 'wt:clear-site-cache'; host: string }
  | { type: 'wt:get-cache-stats' }
  | { type: 'wt:get-usage-stats' }
  | { type: 'wt:reset-usage-stats' }
  | { type: 'wt:test' }
  | {
      type: 'wt:translate'
      mode: 'selection' | 'auto' | 'input' | 'hover'
      captions?: true
      texts: string[]
      requestId?: string
      page?: PageContext
      pageId?: string
      pageSession?: string
      manualSelectionId?: string
      manualInput?: boolean
      inputTargetLanguage?: TargetLanguage
    }
  | { type: 'wt:page-action'; action: PageAction; tabId?: number; url?: string }
  | { type: 'wt:current-site-auto'; enabled: boolean }
  | { type: 'wt:current-page-controls'; action: GitHubPageAction }
  | { type: 'wt:open-options'; section?: 'model' }
  | { type: 'wt:open-text-window' }
  | {
      type: 'wt:translate-text'
      text: string
      sourceLanguage: SourceLanguage
      targetLanguage: TargetLanguage
      requestId: string
      pageSession?: string
    }
  | {
      type: 'wt:assist'
      requestId: string
      input: AssistInput
      page?: PageContext
      pageId?: string
      pageSession?: string
    }
  | { type: 'wt:cancel-assist'; requestId: string }
  | {
      type: 'wt:list-models'
      baseUrl: string
      apiKey?: string
      customHeaders?: Readonly<Record<string, string>>
      requestId: string
    }
  | { type: 'wt:cancel-models'; requestId: string }
  | { type: 'wt:page-context'; page: PageContext; pageId: string }
  | { type: 'wt:translate-page'; tabId?: number; url?: string }
  | { type: 'wt:replace-discord-input'; elementId: string; expectedText: string; text: string }
  | { type: 'wt:replace-chat-input'; elementId: string; expectedText: string; text: string }
  | { type: 'wt:document-input'; elementId: string; action: 'read' }
  | {
      type: 'wt:document-input'
      elementId: string
      action: 'replace'
      expectedText: string
      text: string
    }

export type KeyState = 'none' | 'ready' | 'different-origin' | 'legacy' | 'unavailable'
export type CustomHeadersState = 'none' | 'ready' | 'different-origin' | 'unavailable'

export type TranslationFailure = { ok: false; error: string; code?: FailureCode; retryAfterMs?: number }

interface ReplyFields {
  active?: boolean
  tabId?: number
  url?: string
  track?: string | null
  texts?: string[]
  models?: string[]
  /** 其中由缓存提供、未花费接口额度的字符数。 */
  cachedChars?: number
  config?: TranslationConfig
  hasKey?: boolean
  keyState?: KeyState
  customHeadersState?: CustomHeadersState
  endpointAuthorized?: boolean
  modes?: PageModes
  result?: AssistResult
  warning?: string
  legacy?: GitHubPageState
  inputReplacement?: DiscordReplacementStatus
  editor?: DocumentEditorResult
  cacheStats?: PersistentCacheStats
  usageStats?: UsageStatsSnapshot
}

type AckPayload = Record<never, never>

interface ConfigPayload {
  config: TranslationConfig
  hasKey?: boolean
  keyState?: KeyState
  customHeadersState?: CustomHeadersState
  endpointAuthorized?: boolean
  warning?: string
}

interface TranslationPayloads {
  'wt:media-scene': MediaState & { tabId?: number; url?: string; documentId?: string }
  'wt:media-action': MediaActionResult
  'wt:video-page-audio': { active: boolean }
  'wt:video-audio': {
    active: boolean
    tabId?: number
    url?: string
    problem?: 'overload' | 'service' | 'gesture' | 'fresh-tab'
  }
  'wt:video-track': { track: string | null }
  'wt:get-config': ConfigPayload
  'wt:save-config': ConfigPayload
  'wt:set-site-auto': ConfigPayload
  'wt:set-site-excluded': ConfigPayload
  'wt:set-site-scope-host': ConfigPayload
  'wt:page-modes': { modes: PageModes }
  'wt:test': { texts: string[] }
  'wt:translate': { texts: string[]; cachedChars?: number }
  'wt:translate-text': { texts: string[] }
  'wt:assist': { result: AssistResult }
  'wt:clear-key': { hasKey: false; keyState?: 'none' }
  'wt:clear-cache': AckPayload
  'wt:clear-site-cache': AckPayload
  'wt:get-cache-stats': { cacheStats: PersistentCacheStats }
  'wt:get-usage-stats': { usageStats: UsageStatsSnapshot }
  'wt:reset-usage-stats': { usageStats: UsageStatsSnapshot }
  'wt:page-action': AckPayload
  'wt:cancel-assist': AckPayload
  'wt:list-models': { models: string[] }
  'wt:cancel-models': AckPayload
  'wt:page-context': AckPayload
  'wt:current-site-auto': AckPayload
  'wt:open-options': AckPayload
  'wt:open-text-window': AckPayload
  'wt:translate-page': AckPayload
  'wt:current-page-controls': { legacy: GitHubPageState }
  'wt:replace-discord-input': { inputReplacement: DiscordReplacementStatus }
  'wt:replace-chat-input': { inputReplacement: ChatReplacementStatus }
  'wt:document-input': { editor: DocumentEditorResult }
}

export type TranslationReply<T extends TranslationMessage['type'] = TranslationMessage['type']> =
  ({ ok: true } & ReplyFields & TranslationPayloads[T]) | TranslationFailure

export type ContentTranslationMessage =
  | { type: 'wt:video-audio-feed'; active: boolean; url: string; text?: string; problem?: 'overload' | 'service' }
  | { type: 'wt:show-selection'; text: string; error?: string; manualSelectionId?: string }
  | { type: 'wt:page-action'; action: PageAction; url?: string }
  | { type: 'wt:refresh' }
  | { type: 'wt:stop' }
  | { type: 'wt:status' }
  | { type: 'wt:media-view'; url: string; action?: MediaAction; enabled?: boolean }
  | { type: 'wt:read-selection' }
  | { type: 'wt:refresh-input-frame' }
  | { type: 'wt:stop-input-frame' }

export interface PageTranslationProgress {
  /** 本页已计入额度的字符数（缓存命中不计） */
  readonly spent: number
  /** 当前额度，含「继续翻译」追加的份数；0 表示不限 */
  readonly budget: number
  /** 当前保留模型译文的文本段数 */
  readonly translated: number
  /** 排队、拆分重发或请求中的文本段数（尚未进入视口的不算） */
  readonly queued: number
  /** 因布局保护保留原文、仍在页面上的文本段数；为 0 时省略 */
  readonly layoutSkipped?: number
  /** 网站反复重绘、回放被限流而保留原文的文本段数；为 0 时省略 */
  readonly redrawSkipped?: number
}

export interface PageTranslationStatus {
  readonly supported: boolean
  readonly fixed: boolean
  readonly auto: boolean
  readonly paused: boolean
  readonly capped: boolean
  readonly budgetCapped?: boolean
  /** 用户已恢复本页原文，尚未重新继续或启动翻译 */
  readonly restored?: boolean
  /** 已放弃、仍保留原文的文本段数。 */
  readonly failed: number
  readonly error: string
  readonly progress?: PageTranslationProgress
}

interface ContentPayloads {
  'wt:video-audio-feed': AckPayload
  'wt:media-view': MediaState & MediaActionResult
  'wt:show-selection': AckPayload
  'wt:page-action': AckPayload
  'wt:refresh': AckPayload
  'wt:stop': AckPayload
  'wt:status': { status: PageTranslationStatus }
  'wt:read-selection': { text: string }
  'wt:refresh-input-frame': AckPayload
  'wt:stop-input-frame': AckPayload
}

export type ContentTranslationReply<T extends ContentTranslationMessage['type'] = ContentTranslationMessage['type']> =
  ({ ok: true; status?: PageTranslationStatus; text?: string } & ContentPayloads[T]) | { ok: false; error: string }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isPageAction(value: unknown): value is PageAction {
  return value === 'restore' || value === 'resume' || value === 'retry-failed'
}

function isOptionalApiKey(value: unknown): boolean {
  return value === undefined || (typeof value === 'string' && value.length <= 512)
}

function isExcludedHosts(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length <= 50 &&
    value.every((host) => typeof host === 'string' && host.length > 0 && host.length <= 2048)
  )
}

const UUID_PATTERN = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

function isCustomHeadersRevision(value: unknown): value is string {
  return typeof value === 'string' && (value === '' || UUID_PATTERN.test(value))
}

function isValidRequestParams(value: unknown): boolean {
  try {
    normalizeRequestParams(value)
    return true
  } catch {
    return false
  }
}

function isValidCustomHeaders(value: unknown): boolean {
  try {
    normalizeCustomHeaders(value)
    return true
  } catch {
    return false
  }
}

const PATCH_KEYS = new Set([
  'baseUrl',
  'videoSubtitleEnabled',
  'asrBaseUrl',
  'asrModel',
  'model',
  'apiType',
  'temperature',
  'requestParams',
  'disabledDictionaries',
  'targetLanguage',
  'sourceLanguage',
  'selectionPopupEnabled',
  'selectionToolbarEnabled',
  'proactiveAssistEnabled',
  'floatingButtonEnabled',
  'autoInteractionEnabled',
  'inputTranslationEnabled',
  'inputTargetLanguage',
  'inputSourceLanguage',
  'inputReplaceMode',
  'inputAutoReplaceDelayMs',
  'pageCharLimit',
  'excludedHosts',
  'siteScopeMode',
  'displayMode',
  'bilingualStyle',
  'translationStyle',
  'promptGlossary',
  'modelProfiles',
  'activeProfileId',
  'selectionProfileId',
  'inputUsesSelectionProfile',
  'hoverTranslateEnabled',
  'inputTriggerMode',
  'inputTriggerHotkey',
])

function isSaveConfig(value: unknown): boolean {
  if (!isRecord(value)) return false
  const patch = value.patch
  if (!isRecord(patch)) return false
  for (const key of Object.keys(patch)) {
    if (!PATCH_KEYS.has(key)) return false
    if (key === 'excludedHosts' && !isExcludedHosts((patch as Record<string, unknown>)[key])) return false
    if (key === 'disabledDictionaries' && !isDisabledDictionaries((patch as Record<string, unknown>)[key])) return false
    if (key === 'targetLanguage' && !isTargetLanguage((patch as Record<string, unknown>)[key])) return false
    if (key === 'inputTargetLanguage' && !isTargetLanguage((patch as Record<string, unknown>)[key])) return false
    if (key === 'sourceLanguage' && !isSourceLanguage((patch as Record<string, unknown>)[key])) return false
    if (key === 'siteScopeMode' && !isSiteScopeMode((patch as Record<string, unknown>)[key])) return false
    if (key === 'inputSourceLanguage' && !isSourceLanguage((patch as Record<string, unknown>)[key])) return false
    if (key === 'inputReplaceMode' && !isInputReplaceMode((patch as Record<string, unknown>)[key])) return false
    if (key === 'inputAutoReplaceDelayMs' && !isInputAutoReplaceDelay((patch as Record<string, unknown>)[key]))
      return false
    if (key === 'apiType' && !isApiType((patch as Record<string, unknown>)[key])) return false
    if (key === 'pageCharLimit' && !isPageCharLimit((patch as Record<string, unknown>)[key])) return false
    if (key === 'temperature' && !isTemperature((patch as Record<string, unknown>)[key])) return false
    if (key === 'requestParams' && !isValidRequestParams((patch as Record<string, unknown>)[key])) return false
    if (key === 'displayMode' && !isDisplayMode((patch as Record<string, unknown>)[key])) return false
    if (key === 'bilingualStyle' && !isBilingualStyle((patch as Record<string, unknown>)[key])) return false
    if (key === 'inputTriggerMode' && !isInputTriggerMode((patch as Record<string, unknown>)[key])) return false
    if (
      key === 'inputTriggerHotkey' &&
      normalizeInputTriggerHotkey((patch as Record<string, unknown>)[key]) === undefined
    )
      return false
    if (key === 'translationStyle' && !isTranslationStyle((patch as Record<string, unknown>)[key])) return false
    if (key === 'promptGlossary' && !isPromptGlossaryList((patch as Record<string, unknown>)[key])) return false
    if (key === 'modelProfiles' && !isModelProfileList((patch as Record<string, unknown>)[key])) return false
  }
  if (patch.baseUrl !== undefined && (typeof patch.baseUrl !== 'string' || patch.baseUrl.length > 2048)) return false
  if (patch.model !== undefined && (typeof patch.model !== 'string' || patch.model.length > 200)) return false
  if (
    patch.activeProfileId !== undefined &&
    (typeof patch.activeProfileId !== 'string' || patch.activeProfileId.length > 64)
  )
    return false
  if (
    patch.selectionProfileId !== undefined &&
    (typeof patch.selectionProfileId !== 'string' || patch.selectionProfileId.length > 64)
  )
    return false
  for (const key of [
    'selectionPopupEnabled',
    'selectionToolbarEnabled',
    'proactiveAssistEnabled',
    'floatingButtonEnabled',
    'autoInteractionEnabled',
    'inputTranslationEnabled',
    'hoverTranslateEnabled',
    'inputUsesSelectionProfile',
  ] as const) {
    if (patch[key] !== undefined && typeof patch[key] !== 'boolean') return false
  }
  if (!isOptionalApiKey(value.apiKey)) return false
  if (!isOptionalApiKey(value.asrApiKey) || (value.asrApiKey !== undefined && patch.asrBaseUrl === undefined))
    return false
  if (patch.videoSubtitleEnabled !== undefined && typeof patch.videoSubtitleEnabled !== 'boolean') return false
  if (
    patch.asrBaseUrl !== undefined &&
    patch.asrBaseUrl !== '' &&
    (typeof patch.asrBaseUrl !== 'string' || !normalizeBaseUrl(patch.asrBaseUrl))
  )
    return false
  if (patch.asrModel !== undefined && patch.asrModel !== '' && !isModelId(patch.asrModel)) return false
  if (
    value.expectedGlossary !== undefined &&
    (patch.promptGlossary === undefined || !isPromptGlossaryList(value.expectedGlossary))
  )
    return false
  if (value.expectedInputProfile !== undefined) {
    const profile = value.expectedInputProfile
    if (
      patch.inputUsesSelectionProfile !== true ||
      !isRecord(profile) ||
      typeof profile.id !== 'string' ||
      !profile.id ||
      profile.id.length > 64 ||
      typeof profile.baseUrl !== 'string' ||
      !profile.baseUrl ||
      profile.baseUrl.length > 2048
    )
      return false
  }
  if (value.customHeaders !== undefined && !isValidCustomHeaders(value.customHeaders)) return false
  const expected = value.expectedConnection
  if (expected !== undefined) {
    if (!isRecord(expected)) return false
    if (typeof expected.baseUrl !== 'string' || expected.baseUrl.length > 2048) return false
    if (typeof expected.model !== 'string' || expected.model.length > 200) return false
    if (
      expected.requestOptionsKey !== undefined &&
      (typeof expected.requestOptionsKey !== 'string' ||
        expected.requestOptionsKey.length === 0 ||
        expected.requestOptionsKey.length > 20000)
    ) {
      return false
    }
  }
  return true
}

function isSetSiteAuto(value: unknown): boolean {
  if (!isRecord(value)) return false
  return typeof value.origin === 'string' && value.origin.length <= 2048 && typeof value.enabled === 'boolean'
}

function isSetSiteExcluded(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value.host === 'string' &&
    value.host.length > 0 &&
    value.host.length <= 2048 &&
    typeof value.excluded === 'boolean'
  )
}

function isSetSiteScopeHost(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value.host === 'string' &&
    value.host.length > 0 &&
    value.host.length <= 2048 &&
    typeof value.listed === 'boolean'
  )
}

function isRequestId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9-]{1,80}$/.test(value)
}

function isTranslateTexts(value: unknown): value is string[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 20) return false
  let total = 0
  for (const item of value) {
    if (typeof item !== 'string' || item.length < 1 || item.length > 6000) return false
    total += item.length
    if (total > 6000) return false
  }
  return true
}

const FEATURE_TRANSLATE_KEYS = new Set([
  'type',
  'mode',
  'texts',
  'requestId',
  'pageSession',
  'manualInput',
  'inputTargetLanguage',
])
const HOVER_TRANSLATE_KEYS = new Set(['type', 'mode', 'texts', 'requestId', 'pageSession', 'pageId'])

function isInputTexts(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length === 1 &&
    typeof value[0] === 'string' &&
    value[0].length >= 1 &&
    value[0].length <= 6000
  )
}

function isTranslateMessage(value: Record<string, unknown>): boolean {
  if (
    value.captions !== undefined &&
    (value.captions !== true ||
      value.mode !== 'auto' ||
      !isPageId(value.pageId) ||
      !isRequestId(value.requestId) ||
      value.page !== undefined)
  )
    return false
  if (value.mode === 'hover') {
    return (
      Object.keys(value).every((key) => HOVER_TRANSLATE_KEYS.has(key)) &&
      isRequestId(value.requestId) &&
      isPageId(value.pageId) &&
      (value.pageSession === undefined || isPageId(value.pageSession)) &&
      Array.isArray(value.texts) &&
      value.texts.length === 1 &&
      typeof value.texts[0] === 'string' &&
      value.texts[0].trim() !== '' &&
      value.texts[0].length <= 2000
    )
  }
  if ('targetLanguage' in value || 'sourceLanguage' in value) return false
  if (value.mode === 'input') {
    for (const key of Object.keys(value)) {
      if (!FEATURE_TRANSLATE_KEYS.has(key)) return false
    }
    if (!isRequestId(value.requestId)) return false
    if ('manualInput' in value && typeof value.manualInput !== 'boolean') return false
    if ('inputTargetLanguage' in value && !isTargetLanguage(value.inputTargetLanguage)) return false
    if (value.pageSession !== undefined && !isPageId(value.pageSession)) return false
    return isInputTexts(value.texts)
  }
  return (
    (value.mode === 'selection' || value.mode === 'auto') &&
    !('manualInput' in value || 'inputTargetLanguage' in value) &&
    isTranslateTexts(value.texts) &&
    (value.requestId === undefined || isRequestId(value.requestId)) &&
    (value.page === undefined || isPageContext(value.page)) &&
    (value.pageId === undefined || isPageId(value.pageId)) &&
    (value.pageSession === undefined || isPageId(value.pageSession)) &&
    (value.manualSelectionId === undefined ||
      (value.mode === 'selection' && value.texts.length === 1 && isRequestId(value.manualSelectionId)))
  )
}

const TRANSLATE_TEXT_KEYS = new Set(['type', 'text', 'sourceLanguage', 'targetLanguage', 'requestId', 'pageSession'])

function isTranslateTextMessage(value: Record<string, unknown>): boolean {
  for (const key of Object.keys(value)) {
    if (!TRANSLATE_TEXT_KEYS.has(key)) return false
  }
  return (
    typeof value.text === 'string' &&
    value.text.trim() !== '' &&
    value.text.length <= 6000 &&
    isSourceLanguage(value.sourceLanguage) &&
    isTargetLanguage(value.targetLanguage) &&
    isRequestId(value.requestId) &&
    (value.pageSession === undefined || isPageId(value.pageSession))
  )
}

const MAX_BROWSER_PAGE_URL_LENGTH = 65536

function isOptionalPageTarget(value: Record<string, unknown>): boolean {
  if (value.tabId === undefined && value.url === undefined) return true
  if (typeof value.tabId !== 'number' || !Number.isSafeInteger(value.tabId) || value.tabId < 0) return false
  if (typeof value.url !== 'string' || value.url.length === 0 || value.url.length > MAX_BROWSER_PAGE_URL_LENGTH) {
    return false
  }
  const docUrl = documentFormOfBrowserUrl(value.url)
  return docUrl.length > 0 && docUrl.length <= 8192 && /^https?:\/\//.test(docUrl)
}

function isMediaAction(value: unknown): value is MediaAction {
  return (
    value === 'toggle' ||
    value === 'pip' ||
    value === 'transcript' ||
    value === 'export' ||
    value === 'bilingual' ||
    value === 'font-increase' ||
    value === 'font-decrease'
  )
}

function isMediaState(value: Record<string, unknown>): boolean {
  return (
    (value.scene === 'github' ||
      value.scene === 'article' ||
      value.scene === 'vod' ||
      value.scene === 'live' ||
      value.scene === 'meeting') &&
    typeof value.enabled === 'boolean' &&
    typeof value.pip === 'boolean' &&
    typeof value.transcript === 'boolean'
  )
}

function isMediaResult(value: Record<string, unknown>, action: MediaAction | undefined): boolean {
  return (
    (value.gestureRequired === undefined || (action === 'pip' && typeof value.gestureRequired === 'boolean')) &&
    (value.markdown === undefined ||
      (action === 'export' && typeof value.markdown === 'string' && value.markdown.length <= 8_000_000))
  )
}

export function isTranslationMessage(value: unknown): value is TranslationMessage {
  if (!isRecord(value) || typeof value.type !== 'string' || !value.type.startsWith('wt:')) return false
  switch (value.type) {
    case 'wt:media-scene':
      return Object.keys(value).length === 1
    case 'wt:media-action':
      return (
        Object.keys(value).every((k) => ['type', 'action', 'tabId', 'url', 'documentId', 'enabled'].includes(k)) &&
        isMediaAction(value.action) &&
        isAudioTarget(value) &&
        isRequestId(value.documentId) &&
        (value.enabled === undefined || (value.action === 'toggle' && typeof value.enabled === 'boolean'))
      )
    case 'wt:video-track':
      return Object.keys(value).length === 1
    case 'wt:video-page-audio':
      return Object.keys(value).length === 2 && (value.action === 'status' || value.action === 'stop')
    case 'wt:video-audio':
      if (!Object.keys(value).every((key) => ['type', 'action', 'tabId', 'url', 'requestId', 'viewId'].includes(key)))
        return false
      if (value.viewId !== undefined && !isRequestId(value.viewId)) return false
      if (
        value.requestId !== undefined &&
        (!isRequestId(value.requestId) || !['start', 'prepare', 'cancel'].includes(String(value.action)))
      )
        return false
      if ((value.action === 'prepare' || value.action === 'cancel') && !isRequestId(value.requestId)) return false
      return (
        (value.action === 'status' ||
          value.action === 'prepare' ||
          value.action === 'cancel' ||
          value.action === 'start' ||
          value.action === 'stop') &&
        ((value.action === 'status' && value.tabId === undefined && value.url === undefined) || isAudioTarget(value))
      )
    case 'wt:get-config':
    case 'wt:page-modes':
    case 'wt:clear-key':
    case 'wt:clear-cache':
    case 'wt:get-cache-stats':
    case 'wt:get-usage-stats':
    case 'wt:reset-usage-stats':
    case 'wt:test':
      return true
    case 'wt:save-config':
      return isSaveConfig(value)
    case 'wt:clear-site-cache':
      return isSiteHost(value.host)
    case 'wt:set-site-auto':
      return isSetSiteAuto(value)
    case 'wt:set-site-excluded':
      return isSetSiteExcluded(value)
    case 'wt:set-site-scope-host':
      return isSetSiteScopeHost(value)
    case 'wt:translate':
      return isTranslateMessage(value)
    case 'wt:translate-text':
      return isTranslateTextMessage(value)
    case 'wt:page-action':
      return isPageAction(value.action) && isOptionalPageTarget(value)
    case 'wt:current-site-auto':
      return typeof value.enabled === 'boolean'
    case 'wt:current-page-controls':
      return value.action === 'status' || value.action === 'restore' || value.action === 'resume'
    case 'wt:open-options':
      return value.section === undefined || value.section === 'model'
    case 'wt:open-text-window':
      return Object.keys(value).length === 1
    case 'wt:assist':
      return (
        isRequestId(value.requestId) &&
        isAssistInput(value.input) &&
        (value.page === undefined || isPageContext(value.page)) &&
        (value.pageId === undefined || isPageId(value.pageId)) &&
        (value.pageSession === undefined || isPageId(value.pageSession))
      )
    case 'wt:cancel-assist':
      return isRequestId(value.requestId)
    case 'wt:list-models':
      return (
        typeof value.baseUrl === 'string' &&
        value.baseUrl.length <= 2048 &&
        isOptionalApiKey(value.apiKey) &&
        (value.customHeaders === undefined || isValidCustomHeaders(value.customHeaders)) &&
        isRequestId(value.requestId)
      )
    case 'wt:cancel-models':
      return isRequestId(value.requestId)
    case 'wt:page-context':
      return isPageId(value.pageId) && isPageContext(value.page)
    case 'wt:translate-page':
      return isOptionalPageTarget(value)
    case 'wt:replace-discord-input':
    case 'wt:replace-chat-input':
      return isRichInputReplacementMessage(value)
    case 'wt:document-input':
      return isDocumentInputMessage(value)
    default:
      return false
  }
}

const RICH_REPLACEMENT_KEYS = new Set(['type', 'elementId', 'expectedText', 'text'])
const RICH_ELEMENT_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i

function isRichInputReplacementMessage(value: Record<string, unknown>): boolean {
  for (const key of Object.keys(value)) {
    if (!RICH_REPLACEMENT_KEYS.has(key)) return false
  }
  return (
    typeof value.elementId === 'string' &&
    RICH_ELEMENT_ID.test(value.elementId) &&
    typeof value.expectedText === 'string' &&
    value.expectedText.length >= 1 &&
    value.expectedText.length <= 6000 &&
    typeof value.text === 'string' &&
    value.text.length >= 1 &&
    value.text.length <= 6000
  )
}

function isDocumentInputMessage(value: Record<string, unknown>): boolean {
  if (typeof value.elementId !== 'string' || !RICH_ELEMENT_ID.test(value.elementId)) return false
  if (value.action === 'read') {
    return Object.keys(value).length === 3 && value.expectedText === undefined && value.text === undefined
  }
  if (value.action === 'replace') {
    return (
      Object.keys(value).length === 5 &&
      typeof value.expectedText === 'string' &&
      value.expectedText.length >= 1 &&
      value.expectedText.length <= 18000 &&
      typeof value.text === 'string' &&
      value.text.length >= 1 &&
      value.text.length <= 18000
    )
  }
  return false
}

function isBoundedString(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length <= max
}

function isOptionalBoundedString(value: unknown, max: number): boolean {
  return value === undefined || isBoundedString(value, max)
}

function isOptionalHttpUrl(value: unknown): boolean {
  if (value === undefined) return true
  if (typeof value !== 'string' || value.length === 0 || value.length > 8192) return false
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

function isAudioTarget(value: Record<string, unknown>): boolean {
  return (
    typeof value.tabId === 'number' &&
    Number.isSafeInteger(value.tabId) &&
    value.tabId >= 0 &&
    typeof value.url === 'string' &&
    isOptionalHttpUrl(value.url)
  )
}

export function isContentTranslationMessage(value: unknown): value is ContentTranslationMessage {
  if (!isRecord(value) || typeof value.type !== 'string' || !value.type.startsWith('wt:')) return false
  switch (value.type) {
    case 'wt:media-view':
      return (
        Object.keys(value).every((k) => k === 'type' || k === 'action' || k === 'url' || k === 'enabled') &&
        typeof value.url === 'string' &&
        isOptionalHttpUrl(value.url) &&
        (value.action === undefined || isMediaAction(value.action)) &&
        (value.enabled === undefined || (value.action === 'toggle' && typeof value.enabled === 'boolean'))
      )
    case 'wt:show-selection':
      return (
        isBoundedString(value.text, 6000) &&
        isOptionalBoundedString(value.error, 500) &&
        (value.manualSelectionId === undefined || isRequestId(value.manualSelectionId))
      )
    case 'wt:video-audio-feed':
      return (
        Object.keys(value).every((key) => ['type', 'url', 'active', 'text', 'problem'].includes(key)) &&
        (value.problem === undefined ||
          (!value.active && (value.problem === 'overload' || value.problem === 'service'))) &&
        typeof value.url === 'string' &&
        isOptionalHttpUrl(value.url) &&
        typeof value.active === 'boolean' &&
        (value.text === undefined || (value.active && isBoundedString(value.text, 1500) && value.text.trim() !== ''))
      )
    case 'wt:page-action':
      return isPageAction(value.action) && isOptionalHttpUrl(value.url)
    case 'wt:refresh':
    case 'wt:stop':
    case 'wt:status':
    case 'wt:read-selection':
      return true
    case 'wt:refresh-input-frame':
    case 'wt:stop-input-frame':
      return Object.keys(value).length === 1
    default:
      return false
  }
}

function isPageTranslationProgress(value: unknown): value is PageTranslationProgress {
  return (
    isRecord(value) &&
    ['spent', 'budget', 'translated', 'queued'].every(
      (key) => Number.isSafeInteger(value[key]) && (value[key] as number) >= 0,
    ) &&
    ['layoutSkipped', 'redrawSkipped'].every(
      (key) => value[key] === undefined || (Number.isSafeInteger(value[key]) && (value[key] as number) >= 0),
    )
  )
}

export function isPageTranslationStatus(value: unknown): value is PageTranslationStatus {
  return (
    isRecord(value) &&
    typeof value.supported === 'boolean' &&
    typeof value.fixed === 'boolean' &&
    typeof value.auto === 'boolean' &&
    typeof value.paused === 'boolean' &&
    typeof value.capped === 'boolean' &&
    (value.budgetCapped === undefined || typeof value.budgetCapped === 'boolean') &&
    (value.restored === undefined || typeof value.restored === 'boolean') &&
    Number.isSafeInteger(value.failed) &&
    (value.failed as number) >= 0 &&
    typeof value.error === 'string' &&
    (value.progress === undefined || isPageTranslationProgress(value.progress))
  )
}

export function isConfigShape(value: unknown): value is TranslationConfig {
  if (!isRecord(value)) return false
  if ('apiKey' in value || 'customHeaders' in value) return false
  if (typeof value.baseUrl !== 'string' || value.baseUrl.length > 2048) return false
  if (typeof value.model !== 'string' || value.model.length > 200) return false
  if (!isApiType(value.apiType)) return false
  if (!isTemperature(value.temperature)) return false
  if (!isValidRequestParams(value.requestParams)) return false
  if (!isCustomHeadersRevision(value.customHeadersRevision)) return false
  if (!Array.isArray(value.autoOrigins) || value.autoOrigins.length > 50) return false
  if (!value.autoOrigins.every((o) => typeof o === 'string' && o.length <= 2048)) return false
  return (
    isDisabledDictionaries(value.disabledDictionaries) &&
    isTargetLanguage(value.targetLanguage) &&
    isSourceLanguage(value.sourceLanguage) &&
    typeof value.selectionPopupEnabled === 'boolean' &&
    typeof value.selectionToolbarEnabled === 'boolean' &&
    typeof value.proactiveAssistEnabled === 'boolean' &&
    typeof value.floatingButtonEnabled === 'boolean' &&
    typeof value.autoInteractionEnabled === 'boolean' &&
    typeof value.videoSubtitleEnabled === 'boolean' &&
    typeof value.asrBaseUrl === 'string' &&
    (value.asrBaseUrl === '' || normalizeBaseUrl(value.asrBaseUrl) === value.asrBaseUrl) &&
    (value.asrModel === '' || isModelId(value.asrModel)) &&
    typeof value.inputTranslationEnabled === 'boolean' &&
    isTargetLanguage(value.inputTargetLanguage) &&
    isSourceLanguage(value.inputSourceLanguage) &&
    typeof value.inputReplaceKey === 'string' &&
    normalizeHotkey(value.inputReplaceKey) === value.inputReplaceKey &&
    isInputReplaceMode(value.inputReplaceMode) &&
    isInputAutoReplaceDelay(value.inputAutoReplaceDelayMs) &&
    isPageCharLimit(value.pageCharLimit) &&
    isExcludedHosts(value.excludedHosts) &&
    isSiteScopeMode(value.siteScopeMode) &&
    isExcludedHosts(value.siteScopeHosts) &&
    (value.displayMode === undefined || isDisplayMode(value.displayMode)) &&
    (value.bilingualStyle === undefined || isBilingualStyle(value.bilingualStyle)) &&
    (value.translationStyle === undefined || isTranslationStyle(value.translationStyle)) &&
    (value.promptGlossary === undefined || isPromptGlossaryList(value.promptGlossary)) &&
    (value.modelProfiles === undefined || isModelProfileList(value.modelProfiles)) &&
    (value.activeProfileId === undefined || typeof value.activeProfileId === 'string') &&
    (value.selectionProfileId === undefined || typeof value.selectionProfileId === 'string') &&
    (value.inputUsesSelectionProfile === undefined || typeof value.inputUsesSelectionProfile === 'boolean') &&
    (value.hoverTranslateEnabled === undefined || typeof value.hoverTranslateEnabled === 'boolean') &&
    (value.inputTriggerMode === undefined || isInputTriggerMode(value.inputTriggerMode)) &&
    (value.inputTriggerHotkey === undefined || normalizeInputTriggerHotkey(value.inputTriggerHotkey) !== undefined)
  )
}

function isDisabledDictionaries(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length <= BUILTIN_DICTIONARY_META.length &&
    value.every((id) => typeof id === 'string' && BUILTIN_DICTIONARY_META.some((d) => d.id === id))
  )
}

function isModes(value: unknown): value is PageModes {
  return (
    isRecord(value) &&
    typeof value.enabled === 'boolean' &&
    typeof value.fixed === 'boolean' &&
    typeof value.auto === 'boolean' &&
    typeof value.selection === 'boolean' &&
    typeof value.smart === 'boolean' &&
    (value.video === undefined || typeof value.video === 'boolean') &&
    (value.floating === undefined || typeof value.floating === 'boolean') &&
    (value.hover === undefined || typeof value.hover === 'boolean') &&
    (value.input === undefined || typeof value.input === 'boolean') &&
    (value.readingLanguage === undefined || isTargetLanguage(value.readingLanguage)) &&
    (value.fixedEntries === undefined ||
      (isRecord(value.fixedEntries) &&
        Object.keys(value.fixedEntries).length <= MAX_FIXED_ENTRIES &&
        Object.values(value.fixedEntries).every((item) => typeof item === 'string' && item.length <= 400)))
  )
}

export function isTranslationReply<M extends TranslationMessage>(
  value: unknown,
  message: M,
): value is TranslationReply<M['type']>
export function isTranslationReply(value: unknown): value is TranslationReply
export function isTranslationReply(value: unknown, message?: TranslationMessage): value is TranslationReply {
  if (!isRecord(value) || typeof value.ok !== 'boolean') return false
  if (!value.ok) {
    return (
      typeof value.error === 'string' &&
      (value.code === undefined || isFailureCode(value.code)) &&
      (value.retryAfterMs === undefined ||
        (typeof value.retryAfterMs === 'number' && Number.isFinite(value.retryAfterMs) && value.retryAfterMs >= 0))
    )
  }
  if (value.texts !== undefined && (!Array.isArray(value.texts) || !value.texts.every((t) => typeof t === 'string')))
    return false
  if (value.models !== undefined && !isModelList(value.models)) return false
  if (
    value.cachedChars !== undefined &&
    (typeof value.cachedChars !== 'number' || !Number.isFinite(value.cachedChars) || value.cachedChars < 0)
  ) {
    return false
  }
  if (value.config !== undefined && !isConfigShape(value.config)) return false
  if (value.warning !== undefined && (typeof value.warning !== 'string' || value.warning.length > 500)) return false
  if (value.hasKey !== undefined && typeof value.hasKey !== 'boolean') return false
  if (value.endpointAuthorized !== undefined && typeof value.endpointAuthorized !== 'boolean') return false
  if (
    value.keyState !== undefined &&
    !['none', 'ready', 'different-origin', 'legacy', 'unavailable'].includes(value.keyState as string)
  ) {
    return false
  }
  if (
    value.customHeadersState !== undefined &&
    !['none', 'ready', 'different-origin', 'unavailable'].includes(value.customHeadersState as string)
  ) {
    return false
  }
  if (value.modes !== undefined && !isModes(value.modes)) return false
  if (value.result !== undefined && parseAssistResult(value.result) === undefined) return false
  if (value.legacy !== undefined && !isLegacyState(value.legacy)) return false
  if (
    value.inputReplacement !== undefined &&
    value.inputReplacement !== 'ok' &&
    value.inputReplacement !== 'changed' &&
    value.inputReplacement !== 'unsupported' &&
    value.inputReplacement !== 'failed'
  ) {
    return false
  }
  if (message === undefined) return true
  switch (message.type) {
    case 'wt:media-scene':
      return (
        isMediaState(value) &&
        isOptionalPageTarget(value) &&
        (value.tabId === undefined ? value.documentId === undefined : isRequestId(value.documentId)) &&
        Object.keys(value).every((key) =>
          ['ok', 'scene', 'enabled', 'pip', 'transcript', 'tabId', 'url', 'documentId'].includes(key),
        )
      )
    case 'wt:media-action':
      return (
        isMediaResult(value, message.action) &&
        Object.keys(value).every((key) => key === 'ok' || key === 'gestureRequired' || key === 'markdown')
      )
    case 'wt:video-page-audio':
      return typeof value.active === 'boolean' && Object.keys(value).length === 2
    case 'wt:video-audio':
      return (
        (value.problem === undefined ||
          ['overload', 'service', 'gesture', 'fresh-tab'].includes(String(value.problem))) &&
        typeof value.active === 'boolean' &&
        (isAudioTarget(value) || (!value.active && value.tabId === undefined && value.url === undefined))
      )
    case 'wt:video-track':
      return value.track === null || (typeof value.track === 'string' && value.track.length <= 8192)
    case 'wt:get-config':
    case 'wt:save-config':
    case 'wt:set-site-auto':
    case 'wt:set-site-excluded':
    case 'wt:set-site-scope-host':
      return isConfigShape(value.config)
    case 'wt:page-modes':
      return isModes(value.modes)
    case 'wt:assist':
      return parseAssistResult(value.result) !== undefined
    case 'wt:clear-key':
      return value.hasKey === false && (value.keyState === undefined || value.keyState === 'none')
    case 'wt:test':
    case 'wt:translate-text':
      return (
        Array.isArray(value.texts) &&
        value.texts.length === 1 &&
        typeof value.texts[0] === 'string' &&
        value.texts[0].trim() !== ''
      )
    case 'wt:list-models':
      return isModelList(value.models)
    case 'wt:translate': {
      if (!Array.isArray(value.texts) || value.texts.length !== message.texts.length) return false
      const texts = value.texts as string[]
      if (
        message.mode !== 'auto' ? texts.some((text) => text.trim() === '') : !texts.some((text) => text.trim() !== '')
      ) {
        return false
      }
      return (
        value.cachedChars === undefined ||
        (value.cachedChars as number) <= message.texts.reduce((sum, text) => sum + text.length, 0)
      )
    }
    case 'wt:get-cache-stats':
      return isPersistentCacheStats(value.cacheStats)
    case 'wt:get-usage-stats':
    case 'wt:reset-usage-stats':
      return isUsageStatsSnapshot(value.usageStats)
    case 'wt:clear-site-cache':
    case 'wt:clear-cache':
    case 'wt:page-action':
    case 'wt:cancel-assist':
    case 'wt:cancel-models':
    case 'wt:page-context':
    case 'wt:current-site-auto':
    case 'wt:open-options':
    case 'wt:open-text-window':
    case 'wt:translate-page':
      return true
    case 'wt:current-page-controls':
      return isLegacyState(value.legacy)
    case 'wt:replace-discord-input':
    case 'wt:replace-chat-input':
      return (
        value.inputReplacement === 'ok' ||
        value.inputReplacement === 'changed' ||
        value.inputReplacement === 'unsupported' ||
        value.inputReplacement === 'failed'
      )
    case 'wt:document-input': {
      if (!isDocumentEditorResult(value.editor)) return false
      if (value.editor.status !== 'ok') return true
      const limit = message.action === 'read' ? 6000 : 18000
      return value.editor.text.length <= limit
    }
  }
}

function isLegacyState(value: unknown): value is GitHubPageState {
  return isGitHubPageState(value) && Object.keys(value).length === 2
}

export function isContentTranslationReply<M extends ContentTranslationMessage>(
  value: unknown,
  message: M,
): value is ContentTranslationReply<M['type']>
export function isContentTranslationReply(value: unknown): value is ContentTranslationReply
export function isContentTranslationReply(
  value: unknown,
  message?: ContentTranslationMessage,
): value is ContentTranslationReply {
  if (!isRecord(value) || typeof value.ok !== 'boolean') return false
  if (!value.ok) return typeof value.error === 'string'
  if (message?.type === 'wt:status') return isPageTranslationStatus(value.status)
  if (message?.type === 'wt:media-view')
    return (
      isMediaState(value) &&
      isMediaResult(value, message.action) &&
      Object.keys(value).every((key) =>
        ['ok', 'scene', 'enabled', 'pip', 'transcript', 'gestureRequired', 'markdown'].includes(key),
      )
    )
  if (message?.type === 'wt:read-selection') return typeof value.text === 'string'
  return (
    (value.status === undefined || isPageTranslationStatus(value.status)) &&
    (value.text === undefined || typeof value.text === 'string')
  )
}
