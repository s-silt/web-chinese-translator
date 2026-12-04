import { createMatcher } from '../../src/core/matcher'
import { createTranslator } from '../../src/core/translator'
import { installTurboBridge } from '../../src/core/turbo-bridge'
import { zhCN } from '../../src/locales/zh-CN'
import { zhTW } from '../../src/locales/zh-TW'
import { createDomEngine } from '../../src/translation/dom'
import { fixedTranslationWith } from '../../src/translation/dictionaries'
import commonCN from '../../public/dictionaries/zh-CN/common.json'
import commonTW from '../../public/dictionaries/zh-TW/common.json'
import colabCN from '../../public/dictionaries/zh-CN/colab.json'
import colabTW from '../../public/dictionaries/zh-TW/colab.json'

const matchers = { 'zh-CN': createMatcher(zhCN), 'zh-TW': createMatcher(zhTW) }
type Lang = keyof typeof matchers
type Mode = Lang | 'off'

/** One instance lives in a Chromium isolated world. Framework code only holds the original page nodes. */
export function install(web: boolean) {
  let lang: Lang = 'zh-CN'
  let active = false
  const tables: Record<Lang, Record<string, string>> = {
    'zh-CN': { ...commonCN, ...colabCN },
    'zh-TW': { ...commonTW, ...colabTW },
  }
  const fixed = (source: string) => fixedTranslationWith(tables[lang], source)
  const core = web ? null : createTranslator({ host: window, matcher: matchers[lang] })
  const dom = web
    ? createDomEngine({
        targetLanguage: () => lang,
        fixedEnabled: () => true,
        autoEnabled: () => false,
        translateFixed: fixed,
        onAutoBatch: () => {
          throw new Error('Unexpected model traffic')
        },
      })
    : null
  return {
    set(mode: Mode) {
      if (mode === 'off') {
        active = false
        core?.stop()
        dom?.stop()
        return
      }
      if (mode !== lang) {
        dom?.restore()
        lang = mode
        core?.setLocale(matchers[lang], lang)
      }
      active = true
      core?.start()
      dom?.start()
    },
    expected(source: string) {
      if (!active) return source
      return (core ? matchers[lang].translate(source, core.pages) : fixed(source)) ?? source
    },
    count: () => core?.translatedCount() ?? null,
  }
}
export { installTurboBridge }

export function bilingualProbe() {
  const source = 'This framework owns the paragraph and its original text node.'
  const translated = '框架拥有这个段落及其原始文本节点。'
  let matched = false
  const engine = createDomEngine({
    targetLanguage: () => 'zh-CN',
    fixedEnabled: () => true,
    autoEnabled: () => true,
    displayMode: () => 'bilingual',
    debounceMs: 0,
    onAutoBatch(texts, apply) {
      matched ||= texts.some((text) => text.includes(source))
      const translations: Record<string, string> = {
        Settings: '设置',
        Issues: '议题',
        Save: '保存',
        Close: '关闭',
        Cancel: '取消',
      }
      apply(
        texts.map((text) => (text.includes(source) ? text.replace(source, translated) : (translations[text] ?? text))),
      )
    },
  })
  engine.start()
  return { matched: () => matched, dispose: () => engine.dispose() }
}
