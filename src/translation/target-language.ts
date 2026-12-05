export const TARGET_LANGUAGES = [
  'zh-CN', 'zh-TW', 'en', 'ja', 'ko', 'es', 'fr', 'de', 'pt', 'ru', 'it', 'ar',
  'vi', 'th', 'id', 'ms', 'hi', 'tr', 'pl', 'nl', 'uk', 'tl',
  'sv', 'cs', 'el', 'he', 'fa', 'ro', 'hu', 'fi',
] as const

export type TargetLanguage = (typeof TARGET_LANGUAGES)[number]

export type SourceLanguage = 'auto' | TargetLanguage

export function isTargetLanguage(value: unknown): value is TargetLanguage {
  return typeof value === 'string' && (TARGET_LANGUAGES as readonly string[]).includes(value)
}

export function isSourceLanguage(value: unknown): value is SourceLanguage {
  return value === 'auto' || isTargetLanguage(value)
}

export const TARGET_LANGUAGE_NATIVE_LABEL: Readonly<Record<TargetLanguage, string>> = {
  'zh-CN': '简体中文',
  'zh-TW': '繁體中文',
  en: 'English',
  ja: '日本語',
  ko: '한국어',
  es: 'Español',
  fr: 'Français',
  de: 'Deutsch',
  pt: 'Português',
  ru: 'Русский',
  it: 'Italiano',
  ar: 'العربية',
  vi: 'Tiếng Việt',
  th: 'ไทย',
  id: 'Bahasa Indonesia',
  ms: 'Bahasa Melayu',
  hi: 'हिन्दी',
  tr: 'Türkçe',
  pl: 'Polski',
  nl: 'Nederlands',
  uk: 'Українська',
  tl: 'Tagalog',
  sv: 'Svenska',
  cs: 'Čeština',
  el: 'Ελληνικά',
  he: 'עברית',
  fa: 'فارسی',
  ro: 'Română',
  hu: 'Magyar',
  fi: 'Suomi',
}

export const TARGET_LANGUAGE_PROMPT_NAME: Readonly<Record<TargetLanguage, string>> = {
  'zh-CN': 'Simplified Chinese',
  'zh-TW': 'Traditional Chinese (Taiwan)',
  en: 'English',
  ja: 'Japanese',
  ko: 'Korean',
  es: 'Spanish',
  fr: 'French',
  de: 'German',
  pt: 'Portuguese',
  ru: 'Russian',
  it: 'Italian',
  ar: 'Modern Standard Arabic',
  vi: 'Vietnamese',
  th: 'Thai',
  id: 'Indonesian',
  ms: 'Malay',
  hi: 'Hindi',
  tr: 'Turkish',
  pl: 'Polish',
  nl: 'Dutch',
  uk: 'Ukrainian',
  tl: 'Tagalog (Filipino)',
  sv: 'Swedish',
  cs: 'Czech',
  el: 'Greek',
  he: 'Hebrew',
  fa: 'Persian (Farsi)',
  ro: 'Romanian',
  hu: 'Hungarian',
  fi: 'Finnish',
}

export function sourceLanguageInstruction(source: SourceLanguage = 'auto'): string {
  if (source === 'auto') return ''
  return `The source language is ${TARGET_LANGUAGE_PROMPT_NAME[source]}. Interpret the source text in that language; do not infer a different source language from isolated borrowed words or technical identifiers.`
}

const HAN = /\p{Script=Han}/u
const KANA = /[\u3040-\u30ff\u31f0-\u31ff\uff66-\uff9f]/
const HANGUL = /[\uac00-\ud7af\u1100-\u11ff\ua960-\ua97f]/
const NON_ASCII_LETTER = /(?=\p{L})[^ -~]/u
/** 用专属文字书写的语言：含该文字即视为像目标语言（俄/乌、阿/波斯同文字，不再细分） */
const SCRIPT_OF: Readonly<Partial<Record<TargetLanguage, RegExp>>> = {
  ru: /\p{Script=Cyrillic}/u,
  uk: /\p{Script=Cyrillic}/u,
  ar: /\p{Script=Arabic}/u,
  fa: /\p{Script=Arabic}/u,
  th: /\p{Script=Thai}/u,
  hi: /\p{Script=Devanagari}/u,
  el: /\p{Script=Greek}/u,
  he: /\p{Script=Hebrew}/u,
}

/**
 * 文本是否已经像目标语言：zh-* → 含汉字且不含日语假名；ja → 含假名；ko → 含谚文；en → 全部字符都是 ASCII 且不含 CJK/谚文/假名；
 * 俄、乌、阿、波斯、泰、印地、希腊、希伯来 → 含本族文字；其余拉丁字母语言无法只凭字形判定，一律视为不像。
 */
export function looksLikeTargetLanguage(text: string, language: TargetLanguage): boolean {
  const trimmed = text.trim()
  if (trimmed === '') return false
  switch (language) {
    case 'zh-CN':
    case 'zh-TW':
      return HAN.test(trimmed) && !KANA.test(trimmed)
    case 'ja':
      return KANA.test(trimmed)
    case 'ko':
      return HANGUL.test(trimmed)
    case 'en':
      return !NON_ASCII_LETTER.test(trimmed) && !HAN.test(trimmed) && !KANA.test(trimmed) && !HANGUL.test(trimmed)
    default: {
      const script = SCRIPT_OF[language]
      return script !== undefined && script.test(trimmed)
    }
  }
}

/** 分段拼接时相邻处是否不留空格。 */
export function joinsWithoutSpaces(language: TargetLanguage): boolean {
  return language === 'zh-CN' || language === 'zh-TW' || language === 'ja' || language === 'th'
}

const MAX_INPUT_DRAFT_LENGTH = 6000
const HAN_SCRIPT = /\p{Script=Han}/u
const LATIN_SCRIPT = /\p{Script=Latin}/u
const LETTER_CHAR = /\p{L}/u

/**
 * 输入框草稿是否适合发起输入翻译。
 * 自动检测只凭字形判断，分不清无重音法语与英语、简体与繁体，所以自动预览遇到「像目标语言」的草稿就跳过；
 * 用户手动触发（manual）时不做这一步，交给模型处理。
 */
export function isCandidateDraft(
  value: string,
  source: SourceLanguage = 'auto',
  target: TargetLanguage = 'en',
  manual = false,
): boolean {
  const trimmed = value.trim()
  if (trimmed === '' || value.length > MAX_INPUT_DRAFT_LENGTH) return false
  if (!LETTER_CHAR.test(trimmed)) return false
  if (source === 'auto') {
    return manual || !looksLikeTargetLanguage(trimmed, target)
  }
  if (source === target) return false
  switch (source) {
    case 'zh-CN':
    case 'zh-TW':
      return HAN_SCRIPT.test(trimmed)
    case 'ja':
      return KANA.test(trimmed) || HAN_SCRIPT.test(trimmed)
    case 'ko':
      return HANGUL.test(trimmed)
    default:
      return (SCRIPT_OF[source] ?? LATIN_SCRIPT).test(trimmed)
  }
}
