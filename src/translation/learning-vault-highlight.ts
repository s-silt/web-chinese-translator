/**
 * 跨页偶遇高亮：用 CSS Custom Highlight API 给生词库里的词画细下划线。
 * 不在宿主页面插入、改写任何节点：Range 只引用已有可见文本节点，样式经 adoptedStyleSheets 挂上。
 * 扫描通过 scheduler 后台低优任务切片让步，隐藏标签页自动断开观察并冬眠，重新可见时按需补扫。
 */
import { runTaskSlices } from './live-task-scheduler'
import type { VocabHint } from './vocab-vault'

export const HIGHLIGHT_NAME = 'wt-vocab'
const HIGHLIGHT_CSS = `::highlight(${HIGHLIGHT_NAME}) { text-decoration: underline dotted 1.5px color-mix(in srgb, #3b82f6 70%, currentColor); text-underline-offset: 3px; }`
const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'INPUT', 'CODE', 'PRE', 'KBD', 'SAMP', 'svg'])
const UNSPACED_SCRIPT =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u
const MAX_RANGES = 400
const MAX_TEXT_NODES = 4000
const SLICE_NODES = 250
const SLICE_BUDGET_MS = 4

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

/** 词边界：拉丁等按字母边界，中日泰等不以空格分词的文字直接子串匹配 */
export function buildMatcher(hints: readonly VocabHint[]): { re: RegExp; byKey: Map<string, VocabHint> } | undefined {
  const byKey = new Map<string, VocabHint>()
  for (const hint of hints) {
    const key = hint.term.toLowerCase().trim()
    if (key !== '') byKey.set(key, hint)
  }
  if (byKey.size === 0) return undefined
  const sorted = [...byKey.keys()].sort((a, b) => b.length - a.length)
  const unspaced = sorted.filter((term) => UNSPACED_SCRIPT.test(term)).map(escapeRegExp)
  const spaced = sorted.filter((term) => !UNSPACED_SCRIPT.test(term)).map(escapeRegExp)
  const branches: string[] = []
  if (unspaced.length > 0) branches.push(`(?:${unspaced.join('|')})`)
  if (spaced.length > 0) branches.push(`(?<![\\p{L}\\p{M}])(?:${spaced.join('|')})(?![\\p{L}\\p{M}])`)
  return { re: new RegExp(branches.join('|'), 'giu'), byKey }
}

export function supportsHighlights(): boolean {
  return (
    typeof globalThis.Highlight === 'function' &&
    typeof globalThis.CSS?.highlights?.set === 'function' &&
    typeof globalThis.StaticRange === 'function'
  )
}

function isHiddenElement(el: HTMLElement): boolean {
  if (el.hidden || el.getAttribute('aria-hidden') === 'true') return true
  const inline = el.style
  return inline.display === 'none' || inline.visibility === 'hidden' || inline.opacity === '0'
}

function createTextWalker(doc: Document, root: Node): TreeWalker {
  return doc.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      for (let el = node.parentElement; el !== null; el = el.parentElement) {
        if (
          SKIP.has(el.tagName) ||
          el.isContentEditable ||
          el.hasAttribute('data-wt-bilingual') ||
          isHiddenElement(el)
        ) {
          return NodeFilter.FILTER_REJECT
        }
      }
      return (node.nodeValue?.trim() ?? '') === '' ? NodeFilter.FILTER_SKIP : NodeFilter.FILTER_ACCEPT
    },
  })
}

function scanNode(node: Node, matcher: { re: RegExp; byKey: Map<string, VocabHint> }, out: Hit[]): void {
  const text = node.nodeValue ?? ''
  matcher.re.lastIndex = 0
  for (const match of text.matchAll(matcher.re)) {
    const hint = matcher.byKey.get(match[0].toLowerCase())
    if (hint === undefined) continue
    const start = match.index
    out.push({
      range: new StaticRange({
        startContainer: node,
        startOffset: start,
        endContainer: node,
        endOffset: start + match[0].length,
      }),
      hint,
    })
    if (out.length >= MAX_RANGES) break
  }
}

/** 扫描 root 下的可见文本节点，返回命中的 StaticRange；不触碰 DOM 结构 */
export function collectHits(root: Node, hints: readonly VocabHint[]): Hit[] {
  const matcher = buildMatcher(hints)
  if (matcher === undefined) return []
  const doc = root.ownerDocument ?? (root as Document)
  const walker = createTextWalker(doc, root)
  const hits: Hit[] = []
  let visited = 0
  for (
    let node = walker.nextNode();
    node !== null && hits.length < MAX_RANGES && visited < MAX_TEXT_NODES;
    node = walker.nextNode()
  ) {
    visited += 1
    scanNode(node, matcher, hits)
  }
  return hits
}

function nodeAtPoint(doc: Document, x: number, y: number): Node | undefined {
  const caretDoc = doc as Document & {
    caretPositionFromPoint?: (cx: number, cy: number) => { offsetNode?: Node | null } | null
    caretRangeFromPoint?: (cx: number, cy: number) => Range | null
  }
  if (typeof caretDoc.caretPositionFromPoint === 'function') {
    return caretDoc.caretPositionFromPoint(x, y)?.offsetNode ?? undefined
  }
  if (typeof caretDoc.caretRangeFromPoint === 'function') {
    return caretDoc.caretRangeFromPoint(x, y)?.startContainer ?? undefined
  }
  return undefined
}

export function createVaultHighlighter(doc: Document = document): VaultHighlighter | undefined {
  if (!supportsHighlights()) return undefined
  const win = globalThis
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(HIGHLIGHT_CSS)
  let attached = false
  let observing = false
  let dirty = false
  let disposed = false
  let hits: Hit[] = []
  let hitsByNode = new Map<Node, Hit[]>()
  let hints: readonly VocabHint[] = []
  let timer: ReturnType<typeof setTimeout> | undefined
  let scanAbort: AbortController | undefined

  function cancelScan(): void {
    scanAbort?.abort()
    scanAbort = undefined
    clearTimeout(timer)
    timer = undefined
  }

  function applyHits(nextHits: Hit[]): void {
    win.CSS.highlights.delete(HIGHLIGHT_NAME)
    hits = nextHits
    const map = new Map<Node, Hit[]>()
    for (const hit of nextHits) {
      const bucket = map.get(hit.range.startContainer)
      if (bucket) bucket.push(hit)
      else map.set(hit.range.startContainer, [hit])
    }
    hitsByNode = map
    if (hits.length === 0) return
    if (!attached) {
      doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet]
      attached = true
    }
    win.CSS.highlights.set(HIGHLIGHT_NAME, new win.Highlight(...hits.map((hit) => hit.range)))
  }

  function matchPoint(candidates: readonly Hit[], x: number, y: number): VocabHint | undefined {
    const live = doc.createRange()
    for (const hit of candidates) {
      const { startContainer, startOffset, endOffset } = hit.range
      if (!startContainer.isConnected) continue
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
  }

  function startScan(): void {
    timer = undefined
    scanAbort?.abort()
    scanAbort = undefined
    if (disposed) return
    if (doc.hidden) {
      dirty = hints.length > 0
      return
    }
    dirty = false
    const matcher = buildMatcher(hints)
    if (matcher === undefined || doc.body === null) {
      applyHits([])
      return
    }
    const walker = createTextWalker(doc, doc.body)
    const collected: Hit[] = []
    let visited = 0
    const controller = new AbortController()
    scanAbort = controller
    runTaskSlices(
      'background',
      () => {
        const started = performance.now()
        let stepNodes = 0
        while (stepNodes < SLICE_NODES && collected.length < MAX_RANGES && visited < MAX_TEXT_NODES) {
          const node = walker.nextNode()
          if (node === null) {
            if (!controller.signal.aborted) applyHits(collected)
            return false
          }
          stepNodes += 1
          visited += 1
          if (!node.isConnected) continue
          scanNode(node, matcher, collected)
          if (performance.now() - started >= SLICE_BUDGET_MS) break
        }
        if (collected.length >= MAX_RANGES || visited >= MAX_TEXT_NODES) {
          if (!controller.signal.aborted) applyHits(collected)
          return false
        }
        return !controller.signal.aborted
      },
      controller.signal,
      'inline',
    )
  }

  function schedule(): void {
    if (doc.hidden) {
      dirty = hints.length > 0
      return
    }
    if (timer === undefined) timer = setTimeout(startScan, 400)
  }

  const observer = new MutationObserver(schedule)

  function syncObserver(): void {
    const wantObserve = !disposed && !doc.hidden && hints.length > 0 && doc.body !== null
    if (wantObserve && !observing) {
      observer.observe(doc.body!, { childList: true, subtree: true, characterData: true })
      observing = true
    } else if (!wantObserve && observing) {
      observer.disconnect()
      observing = false
    }
  }

  function onVisibility(): void {
    syncObserver()
    if (doc.hidden) {
      cancelScan()
      if (hints.length > 0) dirty = true
      return
    }
    if (dirty) startScan()
  }

  doc.addEventListener('visibilitychange', onVisibility)

  return {
    update(next) {
      hints = next
      cancelScan()
      syncObserver()
      if (next.length === 0) {
        dirty = false
        applyHits([])
        return
      }
      startScan()
    },
    hitAt(x, y) {
      const pointed = nodeAtPoint(doc, x, y)
      if (pointed !== undefined) {
        const bucket = hitsByNode.get(pointed)
        if (bucket !== undefined) return matchPoint(bucket, x, y)
        // caretPositionFromPoint 明确指向非命中文本节点时无需遍历整页
        if (pointed.nodeType === Node.TEXT_NODE) return undefined
      }
      return matchPoint(hits, x, y)
    },
    dispose() {
      disposed = true
      doc.removeEventListener('visibilitychange', onVisibility)
      cancelScan()
      observer.disconnect()
      observing = false
      win.CSS.highlights.delete(HIGHLIGHT_NAME)
      hits = []
      hitsByNode.clear()
      if (attached) doc.adoptedStyleSheets = doc.adoptedStyleSheets.filter((s) => s !== sheet)
      attached = false
    },
  }
}
