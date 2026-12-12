/**
 * 分级难词微注：从可见段落里挑 2–4 个超出所选水平的词，用 CSS 高亮标出，并在扩展自有的覆盖层里
 * 把释义以上标形式画在词的上方。宿主段落、行内代码与标签都不改动。
 */
import { createId } from './id'
import { GLOSS_MAX_CHARS, GLOSS_MAX_PARAGRAPHS, sendLearningMessage } from './learning-messages'
import type { GlossItem } from './learning-prompts'
import type { GlossLevel } from './learning-settings'

export const GLOSS_HIGHLIGHT = 'wt-gloss'
const PARAGRAPH_SELECTOR = 'p, li, blockquote, dd, figcaption'
const CODE_SELECTOR = 'code, kbd, samp, pre, var, tt'
const SKIP_SELECTOR =
  'script, style, noscript, textarea, input, [contenteditable=""], [contenteditable="true"], [data-wt-root], [data-wt-bilingual]'
const MIN_CHARS = 80
const MAX_REQUESTS = 12

/** 段落文本：行内代码包进反引号，提示词据此避开它们；返回文本与对应的文本节点区间 */
export function paragraphText(el: Element): {
  text: string
  spans: Array<{ node: Text; start: number; code: boolean }>
} {
  const spans: Array<{ node: Text; start: number; code: boolean }> = []
  let text = ''
  const walker = el.ownerDocument.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  let inCode: Element | null = null
  for (let node = walker.nextNode() as Text | null; node !== null; node = walker.nextNode() as Text | null) {
    const parent = node.parentElement
    if (parent === null || parent.closest(SKIP_SELECTOR) !== null) continue
    const code = parent.closest(CODE_SELECTOR)
    if (code !== inCode) {
      if (inCode !== null) text += '`'
      if (code !== null) text += '`'
      inCode = code
    }
    spans.push({ node, start: text.length, code: code !== null })
    text += node.nodeValue ?? ''
  }
  if (inCode !== null) text += '`'
  return { text: text.replace(/\s+/g, (m) => ' '.repeat(m.length)), spans }
}

/** 词条在段落中的第一处非代码出现，转成 StaticRange；跨节点的不标 */
export function glossRange(el: Element, term: string): StaticRange | undefined {
  const { text, spans } = paragraphText(el)
  let from = 0
  for (;;) {
    const index = text.indexOf(term, from)
    if (index < 0) return undefined
    from = index + 1
    const span = spans.findLast((s) => s.start <= index)
    if (span === undefined || span.code) continue
    const offset = index - span.start
    if (offset + term.length > (span.node.nodeValue ?? '').length) continue
    return new StaticRange({
      startContainer: span.node,
      startOffset: offset,
      endContainer: span.node,
      endOffset: offset + term.length,
    })
  }
}

const OVERLAY_CSS = `
.layer { position: fixed; inset: 0; pointer-events: none; }
.g { position: absolute; transform: translate(-50%, -100%); font: 600 10px/1.2 system-ui, sans-serif; padding: 0 3px; border-radius: 3px;
  color: #1d4ed8; background: color-mix(in srgb, #fff 82%, transparent); white-space: nowrap; max-width: 40vw; overflow: hidden; text-overflow: ellipsis; unicode-bidi: plaintext; }
@media (prefers-color-scheme: dark) { .g { color: #93c5fd; background: color-mix(in srgb, #111 80%, transparent); } }
`
const HIGHLIGHT_CSS = `::highlight(${GLOSS_HIGHLIGHT}) { text-decoration: underline solid 1px color-mix(in srgb, #3b82f6 55%, transparent); text-underline-offset: 2px; }`

interface Placed {
  readonly range: StaticRange
  readonly label: HTMLElement
}

export interface GlossRuntimeOptions {
  readonly reserveChars?: (chars: number) => ((used: number) => void) | undefined
  readonly cancelRequest?: (requestId: string) => void
}

export interface GlossRuntime {
  setLevel(level: GlossLevel): void
  scan(): void
  reset(): void
  dispose(): void
}

export function createGlossRuntime(
  doc: Document = document,
  runtimeOptions: GlossRuntimeOptions = {},
): GlossRuntime | undefined {
  const win = globalThis
  if (
    typeof win.Highlight !== 'function' ||
    typeof win.CSS?.highlights?.set !== 'function' ||
    typeof win.IntersectionObserver !== 'function' ||
    typeof win.StaticRange !== 'function'
  )
    return undefined
  let level: GlossLevel = 'off'
  let epoch = 0
  let requests = 0
  let refused = false
  let frame = 0
  let observing = false
  let scanTimer: ReturnType<typeof setTimeout> | undefined
  let done = new WeakSet<Element>()
  const pending = new Set<Element>()
  const activeRequests = new Set<string>()
  const placed: Placed[] = []
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(HIGHLIGHT_CSS)
  const host = doc.createElement('div')
  host.setAttribute('data-wt-root', '')
  host.style.cssText =
    'all: initial !important; position: fixed !important; inset: 0 !important; pointer-events: none !important; z-index: 2147483646 !important; contain: strict !important;'
  const shadow = host.attachShadow({ mode: 'closed' })
  const style = doc.createElement('style')
  style.textContent = OVERLAY_CSS
  const layer = doc.createElement('div')
  layer.className = 'layer'
  shadow.append(style, layer)

  function position(): void {
    frame = 0
    const live = doc.createRange()
    for (const item of placed) {
      const { startContainer, startOffset, endOffset } = item.range
      if (!startContainer.isConnected) {
        item.label.hidden = true
        continue
      }
      try {
        live.setStart(startContainer, startOffset)
        live.setEnd(startContainer, endOffset)
      } catch {
        item.label.hidden = true
        continue
      }
      const rect = live.getBoundingClientRect()
      const visible = rect.width > 0 && rect.bottom > 0 && rect.top < win.innerHeight
      item.label.hidden = !visible
      if (visible) {
        item.label.style.left = `${Math.round(rect.left + rect.width / 2)}px`
        item.label.style.top = `${Math.round(rect.top - 1)}px`
      }
    }
  }

  function schedule(): void {
    if (frame === 0) frame = win.requestAnimationFrame(position)
  }

  function paint(): void {
    win.CSS.highlights.set(GLOSS_HIGHLIGHT, new win.Highlight(...placed.map((p) => p.range)))
    if (!doc.adoptedStyleSheets.includes(sheet)) doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet]
    if (!host.isConnected) doc.documentElement.append(host)
    schedule()
  }

  function apply(elements: readonly Element[], glosses: readonly GlossItem[][]): void {
    elements.forEach((el, index) => {
      for (const item of glosses[index] ?? []) {
        const range = glossRange(el, item.term)
        if (range === undefined) continue
        const label = doc.createElement('span')
        label.className = 'g'
        label.dir = 'auto'
        label.textContent = item.gloss
        layer.append(label)
        placed.push({ range, label })
      }
    })
    if (placed.length > 0) paint()
  }

  function flush(): void {
    if (level === 'off' || refused || requests >= MAX_REQUESTS || pending.size === 0) return
    const batch = [...pending].slice(0, GLOSS_MAX_PARAGRAPHS)
    const paragraphs = batch.map((el) => paragraphText(el).text.replace(/ +/g, ' ').trim().slice(0, GLOSS_MAX_CHARS))
    const chars = paragraphs.reduce((sum, p) => sum + p.length, 0)
    const settle = runtimeOptions.reserveChars ? runtimeOptions.reserveChars(chars) : () => undefined
    if (settle === undefined) {
      refused = true
      return
    }
    for (const el of batch) pending.delete(el)
    requests += 1
    const requested = level
    const currentEpoch = epoch
    const requestId = createId()
    activeRequests.add(requestId)
    void sendLearningMessage({ type: 'wt:learn-gloss', requestId, level: requested, paragraphs }).then(
      (reply) => {
        activeRequests.delete(requestId)
        if (level !== requested || currentEpoch !== epoch) {
          settle(0)
          return
        }
        if (!reply.ok || reply.glosses === undefined) {
          settle(0)
          refused = true
          return
        }
        settle(chars)
        apply(batch, reply.glosses)
        flush()
      },
      () => {
        activeRequests.delete(requestId)
        settle(0)
      },
    )
  }

  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting || done.has(entry.target)) continue
      done.add(entry.target)
      observer.unobserve(entry.target)
      pending.add(entry.target)
    }
    flush()
    syncMutationObserver()
  })

  const mutationObserver = new MutationObserver(() => {
    if (level === 'off' || doc.hidden || refused || requests >= MAX_REQUESTS) return
    if (scanTimer === undefined) {
      scanTimer = setTimeout(() => {
        scanTimer = undefined
        observeAll()
      }, 250)
    }
  })

  function syncMutationObserver(): void {
    const wantObserve = level !== 'off' && !doc.hidden && !refused && requests < MAX_REQUESTS && doc.body !== null
    if (wantObserve && !observing) {
      mutationObserver.observe(doc.body!, { childList: true, subtree: true, characterData: true })
      observing = true
    } else if (!wantObserve && observing) {
      mutationObserver.disconnect()
      observing = false
    }
  }

  function observeAll(): void {
    if (level === 'off' || doc.hidden) {
      syncMutationObserver()
      return
    }
    for (const el of doc.querySelectorAll(PARAGRAPH_SELECTOR)) {
      if (done.has(el) || el.closest(SKIP_SELECTOR) !== null || el.querySelector(PARAGRAPH_SELECTOR) !== null) continue
      const length = (el.textContent ?? '').trim().length
      if (length >= MIN_CHARS && length <= GLOSS_MAX_CHARS) observer.observe(el)
    }
    syncMutationObserver()
  }

  function clear(): void {
    epoch += 1
    clearTimeout(scanTimer)
    scanTimer = undefined
    mutationObserver.disconnect()
    observing = false
    for (const id of activeRequests) runtimeOptions.cancelRequest?.(id)
    activeRequests.clear()
    observer.disconnect()
    pending.clear()
    placed.length = 0
    layer.textContent = ''
    win.CSS.highlights.delete(GLOSS_HIGHLIGHT)
    doc.adoptedStyleSheets = doc.adoptedStyleSheets.filter((s) => s !== sheet)
    host.remove()
  }

  function onVisibility(): void {
    syncMutationObserver()
    if (!doc.hidden && level !== 'off') {
      observeAll()
      flush()
      schedule()
    }
  }

  win.addEventListener('scroll', schedule, { passive: true, capture: true })
  win.addEventListener('resize', schedule, { passive: true })
  doc.addEventListener('visibilitychange', onVisibility)

  return {
    setLevel(next) {
      if (next === level) return
      clear()
      level = next
      done = new WeakSet()
      refused = false
      requests = 0
      if (next !== 'off') observeAll()
    },
    scan() {
      if (level === 'off') return
      observeAll()
      flush()
      schedule()
    },
    reset() {
      const current = level
      clear()
      done = new WeakSet()
      refused = false
      requests = 0
      if (current !== 'off') observeAll()
    },
    dispose() {
      level = 'off'
      clear()
      win.cancelAnimationFrame(frame)
      win.removeEventListener('scroll', schedule, { capture: true })
      win.removeEventListener('resize', schedule)
      doc.removeEventListener('visibilitychange', onVisibility)
    },
  }
}
