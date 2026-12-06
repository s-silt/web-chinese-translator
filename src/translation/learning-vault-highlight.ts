/**
 * 跨页偶遇高亮：用 CSS Custom Highlight API 给生词库里的词画细下划线。
 * 不在宿主页面插入、改写任何节点：Range 只引用已有文本节点，样式经 adoptedStyleSheets 挂上。
 * 悬停到高亮词上时，在扩展自有的影子宿主里显示上次在哪里见过它。
 */
import type { VocabHint } from './vocab-vault'

export const HIGHLIGHT_NAME = 'wt-vocab'
const HIGHLIGHT_CSS = `::highlight(${HIGHLIGHT_NAME}) { text-decoration: underline dotted 1.5px color-mix(in srgb, #3b82f6 70%, currentColor); text-underline-offset: 3px; }`
const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'INPUT', 'CODE', 'PRE', 'KBD', 'SAMP', 'svg'])
const MAX_RANGES = 400
const MAX_TEXT_NODES = 4000

interface Hit {
  readonly range: StaticRange
  readonly hint: VocabHint
}

export interface VaultHighlighter {
  /** 按新词表重新扫描；词表为空时清除 */
  update(hints: readonly VocabHint[]): void
  /** 根据屏幕坐标找到命中的词 */
  hitAt(x: number, y: number): VocabHint | undefined
  dispose(): void
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** 词边界：拉丁等有空格的语言按字母边界，中日泰等直接子串匹配 */
export function buildMatcher(hints: readonly VocabHint[]): { re: RegExp; byKey: Map<string, VocabHint> } | undefined {
  const byKey = new Map<string, VocabHint>()
  for (const hint of hints) byKey.set(hint.term.toLowerCase(), hint)
  if (byKey.size === 0) return undefined
  const terms = [...byKey.keys()].sort((a, b) => b.length - a.length).map(escapeRegExp)
  return { re: new RegExp(`(?<![\\p{L}\\p{M}])(?:${terms.join('|')})(?![\\p{L}\\p{M}])`, 'giu'), byKey }
}

export function supportsHighlights(): boolean {
  return typeof globalThis.Highlight === 'function' && typeof globalThis.CSS?.highlights?.set === 'function' && typeof globalThis.StaticRange === 'function'
}

/** 扫描 root 下的文本节点，返回命中的 StaticRange；不触碰 DOM 结构 */
export function collectHits(root: Node, hints: readonly VocabHint[]): Hit[] {
  const matcher = buildMatcher(hints)
  if (matcher === undefined) return []
  const doc = root.ownerDocument ?? (root as Document)
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      for (let el = node.parentElement; el !== null; el = el.parentElement) {
        if (SKIP.has(el.tagName) || el.isContentEditable || el.hasAttribute('data-wt-bilingual')) return NodeFilter.FILTER_REJECT
      }
      return (node.nodeValue?.trim() ?? '') === '' ? NodeFilter.FILTER_SKIP : NodeFilter.FILTER_ACCEPT
    },
  })
  const hits: Hit[] = []
  let visited = 0
  for (let node = walker.nextNode(); node !== null && hits.length < MAX_RANGES && visited < MAX_TEXT_NODES; node = walker.nextNode()) {
    visited += 1
    const text = node.nodeValue ?? ''
    matcher.re.lastIndex = 0
    for (const match of text.matchAll(matcher.re)) {
      const hint = matcher.byKey.get(match[0].toLowerCase())
      if (hint === undefined) continue
      const start = match.index
      hits.push({ range: new StaticRange({ startContainer: node, startOffset: start, endContainer: node, endOffset: start + match[0].length }), hint })
      if (hits.length >= MAX_RANGES) break
    }
  }
  return hits
}

export function createVaultHighlighter(doc: Document = document): VaultHighlighter | undefined {
  if (!supportsHighlights()) return undefined
  const win = globalThis
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(HIGHLIGHT_CSS)
  let attached = false
  let hits: Hit[] = []
  let hints: readonly VocabHint[] = []
  let timer: ReturnType<typeof setTimeout> | undefined

  function render(): void {
    timer = undefined
    // 旧 Range 随 Highlight 一并丢弃：先删注册表项，再换新对象，避免持有已移除节点
    win.CSS.highlights.delete(HIGHLIGHT_NAME)
    hits = doc.body === null ? [] : collectHits(doc.body, hints)
    if (hits.length === 0) return
    if (!attached) {
      doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet]
      attached = true
    }
    win.CSS.highlights.set(HIGHLIGHT_NAME, new win.Highlight(...hits.map((hit) => hit.range)))
  }

  function schedule(): void {
    if (timer === undefined) timer = setTimeout(render, 400)
  }

  // 只观察，不改：页面内容变化后延迟重扫
  const observer = new MutationObserver(schedule)

  return {
    update(next) {
      hints = next
      observer.disconnect()
      if (next.length > 0 && doc.body !== null) observer.observe(doc.body, { childList: true, subtree: true, characterData: true })
      render()
    },
    hitAt(x, y) {
      for (const hit of hits) {
        const { startContainer, startOffset, endOffset } = hit.range
        if (!startContainer.isConnected) continue
        const live = doc.createRange()
        try {
          live.setStart(startContainer, startOffset)
          live.setEnd(startContainer, endOffset)
        } catch {
          continue
        }
        for (const rect of live.getClientRects()) {
          if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) return hit.hint
        }
      }
      return undefined
    },
    dispose() {
      observer.disconnect()
      clearTimeout(timer)
      win.CSS.highlights.delete(HIGHLIGHT_NAME)
      hits = []
      if (attached) doc.adoptedStyleSheets = doc.adoptedStyleSheets.filter((s) => s !== sheet)
      attached = false
    },
  }
}
