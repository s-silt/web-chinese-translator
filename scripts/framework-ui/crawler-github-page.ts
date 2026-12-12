/** Reversible live check for the GitHub Issues type menu. Bundle with global-name=wctGithub. */
import { createMatcher } from '../../src/core/matcher'
import { createTranslator } from '../../src/core/translator'
import { zhCN } from '../../src/locales/zh-CN'
import { zhTW } from '../../src/locales/zh-TW'

const sources = [
  'A request, idea, or new functionality',
  'A specific piece of work',
  'An unexpected problem or behavior',
]
export function measure(lang: 'zh-CN' | 'zh-TW') {
  const matcher = createMatcher(lang === 'zh-CN' ? zhCN : zhTW)
  const engine = createTranslator({ matcher })
  const tree = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  const items: { word: string; node: Text }[] = []
  for (let n = tree.nextNode(); n; n = tree.nextNode()) {
    const word = n.textContent?.trim()
    if (word && sources.includes(word) && n.parentElement?.getClientRects().length)
      items.push({ word, node: n as Text })
  }
  try {
    engine.start()
    const result = items.map(({ word, node }) => ({
      word,
      expected: matcher.translate(word, engine.pages),
      actual: node.data.trim(),
    }))
    engine.stop()
    return {
      lang,
      result,
      changed: items.length === sources.length && result.every((r) => r.expected === r.actual && r.actual !== r.word),
      restored: items.every(({ word, node }) => node.isConnected && node.data.trim() === word),
    }
  } finally {
    engine.stop()
  }
}
