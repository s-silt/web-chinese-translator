import type { TargetLanguage } from '../target-language'
import metaJson from './metadata.json' with { type: 'json' }

export const DICTIONARY_CATEGORIES = [
  'ai-code',
  'ai-model',
  'cloud',
  'code',
  'design',
  'productivity',
  'academic',
  'finance',
  'commerce',
  'media',
  'community',
] as const
export type DictionaryCategory = (typeof DICTIONARY_CATEGORIES)[number]

export interface BuiltinDictionaryMeta {
  readonly id: string
  readonly label: string
  readonly hosts: readonly string[]
  readonly category: DictionaryCategory
  /**
   * 域名不在安装期 host_permissions 里：已授「所有网站」权限时自动生效，
   * 否则在设置页打开该词典时按需申请。原 27 站不设此项，升级时不新增权限提示。
   */
  readonly optionalHost?: true
}

export interface FixedDictionary {
  readonly id: string
  readonly label: string
  readonly hosts: readonly string[]
  readonly entries: Readonly<Record<string, string>>
}

export const BUILTIN_DICTIONARY_META: readonly BuiltinDictionaryMeta[] = metaJson as readonly BuiltinDictionaryMeta[]

export const MAX_FIXED_ENTRIES = 5000

/** 内置词典提供的语言，与 public/dictionaries/<语言>/ 目录一一对应；其他目标语言不加载内置词典 */
export const DICTIONARY_LANGUAGES = [
  'zh-CN',
  'zh-TW',
  'ja',
  'ko',
  'es',
  'fr',
  'de',
  'pt',
  'ru',
  'it',
  'ar',
  'vi',
  'th',
  'id',
] as const satisfies readonly TargetLanguage[]

/**
 * 永不匹配任何词典的主机后缀：用户托管的应用子域（内容属于用户，不是平台界面），以及邮箱、账户、支付、银行站点。
 * 命中其中任一级后缀即返回空，即使将来某个词典（含自定义词典）的域名覆盖了它们。
 */
const NEVER_MATCH_SUFFIXES: ReadonlySet<string> = new Set([
  'netlify.app',
  'onrender.com',
  'railway.app',
  'vercel.app',
  'bolt.host',
  'lovable.app',
  'colab.googleusercontent.com',
  'github.io',
  'pages.dev',
  'workers.dev',
  'web.app',
  'firebaseapp.com',
  'herokuapp.com',
  'fly.dev',
  'replit.app',
  'repl.co',
  'glitch.me',
  'hf.space',
  'streamlit.app',
  'gradio.live',
  'framer.website',
  'webflow.io',
  'notion.site',
  'myshopify.com',
  'mail.google.com',
  'accounts.google.com',
  'outlook.live.com',
  'outlook.office.com',
  'outlook.office365.com',
  'mail.yahoo.com',
  'login.yahoo.com',
  'mail.proton.me',
  'account.microsoft.com',
  'login.microsoftonline.com',
  'appleid.apple.com',
  'icloud.com',
  'paypal.com',
  'alipay.com',
  'bankofamerica.com',
  'wellsfargo.com',
  'chase.com',
  'icbc.com.cn',
  'cmbchina.com',
  'ccb.com',
  'abchina.com',
  'boc.cn',
])
const SENSITIVE_LABEL = /(?:^|[.-])(?:bank|banking|webmail|mail|payroll)(?:[.-]|$)/

export function matchesHost(hosts: readonly string[], hostname: string): boolean {
  const host = hostname.toLowerCase()
  return hosts.some((h) => host === h || host.endsWith('.' + h))
}

export function hostMatchPattern(host: string): string {
  return `https://*.${host}/*`
}

/** 主机名 → 词典在数组中的位置；按数组身份缓存，同一数组只建一次 */
const hostIndexes = new WeakMap<readonly object[], ReadonlyMap<string, readonly number[]>>()

function hostIndex(all: readonly { readonly hosts: readonly string[] }[]): ReadonlyMap<string, readonly number[]> {
  const found = hostIndexes.get(all)
  if (found !== undefined) return found
  const byHost = new Map<string, number[]>()
  all.forEach((dictionary, position) => {
    for (const host of dictionary.hosts) {
      const list = byHost.get(host)
      if (list === undefined) byHost.set(host, [position])
      else if (list.at(-1) !== position) list.push(position)
    }
  })
  hostIndexes.set(all, byHost)
  return byHost
}

/**
 * 主机名命中的词典，保持 all 中的顺序。按 a.b.c.com → b.c.com → c.com → com 逐级查后缀 Map，
 * 与词典数量无关；同一数组的索引只建一次（按数组身份缓存）。用户托管子域与敏感站点永不命中。
 */
export function dictionariesForHostname<T extends { readonly hosts: readonly string[] }>(
  all: readonly T[],
  hostname: string,
): T[] {
  const host = hostname.toLowerCase()
  if (host === '' || SENSITIVE_LABEL.test(host)) return []
  const byHost = hostIndex(all)
  let positions: number[] | undefined
  for (let suffix = host; ;) {
    if (NEVER_MATCH_SUFFIXES.has(suffix)) return []
    const hit = byHost.get(suffix)
    if (hit !== undefined) (positions ??= []).push(...hit)
    const dot = suffix.indexOf('.')
    if (dot < 0) break
    suffix = suffix.slice(dot + 1)
  }
  if (positions === undefined) return []
  if (positions.length > 1) positions = [...new Set(positions)].sort((a, b) => a - b)
  return positions.map((position) => all[position]!)
}

/** 安装期 host_permissions：只含未标记 optionalHost 的原有站点。 */
export function builtinHostPatterns(): string[] {
  return [
    ...new Set(
      BUILTIN_DICTIONARY_META.filter((d) => d.optionalHost !== true).flatMap((d) => d.hosts.map(hostMatchPattern)),
    ),
  ].sort()
}

export function fixedTranslationWith(entries: Readonly<Record<string, string>>, text: string): string | undefined {
  const key = text.trim()
  if (key === '') return undefined
  const translated = Object.hasOwn(entries, key) ? (entries as Record<string, string>)[key] : undefined
  if (translated === undefined) return undefined
  const start = text.indexOf(key)
  if (start < 0) return undefined
  return text.slice(0, start) + translated + text.slice(start + key.length)
}
