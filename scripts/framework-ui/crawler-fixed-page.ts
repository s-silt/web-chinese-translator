/** Browser side of crawler-fixed-probe.ts. Bundle this file from the revision under test. */
import { createDomEngine } from '../../src/translation/dom'
import { fixedTextContext } from '../../src/translation/sites'
import { fixedTranslationWith } from '../../src/translation/dictionaries'
import { mergeFixedEntries } from '../../src/translation/dictionaries/entries'
import zhCN from '../../public/dictionaries/zh-CN/common.json'
import zhTW from '../../public/dictionaries/zh-TW/common.json'
import ja from '../../public/dictionaries/ja/common.json'
import ko from '../../public/dictionaries/ko/common.json'

const tables = { 'zh-CN': zhCN, 'zh-TW': zhTW, ja, ko }
export async function measure(source: string, lang: keyof typeof tables) {
  const custom = {
    'zh-CN': '组件预览',
    'zh-TW': '元件預覽',
    ja: 'コンポーネントのプレビュー',
    ko: '구성 요소 미리보기',
  }
  const table = await mergeFixedEntries(
    [],
    [{ entries: { 'Component preview': custom[lang] } }],
    lang,
    async (id, language) => (id === 'common' && language === lang ? tables[lang] : {}),
    new URL(location.href),
  )
  const expected = fixedTranslationWith(table, source)
  if (!expected) throw Error('Source absent from real common table: ' + source)
  const els = [...document.querySelectorAll('[data-radix-popper-content-wrapper] p,[data-sonner-toast] [data-title]')]
  const cases = els.flatMap((el) =>
    [...el.childNodes]
      .filter((n): n is Text => n.nodeType === Node.TEXT_NODE && n.nodeValue?.trim() === source)
      .map((node) => ({
        node,
        el,
        accessible: !!el.closest('[role=tooltip]'),
        fixedContext: fixedTextContext(el, source),
      })),
  )
  if (!cases.length) throw Error('Overlay source not found')
  const engine = createDomEngine({
    fixedEnabled: () => true,
    autoEnabled: () => false,
    targetLanguage: () => lang,
    translateFixed: (s) => fixedTranslationWith(table, s),
    onAutoBatch: () => {
      throw Error('Unexpected model request')
    },
  })
  const snapshot = () =>
    cases.map((c) => ({
      text: c.node.nodeValue,
      connected: c.el.isConnected,
      accessible: c.accessible,
      context: c.fixedContext,
      role: c.el.closest('[role]')?.getAttribute('role') ?? null,
    }))
  try {
    const before = snapshot()
    engine.start()
    const t = performance.now()
    while (
      performance.now() - t < 2800 &&
      cases.some((c) => c.node.isConnected && c.node.nodeValue?.trim() !== expected)
    ) {
      await new Promise<void>((resolve) => setTimeout(resolve, 32))
    }
    const after = snapshot()
    engine.stop()
    engine.restore()
    const restored = snapshot()
    return {
      source,
      lang,
      expected,
      before,
      after,
      restored,
      translated: after.every((c) => c.connected && c.text?.trim() === expected),
      restoredAll: restored.every((c, i) => c.connected && c.text === before[i]!.text),
    }
  } finally {
    engine.dispose()
  }
}
