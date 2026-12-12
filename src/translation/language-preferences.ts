/**
 * 语言选择器的偏好：最近使用（MRU）、钉选、按站点记住的阅读/输入目标语言，以及首次启动的智能默认。
 * 与翻译设置分开存放，选择器、输入浮窗、设置页共用。
 */
import { storage } from 'wxt/utils/storage'
import { isLanguageCode, type LanguageCode } from './language-catalog'

export type LanguageSlot = 'reading' | 'input'

export interface SitePair {
  readonly reading?: LanguageCode
  readonly input?: LanguageCode
  readonly at: number
}

export interface LanguagePreferences {
  readonly recent: readonly LanguageCode[]
  readonly pinned: readonly LanguageCode[]
  readonly sites: Readonly<Record<string, SitePair>>
}

export const RECENT_LIMIT = 6
export const PINNED_LIMIT = 3
export const CHIP_COUNT = 3
export const SITE_LIMIT = 200

export const DEFAULT_LANGUAGE_PREFERENCES: LanguagePreferences = { recent: [], pinned: [], sites: {} }

const languages = (value: unknown, limit: number): LanguageCode[] =>
  Array.isArray(value) ? [...new Set(value.filter(isLanguageCode))].slice(0, limit) : []

const HOST = /^[a-z0-9.-]{1,253}$/

export function sanitizeLanguagePreferences(value: unknown): LanguagePreferences {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return DEFAULT_LANGUAGE_PREFERENCES
  const v = value as Record<string, unknown>
  const sites: Record<string, SitePair> = {}
  if (typeof v.sites === 'object' && v.sites !== null) {
    const entries = Object.entries(v.sites as Record<string, unknown>)
      .filter(([host, pair]) => HOST.test(host) && typeof pair === 'object' && pair !== null)
      .map(([host, pair]) => {
        const p = pair as Record<string, unknown>
        return [
          host,
          {
            ...(isLanguageCode(p.reading) ? { reading: p.reading } : {}),
            ...(isLanguageCode(p.input) ? { input: p.input } : {}),
            at: typeof p.at === 'number' && Number.isFinite(p.at) ? p.at : 0,
          },
        ] as const
      })
      .filter(([, pair]) => pair.reading !== undefined || pair.input !== undefined)
      .sort((a, b) => b[1].at - a[1].at)
      .slice(0, SITE_LIMIT)
    for (const [host, pair] of entries) sites[host] = pair
  }
  return { recent: languages(v.recent, RECENT_LIMIT), pinned: languages(v.pinned, PINNED_LIMIT), sites }
}

export const languagePreferencesItem = /* @__PURE__ */ storage.defineItem<LanguagePreferences>(
  'local:languagePreferences',
  {
    fallback: DEFAULT_LANGUAGE_PREFERENCES,
  },
)

export async function getLanguagePreferences(): Promise<LanguagePreferences> {
  return sanitizeLanguagePreferences(await languagePreferencesItem.getValue())
}

let queue: Promise<unknown> = Promise.resolve()

function withPreferenceLock<T>(task: () => Promise<T>): Promise<T> {
  const proto = (globalThis.location as { protocol?: string } | undefined)?.protocol
  if (proto !== undefined && !proto.endsWith('-extension:')) return task()
  const locks = (
    globalThis.navigator as { locks?: { request?: <R>(name: string, cb: () => Promise<R>) => Promise<R> } } | undefined
  )?.locks
  return typeof locks?.request === 'function' ? locks.request('wt:language-preferences', task) : task()
}

function mutate(change: (prefs: LanguagePreferences) => LanguagePreferences): Promise<LanguagePreferences> {
  const next = queue.then(() =>
    withPreferenceLock(async () => {
      const value = sanitizeLanguagePreferences(change(await getLanguagePreferences()))
      await languagePreferencesItem.setValue(value)
      return value
    }),
  )
  queue = next.catch(() => undefined)
  return next
}

/** 记一次使用：移到最近列表最前 */
export function pushRecent(prefs: LanguagePreferences, code: LanguageCode): LanguagePreferences {
  return { ...prefs, recent: [code, ...prefs.recent.filter((c) => c !== code)].slice(0, RECENT_LIMIT) }
}

export function recordLanguageUse(
  code: LanguageCode,
  site?: { host: string; slot: LanguageSlot },
  now = Date.now(),
): Promise<LanguagePreferences> {
  return mutate((prefs) => {
    const next = pushRecent(prefs, code)
    if (site === undefined || !HOST.test(site.host)) return next
    const prev = prefs.sites[site.host]
    return { ...next, sites: { ...next.sites, [site.host]: { ...prev, [site.slot]: code, at: now } } }
  })
}

export function togglePinned(code: LanguageCode): Promise<LanguagePreferences> {
  return mutate((prefs) => ({
    ...prefs,
    pinned: prefs.pinned.includes(code)
      ? prefs.pinned.filter((c) => c !== code)
      : [...prefs.pinned, code].slice(-PINNED_LIMIT),
  }))
}

export function forgetSite(host: string): Promise<LanguagePreferences> {
  return mutate((prefs) => {
    const sites = { ...prefs.sites }
    delete sites[host]
    return { ...prefs, sites }
  })
}

export function clearAllSites(): Promise<LanguagePreferences> {
  return mutate((prefs) => ({ ...prefs, sites: {} }))
}

export function resolveReadingLanguage(fallback: LanguageCode, prefs: LanguagePreferences, host: string): LanguageCode {
  return (host !== '' ? siteLanguage(prefs, host, 'reading') : undefined) ?? fallback
}

/** 胶囊条：钉选优先，其次最近使用，再用候补补足；当前值不在其中时放在首位 */
export function chipLanguages(
  prefs: LanguagePreferences,
  current: LanguageCode,
  fallback: readonly LanguageCode[],
): LanguageCode[] {
  const order = [...prefs.pinned, ...prefs.recent, ...fallback]
  const chips = [...new Set(order)].slice(0, CHIP_COUNT)
  return chips.includes(current) ? chips : [current, ...chips].slice(0, CHIP_COUNT)
}

export function siteLanguage(prefs: LanguagePreferences, host: string, slot: LanguageSlot): LanguageCode | undefined {
  return prefs.sites[host]?.[slot]
}

/** 浏览器语言 → 阅读译入语（母语）；不在目录内时按 en */
export function nativeLanguageOf(languages: readonly string[]): LanguageCode {
  for (const tag of languages) {
    const lower = tag.toLowerCase()
    if (lower.startsWith('zh')) return /hant|tw|hk|mo/.test(lower) ? 'zh-TW' : 'zh-CN'
    const base = lower.split('-')[0]
    const mapped = base === 'fil' ? 'tl' : base === 'iw' ? 'he' : base === 'in' ? 'id' : base
    if (isLanguageCode(mapped)) return mapped
  }
  return 'en'
}

/** 输入译入语默认：非英语母语者默认写英文；英语母语者按次高的浏览器语言，没有时用西班牙语 */
export function complementaryInputLanguage(native: LanguageCode, languages: readonly string[]): LanguageCode {
  if (native !== 'en') return 'en'
  for (const tag of languages.slice(1)) {
    const code = nativeLanguageOf([tag])
    if (code !== 'en') return code
  }
  return 'es'
}

/** 按地区分组后的候补：与母语同区的语言排前 */
export function suggestedLanguages(native: LanguageCode): LanguageCode[] {
  return [native, 'en', native.startsWith('zh') ? 'ja' : 'zh-CN', 'es', 'ja', 'ko', 'fr', 'de'].filter(
    (code, index, all): code is LanguageCode => all.indexOf(code) === index,
  )
}
