/** 译文的阅读方向取自文字本身，每段单独处理混合书写方向（用于扩展自有节点）。 */
export function setTranslationDirection(element: HTMLElement): void {
  element.dir = 'auto'
  element.style.unicodeBidi = 'plaintext'
}

const STRONG_RTL = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC\u200F]/
const RTL_TARGETS = new Set(['ar', 'he', 'fa'])

/** 仅当目标语言为 RTL、原/译文含强 RTL 字符，或宿主祖先显式声明 dir="rtl" 时，才需要改写宿主块方向。 */
export function needsHostDirection(
  block: HTMLElement,
  nodes: readonly Text[],
  targetLanguage?: string,
  extraText?: string,
): boolean {
  if (targetLanguage !== undefined && RTL_TARGETS.has(targetLanguage)) return true
  if (extraText !== undefined && STRONG_RTL.test(extraText)) return true
  for (const node of nodes) {
    if (STRONG_RTL.test(node.data)) return true
  }
  for (let current: HTMLElement | null = block; current !== null; current = current.parentElement) {
    const dir = current.getAttribute('dir')?.toLowerCase()
    if (dir === 'rtl') return true
    if (dir === 'ltr') break
  }
  return false
}

interface PageDirection {
  readonly dir: string | null
  readonly bidi: string
  readonly priority: string
  readonly hadStyle: boolean
  users: number
}

// One paragraph can belong to several translated Text nodes, or to both hover and page translation.
const pageDirections = new WeakMap<HTMLElement, PageDirection>()

function acquireDirection(block: HTMLElement): () => void {
  let previous = pageDirections.get(block)
  if (!previous) {
    previous = {
      dir: block.getAttribute('dir'),
      bidi: block.style.unicodeBidi,
      priority: block.style.getPropertyPriority('unicode-bidi'),
      hadStyle: block.hasAttribute('style'),
      users: 0,
    }
    pageDirections.set(block, previous)
    setTranslationDirection(block)
  }
  previous.users++
  return () => {
    if (--previous.users > 0) return
    pageDirections.delete(block)
    if (block.getAttribute('dir') === 'auto') {
      if (previous.dir === null) block.removeAttribute('dir')
      else block.setAttribute('dir', previous.dir)
    }
    if (block.style.unicodeBidi === 'plaintext' && !block.style.getPropertyPriority('unicode-bidi')) {
      block.style.setProperty('unicode-bidi', previous.bidi, previous.priority)
      if (!previous.hadStyle && block.getAttribute('style') === '') block.removeAttribute('style')
    }
  }
}

export function acquireBlockDirection(
  block: HTMLElement,
  nodes: readonly Text[],
  targetLanguage?: string,
  extraText?: string,
): (() => void) | undefined {
  if (!needsHostDirection(block, nodes, targetLanguage, extraText)) return undefined
  const releaseBlock = acquireDirection(block)
  if (nodes.length === 1 && nodes[0]!.parentElement === block) return releaseBlock
  // An inline bdo or explicit dir still controls its own translated text inside a plaintext block.
  const boundaries = new Set<HTMLElement>()
  for (const node of nodes) {
    for (let parent = node.parentElement; parent && parent !== block; parent = parent.parentElement) {
      if (parent.matches('bdo,bdi,[dir]')) boundaries.add(parent)
    }
  }
  if (!boundaries.size) return releaseBlock
  const releases = Array.from(boundaries, acquireDirection)
  return () => {
    for (const release of releases) release()
    releaseBlock()
  }
}

// Generated captions have no DOM node for dir=auto. Give the pseudo-element its own
// plaintext paragraph, without setting the direction of the host's source text.
const captionSheets = new WeakMap<Document | ShadowRoot, { sheet: CSSStyleSheet; users: number }>()

export function acquireCaptionDirection(host: Element): (() => void) | undefined {
  const root = host.getRootNode()
  const view = host.ownerDocument.defaultView
  if (!(root instanceof Document || root instanceof ShadowRoot) || !view) return
  let shared = captionSheets.get(root)
  if (!shared) {
    try {
      const sheet = new view.CSSStyleSheet()
      sheet.replaceSync('[data-wt-caption-before]::before,[data-wt-caption-after]::after{unicode-bidi:plaintext}')
      root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet]
      shared = { sheet, users: 0 }
    } catch {
      return
    }
    captionSheets.set(root, shared)
  }
  shared.users++
  let removed = false
  return () => {
    if (removed) return
    removed = true
    if (--shared.users === 0) {
      root.adoptedStyleSheets = root.adoptedStyleSheets.filter((sheet) => sheet !== shared.sheet)
      captionSheets.delete(root)
    }
  }
}
