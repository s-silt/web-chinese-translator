import { describe, expect, it } from 'vitest'
import { isModelCandidateText } from '../../../src/translation/sites'
import { translationStyleInstruction } from '../../../src/translation/translation-style'
import {
  detectTargetLanguage,
  isCandidateDraft,
  isTargetLanguage,
  joinsWithoutSpaces,
  looksLikeTargetLanguage,
  TARGET_LANGUAGE_NATIVE_LABEL,
  TARGET_LANGUAGE_PROMPT_NAME,
  TARGET_LANGUAGES,
} from '../../../src/translation/target-language'

describe('isTargetLanguage', () => {
  it('接受枚举值、拒绝其他', () => {
    for (const lang of TARGET_LANGUAGES) expect(isTargetLanguage(lang)).toBe(true)
    expect(isTargetLanguage('xx')).toBe(false)
    expect(isTargetLanguage('auto')).toBe(false)
    expect(isTargetLanguage(1)).toBe(false)
  })
})

describe('looksLikeTargetLanguage', () => {
  it('en：只看字母，标点/弯引号/破折号不判为非英文', () => {
    expect(looksLikeTargetLanguage('Don’t have an account?', 'en')).toBe(true)
    expect(looksLikeTargetLanguage('Paramètres', 'en')).toBe(false)
    expect(looksLikeTargetLanguage('设置', 'en')).toBe(false)
  })

  it('ja/ko/zh 各看本族文字，简繁带对侧专属字时不误跳过', () => {
    expect(looksLikeTargetLanguage('こんにちは', 'ja')).toBe(true)
    expect(looksLikeTargetLanguage('設定', 'ja')).toBe(false)
    expect(looksLikeTargetLanguage('안녕', 'ko')).toBe(true)
    expect(looksLikeTargetLanguage('你好', 'zh-CN')).toBe(true)
    expect(looksLikeTargetLanguage('简体设置', 'zh-CN')).toBe(true)
    expect(looksLikeTargetLanguage('简体设置', 'zh-TW')).toBe(false)
    expect(looksLikeTargetLanguage('繁體設置', 'zh-TW')).toBe(true)
    expect(looksLikeTargetLanguage('繁體設置', 'zh-CN')).toBe(false)
    expect(looksLikeTargetLanguage('你好', 'en')).toBe(false)
  })

  it('es/fr/de/pt 由判别器区分，单词太短时不下结论', () => {
    for (const language of ['es', 'fr', 'de', 'pt'] as const) {
      expect(looksLikeTargetLanguage('Hello', language)).toBe(false)
      expect(joinsWithoutSpaces(language)).toBe(false)
    }
    expect(looksLikeTargetLanguage('Je ne sais pas ce que tu veux dire', 'fr')).toBe(true)
    expect(looksLikeTargetLanguage('Je ne sais pas ce que tu veux dire', 'en')).toBe(false)
  })

  it.each([
    ['en', 'They are here with the team'],
    ['es', 'Los ajustes para las personas'],
    ['fr', 'Les documents sont dans une boîte'],
    ['de', 'Das ist der neue Text'],
    ['pt', 'Você não precisa de uma conta'],
  ] as const)('normal page and draft candidates skip confirmed %s', (language, phrase) => {
    expect(looksLikeTargetLanguage(phrase, language)).toBe(true)
    expect(isModelCandidateText(phrase, language)).toBe(false)
    expect(isCandidateDraft(phrase, 'auto', language)).toBe(false)
    expect(isModelCandidateText('Menu', language)).toBe(true)
  })
})

describe('joinsWithoutSpaces', () => {
  it('zh/ja/th 贴合拼接、en/ko 保留分隔', () => {
    expect(joinsWithoutSpaces('zh-CN')).toBe(true)
    expect(joinsWithoutSpaces('zh-TW')).toBe(true)
    expect(joinsWithoutSpaces('ja')).toBe(true)
    expect(joinsWithoutSpaces('th')).toBe(true)
    expect(joinsWithoutSpaces('en')).toBe(false)
    expect(joinsWithoutSpaces('ko')).toBe(false)
  })
})

describe('isCandidateDraft', () => {
  it('拒绝空白、无字母或超过 6000 字符的草稿', () => {
    expect(isCandidateDraft('', 'auto', 'en')).toBe(false)
    expect(isCandidateDraft('   \n  ', 'auto', 'en')).toBe(false)
    expect(isCandidateDraft('12345 !@#', 'auto', 'en')).toBe(false)
    expect(isCandidateDraft('好'.repeat(6001), 'auto', 'en')).toBe(false)
    expect(isCandidateDraft('好'.repeat(6000), 'auto', 'en')).toBe(true)
  })

  it('source=auto：已是目标语言时跳过，其他语言作为候选（含英文→中文、日文→英文、中文→英文）', () => {
    expect(isCandidateDraft('你好世界', 'auto', 'en')).toBe(true)
    expect(isCandidateDraft('This is the English message', 'auto', 'en')).toBe(false)
    expect(isCandidateDraft('Hello world', 'auto', 'zh-CN')).toBe(true)
    expect(isCandidateDraft('你好世界', 'auto', 'zh-CN')).toBe(false)
    expect(isCandidateDraft('请设置语言', 'auto', 'zh-CN')).toBe(false)
    expect(isCandidateDraft('請設置語言', 'auto', 'zh-CN')).toBe(true)
    expect(isCandidateDraft('こんにちは', 'auto', 'en')).toBe(true)
    expect(isCandidateDraft('こんにちは', 'auto', 'ja')).toBe(false)
    expect(isCandidateDraft('안녕하세요', 'auto', 'ko')).toBe(false)
    expect(isCandidateDraft('안녕하세요', 'auto', 'zh-CN')).toBe(true)
    expect(isCandidateDraft('Hello', 'auto', 'es')).toBe(true)
  })

  it('指定源语言：按语系文字匹配，且 source === target 时一律返回 false', () => {
    expect(isCandidateDraft('你好', 'zh-CN', 'en')).toBe(true)
    expect(isCandidateDraft('Hello', 'zh-CN', 'en')).toBe(false)
    expect(isCandidateDraft('你好', 'zh-CN', 'zh-TW')).toBe(true)
    expect(isCandidateDraft('你好', 'zh-CN', 'zh-CN')).toBe(false)

    expect(isCandidateDraft('こんにちは', 'ja', 'en')).toBe(true)
    expect(isCandidateDraft('東京', 'ja', 'en')).toBe(true)
    expect(isCandidateDraft('Hello', 'ja', 'en')).toBe(false)
    expect(isCandidateDraft('こんにちは', 'ja', 'ja')).toBe(false)

    expect(isCandidateDraft('안녕하세요', 'ko', 'en')).toBe(true)
    expect(isCandidateDraft('你好', 'ko', 'en')).toBe(false)
    expect(isCandidateDraft('안녕하세요', 'ko', 'ko')).toBe(false)

    expect(isCandidateDraft('Hello world', 'en', 'zh-CN')).toBe(true)
    expect(isCandidateDraft('Bonjour', 'fr', 'en')).toBe(true)
    expect(isCandidateDraft('你好', 'en', 'zh-CN')).toBe(false)
    expect(isCandidateDraft('Hello', 'en', 'en')).toBe(false)
  })
})

describe('isCandidateDraft 手动触发', () => {
  it('自动检测下证据不足的短词保留为候选，已确认目标语的草稿自动跳过、手动触发仍发送', () => {
    expect(isCandidateDraft('Bonjour le monde', 'auto', 'en')).toBe(true)
    expect(isCandidateDraft('Bonjour le monde', 'auto', 'en', true)).toBe(true)
    expect(isCandidateDraft('你好', 'auto', 'zh-TW')).toBe(true)
    expect(isCandidateDraft('繁體設置', 'auto', 'zh-TW')).toBe(false)
    expect(isCandidateDraft('繁體設置', 'auto', 'zh-TW', true)).toBe(true)
    // 手动触发也不放行空白、无字母或源与目标相同
    expect(isCandidateDraft('12345', 'auto', 'en', true)).toBe(false)
    expect(isCandidateDraft('hello', 'en', 'en', true)).toBe(false)
  })
})

describe('30 语标准目标语言契约', () => {
  it('收录完整 30 种目标语言并齐全自称与提示用名', () => {
    expect(TARGET_LANGUAGES).toHaveLength(30)
    for (const language of TARGET_LANGUAGES) {
      expect(TARGET_LANGUAGE_NATIVE_LABEL[language]).toBeTruthy()
      expect(TARGET_LANGUAGE_PROMPT_NAME[language]).toBeTruthy()
    }
  })

  it('全部 30 种目标语言均具备所属语系的专属写作指引', () => {
    const generic = { english: false, inflected: false, arabicIndic: false, seAsian: false, cjk: false }
    for (const language of TARGET_LANGUAGES) {
      for (const style of ['natural', 'technical', 'academic', 'concise'] as const) {
        expect(translationStyleInstruction(language, style)).not.toBe(
          translationStyleInstruction(language, style, generic),
        )
      }
    }
    expect(translationStyleInstruction('en')).toContain('English subject–verb order')
  })

  it.each([
    ['ru', 'Выберите язык'],
    ['ar', 'اختر اللغة'],
    ['th', 'เลือกภาษา'],
    ['hi', 'भाषा चुनें'],
    ['ja', '言語を選択'],
    ['ko', '언어 선택'],
    ['el', 'Επιλέξτε γλώσσα'],
    ['he', 'בחר שפה'],
  ] as const)('accepts explicit %s drafts in their script', (language, text) => {
    expect(isCandidateDraft(text, language, 'en')).toBe(true)
    expect(isCandidateDraft('abc', language, 'en')).toBe(false)
  })

  it('abstains on empty text, unsupported script and equally mixed scripts', () => {
    for (const text of ['', '2026!', 'თბილისი', 'aд']) {
      expect(detectTargetLanguage(text)).toBeUndefined()
    }
    expect(detectTargetLanguage('Αθήνα')).toBe('el')
  })

  it.each(['vi', 'id', 'it', 'tr', 'pl', 'ms', 'nl', 'sv', 'cs', 'ro', 'hu', 'fi', 'tl'] as const)(
    'accepts Latin drafts for %s',
    (language) => {
      expect(isCandidateDraft('Menu', language, 'en')).toBe(true)
      expect(isCandidateDraft('言語', language, 'en')).toBe(false)
    },
  )
})
