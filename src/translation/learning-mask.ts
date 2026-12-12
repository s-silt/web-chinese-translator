/**
 * 毛玻璃盲读：给本扩展持有的译文节点（双语对照行、字幕译文层等带 MASK_TARGET_ATTR 的节点）加 blur 遮罩。
 * 只往文档/影子根注入一张自有样式表，不改宿主节点；filter 走合成层，不触发重排。
 * 悬停、键盘聚焦或按住 Alt 时显影；点击译文行固定显影（见 bilingual.ts 的点击处理）。
 */
export const MASK_TARGET_ATTR = 'data-wt-mask-target'
export const MASK_REVEAL_ATTR = 'data-wt-mask-reveal'
export const MASK_HOST_ATTR = 'data-wt-masked'
const STYLE_ATTR = 'data-wt-learning-mask'

const TARGET = `.wt-bilingual-line[data-wt-bilingual="1"], [${MASK_TARGET_ATTR}="1"]`

export const MASK_CSS = `
:is(${TARGET}) { filter: blur(5px); transition: filter 120ms ease, opacity 120ms ease; will-change: filter; }
:is(${TARGET}):hover, :is(${TARGET}):focus-visible, :is(${TARGET})[${MASK_REVEAL_ATTR}="1"] { filter: none; }
@media (prefers-reduced-motion: reduce) { :is(${TARGET}) { transition: none; } }
`
export const SHADOW_MASK_CSS = `
:host([${MASK_HOST_ATTR}="1"]) [${MASK_TARGET_ATTR}="1"] { filter: blur(5px); transition: filter 120ms ease, opacity 120ms ease; will-change: filter; cursor: pointer; }
:host([${MASK_HOST_ATTR}="1"]) [${MASK_TARGET_ATTR}="1"]:hover,
:host([${MASK_HOST_ATTR}="1"]) [${MASK_TARGET_ATTR}="1"]:focus-visible,
:host([${MASK_HOST_ATTR}="1"]) [${MASK_TARGET_ATTR}="1"][${MASK_REVEAL_ATTR}="1"] { filter: none; }
@media (prefers-reduced-motion: reduce) { :host([${MASK_HOST_ATTR}="1"]) [${MASK_TARGET_ATTR}="1"] { transition: none; } }
`
const REVEAL_ALL_CSS = `:is(${TARGET}) { filter: none !important; }`

let active = false
let altHeld = false
const styles = new Set<HTMLStyleElement>()
let roots = new WeakSet<Document | ShadowRoot>()
const listeners = new Set<(blurred: boolean) => void>()

function cssText(): string {
  return altHeld ? `${MASK_CSS}${REVEAL_ALL_CSS}` : MASK_CSS
}

function isDocument(node: Node): node is Document {
  return node.nodeType === Node.DOCUMENT_NODE
}

function isShadowRoot(node: Node): node is ShadowRoot {
  return node.nodeType === Node.DOCUMENT_FRAGMENT_NODE && 'host' in node
}

/** 在译文所在的文档或影子根注入遮罩样式（已注入则跳过） */
export function ensureMaskStyle(node: Node): void {
  if (!active) return
  const root = node.getRootNode()
  if (!isDocument(root) && !isShadowRoot(root)) return
  if (roots.has(root)) return
  const doc = isDocument(root) ? root : root.ownerDocument
  const style = doc.createElement('style')
  style.setAttribute(STYLE_ATTR, '1')
  style.textContent = cssText()
  ;(isDocument(root) ? (root.head ?? root.documentElement) : root).appendChild(style)
  styles.add(style)
  roots.add(root)
}

function notify(): void {
  const blurred = active && !altHeld
  for (const listener of listeners) listener(blurred)
}

function refresh(): void {
  const text = cssText()
  for (const style of styles) style.textContent = text
  notify()
}

function onKey(event: KeyboardEvent): void {
  const held = event.type === 'keydown' ? event.key === 'Alt' || event.altKey : event.altKey && event.key !== 'Alt'
  if (held === altHeld) return
  altHeld = held
  refresh()
}

function onBlur(): void {
  if (!altHeld) return
  altHeld = false
  refresh()
}

export function isMaskActive(): boolean {
  return active
}

export function isMaskBlurred(): boolean {
  return active && !altHeld
}

/** 供闭合 ShadowRoot 与 Document PiP 订阅遮罩显隐状态 */
export function subscribeLearningMask(listener: (blurred: boolean) => void): () => void {
  listeners.add(listener)
  listener(isMaskBlurred())
  return () => {
    listeners.delete(listener)
  }
}

/** 在置顶小窗等额外窗口上同步监听 Alt 显影键 */
export function bindMaskWindow(win: Window): () => void {
  win.addEventListener('keydown', onKey, true)
  win.addEventListener('keyup', onKey, true)
  win.addEventListener('blur', onBlur)
  return () => {
    win.removeEventListener('keydown', onKey, true)
    win.removeEventListener('keyup', onKey, true)
    win.removeEventListener('blur', onBlur)
  }
}

/** 开关遮罩；关闭时移除全部自有样式与监听 */
export function setLearningMask(enabled: boolean, doc: Document = document): void {
  if (enabled === active) return
  active = enabled
  const win = doc.defaultView
  if (enabled) {
    win?.addEventListener('keydown', onKey, true)
    win?.addEventListener('keyup', onKey, true)
    win?.addEventListener('blur', onBlur)
    ensureMaskStyle(doc)
    for (const line of doc.querySelectorAll(TARGET)) ensureMaskStyle(line)
    notify()
    return
  }
  win?.removeEventListener('keydown', onKey, true)
  win?.removeEventListener('keyup', onKey, true)
  win?.removeEventListener('blur', onBlur)
  altHeld = false
  for (const style of styles) style.remove()
  styles.clear()
  roots = new WeakSet()
  notify()
}

/** 点击译文行：遮罩开启时切换固定显影，返回 true 表示已处理 */
export function toggleMaskReveal(line: HTMLElement): boolean {
  if (!active) return false
  if (line.getAttribute(MASK_REVEAL_ATTR) === '1') line.removeAttribute(MASK_REVEAL_ATTR)
  else line.setAttribute(MASK_REVEAL_ATTR, '1')
  return true
}
