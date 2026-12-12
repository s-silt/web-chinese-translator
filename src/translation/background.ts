import { browser } from 'wxt/browser'
import { reportBackgroundError } from './background-error'
import { readPlayerTrackFromPage } from './player-source'
import { createVideoBackground } from './video-background'
import {
  abortTabRequests,
  assistScope,
  installPageSessions,
  interactive,
  pageSessionEnded,
  pageSessionKey,
  requests,
  TrackedRequest,
} from './background-sessions'
import {
  activeGrantForTicket,
  clearManualGrants,
  MANUAL_GRANT_MAX,
  MANUAL_GRANT_MS,
  manualGrants,
  parseInjectionSnapshots,
  pruneManualGrants,
  readDocumentHref,
  verifyManualTicket,
  verifySelectionDocuments,
  type ManualGrant,
  type SelectionDocument,
} from './background-grants'
import {
  checkCurrent,
  customHeadersStateFor,
  endpointAllowed,
  failureReply,
  fromExtensionPage,
  fromOurContent,
  fromOurInputFrame,
  fromTextWindow,
  inputFrameAllowed,
  keyStateFor,
  originAllowed,
  patternAllowed,
  SNAPSHOT_ERROR,
  unavailableReply,
  type MessageSender,
} from './background-sender'
import {
  canContinueManualRoute,
  clearManualPages,
  expireNavigatedManualPage,
  extendManualOriginGrant,
  getManualPageGrant,
  hasActiveManualDocumentSession,
  hasActiveManualOriginSession,
  pauseManualPageSession,
  putManualPageGrant,
  resumeManualPageSession,
  revokeManualPageGrant,
  sameManualPage,
  type ManualPageGrant,
} from './manual-page'
import { documentFormOfBrowserUrl, matchesBrowserUrl } from './page-lifecycle'
import { languageEnvironment } from '../shared/language-env'
import { isPageLocale, resolveUiLanguage, type UiLanguage } from '../shared/locale'
import { parseGitHubUrl } from '../shared/github'
import { isGitHubPageReply } from '../shared/messages'
import { getSettings, watchSettings } from '../shared/settings'
import { sendToTabMessage } from '../shared/tab-messages'
import {
  getTranslationConfig,
  isInputAutoReplaceDelay,
  isInputReplaceMode,
  normalizeBaseUrl,
  normalizeOrigin,
  normalizeInputTriggerHotkey,
  sanitizeTranslationConfig,
  transcriptionUrl,
  translationConfigItem,
  updateTranslationConfig,
  watchTranslationConfig,
  type TranslationConfig,
} from './config'
import type { AssistInput } from './intent'
import { clearAssistCache, getCachedAssistance, inferAssistance } from './intent-provider'
import {
  currentRevision,
  invalidateModelState,
  modelRequestConfig,
  sceneProfile,
  modelSnapshot,
  readConsistentModelState,
  serializeMutation,
  type ModelSnapshot,
} from './model-state'
import { clearPageContexts, installContextExpiry, recentPageContexts, recordPageContext } from './context-memory'
import type { PageContext, TranslationContext } from './reading-context'
import {
  isApiType,
  isTemperature,
  normalizeCustomHeaders,
  normalizeRequestParams,
  requestOptionsKey,
  type JsonObject,
} from './request-options'
import { readManualSelection } from './selection'
import {
  isContentTranslationReply,
  isTranslationMessage,
  NO_SELECTION_ERROR,
  NOTHING_TO_TOGGLE_ERROR,
  SENSITIVE_FRAME_ERROR,
  TRANSLATION_CONFIG_CHANGED_ERROR,
  TRANSLATION_PERMISSION_REMOVED_ERROR,
  type ContentTranslationMessage,
  type TranslationConfigPatch,
  type TranslationFailure,
  type TranslationMessage,
  type TranslationReply,
} from './messages'
import { translateTexts, TranslationError } from './provider'
import {
  clearApiKey,
  credentialOrigin,
  readApiKey,
  readAsrApiKey,
  readCustomHeaders,
  readStoredApiKey,
  readStoredAsrApiKey,
  readStoredCustomHeaders,
  validateApiKey,
  writeApiKey,
  writeAsrApiKey,
  writeStoredApiKey,
  writeStoredAsrApiKey,
  writeStoredCustomHeaders,
  type BoundCustomHeaders,
} from './secrets'
import {
  clearPersistentTranslations,
  clearPersistentTranslationsForHost,
  getPersistentCacheStats,
} from './persistent-cache'
import { getUsageStats, recordUsageDelta, resetUsageStats } from './usage-stats'
import { clearTranslationCache, clearTranslationCacheForHost, requestTranslation } from './queue'
import {
  cancelModelTasks,
  clearAutomaticPause,
  modelSchedulerGeneration,
  restoreAutomaticPause,
  scheduleModelTask,
} from './scheduler'
import { getLanguagePreferences, resolveReadingLanguage } from './language-preferences'
import { CompletionCancelledError, requestCompletion, requestModelList, setCompletionUsageObserver } from './transport'
import { installTextStreamPort, streamTranslatedText, type TextStream } from './background-stream'
import {
  installSiteScriptSync,
  SITE_SCRIPT_FILES,
  syncAllSiteScripts,
  syncSiteScript,
  syncSiteTabs,
} from './registration'
import { inputFrameUrl } from './input-frame'
import { documentEditorInMainWorld, isDocumentEditorResult } from './document-editor'
import { openTextTranslationWindow } from './text-window'
import {
  EXCLUDED_LIMIT_ERROR,
  isExcludedSite,
  isSensitivePage,
  MAX_EXCLUDED_HOSTS,
  normalizeExcludedHost,
  pageModelPolicy,
  sanitizeExcludedHosts,
} from './page-policy'
import { isSupportedChatUrl, replaceChatDraftInMainWorld } from './chat-input'
import { isDiscordChatUrl, replaceDiscordDraftInMainWorld, type DiscordReplacementStatus } from './discord-input'
import {
  isSiteScopeAllowed,
  MAX_SITE_SCOPE_HOSTS,
  SITE_SCOPE_BLOCKED_ERROR,
  SITE_SCOPE_INVALID_ERROR,
  SITE_SCOPE_LIMIT_ERROR,
} from './site-scope'
import { dictionariesForHostname, BUILTIN_DICTIONARY_META } from './dictionaries/index'
import { hasBundledDictionary, mergeFixedEntries } from './dictionaries/entries'
import { getCustomDictionaries } from './custom-dictionaries'
import { translationOutputChanged, readingPolicyChanged, requestAffected, sameList } from './config-impact'

const MENU_ID = 'wt-selection'
const PAGE_MENU_ID = 'wt-page'
type MenuClickInfo = Parameters<Parameters<typeof browser.contextMenus.onClicked.addListener>[0]>[0]
const PAGE_MENU_TITLES: Readonly<Record<UiLanguage, string>> = {
  'zh-CN': '翻译本页 / 恢复原文',
  'zh-TW': '翻譯本頁 / 還原原文',
  en: 'Translate this page / restore original',
  ja: 'このページを翻訳 / 原文に戻す',
  ko: '이 페이지 번역 / 원문 복원',
}
const SELECTION_MENU_TITLES: Readonly<Record<UiLanguage, string>> = {
  'zh-CN': '翻译选中文字',
  'zh-TW': '翻譯選中文字',
  en: 'Translate selected text',
  ja: '選択したテキストを翻訳',
  ko: '선택한 텍스트 번역',
}
let menuRevision = 0
const AUTO_MAX_ITEMS = 20
const AUTO_MAX_TOTAL = 4000
const AUTO_MAX_TEXT = 1500

function reportError(error: unknown): void {
  reportBackgroundError('background', error)
}

type TopDocumentState =
  | { readonly status: 'ok'; readonly doc: SelectionDocument }
  | { readonly status: 'no-permission' }
  | { readonly status: 'unavailable' }

function isMissingHostPermissionError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return /Cannot access contents of|Missing host permission|ExtensionsSettings policy/i.test(message)
}

async function readTopDocumentState(tabId: number): Promise<TopDocumentState> {
  try {
    const results = await browser.scripting.executeScript({
      target: { tabId, frameIds: [0] },
      func: readDocumentHref,
    })
    const item = results.find((entry) => entry.frameId === 0)
    if (
      item === undefined ||
      typeof item.documentId !== 'string' ||
      item.documentId === '' ||
      typeof item.result !== 'string' ||
      item.result.length > 8192 ||
      normalizeOrigin(item.result) === ''
    ) {
      return { status: 'unavailable' }
    }
    return { status: 'ok', doc: { frameId: 0, documentId: item.documentId, url: item.result } }
  } catch (error) {
    return isMissingHostPermissionError(error) ? { status: 'no-permission' } : { status: 'unavailable' }
  }
}

async function readTopDocument(tabId: number): Promise<SelectionDocument | undefined> {
  const state = await readTopDocumentState(tabId)
  return state.status === 'ok' ? state.doc : undefined
}

const MAX_LIVE_MANUAL_DOCS = 64
const liveManualDocs = new Set<string>()
const manualContinuationQueues = new Map<number, Promise<void>>()

function rememberLiveManualDoc(tabId: number, documentId: string): void {
  const key = `${tabId}:${documentId}`
  liveManualDocs.delete(key)
  if (liveManualDocs.size >= MAX_LIVE_MANUAL_DOCS) {
    const oldest = liveManualDocs.values().next().value
    if (oldest !== undefined) liveManualDocs.delete(oldest)
  }
  liveManualDocs.add(key)
}

function hasLiveManualDoc(tabId: number, documentId: string): boolean {
  return liveManualDocs.has(`${tabId}:${documentId}`)
}

function forgetLiveManualDocs(tabId: number): void {
  const prefix = `${tabId}:`
  for (const key of liveManualDocs) {
    if (key.startsWith(prefix)) liveManualDocs.delete(key)
  }
}

async function pageGrantCurrent(
  grant: ManualPageGrant,
  options?: { readonly expectedUrl?: string; readonly allowBfcacheFallback?: boolean; readonly senderTabUrl?: string },
): Promise<boolean> {
  const targetUrl = options?.expectedUrl ?? grant.url
  const topState = await readTopDocumentState(grant.tabId)
  if (topState.status === 'ok') {
    const { doc } = topState
    if (
      doc.documentId !== grant.documentId ||
      !sameManualPage(doc.url, targetUrl) ||
      pageModelPolicy(doc.url) === 'selection-only'
    )
      return false
    return (await getManualPageGrant(grant.tabId, grant.documentId, doc.url))?.id === grant.id
  }
  if (topState.status === 'no-permission' && options?.allowBfcacheFallback === true) {
    if (
      isSensitivePage(targetUrl) ||
      pageModelPolicy(targetUrl) === 'selection-only' ||
      !sameManualPage(targetUrl, grant.url)
    )
      return false
    if (typeof options.senderTabUrl === 'string' && !matchesBrowserUrl(targetUrl, options.senderTabUrl)) return false
    return (await getManualPageGrant(grant.tabId, grant.documentId, targetUrl))?.id === grant.id
  }
  return false
}

async function manualPageAllowed(
  sender: MessageSender,
  options?: { readonly allowBfcacheFallback?: boolean },
): Promise<boolean> {
  if (!fromOurContent(sender) || typeof sender.documentId !== 'string' || typeof sender.url !== 'string') return false
  if (pageModelPolicy(sender.url) === 'selection-only') return false
  const tabId = sender.tab!.id!
  const grant = await getManualPageGrant(tabId, sender.documentId, sender.url)
  if (grant !== undefined) {
    return pageGrantCurrent(grant, {
      expectedUrl: sender.url,
      allowBfcacheFallback: options?.allowBfcacheFallback === true,
      senderTabUrl: sender.tab?.url,
    })
  }
  if (isSensitivePage(sender.url)) return false
  const origin = normalizeOrigin(sender.url)
  if (origin === '') return false
  const sameDocSession = await hasActiveManualDocumentSession(tabId, sender.documentId, sender.url)
  const crossDocSession =
    !sameDocSession && (await hasActiveManualOriginSession(tabId, sender.url)) && (await originAllowed(origin))
  if (!sameDocSession && !crossDocSession) return false
  const top = await readTopDocument(tabId)
  if (
    top === undefined ||
    top.documentId !== sender.documentId ||
    !sameManualPage(top.url, sender.url) ||
    isSensitivePage(top.url) ||
    pageModelPolicy(top.url) === 'selection-only'
  ) {
    return false
  }
  return (await extendManualOriginGrant(tabId, top.documentId, top.url)) !== undefined
}

function videoPageAllowed(config: TranslationConfig, url: string): boolean {
  return (
    config.videoSubtitleEnabled &&
    config.baseUrl !== '' &&
    config.model !== '' &&
    normalizeOrigin(url) !== '' &&
    !isSensitivePage(url) &&
    isSiteScopeAllowed(url, config) &&
    !isExcludedSite(url, config.excludedHosts)
  )
}

async function captionSourceAllowed(config: TranslationConfig, sender: MessageSender): Promise<boolean> {
  if (!fromOurContent(sender) || sender.tab?.incognito || !videoPageAllowed(config, sender.url!)) return false
  return (
    (await getSettings()).enabled &&
    (await endpointAllowed(config.baseUrl)) &&
    ((await originAllowed(normalizeOrigin(sender.url!))) || (await manualPageAllowed(sender)))
  )
}

const videoBackground = /* @__PURE__ */ createVideoBackground({
  readTopDocument,
  async allowMedia(url) {
    const [settings, config] = await Promise.all([getSettings(), getTranslationConfig()])
    return settings.enabled && videoPageAllowed(config, url) && (await originAllowed(normalizeOrigin(url)))
  },
  getConfig: (url) =>
    readConsistentModelState(async (config) => {
      if (!videoPageAllowed(config, url) || !(await getSettings()).enabled) return undefined
      const endpoint = transcriptionUrl(config.asrBaseUrl || config.baseUrl)
      if (
        !endpoint ||
        !(await originAllowed(normalizeOrigin(url))) ||
        !(await endpointAllowed(config.baseUrl)) ||
        !(await originAllowed(new URL(endpoint).origin))
      )
        return undefined
      // Captions use the main model. Fail closed if its bound key or headers cannot be read.
      const [primary, separate] = await Promise.all([
        readApiKey(config.baseUrl),
        readAsrApiKey(endpoint),
        config.customHeadersRevision ? readCustomHeaders(config.baseUrl, config.customHeadersRevision) : undefined,
      ])
      const apiKey = separate || (credentialOrigin(endpoint) === credentialOrigin(config.baseUrl) ? primary : '')
      return { endpoint, model: config.asrModel || 'whisper-1', ...(apiKey ? { apiKey } : {}) }
    }).catch(() => undefined),
})

const captionRequests = new WeakSet<TrackedRequest>()

async function assertCaptionDispatch(
  snapshot: ModelSnapshot,
  signal: AbortSignal,
  sender: MessageSender,
): Promise<void> {
  checkCurrent(snapshot, signal)
  if (!fromOurContent(sender) || !sender.documentId) throw new TranslationError('无权访问')
  const [current, top] = await Promise.all([modelSnapshot(), readTopDocument(sender.tab!.id!)])
  if (top?.documentId !== sender.documentId || top.url !== sender.url) throw new CompletionCancelledError()
  if (
    current.apiKey !== snapshot.apiKey ||
    current.config.baseUrl !== snapshot.config.baseUrl ||
    current.config.model !== snapshot.config.model ||
    JSON.stringify(current.customHeaders) !== JSON.stringify(snapshot.customHeaders) ||
    !(await captionSourceAllowed(current.config, sender))
  )
    throw new TranslationError('当前页面未授权视频字幕')
  checkCurrent(snapshot, signal)
}

const PAGE_CHANGED_ERROR = '页面已变化，请重新操作'
const PAGE_START_ERROR = '无法在当前页面启动翻译，请刷新后重试'

type PageTarget = {
  readonly id?: number
  readonly url?: string
  readonly incognito?: boolean
  readonly documentId?: string
}

async function assertPageStart(snapshot: ModelSnapshot, signal: AbortSignal, url: string): Promise<void> {
  checkCurrent(snapshot, signal)
  if (!(await getSettings()).enabled) throw new TranslationError('总开关已关闭')
  checkCurrent(snapshot, signal)
  const { config } = snapshot
  if (!isSiteScopeAllowed(url, config)) throw new TranslationError(SITE_SCOPE_BLOCKED_ERROR)
  if (isExcludedSite(url, config.excludedHosts)) throw new TranslationError('该站点已排除模型处理')
  if (pageModelPolicy(url) === 'selection-only') throw new TranslationError('该页面仅支持通过右键菜单主动翻译所选文字')
  if (config.baseUrl === '' || config.model === '') throw new TranslationError('请先配置接口地址与模型')
  if (!(await endpointAllowed(config.baseUrl))) throw new TranslationError('未授权访问该接口地址')
  checkCurrent(snapshot, signal)
}

async function startPageTranslation(tab: PageTarget): Promise<TranslationReply<'wt:translate-page'>> {
  if (tab.incognito) return { ok: false, error: '无痕窗口不启用模型功能' }
  const requestedDocUrl = typeof tab.url === 'string' ? documentFormOfBrowserUrl(tab.url) : ''
  if (typeof tab.id !== 'number' || requestedDocUrl === '' || normalizeOrigin(requestedDocUrl) === '') {
    return { ok: false, error: '当前页面不支持' }
  }
  const tabId = tab.id
  const signal = new AbortController().signal
  const policyGeneration = readingGeneration
  const checkReadingPolicy = (): void => {
    if (policyGeneration !== readingGeneration) throw new TranslationError(TRANSLATION_CONFIG_CHANGED_ERROR)
  }
  let grant: ManualPageGrant | undefined
  let snapshot: ModelSnapshot | undefined
  try {
    const top = await readTopDocument(tabId)
    if (top === undefined) throw new TranslationError('当前页面不支持翻译，或浏览器未授予访问权限')
    if (
      !sameManualPage(top.url, requestedDocUrl) ||
      (tab.documentId !== undefined && tab.documentId !== top.documentId)
    ) {
      throw new TranslationError(PAGE_CHANGED_ERROR)
    }
    const url = top.url
    const config = await getTranslationConfig()
    if (config.baseUrl === '' || config.model === '') throw new TranslationError('请先配置接口地址与模型')
    snapshot = await modelSnapshot()
    await assertPageStart(snapshot, signal, url)
    checkReadingPolicy()
    grant = { id: crypto.randomUUID(), tabId, documentId: top.documentId, url: top.url }
    await putManualPageGrant(grant)
    const activeGrant = grant
    const activeSnapshot = snapshot
    const recheck = async (): Promise<string | undefined> => {
      checkReadingPolicy()
      await assertPageStart(activeSnapshot, signal, url)
      const current = await pageGrantCurrent(activeGrant)
      checkReadingPolicy()
      return current ? undefined : PAGE_CHANGED_ERROR
    }
    const firstFailure = await recheck()
    if (firstFailure !== undefined) throw new TranslationError(firstFailure)
    await browser.scripting.executeScript({
      target: { tabId, documentIds: [top.documentId] },
      files: SITE_SCRIPT_FILES,
      injectImmediately: true,
    })
    checkCurrent(snapshot, signal)
    checkReadingPolicy()
    const refresh: ContentTranslationMessage = { type: 'wt:refresh' }
    const refreshed = await sendToTabMessage(tabId, refresh, top.documentId)
    if (!isContentTranslationReply(refreshed, refresh) || !refreshed.ok) {
      throw new TranslationError(PAGE_START_ERROR)
    }
    const lastFailure = await recheck()
    if (lastFailure !== undefined) throw new TranslationError(lastFailure)
    const resumed = await forwardPageAction(tabId, top.documentId, url, 'resume', recheck)
    if (!resumed.ok) throw new TranslationError(resumed.error)
    const finalFailure = await recheck()
    if (finalFailure !== undefined) throw new TranslationError(finalFailure)
    rememberLiveManualDoc(tabId, top.documentId)
    return { ok: true }
  } catch (error) {
    if (grant !== undefined) {
      await revokeManualPageGrant(grant.tabId, grant.id).catch(reportError)
      // 同一文档重读授权；旧操作不能撤销后来的nonce，不能向新文档发恢复消息。
      const refresh: ContentTranslationMessage = { type: 'wt:refresh' }
      void sendToTabMessage(grant.tabId, refresh, grant.documentId).catch(reportError)
    }
    if (error instanceof TranslationError || error instanceof CompletionCancelledError) return failureReply(error)
    return { ok: false, error: snapshot === undefined ? SNAPSHOT_ERROR : PAGE_START_ERROR }
  }
}

interface DispatchPolicy {
  hover?: boolean
  origin?: string
  auto?: boolean
  feature?: 'input'
  manualInput?: boolean
  assist?: AssistInput
  sensitive?: boolean
  manualGrant?: ManualGrant
  pageSender?: MessageSender
}

async function assertDispatchAllowed(
  snapshot: ModelSnapshot,
  signal: AbortSignal,
  policy: DispatchPolicy = {},
): Promise<void> {
  checkCurrent(snapshot, signal)
  const settings = await getSettings()
  checkCurrent(snapshot, signal)
  if (!settings.enabled) throw new TranslationError('总开关已关闭')
  const { config } = snapshot
  const manualPage =
    policy.auto === true && policy.pageSender !== undefined && (await manualPageAllowed(policy.pageSender))
  checkCurrent(snapshot, signal)
  if (config.baseUrl === '' || config.model === '') throw new TranslationError('请先配置接口地址与模型')
  if (policy.hover && !config.hoverTranslateEnabled) throw new TranslationError('未开启悬停翻译')
  if (policy.feature !== undefined) {
    if (policy.pageSender?.frameId !== 0) {
      if (
        policy.feature !== 'input' ||
        policy.pageSender === undefined ||
        !(await inputFrameAllowed(policy.pageSender, config))
      ) {
        throw new TranslationError('无权访问')
      }
      checkCurrent(snapshot, signal)
    }
    // 输入翻译设为停止输入后自动替换时，用户已明确同意自动处理草稿，不受「自动弹窗」关闭阻断
    if (
      !config.autoInteractionEnabled &&
      !(policy.feature === 'input' && (policy.manualInput === true || config.inputReplaceMode === 'auto'))
    ) {
      throw new TranslationError('自动弹窗已关闭')
    }
    if (policy.feature === 'input' && !config.inputTranslationEnabled) {
      throw new TranslationError('未开启输入翻译')
    }
    if (policy.feature === 'input' && config.inputTriggerMode === 'manual' && !policy.manualInput) {
      throw new TranslationError('请使用输入翻译快捷键')
    }
  }
  if (
    policy.auto === true &&
    !manualPage &&
    (policy.origin === undefined || !config.autoOrigins.includes(policy.origin))
  ) {
    throw new TranslationError('该站点未开启自动翻译')
  }
  if (policy.origin !== undefined && isExcludedSite(policy.origin, config.excludedHosts)) {
    throw new TranslationError('该站点已排除模型处理')
  }
  if (policy.origin !== undefined && !isSiteScopeAllowed(policy.origin, config)) {
    throw new TranslationError(SITE_SCOPE_BLOCKED_ERROR)
  }
  const grant = policy.manualGrant
  let sourceOrigin = ''
  if (grant !== undefined) {
    sourceOrigin = normalizeOrigin(grant.source.url)
    if (sourceOrigin === '') throw new TranslationError('当前页面不支持')
    if (isExcludedSite(grant.source.url, config.excludedHosts)) {
      throw new TranslationError('该站点已排除模型处理')
    }
    if (!isSiteScopeAllowed(grant.source.url, config)) {
      throw new TranslationError(SITE_SCOPE_BLOCKED_ERROR)
    }
    if (grant.source.frameId !== 0 && isSensitivePage(grant.source.url)) {
      throw new TranslationError('该页面仅支持通过右键菜单主动翻译所选文字')
    }
  }
  const manualTopAllowed = grant !== undefined && grant.source.frameId === 0
  if (
    policy.sensitive === true &&
    !manualPage &&
    (policy.auto === true || policy.feature !== undefined || policy.assist !== undefined || !manualTopAllowed)
  ) {
    throw new TranslationError('该页面仅支持通过右键菜单主动翻译所选文字')
  }
  if (
    policy.assist !== undefined &&
    (!config.selectionPopupEnabled ||
      (policy.assist.trigger === 'revisit' && (!config.proactiveAssistEnabled || config.selectionToolbarEnabled)) ||
      (policy.assist.trigger === 'selection' &&
        config.selectionToolbarEnabled &&
        policy.assist.requestedIntent === undefined))
  ) {
    throw new TranslationError('未开启相应阅读辅助')
  }
  if (
    policy.origin !== undefined &&
    !(await originAllowed(policy.origin)) &&
    (policy.feature !== undefined || (grant === undefined && !manualPage))
  ) {
    checkCurrent(snapshot, signal)
    throw new TranslationError('未授权访问该站点')
  }
  checkCurrent(snapshot, signal)
  if (
    grant !== undefined &&
    grant.source.frameId !== 0 &&
    sourceOrigin !== policy.origin &&
    !(await originAllowed(sourceOrigin))
  ) {
    checkCurrent(snapshot, signal)
    throw new TranslationError('未授权访问该站点')
  }
  checkCurrent(snapshot, signal)
  if (!(await endpointAllowed(config.baseUrl))) {
    checkCurrent(snapshot, signal)
    throw new TranslationError('未授权访问该接口地址')
  }
  checkCurrent(snapshot, signal)
}

function invalidateModelWork(hint: 'settings' | 'permissions' = 'settings'): void {
  for (const controller of requests.values()) controller.cancellationHint ??= hint
  clearTranslationCache()
  clearAssistCache()
  cancelModelTasks()
  for (const controller of requests.values()) controller.abort()
  requests.clear()
  interactive.clear()
}

async function translationContext(
  senderUrl: string,
  page: PageContext | undefined,
  pageId: string | undefined,
  smart: boolean,
  senderTabId: number,
  scope: Pick<TranslationConfig, 'excludedHosts' | 'siteScopeMode' | 'siteScopeHosts'>,
  sameSiteRecentOnly: boolean,
): Promise<TranslationContext> {
  const hostname = normalizeOrigin(senderUrl)
  const host = hostname === '' ? '' : new URL(hostname).hostname
  if (page !== undefined && page.site !== host) throw new TranslationError('站点不匹配')
  const sensitive = isSensitivePage(senderUrl)
  const currentPage: PageContext =
    page !== undefined && !sensitive ? page : { title: '', heading: '', site: sensitive ? '' : host }
  const recentPages =
    smart && !sensitive && pageId !== undefined
      ? (await recentPageContexts(pageId, senderTabId)).filter((entry) => {
          // 译文写回页面 DOM 时只带同站线索，避免别站标题随模型输出落进本页被脚本读回。
          if (sameSiteRecentOnly && entry.site !== host) return false
          const siteUrl = `https://${entry.site}/`
          return (
            !isExcludedSite(siteUrl, scope.excludedHosts) &&
            isSiteScopeAllowed(siteUrl, scope) &&
            !isSensitivePage(siteUrl)
          )
        })
      : []
  return { currentPage, recentPages }
}

/** 划词、主动提示、排除列表或网站运行范围每变更一次递增，让已读取旧策略的阅读线索作废。 */
let readingGeneration = 0
let invalidatedFor: string | undefined

/**
 * 按实际变更作废：接口或模型变化时全部作废；否则只中止受影响的请求，保留缓存与其他标签页的工作。
 * 提示词与目标语言是代码常量，不在配置中，无需比较。被中止的自动请求收到 cancelled，由页面静默重发。
 */
function invalidateForConfig(previous: TranslationConfig, next: TranslationConfig): void {
  if (
    previous.videoSubtitleEnabled !== next.videoSubtitleEnabled ||
    previous.asrBaseUrl !== next.asrBaseUrl ||
    previous.asrModel !== next.asrModel ||
    previous.baseUrl !== next.baseUrl ||
    previous.model !== next.model ||
    previous.apiType !== next.apiType ||
    previous.customHeadersRevision !== next.customHeadersRevision ||
    previous.siteScopeMode !== next.siteScopeMode ||
    !sameList(previous.siteScopeHosts, next.siteScopeHosts) ||
    !sameList(previous.excludedHosts, next.excludedHosts)
  )
    videoBackground.invalidate()
  if (translationOutputChanged(previous, next)) {
    invalidateModelState(invalidateModelWork)
    return
  }
  if (readingPolicyChanged(previous, next)) readingGeneration += 1
  for (const [key, request] of requests) {
    if (captionRequests.has(request)) {
      if (videoPageAllowed(previous, request.url) === videoPageAllowed(next, request.url)) continue
    } else if (
      !requestAffected(request, previous, next) &&
      (request.sourceUrl === undefined ||
        !requestAffected({ kind: request.kind, url: request.sourceUrl, recentSites: [] }, previous, next))
    ) {
      continue
    }
    request.cancellationHint ??= 'settings'
    request.abort()
    requests.delete(key)
    interactive.delete(key)
  }
}

/** 写入前先作废：之后取快照的请求要等本次变更结束，读到的一定是新配置。监听器不再重复作废同一次写入。 */
async function writeConfig(previous: TranslationConfig, next: TranslationConfig): Promise<void> {
  invalidatedFor = JSON.stringify(sanitizeTranslationConfig(next))
  invalidateForConfig(previous, next)
  try {
    await translationConfigItem.setValue(next)
  } catch (error) {
    invalidatedFor = undefined
    throw error
  }
}

type ConfigMutationMessage = Extract<
  TranslationMessage,
  { type: 'wt:save-config' | 'wt:set-site-excluded' | 'wt:set-site-scope-host' }
>

async function saveConfig(message: ConfigMutationMessage): Promise<TranslationReply<ConfigMutationMessage['type']>> {
  const patch: TranslationConfigPatch = message.type === 'wt:save-config' ? message.patch : {}
  const apiKey = message.type === 'wt:save-config' ? message.apiKey : undefined
  const asrApiKey = message.type === 'wt:save-config' ? message.asrApiKey : undefined
  const rawCustomHeaders = message.type === 'wt:save-config' ? message.customHeaders : undefined
  const expected = message.type === 'wt:save-config' ? message.expectedConnection : undefined
  const expectedGlossary = message.type === 'wt:save-config' ? message.expectedGlossary : undefined
  if (patch.apiType !== undefined && !isApiType(patch.apiType)) {
    return { ok: false, error: '接口类型无效' }
  }
  if (patch.temperature !== undefined && !isTemperature(patch.temperature)) {
    return { ok: false, error: '温度须为空或 0–2 之间的数值' }
  }
  let normalizedRequestParams: JsonObject | undefined
  if (patch.requestParams !== undefined) {
    try {
      normalizedRequestParams = normalizeRequestParams(patch.requestParams)
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : '附加请求参数无效' }
    }
  }
  let suppliedHeaders: Readonly<Record<string, string>> | undefined
  if (rawCustomHeaders !== undefined) {
    try {
      suppliedHeaders = normalizeCustomHeaders(rawCustomHeaders)
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : '自定义请求头无效' }
    }
  }
  let reply: TranslationReply<ConfigMutationMessage['type']> = { ok: false, error: '保存失败' }
  await serializeMutation(async () => {
    const previous = await getTranslationConfig()
    if (
      expectedGlossary &&
      (previous.promptGlossary.length !== expectedGlossary.length ||
        expectedGlossary.some(
          ({ source, target }, i) =>
            source !== previous.promptGlossary[i]?.source || target !== previous.promptGlossary[i]?.target,
        ))
    ) {
      reply = { ok: false, code: 'glossary-conflict', error: '术语表已在其他窗口更改，请确认最新内容后重试' }
      return
    }
    if (
      expected !== undefined &&
      (expected.baseUrl !== previous.baseUrl ||
        expected.model !== previous.model ||
        (expected.requestOptionsKey !== undefined && expected.requestOptionsKey !== requestOptionsKey(previous)))
    ) {
      reply = { ok: false, error: '接口配置已在其他窗口更改，请重新加载' }
      return
    }
    const next: TranslationConfig = { ...previous }
    const trimmedBase = typeof patch.baseUrl === 'string' ? patch.baseUrl.trim() : undefined
    const trimmedModel = typeof patch.model === 'string' ? patch.model.trim() : undefined
    const nextBase =
      trimmedBase === undefined ? previous.baseUrl : trimmedBase === '' ? '' : normalizeBaseUrl(trimmedBase)
    const nextModel = trimmedModel ?? previous.model
    const asrBaseUrl = patch.asrBaseUrl === undefined ? previous.asrBaseUrl : normalizeBaseUrl(patch.asrBaseUrl)
    const asrBase = asrBaseUrl || nextBase
    if (patch.asrBaseUrl && !asrBaseUrl) {
      reply = { ok: false, error: '语音识别接口地址无效' }
      return
    }
    const settingAsrEndpoint = asrBaseUrl !== '' && asrBaseUrl !== previous.asrBaseUrl
    if ((settingAsrEndpoint || asrApiKey) && (!transcriptionUrl(asrBase) || !(await endpointAllowed(asrBase)))) {
      reply = { ok: false, error: '未授权访问语音识别接口地址' }
      return
    }
    if (asrApiKey) {
      try {
        validateApiKey(asrApiKey)
      } catch (error) {
        reply = { ok: false, error: error instanceof Error ? error.message : '语音识别密钥格式无效' }
        return
      }
    }
    const changingAsrOrigin =
      patch.asrBaseUrl !== undefined &&
      credentialOrigin(asrBase) !== credentialOrigin(previous.asrBaseUrl || previous.baseUrl)
    const storedAsrKey = asrApiKey !== undefined || changingAsrOrigin ? await readStoredAsrApiKey() : undefined
    if (asrApiKey === undefined && storedAsrKey && storedAsrKey.origin !== credentialOrigin(asrBase)) {
      reply = { ok: false, error: '语音识别接口来源已改变，请重新输入或删除旧密钥' }
      return
    }
    const suppliedKey = typeof apiKey === 'string' && apiKey !== '' ? apiKey : undefined
    const hasNonEmptySuppliedHeaders = suppliedHeaders !== undefined && Object.keys(suppliedHeaders).length > 0
    const advancedPatch =
      patch.apiType !== undefined ||
      patch.temperature !== undefined ||
      normalizedRequestParams !== undefined ||
      suppliedHeaders !== undefined
    const connectionPatch =
      trimmedBase !== undefined || trimmedModel !== undefined || suppliedKey !== undefined || advancedPatch
    const wantsEndpoint =
      suppliedKey !== undefined ||
      hasNonEmptySuppliedHeaders ||
      (trimmedBase ?? previous.baseUrl) !== '' ||
      (trimmedModel ?? previous.model) !== ''
    if (connectionPatch) {
      if (wantsEndpoint && (nextBase === '' || nextModel === '')) {
        reply = { ok: false, error: nextBase === '' ? '接口地址无效' : '请先配置模型名称' }
        return
      }
      if (nextBase !== '' && !(await endpointAllowed(nextBase))) {
        reply = { ok: false, error: '未授权访问该接口地址' }
        return
      }
    }
    const stored = await readStoredApiKey().catch(() => {
      throw new Error('无法读取已保存的密钥')
    })
    let storedHeaders: BoundCustomHeaders | undefined
    let storedHeadersFailed = false
    try {
      storedHeaders = await readStoredCustomHeaders()
    } catch {
      storedHeadersFailed = true
    }
    if (asrApiKey !== undefined && suppliedHeaders !== undefined && storedHeadersFailed) {
      reply = { ok: false, error: '无法读取已保存的请求头' }
      return
    }
    const connectionChanged = nextBase !== previous.baseUrl
    const nextOrigin = credentialOrigin(nextBase)
    if (suppliedKey !== undefined) {
      try {
        validateApiKey(suppliedKey)
      } catch (error) {
        reply = { ok: false, error: error instanceof Error ? error.message : 'API Key 格式无效' }
        return
      }
    }
    if (connectionChanged && suppliedKey === undefined && stored !== undefined) {
      const mismatch = typeof stored === 'string' || stored.origin !== nextOrigin
      if (nextOrigin !== '' && mismatch) {
        reply = { ok: false, error: '接口来源已改变，请重新输入或删除旧密钥' }
        return
      }
    }
    let nextRevision = previous.customHeadersRevision
    let nextStoredHeaders: BoundCustomHeaders | undefined
    if (suppliedHeaders === undefined) {
      if (connectionPatch && previous.customHeadersRevision !== '') {
        if (
          storedHeadersFailed ||
          storedHeaders === undefined ||
          storedHeaders.revision !== previous.customHeadersRevision
        ) {
          reply = { ok: false, error: '自定义请求头与当前接口不匹配，请重新填写或清空' }
          return
        }
        if (nextOrigin !== '' && storedHeaders.origin !== nextOrigin) {
          reply = { ok: false, error: '接口来源已改变，请重新填写或清空自定义请求头' }
          return
        }
      }
    } else if (Object.keys(suppliedHeaders).length === 0) {
      nextRevision = ''
      nextStoredHeaders = undefined
    } else {
      if (nextOrigin === '') {
        reply = { ok: false, error: '请先配置接口地址' }
        return
      }
      const sameHeaders =
        !storedHeadersFailed &&
        previous.customHeadersRevision !== '' &&
        storedHeaders !== undefined &&
        storedHeaders.revision === previous.customHeadersRevision &&
        storedHeaders.origin === nextOrigin &&
        JSON.stringify(storedHeaders.headers) === JSON.stringify(suppliedHeaders)
      nextRevision = sameHeaders ? previous.customHeadersRevision : crypto.randomUUID().toLowerCase()
      nextStoredHeaders = {
        headers: suppliedHeaders,
        origin: nextOrigin,
        revision: nextRevision,
      }
    }
    const selectionOn = patch.selectionPopupEnabled ?? previous.selectionPopupEnabled
    const toolbarOn = selectionOn && (patch.selectionToolbarEnabled ?? previous.selectionToolbarEnabled)
    const proactiveOn = selectionOn && !toolbarOn && (patch.proactiveAssistEnabled ?? previous.proactiveAssistEnabled)
    if (
      patch.selectionPopupEnabled === true ||
      patch.hoverTranslateEnabled === true ||
      patch.inputTranslationEnabled === true
    ) {
      const allowed = await Promise.all(['http://*/*', 'https://*/*'].map(patternAllowed))
      if (!allowed.every(Boolean)) {
        reply = { ok: false, error: '未授权访问站点' }
        return
      }
    }
    if (patch.proactiveAssistEnabled === true && (!selectionOn || toolbarOn || nextBase === '' || nextModel === '')) {
      reply = { ok: false, error: '需先开启划词辅助并配置模型' }
      return
    }
    let nextExcluded = previous.excludedHosts
    if (message.type === 'wt:set-site-excluded') {
      const host = normalizeExcludedHost(message.host)
      if (host === '') {
        reply = { ok: false, error: '排除网站地址无效' }
        return
      }
      nextExcluded = message.excluded
        ? previous.excludedHosts.includes(host)
          ? previous.excludedHosts
          : [...previous.excludedHosts, host]
        : previous.excludedHosts.filter((item) => item !== host)
      if (nextExcluded.length > MAX_EXCLUDED_HOSTS) {
        reply = { ok: false, error: EXCLUDED_LIMIT_ERROR }
        return
      }
    } else if (patch.excludedHosts !== undefined) {
      if (patch.excludedHosts.length > MAX_EXCLUDED_HOSTS) {
        reply = { ok: false, error: EXCLUDED_LIMIT_ERROR }
        return
      }
      const normalized: string[] = []
      for (const raw of patch.excludedHosts) {
        const host = normalizeExcludedHost(raw)
        if (host === '') {
          reply = { ok: false, error: '排除网站地址无效' }
          return
        }
        normalized.push(host)
      }
      nextExcluded = sanitizeExcludedHosts(normalized)
    }
    let nextScopeHosts = previous.siteScopeHosts
    if (message.type === 'wt:set-site-scope-host') {
      const host = normalizeExcludedHost(message.host)
      if (host === '') {
        reply = { ok: false, error: SITE_SCOPE_INVALID_ERROR }
        return
      }
      nextScopeHosts = message.listed
        ? previous.siteScopeHosts.includes(host)
          ? previous.siteScopeHosts
          : [...previous.siteScopeHosts, host]
        : previous.siteScopeHosts.filter((item) => item !== host)
      if (nextScopeHosts.length > MAX_SITE_SCOPE_HOSTS) {
        reply = { ok: false, error: SITE_SCOPE_LIMIT_ERROR }
        return
      }
    }
    const nextMode = patch.siteScopeMode ?? previous.siteScopeMode
    const profiles =
      patch.modelProfiles === undefined
        ? previous.modelProfiles
        : sanitizeTranslationConfig({ ...previous, modelProfiles: patch.modelProfiles }).modelProfiles
    if (patch.modelProfiles && profiles.length !== patch.modelProfiles.length) {
      reply = { ok: false, error: '模型档案包含无效地址、模型名称或重复标识' }
      return
    }
    const currentProfile = profiles.find((profile) => profile.id === previous.activeProfileId)
    const matchesCurrent =
      currentProfile?.baseUrl === nextBase &&
      currentProfile.model === nextModel &&
      currentProfile.apiType === (patch.apiType ?? previous.apiType) &&
      currentProfile.temperature === (patch.temperature !== undefined ? patch.temperature : previous.temperature)
    const activeProfileId = patch.activeProfileId ?? (matchesCurrent ? previous.activeProfileId : '')
    const selectionProfileId = patch.selectionProfileId ?? previous.selectionProfileId
    if (
      [activeProfileId, selectionProfileId].some((id) => id !== '' && !profiles.some((profile) => profile.id === id))
    ) {
      reply = { ok: false, error: '所选模型档案不存在，请刷新后重试' }
      return
    }
    const selectionProfile = profiles.find((profile) => profile.id === selectionProfileId)
    const previousSelection = sceneProfile(previous, 'selection')
    const expectedInputProfile = message.type === 'wt:save-config' ? message.expectedInputProfile : undefined
    if (
      expectedInputProfile &&
      (selectionProfile?.id !== expectedInputProfile.id || selectionProfile.baseUrl !== expectedInputProfile.baseUrl)
    ) {
      reply = { ok: false, error: '模型档案已更改，请刷新后重试' }
      return
    }
    const sameInputProfile =
      selectionProfile !== undefined &&
      selectionProfile.id === previousSelection?.id &&
      selectionProfile.baseUrl === previousSelection.baseUrl
    if (
      patch.inputUsesSelectionProfile === true &&
      (!selectionProfile || !(await endpointAllowed(selectionProfile.baseUrl)))
    ) {
      reply = { ok: false, error: '未授权访问该接口地址' }
      return
    }
    Object.assign(next, {
      baseUrl: nextBase,
      model: nextModel,
      videoSubtitleEnabled: patch.videoSubtitleEnabled ?? previous.videoSubtitleEnabled,
      asrBaseUrl,
      asrModel: patch.asrModel ?? previous.asrModel,
      apiType: patch.apiType ?? previous.apiType,
      temperature: patch.temperature === undefined ? previous.temperature : patch.temperature,
      requestParams: normalizedRequestParams ?? previous.requestParams,
      customHeadersRevision: nextRevision,
      ...(patch.disabledDictionaries !== undefined ? { disabledDictionaries: [...patch.disabledDictionaries] } : {}),
      ...(patch.targetLanguage !== undefined ? { targetLanguage: patch.targetLanguage } : {}),
      ...(patch.sourceLanguage !== undefined ? { sourceLanguage: patch.sourceLanguage } : {}),
      displayMode: patch.displayMode ?? previous.displayMode,
      bilingualStyle: patch.bilingualStyle ?? previous.bilingualStyle,
      translationStyle: patch.translationStyle ?? previous.translationStyle,
      promptGlossary: patch.promptGlossary ?? previous.promptGlossary,
      modelProfiles: profiles,
      activeProfileId,
      selectionProfileId,
      inputUsesSelectionProfile:
        patch.inputUsesSelectionProfile ?? (sameInputProfile && previous.inputUsesSelectionProfile),
      hoverTranslateEnabled: patch.hoverTranslateEnabled ?? previous.hoverTranslateEnabled,
      selectionPopupEnabled: selectionOn,
      selectionToolbarEnabled: toolbarOn,
      proactiveAssistEnabled: proactiveOn,
      floatingButtonEnabled: patch.floatingButtonEnabled ?? previous.floatingButtonEnabled,
      autoInteractionEnabled: patch.autoInteractionEnabled ?? previous.autoInteractionEnabled,
      inputTranslationEnabled: patch.inputTranslationEnabled ?? previous.inputTranslationEnabled,
      inputTriggerMode: patch.inputTriggerMode ?? previous.inputTriggerMode,
      inputTriggerHotkey: normalizeInputTriggerHotkey(patch.inputTriggerHotkey) ?? previous.inputTriggerHotkey,
      inputTargetLanguage: patch.inputTargetLanguage ?? previous.inputTargetLanguage,
      inputSourceLanguage: patch.inputSourceLanguage ?? previous.inputSourceLanguage,
      inputReplaceMode:
        patch.inputReplaceMode !== undefined && isInputReplaceMode(patch.inputReplaceMode)
          ? patch.inputReplaceMode
          : previous.inputReplaceMode,
      inputAutoReplaceDelayMs:
        patch.inputAutoReplaceDelayMs !== undefined && isInputAutoReplaceDelay(patch.inputAutoReplaceDelayMs)
          ? patch.inputAutoReplaceDelayMs
          : previous.inputAutoReplaceDelayMs,
      pageCharLimit: patch.pageCharLimit ?? previous.pageCharLimit,
      excludedHosts: nextExcluded,
      siteScopeMode: nextMode,
      siteScopeHosts: nextScopeHosts,
    })
    if (suppliedKey !== undefined || asrApiKey !== undefined) videoBackground.invalidate()
    if (suppliedKey !== undefined) invalidateModelState(invalidateModelWork)
    let wroteKey = false
    let wroteAsrKey = false
    let wroteHeaders = false
    try {
      if (suppliedKey !== undefined) {
        await writeApiKey(suppliedKey, nextBase)
        wroteKey = true
      }
      if (suppliedHeaders !== undefined) {
        await writeStoredCustomHeaders(nextStoredHeaders)
        wroteHeaders = true
      }
      if (asrApiKey !== undefined) {
        if (asrApiKey === '') await writeStoredAsrApiKey(undefined)
        else await writeAsrApiKey(asrApiKey, asrBase)
        wroteAsrKey = true
      }
      await writeConfig(previous, next)
    } catch {
      let rollbackFailed = false
      if (wroteAsrKey) {
        try {
          await writeStoredAsrApiKey(storedAsrKey)
        } catch {
          rollbackFailed = true
        }
      }
      if (wroteKey) {
        try {
          await writeStoredApiKey(stored)
        } catch {
          rollbackFailed = true
        }
      }
      if (wroteHeaders && !storedHeadersFailed) {
        try {
          await writeStoredCustomHeaders(storedHeaders)
        } catch {
          rollbackFailed = true
        }
      }
      reply = {
        ok: false,
        error: rollbackFailed ? '保存失败，密钥状态需要重新检查' : '保存失败',
      }
      return
    }
    if (
      connectionChanged ||
      nextModel !== previous.model ||
      next.apiType !== previous.apiType ||
      next.customHeadersRevision !== previous.customHeadersRevision ||
      suppliedKey !== undefined
    )
      clearAutomaticPause()
    let warning: string | undefined
    const excludedChanged = !sameList(nextExcluded, previous.excludedHosts)
    const scopeChanged = nextMode !== previous.siteScopeMode || !sameList(nextScopeHosts, previous.siteScopeHosts)
    if (excludedChanged || scopeChanged) {
      try {
        await clearPageContexts()
      } catch {
        warning = scopeChanged
          ? '网站运行范围已保存，但阅读线索清理失败；范围外的线索仍不会发送，请重试清理'
          : '排除网站已保存，但阅读线索清理失败；这些网站的线索仍不会发送，请重试清理'
      }
    }
    const [state, customHeadersState] = await Promise.all([
      keyStateFor(next.baseUrl),
      customHeadersStateFor(next.baseUrl, next.customHeadersRevision),
    ])
    let syncFailed = false
    await syncSiteScript()
      .then(() => syncSiteTabs(previous, next))
      .catch(() => {
        syncFailed = true
      })
    if (syncFailed) {
      const syncWarning = '已保存，但站点脚本更新失败，请重试保存'
      warning = warning === undefined ? syncWarning : `${warning}；${syncWarning}`
    }
    reply = {
      ok: true,
      config: next,
      hasKey: state.hasKey,
      keyState: state.keyState,
      customHeadersState,
      ...(warning === undefined ? {} : { warning }),
    }
  })
  return reply
}

async function floatingFailure(config: TranslationConfig, sender: MessageSender): Promise<string | undefined> {
  if (!fromOurContent(sender)) return '无权访问'
  if (!config.floatingButtonEnabled) return '未开启悬浮入口'
  if (!(await getSettings()).enabled) return '翻译未开启'
  const url = sender.url!
  if (!isSiteScopeAllowed(url, config)) return SITE_SCOPE_BLOCKED_ERROR
  if (isExcludedSite(url, config.excludedHosts) || isSensitivePage(url)) return '当前页面不支持'
  if (!(await originAllowed(normalizeOrigin(url))) && !(await manualPageAllowed(sender))) return '未授权访问该站点'
  return undefined
}

async function setSiteAuto(
  message: Extract<TranslationMessage, { type: 'wt:set-site-auto' }>,
  contentSender?: MessageSender,
): Promise<TranslationReply<'wt:set-site-auto'>> {
  const origin = normalizeOrigin(message.origin)
  if (origin === '') return { ok: false, error: '站点地址无效' }
  if (message.enabled && !(await originAllowed(origin))) return { ok: false, error: '未授权访问该站点' }
  let reply: TranslationReply<'wt:set-site-auto'> = { ok: false, error: '保存失败' }
  await serializeMutation(async () => {
    const previous = await getTranslationConfig()
    if (contentSender !== undefined) {
      const failure = await floatingFailure(previous, contentSender)
      if (failure !== undefined) {
        reply = { ok: false, error: failure }
        return
      }
    }
    if (message.enabled) {
      if (!isSiteScopeAllowed(origin, previous)) {
        reply = { ok: false, error: SITE_SCOPE_BLOCKED_ERROR }
        return
      }
      if (!(await originAllowed(origin))) {
        reply = { ok: false, error: '未授权访问该站点' }
        return
      }
      if (previous.baseUrl === '' || previous.model === '') {
        reply = { ok: false, error: '请先配置接口地址与模型' }
        return
      }
      if (isExcludedSite(origin, previous.excludedHosts)) {
        reply = { ok: false, error: '该站点已排除模型处理' }
        return
      }
    }
    const autoOrigins = message.enabled
      ? [...previous.autoOrigins.filter((item) => item !== origin), origin]
      : previous.autoOrigins.filter((item) => item !== origin)
    if (autoOrigins.length > 50) {
      reply = { ok: false, error: '站点数量已达上限' }
      return
    }
    const next: TranslationConfig = { ...previous, autoOrigins }
    await writeConfig(previous, next)
    const state = await keyStateFor(next.baseUrl)
    let syncFailed = false
    await syncSiteScript()
      .then(() => syncSiteTabs(previous, next))
      .catch(() => {
        syncFailed = true
      })
    reply = syncFailed
      ? { ok: false, error: '已保存，但站点脚本更新失败' }
      : { ok: true, config: next, hasKey: state.hasKey, keyState: state.keyState }
  })
  return reply
}

async function handleTest(sender: MessageSender): Promise<TranslationReply<'wt:test'>> {
  const scope = assistScope(sender)
  const key = `${scope}:${crypto.randomUUID()}`
  const controller = new TrackedRequest('test', '')
  requests.set(key, controller)
  interactive.add(key)
  try {
    const snapshot = await modelSnapshot().catch(() => undefined)
    if (snapshot === undefined || controller.signal.aborted) {
      return unavailableReply(snapshot)
    }
    const { apiKey } = snapshot
    const texts = await scheduleModelTask(
      'interactive',
      async (signal) => {
        await assertDispatchAllowed(snapshot, signal)
        const result = await translateTexts(modelRequestConfig(snapshot), ['Hello'], apiKey, fetch, signal)
        checkCurrent(snapshot, signal)
        return result
      },
      controller.signal,
    )
    return { ok: true, texts }
  } catch (error) {
    return failureReply(error)
  } finally {
    if (requests.get(key) === controller) {
      requests.delete(key)
      interactive.delete(key)
    }
  }
}

async function handleTextTranslation(
  message: Extract<TranslationMessage, { type: 'wt:translate-text' }>,
  sender: MessageSender,
  stream?: TextStream,
): Promise<TranslationReply<'wt:translate-text'>> {
  const pageSession = pageSessionKey(sender, message.pageSession)
  if (pageSessionEnded(pageSession)) return failureReply(new CompletionCancelledError())
  const scope = assistScope(sender)
  const key = `${scope}:${message.requestId}`
  if (requests.has(key)) return { ok: false, error: '请求 ID 重复' }
  const controller = new TrackedRequest('text', '', pageSession)
  const cancel = (): void => controller.abort()
  if (stream?.signal.aborted) return failureReply(new CompletionCancelledError())
  stream?.signal.addEventListener('abort', cancel)
  requests.set(key, controller)
  interactive.add(key)
  try {
    const snapshot = await modelSnapshot('text').catch(() => undefined)
    if (snapshot === undefined) return unavailableReply(snapshot)
    const texts = await scheduleModelTask(
      'interactive',
      async (signal) => {
        await assertDispatchAllowed(snapshot, signal)
        const model = {
          ...modelRequestConfig(snapshot),
          sourceLanguage: message.sourceLanguage,
          targetLanguage: message.targetLanguage,
        }
        const result = stream
          ? [
              await streamTranslatedText(model, message.text, snapshot.apiKey, signal, (text) => {
                checkCurrent(snapshot, signal)
                stream.onText(text)
              }),
            ]
          : await translateTexts(model, [message.text], snapshot.apiKey, fetch, signal)
        checkCurrent(snapshot, signal)
        await assertDispatchAllowed(snapshot, signal)
        return result
      },
      controller.signal,
    )
    return { ok: true, texts }
  } catch (error) {
    return failureReply(error)
  } finally {
    stream?.signal.removeEventListener('abort', cancel)
    if (requests.get(key) === controller) {
      requests.delete(key)
      interactive.delete(key)
    }
  }
}

function autoTextsValid(texts: readonly string[]): boolean {
  let total = 0
  for (const text of texts) {
    if (text.length > AUTO_MAX_TEXT) return false
    total += text.length
  }
  return texts.length <= AUTO_MAX_ITEMS && total <= AUTO_MAX_TOTAL
}

async function handleTranslate(
  message: Extract<TranslationMessage, { type: 'wt:translate' }>,
  sender: MessageSender,
  routeCheck?: Promise<MessageSender | undefined>,
): Promise<TranslationReply<'wt:translate'>> {
  const pageSession = pageSessionKey(sender, message.pageSession)
  if (pageSessionEnded(pageSession)) return failureReply(new CompletionCancelledError())
  const scope = assistScope(sender)
  const key = `${scope}:${message.requestId ?? crypto.randomUUID()}`
  if (requests.has(key)) return { ok: false, error: '请求 ID 重复' }
  const controller = new TrackedRequest(message.mode, sender.url ?? '', pageSession)
  const captions = message.mode === 'auto' && message.captions === true
  if (captions) captionRequests.add(controller)
  const tabDocUrl = sender.tab?.url === undefined ? '' : documentFormOfBrowserUrl(sender.tab.url)
  if (fromOurInputFrame(sender)) controller.sourceUrl = tabDocUrl
  const failed = (error: unknown): TranslationFailure => {
    const reply = failureReply(error)
    if (message.manualSelectionId === undefined || reply.code !== 'cancelled') return reply
    if (controller.cancellationHint === 'permissions') return { ...reply, error: TRANSLATION_PERMISSION_REMOVED_ERROR }
    if (controller.cancellationHint === 'settings') return { ...reply, error: TRANSLATION_CONFIG_CHANGED_ERROR }
    return reply
  }
  const feature = message.mode === 'input' ? message.mode : undefined
  const manualInput = feature === 'input' && message.manualInput === true
  const isHover = message.mode === 'hover'
  const isInteractive = message.mode === 'selection' || isHover
  if (feature !== undefined) {
    for (const [other, existing] of requests) {
      if (other !== key && other.startsWith(`${scope}:`) && existing.kind === feature) {
        existing.abort()
        requests.delete(other)
      }
    }
  } else if (isInteractive) {
    for (const other of interactive) {
      if (other !== key && other.startsWith(`${scope}:`)) {
        requests.get(other)?.abort()
        requests.delete(other)
        interactive.delete(other)
      }
    }
  }
  requests.set(key, controller)
  if (isInteractive) interactive.add(key)
  const reading0 = readingGeneration
  let grant: ManualGrant | undefined
  try {
    if (routeCheck !== undefined) {
      const verified = await routeCheck
      if (verified === undefined) throw new CompletionCancelledError()
      sender = verified
      controller.url = sender.url ?? ''
    }
    const sourceUrl = fromOurInputFrame(sender) ? (inputFrameUrl(tabDocUrl, sender.url!) ?? '') : (sender.url ?? '')
    await restoreAutomaticPause()
    const settings = await getSettings()
    if (!settings.enabled) return { ok: false, error: '总开关已关闭' }
    const origin = normalizeOrigin(sourceUrl)
    const scene = feature === 'input' ? 'input' : isInteractive ? 'selection' : 'page'
    const snapshot = await modelSnapshot(scene).catch(() => undefined)
    if (controller.signal.aborted) {
      return failed(new CompletionCancelledError())
    }
    if (snapshot === undefined) {
      return unavailableReply(snapshot)
    }
    const config = snapshot.config
    const ticketId = message.manualSelectionId
    if (ticketId !== undefined) {
      grant = await verifyManualTicket(sender, message.texts[0] ?? '', ticketId)
      checkCurrent(snapshot, controller.signal)
      if (grant === undefined) throw new CompletionCancelledError()
      grant.claimedBy = key
      controller.sourceUrl = grant.source.url
    }
    if (message.mode === 'auto' && !autoTextsValid(message.texts)) {
      return { ok: false, error: '内容过长' }
    }
    try {
      if (captions) await assertCaptionDispatch(snapshot, controller.signal, sender)
      else
        await assertDispatchAllowed(snapshot, controller.signal, {
          origin,
          pageSender: sender,
          hover: isHover,
          auto: message.mode === 'auto',
          feature,
          manualInput,
          sensitive: isSensitivePage(sourceUrl),
          manualGrant: grant,
        })
    } catch (error) {
      return failed(error)
    }
    const stillAllowed = async (snap: ModelSnapshot): Promise<boolean> => {
      try {
        if (captions) {
          await assertCaptionDispatch(snap, controller.signal, sender)
          return true
        }
        if (isHover || message.mode === 'auto') {
          const tabId = sender.tab!.id!
          if (isHover && sender.documentId) {
            if (!(await verifiedRouteSender(sender, sourceUrl))) throw new CompletionCancelledError()
          } else if (isHover) {
            const active = await browser.tabs.get(tabId)
            if (typeof active.url !== 'string' || !matchesBrowserUrl(sourceUrl, active.url))
              throw new CompletionCancelledError()
          } else if (tabNavigatedAway(tabId, sourceUrl, sender.tab?.url)) {
            throw new CompletionCancelledError()
          }
        }
        let currentGrant: ManualGrant | undefined
        if (ticketId !== undefined) {
          currentGrant = await verifyManualTicket(sender, message.texts[0] ?? '', ticketId, key)
          checkCurrent(snap, controller.signal)
          if (currentGrant === undefined) throw new CompletionCancelledError()
        }
        await assertDispatchAllowed(snap, controller.signal, {
          origin,
          pageSender: sender,
          hover: isHover,
          auto: message.mode === 'auto',
          feature,
          manualInput,
          sensitive: isSensitivePage(sourceUrl),
          manualGrant: currentGrant,
        })
        return true
      } catch (error) {
        if (error instanceof CompletionCancelledError) throw error
        return false
      }
    }
    const context: TranslationContext | undefined =
      feature !== undefined
        ? undefined
        : grant !== undefined && grant.source.frameId !== 0
          ? {
              currentPage: {
                title: '',
                heading: '',
                site: new URL(grant.source.url).hostname,
              },
              recentPages: [],
            }
          : await translationContext(
              sender.url ?? '',
              message.page,
              message.pageId ?? sender.documentId,
              !captions && !isHover && config.proactiveAssistEnabled,
              sender.tab?.id ?? -1,
              config,
              message.mode === 'auto',
            )
    checkCurrent(snapshot, controller.signal)
    if (context !== undefined && context.recentPages.length > 0 && readingGeneration !== reading0) {
      controller.cancellationHint ??= 'settings'
      throw new CompletionCancelledError()
    }
    controller.recentSites = context === undefined ? [] : context.recentPages.map((entry) => entry.site)
    const resolvedReading =
      feature === undefined && origin !== ''
        ? resolveReadingLanguage(
            snapshot.config.targetLanguage,
            await getLanguagePreferences(),
            new URL(origin).hostname,
          )
        : undefined
    const requestSnapshot: ModelSnapshot =
      feature === undefined
        ? resolvedReading === undefined || resolvedReading === snapshot.config.targetLanguage
          ? snapshot
          : { ...snapshot, config: { ...snapshot.config, targetLanguage: resolvedReading } }
        : {
            ...snapshot,
            config: {
              ...snapshot.config,
              sourceLanguage: snapshot.config.inputSourceLanguage,
              targetLanguage: message.inputTargetLanguage ?? snapshot.config.inputTargetLanguage,
              scene: 'input',
            },
          }
    const queueMode = message.mode === 'auto' ? 'auto' : 'selection'
    const outcome = await requestTranslation(
      requestSnapshot,
      queueMode,
      message.texts,
      stillAllowed,
      context,
      controller.signal,
      // 敏感页面的文字只在右键时发送一次，译文不落盘。
      feature === undefined &&
        !isSensitivePage(sender.url ?? '') &&
        (grant === undefined || !isSensitivePage(grant.source.url)),
    )
    checkCurrent(snapshot, controller.signal)
    if (outcome.ok && captions) await assertCaptionDispatch(snapshot, controller.signal, sender)
    if (outcome.ok && ticketId !== undefined) {
      const finalGrant = await verifyManualTicket(sender, message.texts[0] ?? '', ticketId, key)
      checkCurrent(snapshot, controller.signal)
      if (finalGrant === undefined) throw new CompletionCancelledError()
    }
    if (outcome.ok && fromOurInputFrame(sender)) {
      if (!(await inputFrameAllowed(sender, snapshot.config))) throw new CompletionCancelledError()
      checkCurrent(snapshot, controller.signal)
    }
    if (!outcome.ok) {
      return {
        ok: false,
        error: outcome.error ?? '无法连接翻译服务',
        ...(outcome.code === undefined ? {} : { code: outcome.code }),
        ...(outcome.retryAfterMs === undefined ? {} : { retryAfterMs: outcome.retryAfterMs }),
      }
    }
    return {
      ok: true,
      texts: outcome.texts,
      ...(outcome.cachedChars === undefined ? {} : { cachedChars: outcome.cachedChars }),
    }
  } catch (error) {
    return failed(error)
  } finally {
    if (grant?.claimedBy === key) {
      grant.claimedBy = undefined
      const tabId = sender.tab?.id
      if (typeof tabId === 'number' && manualGrants.get(tabId) === grant && Date.now() >= grant.expires) {
        manualGrants.delete(tabId)
      }
    }
    if (requests.get(key) === controller) {
      requests.delete(key)
      interactive.delete(key)
    }
  }
}

async function handleAssist(
  message: Extract<TranslationMessage, { type: 'wt:assist' }>,
  sender: MessageSender,
  routeCheck?: Promise<MessageSender | undefined>,
): Promise<TranslationReply<'wt:assist'>> {
  const pageSession = pageSessionKey(sender, message.pageSession)
  if (pageSessionEnded(pageSession)) return failureReply(new CompletionCancelledError())
  const scope = assistScope(sender)
  const key = `${scope}:${message.requestId}`
  if (requests.has(key)) return { ok: false, error: '请求 ID 重复' }
  const selection = message.input.trigger === 'selection'
  const controller = new TrackedRequest(selection ? 'selection-assist' : 'assist', sender.url ?? '', pageSession)
  for (const other of interactive) {
    if (other !== key && other.startsWith(`${scope}:`)) {
      requests.get(other)?.abort()
      requests.delete(other)
      interactive.delete(other)
    }
  }
  requests.set(key, controller)
  interactive.add(key)
  try {
    if (routeCheck !== undefined) {
      const verified = await routeCheck
      if (verified === undefined) throw new CompletionCancelledError()
      sender = verified
      controller.url = sender.url ?? ''
    }
    const senderUrl = sender.url ?? ''
    await restoreAutomaticPause()
    const snapshot = await modelSnapshot(selection ? 'selection' : 'page').catch(() => undefined)
    if (snapshot === undefined || controller.signal.aborted) {
      return unavailableReply(snapshot)
    }
    const origin = normalizeOrigin(senderUrl)
    const host = origin === '' ? '' : new URL(origin).hostname
    if (host === '' || message.input.site !== host) return { ok: false, error: '站点不匹配' }
    const input: AssistInput = message.input
    const scheduler0 = modelSchedulerGeneration()
    const loadContext = (): Promise<TranslationContext> =>
      translationContext(
        senderUrl,
        message.page,
        message.pageId ?? sender.documentId,
        snapshot.config.proactiveAssistEnabled,
        sender.tab?.id ?? -1,
        snapshot.config,
        false,
      )
    const validateDispatch = async (signal: AbortSignal): Promise<void> => {
      await assertDispatchAllowed(snapshot, signal, {
        origin,
        assist: message.input,
        sensitive: isSensitivePage(senderUrl),
      })
      if (modelSchedulerGeneration() !== scheduler0) throw new CompletionCancelledError()
    }
    const cachedContext = await loadContext()
    await validateDispatch(controller.signal)
    const requestConfig = modelRequestConfig(snapshot)
    const cached = await getCachedAssistance(requestConfig, input, cachedContext)
    if (cached !== undefined) {
      checkCurrent(snapshot, controller.signal)
      return { ok: true, result: cached }
    }
    const result = await scheduleModelTask(
      message.input.trigger === 'selection' ? 'interactive' : 'automatic',
      async (signal) => {
        const context = await loadContext()
        await validateDispatch(signal)
        return inferAssistance(requestConfig, input, snapshot.apiKey, signal, fetch, context)
      },
      controller.signal,
    )
    checkCurrent(snapshot, controller.signal)
    return { ok: true, result }
  } catch (error) {
    return failureReply(error)
  } finally {
    if (requests.get(key) === controller) {
      requests.delete(key)
      interactive.delete(key)
    }
  }
}

function handleCancelAssist(
  message: Extract<TranslationMessage, { type: 'wt:cancel-assist' }>,
  sender: MessageSender,
): TranslationReply<'wt:cancel-assist'> {
  const key = `${assistScope(sender)}:${message.requestId}`
  const controller = requests.get(key)
  if (controller !== undefined) {
    controller.abort()
    requests.delete(key)
    interactive.delete(key)
  }
  return { ok: true }
}

async function handleListModels(
  message: Extract<TranslationMessage, { type: 'wt:list-models' }>,
  sender: MessageSender,
): Promise<TranslationReply<'wt:list-models'>> {
  const baseUrl = normalizeBaseUrl(message.baseUrl)
  if (baseUrl === '') return { ok: false, error: '接口地址无效' }
  const key = `${assistScope(sender)}:models:${message.requestId}`
  if (requests.has(key)) return { ok: false, error: '请求 ID 重复' }
  const controller = new TrackedRequest('catalog', '')
  requests.set(key, controller)
  try {
    if (!(await endpointAllowed(baseUrl))) return { ok: false, error: '未授权访问该接口地址' }
    const state = await readConsistentModelState(async (config, revision) => ({
      revision,
      apiKey:
        message.apiKey === undefined
          ? await readApiKey(baseUrl)
          : message.apiKey === ''
            ? ''
            : validateApiKey(message.apiKey),
      customHeaders:
        message.customHeaders === undefined
          ? await readCustomHeaders(baseUrl, config.customHeadersRevision)
          : normalizeCustomHeaders(message.customHeaders),
    }))
    const check = (): void => {
      if (controller.signal.aborted || state.revision !== currentRevision()) throw new CompletionCancelledError()
    }
    check()
    const models = await requestModelList(
      { baseUrl, customHeaders: state.customHeaders },
      state.apiKey,
      controller.signal,
    )
    check()
    return { ok: true, models }
  } catch (error) {
    if (controller.signal.aborted) return failureReply(new CompletionCancelledError())
    if (error instanceof TranslationError || error instanceof CompletionCancelledError) return failureReply(error)
    const known = [
      '旧版密钥需要重新输入后使用',
      '接口来源已改变，请重新输入或删除旧密钥',
      '自定义请求头与当前接口不匹配，请重新填写或清空',
      'API Key 须为 1–512 个可打印英文字符，不能包含空格',
    ]
    return {
      ok: false,
      error: error instanceof Error && known.includes(error.message) ? error.message : SNAPSHOT_ERROR,
    }
  } finally {
    if (requests.get(key) === controller) requests.delete(key)
  }
}

function handleCancelModels(
  message: Extract<TranslationMessage, { type: 'wt:cancel-models' }>,
  sender: MessageSender,
): TranslationReply<'wt:cancel-models'> {
  const key = `${assistScope(sender)}:models:${message.requestId}`
  const controller = requests.get(key)
  if (controller !== undefined && controller.kind === 'catalog') {
    controller.abort()
    requests.delete(key)
  }
  return { ok: true }
}

const observedTabUrls = new Map<number, string>()

function tabNavigatedAway(tabId: number, expectedUrl: string, senderTabUrl?: string): boolean {
  if (typeof senderTabUrl === 'string' && !matchesBrowserUrl(expectedUrl, senderTabUrl)) return true
  const observed = observedTabUrls.get(tabId)
  return observed !== undefined && !matchesBrowserUrl(expectedUrl, observed)
}

const pageActionQueues = new Map<number, Promise<unknown>>()

function serializeTabAction<T>(tabId: number, task: () => Promise<T>): Promise<T> {
  const prev = pageActionQueues.get(tabId) ?? Promise.resolve()
  const next = prev.catch(() => undefined).then(task)
  pageActionQueues.set(tabId, next)
  void next.finally(() => {
    if (pageActionQueues.get(tabId) === next) pageActionQueues.delete(tabId)
  })
  return next
}

async function syncManualSessionAfterAction(
  tabId: number,
  action: Extract<TranslationMessage, { type: 'wt:page-action' }>['action'],
  documentId: string | undefined,
  url: string | undefined,
): Promise<void> {
  if (action === 'restore') {
    await pauseManualPageSession(tabId).catch(reportError)
  } else if (action === 'resume') {
    await resumeManualPageSession(tabId, documentId, url).catch(reportError)
  }
}

async function dispatchTabPageAction(
  tabId: number,
  action: Extract<TranslationMessage, { type: 'wt:page-action' }>['action'],
  docUrl: string | undefined,
  documentId: string | undefined,
): Promise<TranslationReply<'wt:page-action'>> {
  const unsupported = { ok: false as const, error: '当前页面不支持' }
  const forward: ContentTranslationMessage = {
    type: 'wt:page-action',
    action,
    ...(docUrl === undefined ? {} : { url: docUrl }),
  }
  const canTryGithub = action !== 'retry-failed' && docUrl !== undefined && parseGitHubUrl(docUrl) !== undefined
  let genericHandled = false
  try {
    const reply = await sendToTabMessage(tabId, forward, documentId)
    if (!isContentTranslationReply(reply, forward)) return unsupported
    if (!reply.ok) return { ok: false, error: reply.error }
    genericHandled = true
  } catch (error) {
    if (!canTryGithub || !isNoReceiverError(error)) return unsupported
  }
  if (!canTryGithub || (action !== 'restore' && action !== 'resume')) {
    if (!genericHandled) return unsupported
    await syncManualSessionAfterAction(tabId, action, documentId, docUrl)
    return { ok: true }
  }
  try {
    const github = await sendToTabMessage(tabId, { type: 'gcn:page-translation', action, url: docUrl }, documentId)
    if ((github === undefined && genericHandled) || isGitHubPageReply(github)) {
      await syncManualSessionAfterAction(tabId, action, documentId, docUrl)
      return { ok: true }
    }
    return unsupported
  } catch (error) {
    if (genericHandled && isNoReceiverError(error)) {
      await syncManualSessionAfterAction(tabId, action, documentId, docUrl)
      return { ok: true }
    }
    return unsupported
  }
}

async function handlePageAction(
  message: Extract<TranslationMessage, { type: 'wt:page-action' }>,
): Promise<TranslationReply<'wt:page-action'>> {
  const tabs = browser.tabs
  if (message.tabId !== undefined && message.url !== undefined) {
    const requestedTabId = message.tabId
    const requestedDocUrl = documentFormOfBrowserUrl(message.url)
    return serializeTabAction(requestedTabId, async () => {
      try {
        const tab = await tabs.get(requestedTabId)
        if (tab.incognito) return { ok: false, error: '无痕窗口不启用模型功能' }
        if (typeof tab.url !== 'string' || !sameManualPage(documentFormOfBrowserUrl(tab.url), requestedDocUrl)) {
          return { ok: false, error: PAGE_CHANGED_ERROR }
        }
        const top = await readTopDocument(requestedTabId)
        if (top === undefined || !sameManualPage(top.url, requestedDocUrl)) {
          return { ok: false, error: PAGE_CHANGED_ERROR }
        }
        return await dispatchTabPageAction(requestedTabId, message.action, requestedDocUrl, top.documentId)
      } catch {
        return { ok: false, error: '当前页面不支持' }
      }
    })
  }
  if (typeof tabs?.query !== 'function' || typeof tabs.sendMessage !== 'function') {
    return { ok: false, error: '当前页面不支持' }
  }
  const [tab] = await tabs.query({ active: true, currentWindow: true }).catch(() => [])
  if (tab?.id === undefined) return { ok: false, error: '当前页面不支持' }
  const targetTabId = tab.id
  const docUrl = typeof tab.url === 'string' ? documentFormOfBrowserUrl(tab.url) : undefined
  return serializeTabAction(targetTabId, () => dispatchTabPageAction(targetTabId, message.action, docUrl, undefined))
}

/** 标签页里没有对应内容脚本（Chromium：Receiving end does not exist），区别于脚本在场但回复失败 */
function isNoReceiverError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return /Receiving end does not exist|Could not establish connection/i.test(message)
}

async function forwardPageAction(
  tabId: number,
  documentId: string | undefined,
  url: string,
  action: 'restore' | 'resume',
  recheck?: () => Promise<string | undefined>,
): Promise<TranslationReply<'wt:current-page-controls'>> {
  const unsupported = { ok: false as const, error: '当前页面不支持' }
  const forward: ContentTranslationMessage = { type: 'wt:page-action', action, url }
  // GitHub 页默认只有词典脚本（未授权全部网站、未开自动翻译时不注册通用脚本）：通用引擎不在场时直接走 GitHub 引擎
  let genericHandled = false
  try {
    const generic = await sendToTabMessage(tabId, forward, documentId)
    if (!isContentTranslationReply(generic, forward) || !generic.ok) return unsupported
    genericHandled = true
  } catch (error) {
    if (!isNoReceiverError(error)) return unsupported
  }
  if (action === 'resume' && recheck !== undefined) {
    const again = await recheck()
    if (again !== undefined) return { ok: false, error: again }
  }
  if (parseGitHubUrl(url) === undefined) {
    if (!genericHandled) return unsupported
    await syncManualSessionAfterAction(tabId, action, documentId, url)
    return { ok: true, legacy: { active: false, paused: false } }
  }
  try {
    const github = await sendToTabMessage(tabId, { type: 'gcn:page-translation', action, url }, documentId)
    if (!isGitHubPageReply(github)) return unsupported
    await syncManualSessionAfterAction(tabId, action, documentId, url)
    return { ok: true, legacy: { active: github.active, paused: github.paused } }
  } catch (error) {
    if (genericHandled && isNoReceiverError(error)) {
      await syncManualSessionAfterAction(tabId, action, documentId, url)
      return { ok: true, legacy: { active: false, paused: false } }
    }
    return unsupported
  }
}

async function handleCurrentPageControls(
  message: Extract<TranslationMessage, { type: 'wt:current-page-controls' }>,
  sender: MessageSender,
): Promise<TranslationReply<'wt:current-page-controls'>> {
  if (!fromOurContent(sender)) return { ok: false, error: '无权访问' }
  const blocked = await floatingFailure(await getTranslationConfig(), sender)
  if (blocked !== undefined) return { ok: false, error: blocked }
  const tabId = sender.tab!.id!
  const documentId = typeof sender.documentId === 'string' ? sender.documentId : undefined
  const url = sender.url!
  const unsupported = { ok: false as const, error: '当前页面不支持' }
  if (message.action === 'status') {
    if (parseGitHubUrl(url) === undefined) return { ok: true, legacy: { active: false, paused: false } }
    try {
      const reply = await sendToTabMessage(
        tabId,
        { type: 'gcn:page-translation', action: message.action, url },
        documentId,
      )
      if (!isGitHubPageReply(reply)) return unsupported
      return { ok: true, legacy: { active: reply.active, paused: reply.paused } }
    } catch {
      return unsupported
    }
  }
  const action = message.action
  return serializeTabAction(tabId, () =>
    forwardPageAction(tabId, documentId, url, action, async () =>
      floatingFailure(await getTranslationConfig(), sender),
    ),
  )
}

function isDiscordReplacementStatus(value: unknown): value is DiscordReplacementStatus {
  return value === 'ok' || value === 'changed' || value === 'unsupported' || value === 'failed'
}

function readReplacementResult(results: unknown, documentId: string): DiscordReplacementStatus {
  if (!Array.isArray(results) || results.length !== 1) return 'failed'
  const item = results[0]
  if (typeof item !== 'object' || item === null) return 'failed'
  const record = item as { frameId?: unknown; documentId?: unknown; result?: unknown }
  if (record.frameId !== 0 || record.documentId !== documentId) return 'failed'
  return isDiscordReplacementStatus(record.result) ? record.result : 'failed'
}

async function handleRichInputReplacement(
  message: Extract<TranslationMessage, { type: 'wt:replace-discord-input' | 'wt:replace-chat-input' }>,
  sender: MessageSender,
): Promise<TranslationReply<'wt:replace-discord-input' | 'wt:replace-chat-input'>> {
  if (sender.tab?.incognito === true) return { ok: false, error: '无痕窗口不启用模型功能' }
  if (!fromOurContent(sender)) return { ok: false, error: '无权访问' }
  const pageUrl = sender.url
  const documentId = sender.documentId
  const tabId = sender.tab?.id
  if (typeof pageUrl !== 'string' || typeof documentId !== 'string' || documentId === '' || typeof tabId !== 'number') {
    return { ok: false, error: '无权访问' }
  }
  const allowed = message.type === 'wt:replace-discord-input' ? isDiscordChatUrl(pageUrl) : isSupportedChatUrl(pageUrl)
  if (!allowed) return { ok: false, error: '无权访问' }
  const snapshot = await modelSnapshot('input').catch(() => undefined)
  if (snapshot === undefined) return unavailableReply(snapshot)
  const signal = new AbortController().signal
  try {
    await assertDispatchAllowed(snapshot, signal, {
      origin: pageUrl,
      sensitive: isSensitivePage(pageUrl),
      feature: 'input',
      manualInput: true,
      pageSender: sender,
    })
    checkCurrent(snapshot, signal)
    if (tabNavigatedAway(tabId, pageUrl, sender.tab?.url)) {
      return { ok: false, error: PAGE_CHANGED_ERROR }
    }
    const func =
      message.type === 'wt:replace-discord-input' ? replaceDiscordDraftInMainWorld : replaceChatDraftInMainWorld
    const results = await browser.scripting.executeScript({
      target: { tabId, documentIds: [documentId] },
      world: 'MAIN',
      func,
      args: [{ elementId: message.elementId, expectedText: message.expectedText, text: message.text }],
    })
    return { ok: true, inputReplacement: readReplacementResult(results, documentId) }
  } catch (error) {
    return failureReply(error)
  }
}

async function handleDocumentInput(
  message: Extract<TranslationMessage, { type: 'wt:document-input' }>,
  sender: MessageSender,
): Promise<TranslationReply<'wt:document-input'>> {
  const documentId = sender.documentId
  const tabId = sender.tab?.id
  const sourceUrl = sender.url
  const topUrl = sender.tab?.url
  if (
    typeof documentId !== 'string' ||
    documentId === '' ||
    typeof tabId !== 'number' ||
    typeof sourceUrl !== 'string' ||
    typeof topUrl !== 'string'
  ) {
    return { ok: false, error: '无权访问' }
  }
  const isFrame = sender.frameId !== 0
  if (isFrame && !fromOurInputFrame(sender)) return { ok: false, error: '无权访问' }
  const effectiveUrl = isFrame ? inputFrameUrl(documentFormOfBrowserUrl(topUrl), sourceUrl) : sourceUrl
  if (effectiveUrl === undefined) return { ok: false, error: '无权访问' }
  const snapshot = await modelSnapshot('input').catch(() => undefined)
  if (snapshot === undefined) return unavailableReply(snapshot)
  const controller = new AbortController()
  try {
    await assertDispatchAllowed(snapshot, controller.signal, {
      origin: effectiveUrl,
      sensitive: isSensitivePage(effectiveUrl),
      feature: 'input',
      manualInput: true,
      pageSender: sender,
    })
    checkCurrent(snapshot, controller.signal)
    const liveTab = await browser.tabs?.get?.(tabId).catch(() => undefined)
    const expectedRoute = isFrame ? documentFormOfBrowserUrl(topUrl) : sourceUrl
    if (liveTab !== undefined && (typeof liveTab.url !== 'string' || !matchesBrowserUrl(expectedRoute, liveTab.url))) {
      return { ok: false, error: PAGE_CHANGED_ERROR }
    }
    const request =
      message.action === 'read'
        ? { elementId: message.elementId, action: 'read' as const }
        : {
            elementId: message.elementId,
            action: 'replace' as const,
            expectedText: message.expectedText,
            text: message.text,
          }
    const results: unknown = await browser.scripting.executeScript({
      target: { tabId, documentIds: [documentId] },
      world: 'MAIN',
      func: documentEditorInMainWorld,
      args: [request],
    })
    if (!Array.isArray(results) || results.length !== 1) return { ok: false, error: '编辑器不可用' }
    const item: unknown = results[0]
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      return { ok: false, error: '编辑器不可用' }
    }
    const entry = item as Record<string, unknown>
    if (entry.frameId !== sender.frameId || entry.documentId !== documentId) {
      return { ok: false, error: '编辑器不可用' }
    }
    if (!isDocumentEditorResult(entry.result)) return { ok: false, error: '编辑器不可用' }
    const editor = entry.result
    if (
      message.action === 'read' &&
      editor.status === 'ok' &&
      (editor.text.length > 6000 || editor.text.trim() === '')
    ) {
      return { ok: false, error: '编辑器不可用' }
    }
    if (message.action === 'read') {
      const postSnapshot = await modelSnapshot('input').catch(() => undefined)
      if (postSnapshot === undefined) return unavailableReply(postSnapshot)
      await assertDispatchAllowed(postSnapshot, controller.signal, {
        origin: effectiveUrl,
        sensitive: isSensitivePage(effectiveUrl),
        feature: 'input',
        manualInput: true,
        pageSender: sender,
      })
      checkCurrent(postSnapshot, controller.signal)
    }
    return { ok: true, editor }
  } catch (error) {
    return failureReply(error)
  }
}

async function inputModelAllowed(config: TranslationConfig): Promise<boolean> {
  if (!config.inputTranslationEnabled) return false
  const model = sceneProfile(config, 'input') ?? config
  return model.baseUrl !== '' && model.model !== '' && endpointAllowed(model.baseUrl)
}

function verifiedRouteSender(sender: MessageSender, tabUrl: string): Promise<MessageSender | undefined> | undefined {
  const documentId = sender.documentId
  const tabDocUrl = documentFormOfBrowserUrl(tabUrl)
  if (!documentId || normalizeOrigin(tabDocUrl) !== normalizeOrigin(sender.url!)) return undefined
  return readTopDocument(sender.tab!.id!).then((top) =>
    top !== undefined && top.documentId === documentId && matchesBrowserUrl(top.url, tabUrl)
      ? { ...sender, url: top.url }
      : undefined,
  )
}

export async function resolveContentSender(sender: MessageSender): Promise<MessageSender | undefined> {
  const tabUrl = sender.tab?.url
  if (fromOurContent(sender) && typeof tabUrl === 'string' && tabUrl !== sender.url) {
    const check = verifiedRouteSender(sender, tabUrl)
    return check === undefined ? undefined : check
  }
  return sender
}

async function readVideoTrack(sender: MessageSender): Promise<TranslationReply<'wt:video-track'>> {
  const documentId = sender.documentId
  const tabId = sender.tab?.id
  const href = sender.url
  if (!fromOurContent(sender) || !documentId || tabId === undefined || !href) return { ok: false, error: '无权访问' }
  const page = new URL(href)
  const supported = /^(?:www\.|m\.)?youtube\.com$/.test(page.hostname)
    ? /^\/(?:watch$|shorts\/|live\/)/.test(page.pathname)
    : /^(?:www\.|m\.)?bilibili\.com$/.test(page.hostname) && /^\/(?:video\/|bangumi\/play\/)/.test(page.pathname)
  if (!supported || page.protocol !== 'https:' || page.port || isSensitivePage(href)) return { ok: true, track: null }
  const allowed = () => readConsistentModelState((config) => captionSourceAllowed(config, sender))
  if (!(await allowed())) return { ok: true, track: null }
  try {
    const [entry] = await browser.scripting.executeScript({
      target: { tabId, documentIds: [documentId] },
      world: 'MAIN',
      func: readPlayerTrackFromPage,
      args: [href],
    })
    const track =
      entry?.documentId === documentId && typeof entry.result === 'string' && entry.result.length <= 8192
        ? entry.result
        : null
    return { ok: true, track: track !== null && (await allowed()) ? track : null }
  } catch {
    return { ok: true, track: null }
  }
}

async function dispatch(message: TranslationMessage, sender: MessageSender): Promise<TranslationReply> {
  if (sender.tab?.incognito === true) return { ok: false, error: '无痕窗口不启用模型功能' }
  // SPA 导航后，Chrome 可能保留内容脚本注入时的 sender.url；而文本片段链接会让 tab.url 带 #:~: 指令、location.href 隐去指令。
  // 只为仍在当前顶层文档的发送者采用实时核验过的 top.url，子框架保持自己的地址。
  const tabUrl = sender.tab?.url
  let routeCheck: Promise<MessageSender | undefined> | undefined
  if (
    message.type !== 'wt:cancel-assist' &&
    fromOurContent(sender) &&
    typeof tabUrl === 'string' &&
    tabUrl !== sender.url
  ) {
    routeCheck = verifiedRouteSender(sender, tabUrl)
    if (routeCheck === undefined) return { ok: false, error: PAGE_CHANGED_ERROR }
    // 可取消的请求先登记 requestId，再等待核验，确保取消和后一次点击能及时中止它。
    if (message.type !== 'wt:translate' && message.type !== 'wt:assist') {
      const verified = await routeCheck
      if (verified === undefined) return { ok: false, error: PAGE_CHANGED_ERROR }
      sender = verified
    }
  }
  switch (message.type) {
    case 'wt:video-audio':
      return videoBackground.dispatch(message, sender)
    case 'wt:media-scene':
    case 'wt:media-action':
      return videoBackground.media(message, sender)
    case 'wt:video-page-audio':
      if (!fromOurContent(sender) || !sender.documentId) return { ok: false, error: '无权访问' }
      return { ok: true, active: await videoBackground.pageAudio(message.action, sender) }
    case 'wt:video-track':
      return readVideoTrack(sender)
    case 'wt:get-config': {
      if (!fromExtensionPage(sender)) return { ok: false, error: '无权访问' }
      return readConsistentModelState(async (config) => {
        const [state, customHeadersState, allowed] = await Promise.all([
          keyStateFor(config.baseUrl),
          customHeadersStateFor(config.baseUrl, config.customHeadersRevision),
          config.baseUrl === '' ? Promise.resolve(true) : endpointAllowed(config.baseUrl),
        ])
        if (state.keyState === 'unavailable') {
          const reply: TranslationReply<'wt:get-config'> = {
            ok: true,
            config,
            keyState: 'unavailable',
            customHeadersState,
            ...(allowed ? {} : { endpointAuthorized: false }),
          }
          return reply
        }
        const reply: TranslationReply<'wt:get-config'> = {
          ok: true,
          config,
          hasKey: state.hasKey,
          keyState: state.keyState,
          customHeadersState,
          ...(allowed ? {} : { endpointAuthorized: false }),
        }
        return reply
      }).catch((): TranslationFailure => ({ ok: false, error: '无法读取接口配置或密钥，请在设置中检查' }))
    }
    case 'wt:page-modes': {
      if (fromOurInputFrame(sender)) {
        const [settings, config] = await Promise.all([getSettings(), getTranslationConfig()])
        const allowed = settings.enabled && (await inputFrameAllowed(sender, config))
        return {
          ok: true,
          modes: {
            enabled: allowed,
            fixed: false,
            auto: false,
            selection: false,
            smart: false,
            floating: false,
            input: allowed && (await inputModelAllowed(config)),
          },
        } satisfies TranslationReply<'wt:page-modes'>
      }
      if (!fromOurContent(sender)) return { ok: false, error: '无权访问' }
      if (typeof sender.tab?.id === 'number' && typeof sender.documentId === 'string') {
        rememberLiveManualDoc(sender.tab.id, sender.documentId)
      }
      const [settings, config, prefs] = await Promise.all([
        getSettings(),
        getTranslationConfig(),
        getLanguagePreferences(),
      ])
      const origin = normalizeOrigin(sender.url ?? '')
      if (origin === '') return { ok: false, error: '站点地址无效' }
      const scopeAllowed = isSiteScopeAllowed(sender.url ?? '', config)
      const manualPage = await manualPageAllowed(sender, { allowBfcacheFallback: true })
      const siteAuthorized = settings.enabled && scopeAllowed && (await originAllowed(origin))
      const allowed = settings.enabled && (siteAuthorized || manualPage) && scopeAllowed
      const hostname = new URL(origin).hostname
      const readingLanguage = resolveReadingLanguage(config.targetLanguage, prefs, hostname)
      const disabled = new Set(config.disabledDictionaries)
      // Imported tables have no language metadata and apply only to Chinese page locales.
      const custom = allowed && isPageLocale(readingLanguage) ? await getCustomDictionaries().catch(() => []) : []
      const matchedBuiltin =
        allowed && hasBundledDictionary(readingLanguage)
          ? dictionariesForHostname(BUILTIN_DICTIONARY_META, hostname).filter((d) => !disabled.has(d.id))
          : []
      const matchedCustom = dictionariesForHostname(
        custom.filter((d) => d.enabled),
        hostname,
      )
      const hasDictionary = matchedBuiltin.length > 0 || matchedCustom.length > 0
      // 未授权/未启用或无任何词典命中时不加载（不再 await merge）：本地替换只在需要时进行。
      const merged =
        allowed && hasDictionary
          ? await mergeFixedEntries(
              matchedBuiltin.map((d) => d.id),
              matchedCustom,
              readingLanguage,
              undefined,
              new URL(sender.url!),
            )
          : {}
      const fixed = allowed && hasDictionary && Object.keys(merged).length > 0
      const pageAllowed = allowed && !isExcludedSite(sender.url ?? '', config.excludedHosts)
      const interactiveAllowed = pageAllowed && !isSensitivePage(sender.url ?? '')
      const modelReady = config.baseUrl !== '' && config.model !== ''
      const modelAllowed = interactiveAllowed && modelReady
      const auto =
        modelReady && ((interactiveAllowed && config.autoOrigins.includes(origin)) || (pageAllowed && manualPage))
      const selection =
        interactiveAllowed && config.selectionPopupEnabled && (modelAllowed || config.selectionToolbarEnabled)
      return {
        ok: true,
        modes: {
          enabled: settings.enabled && scopeAllowed,
          fixed,
          auto,
          ...(modelAllowed && config.videoSubtitleEnabled && (await endpointAllowed(config.baseUrl))
            ? { video: true }
            : {}),
          selection,
          smart: selection && !config.selectionToolbarEnabled && config.proactiveAssistEnabled,
          floating: interactiveAllowed && config.floatingButtonEnabled,
          ...(modelAllowed && config.hoverTranslateEnabled ? { hover: true } : {}),
          input: interactiveAllowed && siteAuthorized && (await inputModelAllowed(config)),
          ...(readingLanguage !== config.targetLanguage ? { readingLanguage } : {}),
          ...(fixed ? { fixedEntries: merged } : {}),
        },
      } satisfies TranslationReply<'wt:page-modes'>
    }
    case 'wt:translate-page': {
      if (fromOurContent(sender)) {
        if (
          (message.tabId !== undefined && message.tabId !== sender.tab!.id) ||
          (message.url !== undefined && message.url !== sender.url)
        )
          return { ok: false, error: '无权访问' }
        if (typeof sender.documentId !== 'string') return { ok: false, error: PAGE_CHANGED_ERROR }
        return startPageTranslation({
          id: sender.tab!.id,
          url: sender.url,
          incognito: sender.tab?.incognito,
          documentId: sender.documentId,
        })
      }
      if (!fromExtensionPage(sender)) return { ok: false, error: '无权访问' }
      try {
        const tab =
          message.tabId === undefined
            ? (await browser.tabs.query({ active: true, currentWindow: true }))[0]
            : await browser.tabs.get(message.tabId)
        if (tab === undefined) return { ok: false, error: '当前页面不支持' }
        if (
          message.url !== undefined &&
          (typeof tab.url !== 'string' || documentFormOfBrowserUrl(message.url) !== documentFormOfBrowserUrl(tab.url))
        ) {
          return { ok: false, error: PAGE_CHANGED_ERROR }
        }
        return startPageTranslation(tab)
      } catch {
        return { ok: false, error: '当前页面不支持' }
      }
    }
    case 'wt:save-config':
    case 'wt:set-site-excluded':
    case 'wt:set-site-scope-host':
      if (!fromExtensionPage(sender)) return { ok: false, error: '无权访问' }
      return saveConfig(message)
    case 'wt:set-site-auto':
      if (!fromExtensionPage(sender)) return { ok: false, error: '无权访问' }
      return setSiteAuto(message)
    case 'wt:current-site-auto': {
      if (!fromOurContent(sender)) return { ok: false, error: '无权访问' }
      const result = await setSiteAuto(
        { type: 'wt:set-site-auto', origin: normalizeOrigin(sender.url!), enabled: message.enabled },
        sender,
      )
      return result.ok ? { ok: true } : result
    }
    case 'wt:open-options': {
      if (!fromOurContent(sender)) return { ok: false, error: '无权访问' }
      const failure = await floatingFailure(await getTranslationConfig(), sender)
      if (failure !== undefined) return { ok: false, error: failure }
      if (message.section === 'model') {
        await browser.tabs.create({ url: browser.runtime.getURL('/options.html') + '#wt-title' })
      } else {
        await browser.runtime.openOptionsPage()
      }
      return { ok: true }
    }
    case 'wt:open-text-window': {
      if (!fromOurContent(sender)) return { ok: false, error: '无权访问' }
      const failure = await floatingFailure(await getTranslationConfig(), sender)
      if (failure !== undefined) return { ok: false, error: failure }
      await openTextTranslationWindow()
      return { ok: true }
    }
    case 'wt:current-page-controls':
      return handleCurrentPageControls(message, sender)
    case 'wt:clear-key': {
      if (!fromExtensionPage(sender)) return { ok: false, error: '无权访问' }
      let cleared = false
      videoBackground.invalidate()
      await serializeMutation(async () => {
        const current = await getTranslationConfig()
        await clearApiKey()
        cleared = true
        await syncSiteTabs(current, current).catch(() => undefined)
      }, invalidateModelWork)
      return (
        cleared ? { ok: true, hasKey: false, keyState: 'none' } : { ok: false, error: '删除失败' }
      ) satisfies TranslationReply<'wt:clear-key'>
    }
    case 'wt:clear-cache': {
      if (!fromExtensionPage(sender)) return { ok: false, error: '无权访问' }
      // 与配置写入共用屏障：新请求等清除完成后再查缓存或发送文字。
      let cleared = false
      await serializeMutation(async () => {
        cleared = await clearPersistentTranslations()
      }, invalidateModelWork)
      return (cleared ? { ok: true } : { ok: false, error: '清除失败' }) satisfies TranslationReply<'wt:clear-cache'>
    }
    case 'wt:clear-site-cache': {
      if (!fromExtensionPage(sender)) return { ok: false, error: '无权访问' }
      const host = message.host.toLowerCase()
      let removed: number | undefined
      await serializeMutation(async () => {
        for (const request of requests.values()) {
          if (request.kind !== 'auto' && request.kind !== 'selection' && request.kind !== 'hover') continue
          const origin = normalizeOrigin(request.sourceUrl ?? request.url)
          if (origin && new URL(origin).hostname === host) request.abort()
        }
        clearTranslationCacheForHost(host)
        removed = await clearPersistentTranslationsForHost(host)
      })
      return (
        removed === undefined ? { ok: false, error: '清除失败' } : { ok: true }
      ) satisfies TranslationReply<'wt:clear-site-cache'>
    }
    case 'wt:get-cache-stats': {
      if (!fromExtensionPage(sender)) return { ok: false, error: '无权访问' }
      const cacheStats = await getPersistentCacheStats()
      return { ok: true, cacheStats } satisfies TranslationReply<'wt:get-cache-stats'>
    }
    case 'wt:get-usage-stats': {
      if (!fromExtensionPage(sender)) return { ok: false, error: '无权访问' }
      const usageStats = await getUsageStats()
      return { ok: true, usageStats } satisfies TranslationReply<'wt:get-usage-stats'>
    }
    case 'wt:reset-usage-stats': {
      if (!fromExtensionPage(sender)) return { ok: false, error: '无权访问' }
      const usageStats = await resetUsageStats()
      return { ok: true, usageStats } satisfies TranslationReply<'wt:reset-usage-stats'>
    }
    case 'wt:test':
      if (!fromExtensionPage(sender)) return { ok: false, error: '无权访问' }
      return handleTest(sender)
    case 'wt:list-models':
      if (!fromExtensionPage(sender)) return { ok: false, error: '无权访问' }
      return handleListModels(message, sender)
    case 'wt:cancel-models':
      if (!fromExtensionPage(sender)) return { ok: false, error: '无权访问' }
      return handleCancelModels(message, sender)
    case 'wt:page-action':
      if (!fromExtensionPage(sender)) return { ok: false, error: '无权访问' }
      return handlePageAction(message)
    case 'wt:translate':
      if (!fromOurContent(sender) && !(fromOurInputFrame(sender) && message.mode === 'input')) {
        return { ok: false, error: '无权访问' }
      }
      return handleTranslate(message, sender, routeCheck)
    case 'wt:translate-text':
      if (!fromTextWindow(sender)) return { ok: false, error: '无权访问' }
      return handleTextTranslation(message, sender)
    case 'wt:replace-discord-input':
    case 'wt:replace-chat-input':
      return handleRichInputReplacement(message, sender)
    case 'wt:document-input':
      if (!fromOurContent(sender) && !fromOurInputFrame(sender)) {
        return { ok: false, error: '无权访问' }
      }
      return handleDocumentInput(message, sender)
    case 'wt:assist':
      if (!fromOurContent(sender)) return { ok: false, error: '无权访问' }
      return handleAssist(message, sender, routeCheck)
    case 'wt:cancel-assist':
      if (!fromOurContent(sender) && !fromOurInputFrame(sender) && !fromTextWindow(sender)) {
        return { ok: false, error: '无权访问' }
      }
      return handleCancelAssist(message, sender)
    case 'wt:page-context': {
      if (!fromOurContent(sender)) return { ok: false, error: '无权访问' }
      const contextRevision = currentRevision()
      const reading0 = readingGeneration
      const settings = await getSettings()
      const config = await getTranslationConfig()
      if (
        !settings.enabled ||
        !config.selectionPopupEnabled ||
        !config.proactiveAssistEnabled ||
        config.selectionToolbarEnabled
      ) {
        return { ok: false, error: '未开启主动阅读提示' }
      }
      if (!isSiteScopeAllowed(sender.url ?? '', config)) {
        return { ok: false, error: SITE_SCOPE_BLOCKED_ERROR }
      }
      if (isSensitivePage(sender.url ?? '') || isExcludedSite(sender.url ?? '', config.excludedHosts)) {
        return { ok: false, error: '无权访问' }
      }
      const senderOrigin = normalizeOrigin(sender.url ?? '')
      const host = senderOrigin === '' ? '' : new URL(senderOrigin).hostname
      if (host === '' || message.page.site !== host) return { ok: false, error: '站点不匹配' }
      if (!(await originAllowed(senderOrigin))) {
        return { ok: false, error: '未授权访问该站点' }
      }
      if (contextRevision !== currentRevision() || reading0 !== readingGeneration) {
        return { ok: false, error: '已取消' }
      }
      try {
        await recordPageContext(message.page, message.pageId, sender.tab?.id ?? -1)
      } catch {
        return { ok: false, error: '阅读线索写入失败' }
      }
      return { ok: true } satisfies TranslationReply<'wt:page-context'>
    }
  }
}

async function showSelectionInTab(
  tabId: number,
  message: ContentTranslationMessage,
  documentId?: string,
  beforeSend?: () => Promise<boolean>,
): Promise<void> {
  const scripting = browser.scripting
  if (typeof scripting?.executeScript !== 'function') return
  try {
    await scripting.executeScript({
      target: documentId === undefined ? { tabId } : { tabId, documentIds: [documentId] },
      files: SITE_SCRIPT_FILES,
      injectImmediately: true,
    })
  } catch {
    console.error('[网页汉化助手] 无法在此页面执行')
    return
  }
  if (beforeSend !== undefined && !(await beforeSend())) return
  await sendToTabMessage(tabId, message, documentId).catch(() => {
    console.error('[网页汉化助手] 无法在此页面执行')
  })
}

function installSelectionMenu(): void {
  installMenuClickListener()
  const revision = ++menuRevision
  void getSettings()
    .then((settings) => {
      if (revision !== menuRevision) return
      const language = resolveUiLanguage(settings.uiLanguage, languageEnvironment())
      installSelectionMenuInner(MENU_ID, SELECTION_MENU_TITLES[language], ['selection'], revision)
      installSelectionMenuInner(PAGE_MENU_ID, PAGE_MENU_TITLES[language], ['page', 'link', 'image'], revision)
    })
    .catch(() => {
      if (revision !== menuRevision) return
      const language = resolveUiLanguage('auto', languageEnvironment())
      installSelectionMenuInner(MENU_ID, SELECTION_MENU_TITLES[language], ['selection'], revision)
      installSelectionMenuInner(PAGE_MENU_ID, PAGE_MENU_TITLES[language], ['page', 'link', 'image'], revision)
    })
}

function installSelectionMenuInner(
  id: string,
  title: string,
  contexts: NonNullable<Parameters<typeof browser.contextMenus.create>[0]['contexts']>,
  revision: number,
): void {
  const menus = browser.contextMenus
  if (typeof menus?.create !== 'function' || typeof menus?.update !== 'function') return
  const item = {
    title,
    contexts,
    documentUrlPatterns: ['http://*/*', 'https://*/*'],
  }
  try {
    const updated = menus.update(id, item)
    if (updated !== undefined && typeof (updated as Promise<void>).catch === 'function') {
      void (updated as Promise<void>).catch(() => {
        if (revision !== menuRevision) return
        try {
          menus.create({ id, ...item })
        } catch {
          void 0
        }
      })
    }
  } catch {
    try {
      menus.create({ id, ...item })
    } catch {
      void 0
    }
  }
}

let menuListenerInstalled = false

async function grantAndShowSelection(
  tabId: number,
  top: SelectionDocument,
  source: SelectionDocument,
  raw: string,
): Promise<void> {
  pruneManualGrants()
  if (manualGrants.size >= MANUAL_GRANT_MAX) {
    const oldest = manualGrants.keys().next().value
    if (oldest !== undefined) manualGrants.delete(oldest)
  }
  const grant: ManualGrant = {
    id: crypto.randomUUID(),
    top,
    source,
    text: raw,
    expires: Date.now() + MANUAL_GRANT_MS,
  }
  manualGrants.set(tabId, grant)
  await showSelectionInTab(
    tabId,
    { type: 'wt:show-selection', text: raw, manualSelectionId: grant.id },
    top.documentId,
    async () => {
      if (activeGrantForTicket(tabId, grant.id, raw) === undefined) return false
      const alive = await verifySelectionDocuments(tabId, grant)
      if (!alive) {
        if (manualGrants.get(tabId)?.id === grant.id) manualGrants.delete(tabId)
        return false
      }
      return activeGrantForTicket(tabId, grant.id, raw) !== undefined
    },
  )
}

async function sourceFrameFailure(top: SelectionDocument, source: SelectionDocument): Promise<string | undefined> {
  const topOrigin = normalizeOrigin(top.url)
  const sourceOrigin = normalizeOrigin(source.url)
  if (topOrigin === '' || sourceOrigin === '') return '暂不支持在嵌入框架中划词'
  const [settings, config] = await Promise.all([getSettings(), getTranslationConfig()])
  if (!settings.enabled) return '总开关已关闭'
  if (!isSiteScopeAllowed(top.url, config) || !isSiteScopeAllowed(source.url, config)) {
    return SITE_SCOPE_BLOCKED_ERROR
  }
  if (isExcludedSite(top.url, config.excludedHosts) || isExcludedSite(source.url, config.excludedHosts)) {
    return '该站点已排除模型处理'
  }
  if (source.frameId !== 0) {
    if (isSensitivePage(source.url)) return SENSITIVE_FRAME_ERROR
    if (sourceOrigin !== topOrigin && !(await originAllowed(sourceOrigin))) {
      return '未授权访问该站点'
    }
  }
  return undefined
}

function hasPageModelTranslation(status: {
  readonly auto: boolean
  readonly budgetCapped?: boolean
  readonly progress?: { readonly translated: number }
}): boolean {
  return status.auto || status.budgetCapped === true || (status.progress?.translated ?? 0) > 0
}

async function shortcutBlocked(url: string, tabId?: number): Promise<boolean> {
  const docUrl = documentFormOfBrowserUrl(url)
  if (!/^https?:/.test(docUrl)) return true
  const [settings, config] = await Promise.all([getSettings(), getTranslationConfig()])
  if (!settings.enabled) return true
  if (!isSiteScopeAllowed(docUrl, config)) return true
  if (isExcludedSite(docUrl, config.excludedHosts) || isSensitivePage(docUrl)) return true
  if (!(await originAllowed(normalizeOrigin(docUrl)))) {
    if (tabId === undefined) return true
    const top = await readTopDocument(tabId)
    if (top === undefined || !(matchesBrowserUrl(top.url, url) || sameManualPage(top.url, docUrl))) return true
    const grant = await getManualPageGrant(tabId, top.documentId, top.url)
    if (grant === undefined || !(await pageGrantCurrent(grant))) return true
  }
  return false
}

async function pageMenuAction(tab: PageTarget, top: SelectionDocument): Promise<TranslationReply<'wt:translate-page'>> {
  if (tab.incognito) return { ok: false, error: '无痕窗口不启用模型功能' }
  if (
    typeof tab.id !== 'number' ||
    typeof tab.url !== 'string' ||
    !sameManualPage(top.url, documentFormOfBrowserUrl(tab.url))
  ) {
    return { ok: false, error: PAGE_CHANGED_ERROR }
  }
  const tabId = tab.id
  const url = top.url
  const policy = pageModelPolicy(url)
  const recheck = async (): Promise<string | undefined> => {
    const [settings, config] = await Promise.all([getSettings(), getTranslationConfig()])
    if (!settings.enabled) return '总开关已关闭'
    if (!isSiteScopeAllowed(url, config)) return SITE_SCOPE_BLOCKED_ERROR
    if (isExcludedSite(url, config.excludedHosts)) return '该站点已排除模型处理'
    if (policy === 'selection-only') return '该页面仅支持通过右键菜单主动翻译所选文字'
    const current = await readTopDocument(tabId)
    return current?.documentId === top.documentId &&
      sameManualPage(current.url, url) &&
      pageModelPolicy(current.url) !== 'selection-only'
      ? undefined
      : PAGE_CHANGED_ERROR
  }
  const initialFailure = await recheck()
  if (initialFailure !== undefined) return { ok: false, error: initialFailure }
  const emptyStatus = { fixed: false, auto: false, paused: false, budgetCapped: false, progress: undefined }
  const emptyLegacy = { active: false, paused: false }
  const statusMessage: ContentTranslationMessage = { type: 'wt:status' }
  const [status, legacy] = await Promise.all([
    sendToTabMessage(tabId, statusMessage, top.documentId)
      .then((reply) => {
        if (reply === undefined) return emptyStatus
        if (!isContentTranslationReply(reply, statusMessage) || !reply.ok || reply.status === undefined) {
          throw new TranslationError(PAGE_START_ERROR)
        }
        return reply.status
      })
      .catch((error: unknown) => {
        if (isNoReceiverError(error)) return emptyStatus
        throw error
      }),
    parseGitHubUrl(url) === undefined
      ? Promise.resolve(emptyLegacy)
      : sendToTabMessage(tabId, { type: 'gcn:page-translation', action: 'status', url }, top.documentId)
          .then((reply) => {
            if (reply === undefined) return emptyLegacy
            if (!isGitHubPageReply(reply)) throw new TranslationError(PAGE_START_ERROR)
            return { active: reply.active, paused: reply.paused }
          })
          .catch((error: unknown) => {
            if (isNoReceiverError(error)) return emptyLegacy
            throw error
          }),
  ])
  const currentFailure = await recheck()
  if (currentFailure !== undefined) return { ok: false, error: currentFailure }
  const config = await getTranslationConfig()
  const modelAvailable = config.model !== '' && (await endpointAllowed(config.baseUrl))
  // 词库只覆盖部分文本；模型可用时第一次点菜单要翻译其余内容。
  const dictionaryOnly = !modelAvailable && policy === 'normal'
  // 字数用完会停止调度。即使尚未产出译文，右键也不能自行追加额度。
  const modelPage = hasPageModelTranslation(status)
  const translated =
    (modelPage && !status.paused) ||
    (dictionaryOnly && ((status.fixed && !status.paused) || (legacy.active && !legacy.paused)))
  const action = translated ? 'restore' : status.paused || legacy.paused ? 'resume' : undefined
  if (action === 'restore' || (action === 'resume' && policy === 'manual-settings')) {
    return forwardPageAction(tabId, top.documentId, url, action, recheck)
  }
  const origin = normalizeOrigin(url)
  if (
    action === undefined ||
    (modelAvailable && (!config.autoOrigins.includes(origin) || !(await originAllowed(origin))))
  ) {
    return startPageTranslation({ ...tab, url: top.url, documentId: top.documentId })
  }
  return forwardPageAction(tabId, top.documentId, url, 'resume', recheck)
}

async function pageMenuFeedback(tab: PageTarget, top: SelectionDocument | undefined, error: string): Promise<void> {
  if (error === '请先配置接口地址与模型') {
    await browser.tabs.create({ url: browser.runtime.getURL('/options.html') + '#wt-title' })
    return
  }
  if (typeof tab.id !== 'number') return
  const tabId = tab.id
  const notice = error === '总开关已关闭' ? 'disabled' : 'page-unavailable'
  const fallback = async (): Promise<void> => {
    await browser.tabs.create({ url: browser.runtime.getURL('/options.html') + `?notice=${notice}` })
  }
  if (top === undefined) {
    await fallback()
    return
  }
  const current = await readTopDocument(tabId)
  if (current?.documentId !== top.documentId || current.url !== top.url) return
  try {
    await browser.scripting.executeScript({
      target: { tabId, documentIds: [top.documentId] },
      files: SITE_SCRIPT_FILES,
      injectImmediately: true,
    })
    const again = await readTopDocument(tabId)
    if (again?.documentId !== top.documentId || again.url !== top.url) return
    const message: ContentTranslationMessage = { type: 'wt:show-selection', text: '', error }
    const reply = await sendToTabMessage(tabId, message, top.documentId)
    if (!isContentTranslationReply(reply, message) || !reply.ok) await fallback()
  } catch {
    const again = await readTopDocument(tabId)
    if (again?.documentId === top.documentId && again.url === top.url) await fallback()
  }
}

const pageMenuQueues = new Map<number, Promise<void>>()

function enqueuePageMenu(tab: PageTarget & { readonly id: number }, info: MenuClickInfo): Promise<void> {
  const topPromise = readTopDocument(tab.id)
  const work = (pageMenuQueues.get(tab.id) ?? Promise.resolve()).catch(reportError).then(async () => {
    const top = await topPromise
    try {
      const reply: TranslationReply<'wt:translate-page'> =
        info.frameId !== undefined && info.frameId !== 0
          ? { ok: false, error: '嵌入页面暂不支持整页翻译，请在主页面操作' }
          : top === undefined
            ? { ok: false, error: '当前页面不支持翻译，或浏览器未授予访问权限' }
            : info.pageUrl !== undefined && !sameManualPage(documentFormOfBrowserUrl(info.pageUrl), top.url)
              ? { ok: false, error: PAGE_CHANGED_ERROR }
              : await pageMenuAction(tab, top)
      if (!reply.ok) await pageMenuFeedback(tab, top, reply.error)
    } catch (error) {
      await pageMenuFeedback(tab, top, error instanceof TranslationError ? error.message : PAGE_START_ERROR)
    }
  })
  pageMenuQueues.set(tab.id, work)
  void work
    .finally(() => {
      if (pageMenuQueues.get(tab.id) === work) pageMenuQueues.delete(tab.id)
    })
    .catch(reportError)
  return work
}

function installMenuClickListener(): void {
  if (menuListenerInstalled) return
  const menus = browser.contextMenus
  if (typeof menus?.onClicked?.addListener !== 'function') return
  try {
    menus.onClicked.addListener((info, tab) => {
      void (async () => {
        try {
          if (info.menuItemId === PAGE_MENU_ID && typeof tab?.id === 'number') {
            await enqueuePageMenu({ id: tab.id, url: tab.url, incognito: tab.incognito }, info)
            return
          }
          if (info.menuItemId !== MENU_ID || typeof tab?.id !== 'number') return
          if (tab.incognito === true) return
          const tabId = tab.id
          const raw = (info.selectionText ?? '').trim()
          if (raw === '') return
          if (raw.length > 6000) {
            await showSelectionInTab(tabId, {
              type: 'wt:show-selection',
              text: '',
              error: '选中文字过长（最多 6000 字）',
            })
            return
          }
          const scripting = browser.scripting
          if (typeof scripting?.executeScript !== 'function') return
          const sourceFrameId = typeof info.frameId === 'number' ? info.frameId : 0
          const frameIds = sourceFrameId === 0 ? [0] : [0, sourceFrameId]
          const rawResults: unknown = await scripting
            .executeScript({
              target: { tabId, frameIds },
              func: readManualSelection,
              args: [false],
            })
            .catch(() => undefined)
          if (rawResults === undefined && sourceFrameId !== 0) {
            const topOnly = await scripting
              .executeScript({
                target: { tabId, frameIds: [0] },
                func: readManualSelection,
                args: [false],
              })
              .catch(() => undefined)
            const topFallback = parseInjectionSnapshots(topOnly).find((item) => item.frameId === 0)
            if (topFallback !== undefined && normalizeOrigin(topFallback.snapshot.url) !== '') {
              const error =
                typeof info.frameUrl === 'string' && normalizeOrigin(documentFormOfBrowserUrl(info.frameUrl)) === ''
                  ? '暂不支持在嵌入框架中划词'
                  : '未授权访问该站点'
              await showSelectionInTab(tabId, { type: 'wt:show-selection', text: '', error }, topFallback.documentId)
            }
            return
          }
          const snapshots = parseInjectionSnapshots(rawResults)
          const topEntry = snapshots.find((item) => item.frameId === 0)
          if (topEntry === undefined || normalizeOrigin(topEntry.snapshot.url) === '') return
          const top: SelectionDocument = {
            frameId: 0,
            documentId: topEntry.documentId,
            url: topEntry.snapshot.url,
          }
          const sourceEntry = snapshots.find((item) => item.frameId === sourceFrameId)
          if (sourceEntry === undefined) {
            if (sourceFrameId !== 0) {
              const error =
                typeof info.frameUrl === 'string' && normalizeOrigin(documentFormOfBrowserUrl(info.frameUrl)) === ''
                  ? '暂不支持在嵌入框架中划词'
                  : '未授权访问该站点'
              await showSelectionInTab(tabId, { type: 'wt:show-selection', text: '', error }, top.documentId)
            }
            return
          }
          const source: SelectionDocument = {
            frameId: sourceEntry.frameId,
            documentId: sourceEntry.documentId,
            url: sourceEntry.snapshot.url,
          }
          if (
            typeof info.frameUrl === 'string' &&
            info.frameUrl !== '' &&
            !matchesBrowserUrl(source.url, info.frameUrl)
          ) {
            return
          }
          if (typeof info.pageUrl === 'string' && info.pageUrl !== '' && !matchesBrowserUrl(top.url, info.pageUrl)) {
            return
          }
          if (sourceFrameId !== 0) {
            const failure = await sourceFrameFailure(top, source)
            if (failure !== undefined) {
              await showSelectionInTab(tabId, { type: 'wt:show-selection', text: '', error: failure }, top.documentId)
              return
            }
          }
          const selectedText = sourceEntry.snapshot.text
          if (selectedText.length > 6000) {
            await showSelectionInTab(
              tabId,
              { type: 'wt:show-selection', text: '', error: '选中文字过长（最多 6000 字）' },
              top.documentId,
            )
            return
          }
          if (selectedText === '' || selectedText.trim().replace(/\s+/gu, ' ') !== raw.replace(/\s+/gu, ' ')) {
            await showSelectionInTab(
              tabId,
              { type: 'wt:show-selection', text: '', error: NO_SELECTION_ERROR },
              top.documentId,
            )
            return
          }
          await grantAndShowSelection(tabId, top, source, selectedText)
        } catch {
          void 0
        }
      })()
    })
    menuListenerInstalled = true
  } catch {
    void 0
  }
}

function installCommandListener(): void {
  if (typeof browser.commands?.onCommand?.addListener !== 'function') return
  try {
    browser.commands.onCommand.addListener((command, passedTab) => {
      void (async () => {
        try {
          if (command !== 'toggle-page-translation' && command !== 'translate-selection') return
          const tab =
            passedTab ??
            (typeof browser.tabs?.query === 'function'
              ? (await browser.tabs.query({ active: true, currentWindow: true }))[0]
              : undefined)
          if (typeof tab?.id !== 'number' || tab.incognito === true || typeof tab.url !== 'string') return
          const tabId = tab.id
          const url = tab.url
          const docUrl = documentFormOfBrowserUrl(url)
          if (await shortcutBlocked(url, tabId)) return
          if (command === 'toggle-page-translation') {
            const isGithub = parseGitHubUrl(docUrl) !== undefined
            const statusMessage: ContentTranslationMessage = { type: 'wt:status' }
            let genericOk = false
            let githubOk = false
            const [status, legacy] = await Promise.all([
              sendToTabMessage(tabId, statusMessage, undefined)
                .then((reply) => {
                  if (isContentTranslationReply(reply, statusMessage) && reply.ok && reply.status !== undefined) {
                    genericOk = true
                    return reply.status
                  }
                  return { fixed: false, auto: false, paused: false }
                })
                .catch(() => ({ fixed: false, auto: false, paused: false })),
              isGithub
                ? sendToTabMessage(tabId, { type: 'gcn:page-translation', action: 'status', url: docUrl }, undefined)
                    .then((reply) => {
                      if (isGitHubPageReply(reply)) {
                        githubOk = true
                        return { active: reply.active, paused: reply.paused }
                      }
                      return { active: false, paused: false }
                    })
                    .catch(() => ({ active: false, paused: false }))
                : Promise.resolve({ active: false, paused: false }),
            ])
            if (!genericOk && !githubOk) return
            const translatedNow =
              ((status.fixed || hasPageModelTranslation(status)) && !status.paused) || (legacy.active && !legacy.paused)
            const action = translatedNow ? 'restore' : status.paused || legacy.paused ? 'resume' : undefined
            if (action === undefined) {
              // 文案是「翻译本页 / 恢复原文」：没有可切换的翻译时要告诉用户，而不是静默
              await showSelectionInTab(tabId, { type: 'wt:show-selection', text: '', error: NOTHING_TO_TOGGLE_ERROR })
              return
            }
            // 两次往返期间总开关、运行范围可能已变化：先于动作链阻断并在动作链里再查一次
            if (await shortcutBlocked(url, tabId)) return
            await serializeTabAction(tabId, () =>
              forwardPageAction(tabId, undefined, docUrl, action, async () =>
                (await shortcutBlocked(url, tabId)) ? SITE_SCOPE_BLOCKED_ERROR : undefined,
              ),
            )
            return
          }
          const scripting = browser.scripting
          if (typeof scripting?.executeScript !== 'function') return
          let rawResults: unknown = await scripting
            .executeScript({ target: { tabId, allFrames: true }, func: readManualSelection })
            .catch(() => undefined)
          if (rawResults === undefined) {
            rawResults = await scripting
              .executeScript({ target: { tabId, frameIds: [0] }, func: readManualSelection })
              .catch(() => undefined)
          }
          const snapshots = parseInjectionSnapshots(rawResults)
          const topEntry = snapshots.find((item) => item.frameId === 0)
          if (topEntry === undefined) return
          const top: SelectionDocument = {
            frameId: 0,
            documentId: topEntry.documentId,
            url: topEntry.snapshot.url,
          }
          if (!matchesBrowserUrl(top.url, url) || (await shortcutBlocked(top.url, tabId))) return
          const focusedEntry = snapshots.find((item) => item.snapshot.focused && !item.snapshot.frameFocused)
          if (focusedEntry === undefined) {
            const error = snapshots.some((item) => item.snapshot.frameFocused) ? '未授权访问该站点' : NO_SELECTION_ERROR
            await showSelectionInTab(tabId, { type: 'wt:show-selection', text: '', error }, top.documentId)
            return
          }
          const source: SelectionDocument = {
            frameId: focusedEntry.frameId,
            documentId: focusedEntry.documentId,
            url: focusedEntry.snapshot.url,
          }
          if (source.frameId !== 0) {
            const failure = await sourceFrameFailure(top, source)
            if (failure !== undefined) {
              await showSelectionInTab(tabId, { type: 'wt:show-selection', text: '', error: failure }, top.documentId)
              return
            }
          }
          const raw = focusedEntry.snapshot.text.trim()
          if (raw === '') {
            await showSelectionInTab(
              tabId,
              { type: 'wt:show-selection', text: '', error: NO_SELECTION_ERROR },
              top.documentId,
            )
            return
          }
          if (raw.length > 6000) {
            await showSelectionInTab(
              tabId,
              { type: 'wt:show-selection', text: '', error: '选中文字过长（最多 6000 字）' },
              top.documentId,
            )
            return
          }
          await grantAndShowSelection(tabId, top, source, raw)
        } catch {
          void 0
        }
      })()
    })
  } catch {
    void 0
  }
}

/**
 * 语言学习的一次模型调用：沿用页面翻译（scene='page'，须本站已开启自动翻译或手动翻译过）
 * 或输入翻译（scene='input'）的全部放行检查，再以给定提示词请求一次补全。
 */
export const learningCompletion = /* @__PURE__ */ Object.assign(
  async function learningCompletion(
    sender: MessageSender,
    scene: 'page' | 'input',
    system: string,
    user: string,
    requestId?: string,
  ): Promise<string> {
    if (sender.tab?.incognito === true || sender.tab?.id === undefined) throw new TranslationError('无权访问')
    const verifiedSender = await resolveContentSender(sender)
    if (verifiedSender === undefined) throw new TranslationError(PAGE_CHANGED_ERROR)
    sender = verifiedSender
    const url = sender.url ?? ''
    const key = `${assistScope(sender)}:${requestId ?? crypto.randomUUID()}`
    if (requests.has(key)) throw new TranslationError('请求 ID 重复')
    const controller = new TrackedRequest(scene === 'input' ? 'input' : 'auto', url)
    requests.set(key, controller)
    try {
      const snapshot = await modelSnapshot(scene)
      const origin = normalizeOrigin(url)
      const policy: DispatchPolicy =
        scene === 'input'
          ? { origin, pageSender: sender, feature: 'input', manualInput: true, sensitive: isSensitivePage(url) }
          : { origin, pageSender: sender, auto: true, sensitive: isSensitivePage(url) }
      await assertDispatchAllowed(snapshot, controller.signal, policy)
      return await scheduleModelTask(
        'automatic',
        async (signal) => {
          await assertDispatchAllowed(snapshot, signal, policy)
          return requestCompletion(modelRequestConfig(snapshot), system, user, snapshot.apiKey, signal)
        },
        controller.signal,
      )
    } finally {
      if (requests.get(key) === controller) requests.delete(key)
    }
  },
  { resolveSender: resolveContentSender },
)

export function saveInitialLanguageDefaults(
  patch: Pick<TranslationConfig, 'targetLanguage' | 'inputTargetLanguage'>,
): Promise<void> {
  return serializeMutation(async () => {
    if ((await browser.storage.local.get('translationConfig')).translationConfig !== undefined) return
    await updateTranslationConfig(patch)
  })
}

function continueManualSessionInTab(tabId: number, candidateUrl: string): Promise<void> {
  const prev = manualContinuationQueues.get(tabId) ?? Promise.resolve()
  const work = prev
    .catch(() => undefined)
    .then(async () => {
      if (!canContinueManualRoute(candidateUrl) || !(await hasActiveManualOriginSession(tabId, candidateUrl))) return
      const [settings, config] = await Promise.all([getSettings(), getTranslationConfig()])
      if (
        !settings.enabled ||
        config.baseUrl === '' ||
        config.model === '' ||
        !isSiteScopeAllowed(candidateUrl, config) ||
        isExcludedSite(candidateUrl, config.excludedHosts)
      ) {
        return
      }
      const origin = normalizeOrigin(candidateUrl)
      if (origin === '' || !(await originAllowed(origin)) || !(await endpointAllowed(config.baseUrl))) return
      const top = await readTopDocument(tabId)
      if (
        top === undefined ||
        normalizeOrigin(top.url) !== origin ||
        !canContinueManualRoute(top.url) ||
        !isSiteScopeAllowed(top.url, config) ||
        isExcludedSite(top.url, config.excludedHosts)
      ) {
        return
      }
      if (
        hasLiveManualDoc(tabId, top.documentId) &&
        (await getManualPageGrant(tabId, top.documentId, top.url)) !== undefined
      ) {
        return
      }
      const grant = await extendManualOriginGrant(tabId, top.documentId, top.url)
      if (grant === undefined) return
      const refresh: ContentTranslationMessage = { type: 'wt:refresh' }
      try {
        const reply = await sendToTabMessage(tabId, refresh, top.documentId)
        if (isContentTranslationReply(reply, refresh) && reply.ok) {
          rememberLiveManualDoc(tabId, top.documentId)
        }
        return
      } catch (error) {
        if (!isNoReceiverError(error)) return
      }
      if (typeof browser.scripting?.executeScript !== 'function') return
      try {
        await browser.scripting.executeScript({
          target: { tabId, documentIds: [top.documentId] },
          files: SITE_SCRIPT_FILES,
          injectImmediately: true,
        })
        rememberLiveManualDoc(tabId, top.documentId)
        await sendToTabMessage(tabId, refresh, top.documentId).catch(() => undefined)
      } catch {
        void 0
      }
    })
  manualContinuationQueues.set(tabId, work)
  void work.finally(() => {
    if (manualContinuationQueues.get(tabId) === work) manualContinuationQueues.delete(tabId)
  })
  return work
}

export function installTranslationBackground(): void {
  observedTabUrls.clear()
  liveManualDocs.clear()
  manualContinuationQueues.clear()
  videoBackground.install()
  browser.runtime.onMessage.addListener((message: unknown, sender: MessageSender, sendResponse) => {
    if (!isTranslationMessage(message)) {
      if (
        typeof message === 'object' &&
        message !== null &&
        (message as { type?: unknown }).type === 'wt:save-config'
      ) {
        if (sender.tab?.incognito === true) {
          sendResponse({ ok: false, error: '无痕窗口不启用模型功能' } satisfies TranslationReply)
          return true
        }
        if (!fromExtensionPage(sender)) {
          sendResponse({ ok: false, error: '无权访问' } satisfies TranslationReply)
          return true
        }
        sendResponse({ ok: false, error: '接口配置无效，请检查高级设置' } satisfies TranslationReply)
        return true
      }
      return undefined
    }
    void dispatch(message, sender).then(
      (reply) => sendResponse(reply),
      () => sendResponse({ ok: false, error: '请求失败' } satisfies TranslationReply),
    )
    return true
  })
  installTextStreamPort(handleTextTranslation)
  installPageSessions()
  setCompletionUsageObserver((usage, chars) => {
    void recordUsageDelta({
      requests: 1,
      inputTokens: usage?.inputTokens ?? 0,
      outputTokens: usage?.outputTokens ?? 0,
      translatedChars: chars,
    }).catch(() => undefined)
  })
  installMenuClickListener()
  installCommandListener()
  browser.runtime.onInstalled.addListener(() => {
    installSelectionMenu()
    void syncAllSiteScripts().catch(reportError)
  })
  try {
    if (typeof browser.tabs?.onRemoved?.addListener === 'function') {
      browser.tabs.onRemoved.addListener((tabId) => {
        observedTabUrls.delete(tabId)
        forgetLiveManualDocs(tabId)
        manualGrants.delete(tabId)
        void revokeManualPageGrant(tabId).catch(reportError)
        abortTabRequests(tabId)
      })
    }
  } catch {
    void 0
  }
  try {
    if (typeof browser.tabs?.onUpdated?.addListener === 'function') {
      browser.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
        // 子框架导航也会触发 loading；只按顶层地址变化清票据，同 URL 重载由 documentId 复查拦截。
        if (typeof changeInfo.url === 'string') {
          observedTabUrls.set(tabId, changeInfo.url)
          void expireNavigatedManualPage(tabId, documentFormOfBrowserUrl(changeInfo.url)).catch(reportError)
          const grant = manualGrants.get(tabId)
          if (grant !== undefined && !matchesBrowserUrl(grant.top.url, changeInfo.url)) manualGrants.delete(tabId)
        }
        if (
          tab?.incognito !== true &&
          (typeof changeInfo.url === 'string' || changeInfo.status === 'loading' || changeInfo.status === 'complete')
        ) {
          const rawUrl = changeInfo.url ?? tab?.url ?? observedTabUrls.get(tabId)
          if (typeof rawUrl === 'string') {
            void continueManualSessionInTab(tabId, documentFormOfBrowserUrl(rawUrl)).catch(reportError)
          }
        }
      })
    }
  } catch {
    void 0
  }
  try {
    if (typeof browser.permissions?.onRemoved?.addListener === 'function') {
      browser.permissions.onRemoved.addListener(() => {
        videoBackground.invalidate()
        invalidateModelState(() => invalidateModelWork('permissions'))
        clearManualGrants()
        void clearManualPages().catch(reportError)
        void clearPageContexts().catch(() => undefined)
      })
    }
  } catch {
    void 0
  }
  let previousMenuLanguage: UiLanguage | undefined
  let currentUiSetting: 'auto' | UiLanguage = 'auto'
  const syncMenuLanguage = (uiLanguage: 'auto' | UiLanguage): void => {
    currentUiSetting = uiLanguage
    const language = resolveUiLanguage(uiLanguage, languageEnvironment())
    if (previousMenuLanguage !== language) {
      previousMenuLanguage = language
      installSelectionMenu()
    }
  }
  watchSettings((settings) => {
    syncMenuLanguage(settings.uiLanguage)
    if (!settings.enabled) {
      videoBackground.invalidate()
      clearManualGrants()
      void clearManualPages().catch(reportError)
      invalidateModelState(invalidateModelWork)
      void clearPageContexts().catch(() => undefined)
    }
  })
  globalThis.addEventListener?.('languagechange', () => {
    if (currentUiSetting === 'auto') syncMenuLanguage('auto')
  })
  watchTranslationConfig((next, previous) => {
    if (!next.proactiveAssistEnabled || !next.selectionPopupEnabled) {
      void clearPageContexts().catch(() => undefined)
    }
    if (invalidatedFor === JSON.stringify(next)) {
      invalidatedFor = undefined
      return
    }
    invalidateForConfig(previous, next)
  })
  installContextExpiry()
  installSiteScriptSync()
}
