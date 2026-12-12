import { storage } from 'wxt/utils/storage'
import { BUILTIN_DICTIONARY_META } from './dictionaries/index'
import { DEFAULT_INPUT_REPLACE_KEY, normalizeHotkey } from './input-hotkey'
import { isSourceLanguage, isTargetLanguage, type SourceLanguage, type TargetLanguage } from './target-language'
import { sanitizeExcludedHosts } from './page-policy'
import {
  isApiType,
  isTemperature,
  normalizeRequestParams,
  type ApiType,
  type JsonObject,
  type RequestOptions,
} from './request-options'
import { siteScopeFields, type SiteScopeMode } from './site-scope'
import { INPUT_AUTO_REPLACE_DELAY_DEFAULT, isInputAutoReplaceDelay, type InputReplaceMode } from './input-replace-mode'
import {
  DEFAULT_BILINGUAL_STYLE,
  DEFAULT_INPUT_TRIGGER_HOTKEY,
  DEFAULT_INPUT_TRIGGER_MODE,
  INPUT_TRIGGER_HOTKEY_PRESETS,
  isInputTriggerMode,
  DEFAULT_DISPLAY_MODE,
  isBilingualStyle,
  DEFAULT_TRANSLATION_STYLE,
  isDisplayMode,
  isTranslationStyle,
  sanitizeModelProfiles,
  sanitizePromptGlossary,
  type ModelProfile,
  type PromptGlossaryEntry,
  type BilingualStyle,
  type InputTriggerMode,
  type TranslationDisplayMode,
  type TranslationStyle,
} from './preferences-extra'

export {
  BILINGUAL_STYLES,
  DEFAULT_BILINGUAL_STYLE,
  DEFAULT_DISPLAY_MODE,
  DEFAULT_INPUT_TRIGGER_HOTKEY,
  DEFAULT_INPUT_TRIGGER_MODE,
  INPUT_TRIGGER_HOTKEY_PRESETS,
  isInputTriggerMode,
  DEFAULT_TRANSLATION_STYLE,
  DISPLAY_MODES,
  isBilingualStyle,
  isDisplayMode,
  isModelProfileList,
  isPromptGlossaryList,
  isTranslationStyle,
  TRANSLATION_STYLES,
  type ModelProfile,
  type PromptGlossaryEntry,
  type TranslationDisplayMode,
  type TranslationStyle,
} from './preferences-extra'

export {
  INPUT_AUTO_REPLACE_DELAY_DEFAULT,
  INPUT_AUTO_REPLACE_DELAY_MAX,
  INPUT_AUTO_REPLACE_DELAY_MIN,
  INPUT_AUTO_REPLACE_DELAY_PRESETS,
  isInputAutoReplaceDelay,
  isInputReplaceMode,
  type InputReplaceMode,
} from './input-replace-mode'

export interface TranslationConfig {
  readonly videoSubtitleEnabled: boolean
  readonly asrBaseUrl: string
  readonly asrModel: string
  readonly baseUrl: string
  readonly model: string
  readonly apiType: ApiType
  readonly temperature: number | null
  readonly requestParams: JsonObject
  readonly customHeadersRevision: string
  readonly autoOrigins: readonly string[]
  readonly disabledDictionaries: readonly string[]
  readonly targetLanguage: TargetLanguage
  readonly inputTargetLanguage: TargetLanguage
  readonly inputSourceLanguage: SourceLanguage
  readonly inputReplaceKey: string
  readonly inputReplaceMode: InputReplaceMode
  readonly inputAutoReplaceDelayMs: number
  readonly sourceLanguage: SourceLanguage
  readonly selectionPopupEnabled: boolean
  readonly selectionToolbarEnabled: boolean
  readonly proactiveAssistEnabled: boolean
  readonly floatingButtonEnabled: boolean
  readonly autoInteractionEnabled: boolean
  readonly inputTranslationEnabled: boolean
  /** 模型翻译单页字符上限；0 为不限 */
  readonly pageCharLimit: number
  readonly excludedHosts: readonly string[]
  readonly siteScopeMode: SiteScopeMode
  readonly siteScopeHosts: readonly string[]
  readonly displayMode: TranslationDisplayMode
  readonly bilingualStyle: BilingualStyle
  readonly translationStyle: TranslationStyle
  readonly promptGlossary: readonly PromptGlossaryEntry[]
  readonly modelProfiles: readonly ModelProfile[]
  readonly activeProfileId: string
  readonly selectionProfileId: string
  readonly inputUsesSelectionProfile: boolean
  readonly hoverTranslateEnabled: boolean
  readonly inputTriggerMode: InputTriggerMode
  readonly inputTriggerHotkey: string
  /** 仅运行时：输入翻译请求标记为 input，提示词按聊天语体书写；不存储 */
  readonly scene?: 'input'
}

export function normalizeInputTriggerHotkey(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const normalized = normalizeHotkey(value)
  return INPUT_TRIGGER_HOTKEY_PRESETS.find((key) => key === normalized)
}

/** 单页字符上限的可选档位（0 为不限）。旧版固定 20000，长文常在中途停住 */
export const PAGE_CHAR_LIMITS = [20_000, 50_000, 100_000, 200_000, 0] as const
export const DEFAULT_PAGE_CHAR_LIMIT = 50_000

export function isPageCharLimit(value: unknown): value is number {
  return typeof value === 'number' && (PAGE_CHAR_LIMITS as readonly number[]).includes(value)
}

export const DEFAULT_TRANSLATION_CONFIG: TranslationConfig = {
  videoSubtitleEnabled: true,
  asrBaseUrl: '',
  asrModel: '',
  baseUrl: '',
  model: '',
  apiType: 'chat-completions',
  temperature: null,
  requestParams: {},
  customHeadersRevision: '',
  autoOrigins: [],
  disabledDictionaries: [],
  targetLanguage: 'zh-CN',
  inputTargetLanguage: 'en',
  inputSourceLanguage: 'auto',
  inputReplaceKey: DEFAULT_INPUT_REPLACE_KEY,
  inputReplaceMode: 'auto',
  inputAutoReplaceDelayMs: INPUT_AUTO_REPLACE_DELAY_DEFAULT,
  sourceLanguage: 'auto',
  selectionPopupEnabled: false,
  selectionToolbarEnabled: false,
  proactiveAssistEnabled: false,
  floatingButtonEnabled: true,
  autoInteractionEnabled: true,
  inputTranslationEnabled: false,
  pageCharLimit: DEFAULT_PAGE_CHAR_LIMIT,
  excludedHosts: [],
  siteScopeMode: 'all',
  siteScopeHosts: [],
  displayMode: DEFAULT_DISPLAY_MODE,
  bilingualStyle: DEFAULT_BILINGUAL_STYLE,
  translationStyle: DEFAULT_TRANSLATION_STYLE,
  promptGlossary: [],
  modelProfiles: [],
  activeProfileId: '',
  selectionProfileId: '',
  inputUsesSelectionProfile: false,
  hoverTranslateEnabled: false,
  inputTriggerMode: DEFAULT_INPUT_TRIGGER_MODE,
  inputTriggerHotkey: DEFAULT_INPUT_TRIGGER_HOTKEY,
}

export type CompletionConfig = Pick<TranslationConfig, 'baseUrl' | 'model'> &
  RequestOptions & {
    readonly customHeaders?: Readonly<Record<string, string>>
  }

export type TranslationModelConfig = CompletionConfig &
  Pick<TranslationConfig, 'targetLanguage'> &
  Partial<Pick<TranslationConfig, 'sourceLanguage' | 'translationStyle' | 'promptGlossary' | 'scene'>>

export const translationConfigItem = /* @__PURE__ */ storage.defineItem<TranslationConfig>('local:translationConfig', {
  fallback: DEFAULT_TRANSLATION_CONFIG,
})

const MAX_URL_LENGTH = 2048
export const MAX_PAGE_URL_LENGTH = 8192
const MAX_MODEL_LENGTH = 200
const MAX_AUTO_ORIGINS = 50
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]'])

export function normalizeOrigin(value: string): string {
  const trimmed = value.trim()
  if (trimmed.length === 0 || trimmed.length > MAX_PAGE_URL_LENGTH) return ''
  const candidate = trimmed.includes('://') ? trimmed : `https://${trimmed}`
  let url: URL
  try {
    url = new URL(candidate)
  } catch {
    return ''
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return ''
  if (url.username !== '' || url.password !== '') return ''
  if (url.origin.length > MAX_URL_LENGTH) return ''
  return url.origin
}

function hasScheme(value: string): boolean {
  return /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(value)
}

function isAllowedBase(url: URL): boolean {
  if (url.protocol === 'https:') return true
  return url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname)
}

export function normalizeBaseUrl(value: string): string {
  const trimmed = value.trim()
  if (trimmed.length === 0 || trimmed.length > MAX_URL_LENGTH || !hasScheme(trimmed)) return ''
  let url: URL
  try {
    url = new URL(trimmed)
  } catch {
    return ''
  }
  if (!isAllowedBase(url)) return ''
  if (url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '') return ''
  const path = url.pathname.replace(/\/+$/, '')
  const normalized = path === '' ? url.origin : url.origin + path
  if (normalized.length > MAX_URL_LENGTH) return ''
  return normalized
}

const ENDPOINT_SUFFIXES = ['/chat/completions', '/responses', '/messages', '/models', '/embeddings'] as const

export interface NormalizedBaseUrlInput {
  readonly url: string
  readonly strippedTail?: string
  readonly quotesStripped?: boolean
}

/**
 * 新手输入纠偏：剥离首尾多余引号与空白，以及带版本路径前缀（如 /v1/...）时误粘的完整端点尾巴。
 * 根路径直连端点（如 https://api.x.com/chat/completions 或 Azure .../models）保持原样，避免 completionUrl 误补 /v1。
 */
export function normalizeBaseUrlInput(raw: string): NormalizedBaseUrlInput {
  const trimmed = raw.trim()
  if (trimmed === '') return { url: '' }
  let unquoted = trimmed
  let hadQuotes = false
  while (
    unquoted.length >= 2 &&
    ((unquoted.startsWith('"') && unquoted.endsWith('"')) ||
      (unquoted.startsWith("'") && unquoted.endsWith("'")) ||
      (unquoted.startsWith('`') && unquoted.endsWith('`')) ||
      (unquoted.startsWith('“') && unquoted.endsWith('”')) ||
      (unquoted.startsWith('‘') && unquoted.endsWith('’')))
  ) {
    unquoted = unquoted.slice(1, -1).trim()
    hadQuotes = true
  }
  const base = normalizeBaseUrl(unquoted)
  if (base === '') return { url: trimmed }
  const parsed = new URL(base)
  const lowerPath = parsed.pathname.toLowerCase()
  for (const suffix of ENDPOINT_SUFFIXES) {
    if (!lowerPath.endsWith(suffix)) continue
    const actualTail = parsed.pathname.slice(parsed.pathname.length - suffix.length)
    const prefixPath = parsed.pathname.slice(0, parsed.pathname.length - suffix.length).replace(/\/+$/, '')
    // 根路径下剥离会导致 completionUrl(origin) 额外插入 /v1；仅在存在非空前缀路径时考虑剥离
    if (prefixPath === '') break
    // /models 与 /embeddings 仅在紧跟版本段（如 /v1、/v4）时剥离，保留 Azure AI /models 等真实服务前缀
    if ((suffix === '/models' || suffix === '/embeddings') && !/\/v\d+(?:beta\d*)?$/i.test(prefixPath)) {
      break
    }
    const candidate = parsed.origin + prefixPath
    if (
      (suffix === '/chat/completions' || suffix === '/responses') &&
      completionUrl(candidate, suffix === '/responses' ? 'responses' : 'chat-completions') !==
        completionUrl(base, suffix === '/responses' ? 'responses' : 'chat-completions')
    ) {
      break
    }
    return {
      url: candidate,
      strippedTail: actualTail,
      ...(hadQuotes ? { quotesStripped: true } : {}),
    }
  }
  return hadQuotes ? { url: base, quotesStripped: true } : { url: base }
}

export function hostPermissionPattern(value: string): string {
  const url = new URL(value)
  return `${url.protocol}//${url.hostname}/*`
}

export function completionUrl(value: string, apiType: ApiType = 'chat-completions'): string {
  const base = normalizeBaseUrl(value)
  if (base === '') return ''
  const suffix = apiType === 'responses' ? '/responses' : '/chat/completions'
  if (base.endsWith('/chat/completions')) return base.slice(0, -'/chat/completions'.length) + suffix
  if (base.endsWith('/responses')) return base.slice(0, -'/responses'.length) + suffix
  return new URL(base).pathname === '/' ? `${base}/v1${suffix}` : `${base}${suffix}`
}

/** Accept a service root, its versioned base, or the configured completion/transcription endpoint. */
export function transcriptionUrl(value: string): string {
  const base = normalizeBaseUrl(value)
  if (!base) return ''
  const suffix = '/audio/transcriptions'
  if (base.endsWith(suffix)) return base
  const root = base.replace(/\/(?:chat\/completions|responses)$/, '')
  return new URL(root).pathname === '/' ? root + '/v1' + suffix : root + suffix
}

export const MAX_DISCOVERED_MODELS = 2000

export function modelsUrl(value: string): string {
  const url = completionUrl(value, 'chat-completions')
  return url === '' ? '' : url.slice(0, -'/chat/completions'.length) + '/models'
}

export function isModelId(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_MODEL_LENGTH || value.trim() !== value)
    return false
  for (const char of value) {
    const code = char.charCodeAt(0)
    if (code < 32 || code === 127) return false
  }
  return true
}

export function isModelList(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length <= MAX_DISCOVERED_MODELS &&
    value.every(isModelId) &&
    new Set(value).size === value.length
  )
}

function clampModel(value: string): string {
  const trimmed = value.trim()
  if (trimmed.length <= MAX_MODEL_LENGTH) return trimmed
  return trimmed.slice(0, MAX_MODEL_LENGTH)
}

function sanitizeOrigins(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const origins: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') continue
    const origin = normalizeOrigin(item)
    if (origin === '' || seen.has(origin)) continue
    seen.add(origin)
    origins.push(origin)
    if (origins.length >= MAX_AUTO_ORIGINS) break
  }
  return origins
}

const BUILTIN_IDS: ReadonlySet<string> = /* @__PURE__ */ new Set(
  /* @__PURE__ */ BUILTIN_DICTIONARY_META.map((d) => d.id),
)

/** 迁移旧 devinEnabled/cursorEnabled 开关；未知 id 过滤、去重。 */
function sanitizeDisabledDictionaries(value: Record<string, unknown>): string[] {
  const disabled = new Set<string>()
  if (Array.isArray(value.disabledDictionaries)) {
    for (const item of value.disabledDictionaries) {
      if (typeof item === 'string' && BUILTIN_IDS.has(item)) disabled.add(item)
    }
  }
  if (value.devinEnabled === false) disabled.add('devin')
  if (value.cursorEnabled === false) disabled.add('cursor')
  return [...disabled]
}

function isConfigRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const UUID_PATTERN = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

function sanitizeRequestParams(value: unknown): JsonObject {
  try {
    return normalizeRequestParams(value)
  } catch {
    return {}
  }
}

function sanitizeCustomHeadersRevision(value: unknown): string {
  return typeof value === 'string' && UUID_PATTERN.test(value) ? value : ''
}

export function sanitizeTranslationConfig(value: unknown): TranslationConfig {
  if (!isConfigRecord(value)) return DEFAULT_TRANSLATION_CONFIG
  const selectionOn = value.selectionPopupEnabled === true
  const toolbarOn = selectionOn && value.selectionToolbarEnabled === true
  const modelProfiles = sanitizeModelProfiles(value.modelProfiles, normalizeBaseUrl, clampModel)
  const savedProfile = (id: unknown): string => modelProfiles.find((profile) => profile.id === id)?.id ?? ''
  const selectionProfileId = savedProfile(value.selectionProfileId)
  return {
    baseUrl: typeof value.baseUrl === 'string' ? normalizeBaseUrl(value.baseUrl) : '',
    model: typeof value.model === 'string' ? clampModel(value.model) : '',
    apiType: isApiType(value.apiType) ? value.apiType : 'chat-completions',
    temperature: isTemperature(value.temperature) ? value.temperature : null,
    requestParams: sanitizeRequestParams(value.requestParams),
    customHeadersRevision: sanitizeCustomHeadersRevision(value.customHeadersRevision),
    autoOrigins: sanitizeOrigins(value.autoOrigins),
    disabledDictionaries: sanitizeDisabledDictionaries(value),
    targetLanguage: isTargetLanguage(value.targetLanguage) ? value.targetLanguage : 'zh-CN',
    inputTargetLanguage: isTargetLanguage(value.inputTargetLanguage) ? value.inputTargetLanguage : 'en',
    inputSourceLanguage: isSourceLanguage(value.inputSourceLanguage) ? value.inputSourceLanguage : 'auto',
    inputReplaceKey:
      typeof value.inputReplaceKey === 'string'
        ? (normalizeHotkey(value.inputReplaceKey) ?? DEFAULT_INPUT_REPLACE_KEY)
        : DEFAULT_INPUT_REPLACE_KEY,
    inputReplaceMode: 'auto',
    inputAutoReplaceDelayMs: isInputAutoReplaceDelay(value.inputAutoReplaceDelayMs)
      ? value.inputAutoReplaceDelayMs
      : INPUT_AUTO_REPLACE_DELAY_DEFAULT,
    sourceLanguage: isSourceLanguage(value.sourceLanguage) ? value.sourceLanguage : 'auto',
    selectionPopupEnabled: selectionOn,
    selectionToolbarEnabled: toolbarOn,
    proactiveAssistEnabled: selectionOn && !toolbarOn && value.proactiveAssistEnabled === true,
    floatingButtonEnabled: value.floatingButtonEnabled !== false,
    autoInteractionEnabled: value.autoInteractionEnabled !== false,
    videoSubtitleEnabled: value.videoSubtitleEnabled !== false,
    asrBaseUrl: typeof value.asrBaseUrl === 'string' ? normalizeBaseUrl(value.asrBaseUrl) : '',
    asrModel: isModelId(value.asrModel) ? value.asrModel : '',
    inputTranslationEnabled: value.inputTranslationEnabled === true && value.inputReplaceMode === 'auto',
    pageCharLimit: isPageCharLimit(value.pageCharLimit) ? value.pageCharLimit : DEFAULT_PAGE_CHAR_LIMIT,
    excludedHosts: sanitizeExcludedHosts(value.excludedHosts),
    ...siteScopeFields(value),
    displayMode: isDisplayMode(value.displayMode) ? value.displayMode : DEFAULT_DISPLAY_MODE,
    bilingualStyle: isBilingualStyle(value.bilingualStyle) ? value.bilingualStyle : DEFAULT_BILINGUAL_STYLE,
    translationStyle: isTranslationStyle(value.translationStyle) ? value.translationStyle : DEFAULT_TRANSLATION_STYLE,
    promptGlossary: sanitizePromptGlossary(value.promptGlossary),
    modelProfiles,
    activeProfileId: savedProfile(value.activeProfileId),
    selectionProfileId,
    inputUsesSelectionProfile: selectionProfileId !== '' && value.inputUsesSelectionProfile === true,
    hoverTranslateEnabled: value.hoverTranslateEnabled === true,
    inputTriggerMode: isInputTriggerMode(value.inputTriggerMode) ? value.inputTriggerMode : DEFAULT_INPUT_TRIGGER_MODE,
    inputTriggerHotkey: normalizeInputTriggerHotkey(value.inputTriggerHotkey) ?? DEFAULT_INPUT_TRIGGER_HOTKEY,
  }
}

export async function getTranslationConfig(): Promise<TranslationConfig> {
  return sanitizeTranslationConfig(await translationConfigItem.getValue())
}

let updateQueue: Promise<void> = Promise.resolve()

export function updateTranslationConfig(patch: Partial<TranslationConfig>): Promise<TranslationConfig> {
  const pending = updateQueue.then(async () => {
    const current = await getTranslationConfig()
    const next = sanitizeTranslationConfig({ ...current, ...patch })
    await translationConfigItem.setValue(next)
    return next
  })
  updateQueue = pending.then(
    () => undefined,
    () => undefined,
  )
  return pending
}

export function watchTranslationConfig(
  callback: (config: TranslationConfig, previous: TranslationConfig) => void,
): () => void {
  return translationConfigItem.watch((value, previous) => {
    callback(sanitizeTranslationConfig(value), sanitizeTranslationConfig(previous))
  })
}
