import { PENDING_FRAMEWORK_ROOT } from '../core/framework-ownership'
import { EDITOR_SELECTORS, FORM_UI_ATTRIBUTES, isEditorMarker } from '../shared/editor-surface'
import { isColabContent, isColabDocument } from '../core/selectors'
import {
  joinsWithoutSpaces,
  looksLikeTargetLanguage,
  type SourceLanguage,
  type TargetLanguage,
} from './target-language'
import { liveControls, liveSelectors, liveSite } from './live-source'
import { isModelNoise } from './video-model-noise'

const FIXED_CONTROL_SELECTOR =
  'button,a,label,h1,h2,h3,h4,h5,h6,th,summary,legend,[role="button"],[role="link"],[role="tab"],[role="menuitem"],[role="menuitemcheckbox"],[role="menuitemradio"],[role="treeitem"],[role="option"],[role="heading"],[role="checkbox"],[role="radio"],[role="switch"]'
const FIXED_NAVIGATION_SELECTOR =
  'nav,header,[role="navigation"],[role="menu"],[role="menubar"],[role="tablist"],[role="tree"],[role="listbox"],[role="toolbar"]'
const FIXED_OTHER_REGION_SELECTOR = 'aside,[role="dialog"]'
export const FIXED_UI_SELECTOR = `${FIXED_CONTROL_SELECTOR},${FIXED_NAVIGATION_SELECTOR},${FIXED_OTHER_REGION_SELECTOR}`

export const FIXED_EXCLUDE_SELECTOR = '.prose,.markdown,.markdown-body,[data-message-id],[data-message-author-role]'

const protectedTags = 'script,style,noscript,code,pre,select,option,svg,math,canvas,iframe'
const excludedTags = new Set(`input,textarea,${protectedTags}`.split(','))
const PROTECTED_CONTENT_SELECTOR = `${protectedTags},${EDITOR_SELECTORS.join(',')},[translate="no"],.notranslate,[data-sensitive],[data-wt-root],.ytp-caption-window-container,.player-timedtext,.player-timedtext-text-container,.bpx-player-subtitle-wrap,.bilibili-player-video-subtitle`
export const GENERAL_EXCLUDE_SELECTOR = `input,textarea,${PROTECTED_CONTENT_SELECTOR},${PENDING_FRAMEWORK_ROOT}`
export const FIXED_ATTRIBUTES: readonly string[] = FORM_UI_ATTRIBUTES

/** 单条发给模型的文本上限；更长的文本节点按 splitLongText 分段。 */
export const MAX_MODEL_TEXT = 1500

const SENTENCE_END = /[.!?;:…。！？；：][)\]"'”’）】》」』]*$/

export interface LongTextChunks {
  readonly chunks: readonly string[]
  /** chunks[i] 与 chunks[i + 1] 之间的原始空白，长度比 chunks 少 1。 */
  readonly separators: readonly string[]
}

function findCut(text: string, limit: number): { end: number; next: number } {
  let sentence = -1
  let space = -1
  for (const match of text.slice(0, limit + 1).matchAll(/\s+/g)) {
    const start = match.index
    if (start === 0) continue
    space = start
    if (
      start >= limit / 2 &&
      (match[0].includes('\n') || SENTENCE_END.test(text.slice(Math.max(0, start - 8), start)))
    ) {
      sentence = start
    }
  }
  const cut = sentence >= 0 ? sentence : space
  if (cut >= 0) {
    const rest = text.slice(cut)
    return { end: cut, next: cut + (rest.length - rest.trimStart().length) }
  }
  // 没有空白：硬切，但不拆开代理对
  const code = text.charCodeAt(limit - 1)
  const end = code >= 0xd800 && code <= 0xdbff ? limit - 1 : limit
  return { end, next: end }
}

/** 按句子、其次按空白把长文本切成不超过 limit 的分段；相同原文总得到相同分段，重试可命中缓存。 */
export function splitLongText(text: string, limit = MAX_MODEL_TEXT): LongTextChunks {
  if (!Number.isSafeInteger(limit) || limit < 2) throw new RangeError('分段上限必须是至少 2 的安全整数')
  const chunks: string[] = []
  const separators: string[] = []
  let rest = text.trim()
  while (rest.length > limit) {
    const { end, next } = findCut(rest, limit)
    chunks.push(rest.slice(0, end))
    separators.push(rest.slice(end, next))
    rest = rest.slice(next)
  }
  chunks.push(rest)
  return { chunks, separators }
}

/** 拼接分段译文：换行照旧保留；中文相邻处不留原文的单词间空格。 */
const TIGHT_SCRIPT_OR_FULLWIDTH =
  /[\u0e00-\u0e7f\u3001-\u303f\u3040-\u30ff\u31f0-\u31ff\u3400-\u9fff\uac00-\ud7af\uff01-\uffef\uff66-\uff9f]/

const LINE_BREAK_RE = /[\r\n\u2028\u2029]/u

export function joinTranslatedChunks(
  parts: readonly string[],
  separators: readonly string[],
  language: TargetLanguage,
): string {
  const tight = joinsWithoutSpaces(language)
  return parts.reduce((joined, part, index) => {
    const separator = separators[index - 1] ?? ''
    if (LINE_BREAK_RE.test(separator)) return joined + separator + part
    const adjacent =
      TIGHT_SCRIPT_OR_FULLWIDTH.test(joined.slice(-1)) || TIGHT_SCRIPT_OR_FULLWIDTH.test(part.slice(0, 1))
    return joined + (tight && adjacent ? '' : separator) + part
  }, '')
}

export function isModelCandidateText(
  text: string,
  language: TargetLanguage,
  sourceLanguage: SourceLanguage = 'auto',
): boolean {
  const trimmed = text.trim()
  if (trimmed === '') return false
  if (!/\p{L}/u.test(trimmed)) return false
  if (/^https?:\/\/\S+$/i.test(trimmed)) return false
  if (/^[\w.-]+\.[a-z]{2,}(\/\S*)?$/i.test(trimmed)) return false
  if (sourceLanguage === language) return false
  if (sourceLanguage === 'auto' && looksLikeTargetLanguage(trimmed, language)) return false
  return !isModelNoise(trimmed)
}

export const FIXED_INLINE_WRAP = 'span,b,strong,i,em,small'

const FIXED_LAYOUT_WRAP = `${FIXED_INLINE_WRAP},div,li,ul,ol`
const MAX_FIXED_UI_DEPTH = 16
function isCompactPointerControl(element: Element): boolean {
  if (!element.matches('div,span,li') || element.childElementCount > 8) return false
  const pointer =
    element.classList.contains('cursor-pointer') ||
    (element instanceof HTMLElement && element.style.cursor === 'pointer') ||
    element.hasAttribute('onclick')
  if (!pointer) return false
  if (closestComposed(element, 'article,blockquote,[role="article"]') !== null) return false
  const walker = element.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode: (node) =>
      node instanceof Element && node.matches('svg,kbd') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  })
  let visited = 0
  let characters = 0
  let paragraphs = 0
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    if (++visited > 32) return false
    if (node instanceof Element) {
      if (!node.matches(`${FIXED_INLINE_WRAP},div,p`)) return false
      if (node.tagName === 'P' && ++paragraphs > 1) return false
    } else if (node instanceof Text) {
      characters += node.data.length
      if (characters > 200) return false
    }
  }
  return characters > 0 || element.hasAttribute('aria-label') || element.hasAttribute('title')
}
export function isFixedUiElement(element: Element): boolean {
  return element.matches(FIXED_UI_SELECTOR) || isColabControl(element) || isCompactPointerControl(element)
}

function isColabControl(element: Element): boolean {
  return (
    isColabDocument(element.ownerDocument) &&
    element.matches(
      'colab-toolbar-button,colab-run-button,colab-menu-button,md-icon-button,md-text-button,md-menu-item',
    )
  )
}
export function fixedUiContext(element: Element): boolean {
  // The dictionary surface checks (including composed prose ancestry) remain at both call sites.
  const tag = localNameGetter?.call(element)
  if (
    (tag === 'button' && typeof HTMLButtonElement !== 'undefined' && element instanceof HTMLButtonElement) ||
    (tag === 'a' && typeof HTMLAnchorElement !== 'undefined' && element instanceof HTMLAnchorElement)
  )
    return true
  let current: Element | null = element
  let paragraph = false
  for (let depth = 0; current !== null && depth < MAX_FIXED_UI_DEPTH; depth += 1) {
    if (current.matches(FIXED_CONTROL_SELECTOR) || isColabControl(current) || isCompactPointerControl(current))
      return true
    if (current.matches(FIXED_NAVIGATION_SELECTOR)) return true
    if (current.matches(FIXED_OTHER_REGION_SELECTOR)) return !paragraph
    if (current.tagName === 'P') paragraph = true
    else if (!current.matches(FIXED_LAYOUT_WRAP)) return false
    const root = current.getRootNode()
    current = current.parentElement ?? (root instanceof ShadowRoot ? root.host : null)
  }
  return false
}

const DEVIN_REVIEW_PATH = /^\/(?:org\/[^/]+\/)?settings\/review\/?$/

// Review settings render some static UI text in plain layout elements.
const DEVIN_REVIEW_FIXED_COPY = new Set([
  'Choose how Devin analyzes pull requests, what it approves, and how analysis is billed.',
  'Custom reviewers',
  'Autoapprover',
  'Automatic analysis',
  'Automatically analyze matching PRs across all repositories.',
  'Add repositories or users',
  'GitHub organization',
  'Only once after PR is ready',
  'Normal effort',
  'Originated by Devin · all repositories',
  'Post findings to GitHub',
  'Devin Review posts its findings as comments on your pull requests',
  'Bugs',
  'Likely errors or incorrect behavior in the code',
  'Flags',
  'Potential issues worth a closer look before merging',
  'Notes',
  'Informational observations that may not require action',
  'Git provider interaction',
  'Let Devin Review edit the PR description',
  'Off keeps your description untouched. On GitHub, Devin shows its link and status in one PR comment instead.',
  'Post CI check',
  'Posts a Devin Review commit status on the pull request for each analysis',
  "When the check turns green. To block merges on it, mark it as required in your repository's branch rules.",
  'Pick your default price-performance tradeoff.',
  'Manual and automatic analyses use this effort level by default.',
  'Files and instructions Devin reads when analyzing a pull request',
  'Repository file',
  'Applies to all repositories',
  'Common rule files',
])

const DEVIN_REVIEW_RULE_LIST_COPY = new Set(['are also read', 'Default'])
const DEVIN_REVIEW_CONTROL_COPY = new Set([
  'Filter Rules',
  'Analyze',
  'Devin automatically analyzes matching pull requests.',
  'Passing condition',
  'Reviewer finishes',
  'Analysis effort',
  'Default effort level',
  'Ultra effort',
  'Context',
  'Add context',
])
const DEVIN_REVIEW_ROW_COPY = new Set([
  'GitHub organization',
  'Only once after PR is ready',
  'Normal effort',
  'Originated by Devin · all repositories',
])

export function isDevinReviewRoute(page: Pick<URL, 'origin' | 'pathname'>): boolean {
  return page.origin === 'https://app.devin.ai' && DEVIN_REVIEW_PATH.test(page.pathname)
}

export function isDevinReviewEntry(text: string): boolean {
  return (
    DEVIN_REVIEW_FIXED_COPY.has(text) || DEVIN_REVIEW_RULE_LIST_COPY.has(text) || DEVIN_REVIEW_CONTROL_COPY.has(text)
  )
}

export function isDevinReviewRowName(element: Element, source: string): boolean {
  if (DEVIN_REVIEW_ROW_COPY.has(source.trim())) return false
  const page = element.ownerDocument.location
  return page !== null && isDevinReviewRoute(page) && closestComposed(element, 'tr,[role="row"]') !== null
}

function isDevinReviewContext(element: Element): boolean {
  const page = element.ownerDocument.location
  return (
    page !== null &&
    isDevinReviewRoute(page) &&
    closestComposed(element, 'article,blockquote,[role="article"]') === null
  )
}

export function fixedTextContext(element: Element, source: string): boolean {
  if (isDevinReviewRowName(element, source)) return false
  if (fixedUiContext(element)) return true
  const text = source.trim()
  if (isOverlayCaption(element, text)) return true
  return (
    ((DEVIN_REVIEW_FIXED_COPY.has(text) && element.matches('div,p,span')) ||
      (DEVIN_REVIEW_RULE_LIST_COPY.has(text) && element.matches('li span'))) &&
    isDevinReviewContext(element)
  )
}

/** Radix renders a visible caption and a sibling accessible copy. Match a whole caption,
 * never an isolated word inside prose or a fragment of a toast description. */
function isOverlayCaption(element: Element, text: string): boolean {
  const parent = element.parentElement
  if (!parent || element.firstElementChild || !text) return false
  const tip =
    element.getAttribute('role') === 'tooltip' ? element : parent.getAttribute('role') === 'tooltip' ? parent : null
  if (tip) return tip.textContent?.trim() === text
  if (
    element.hasAttribute('data-title') &&
    parent.hasAttribute('data-content') &&
    parent.parentElement?.hasAttribute('data-sonner-toast')
  )
    return element.textContent?.trim() === text
  if (
    (element.localName === 'p' || element.localName === 'span') &&
    parent.parentElement?.hasAttribute('data-radix-popper-content-wrapper') &&
    parent.querySelector(':scope > [role="tooltip"]')
  )
    return element.textContent?.trim() === text
  return false
}

export function canTranslateFixedAriaLabel(element: Element): boolean {
  if (element.localName === 'colab-left-pane') {
    return (
      element.ownerDocument.location?.origin === 'https://colab.research.google.com' &&
      element.getAttribute('role') === 'complementary' &&
      element.getAttribute('aria-label') === 'left pane'
    )
  }
  return (
    element.matches('section,form') &&
    element.getAttribute('aria-label') === 'Automatic analysis' &&
    isDevinReviewContext(element)
  )
}

export function canTranslateFixedFormAttributes(element: Element): boolean {
  if (!element.matches('input:not([type="password" i]):not([type="hidden" i]),textarea')) return false
  if (element instanceof HTMLElement && element.isContentEditable) return false
  if (isColabContent(element, closestComposed)) return false
  const live = liveExclusion(element.ownerDocument)
  if (live && closestComposed(element, live)) return false
  return (
    closestComposed(
      element,
      `[data-wt-bilingual="1"],${PROTECTED_CONTENT_SELECTOR},${PENDING_FRAMEWORK_ROOT},${FIXED_EXCLUDE_SELECTOR}`,
    ) === null
  )
}

const parentElGetter =
  typeof Node !== 'undefined' ? Object.getOwnPropertyDescriptor(Node.prototype, 'parentElement')?.get : undefined
const assignedSlotGetter =
  typeof Element !== 'undefined' ? Object.getOwnPropertyDescriptor(Element.prototype, 'assignedSlot')?.get : undefined
const nativeGetRootNode = typeof Node !== 'undefined' ? Node.prototype.getRootNode : undefined
const nativeClosest = typeof Element !== 'undefined' ? Element.prototype.closest : undefined
const nativeMatches = typeof Element !== 'undefined' ? Element.prototype.matches : undefined
const excludedSurface = `[data-wt-bilingual="1"],${GENERAL_EXCLUDE_SELECTOR}`
const attributesGetter =
  typeof Element !== 'undefined' ? Object.getOwnPropertyDescriptor(Element.prototype, 'attributes')?.get : undefined
const localNameGetter =
  typeof Element !== 'undefined' ? Object.getOwnPropertyDescriptor(Element.prototype, 'localName')?.get : undefined

/** closest() 跨 open ShadowRoot 与 slot 上溯：host、assignedSlot 或更外层祖先命中也算排除（保守：跨层受限时视为命中）。 */
export function closestComposed(element: Element, selector: string): Element | null {
  const queue: Element[] = [element]
  const seen = new Set<Element>()
  for (let i = 0; i < queue.length; i++) {
    if (seen.size >= 128) return element
    const current = queue[i]!
    if (seen.has(current)) continue
    seen.add(current)
    let match: Element | null
    try {
      match = nativeClosest ? nativeClosest.call(current, selector) : current.closest(selector)
    } catch {
      match = null
    }
    if (match !== null) return match
    for (
      let cursor: Element | null = current;
      cursor !== null;
      cursor = parentElGetter
        ? parentElGetter.call(cursor)
        : cursor.parentNode instanceof Element
          ? cursor.parentNode
          : null
    ) {
      const slot = assignedSlotGetter ? assignedSlotGetter.call(cursor) : cursor.assignedSlot
      if (slot instanceof Element) queue.push(slot)
    }
    const root = nativeGetRootNode ? nativeGetRootNode.call(current) : current.getRootNode()
    if (root instanceof ShadowRoot && root.host instanceof Element) queue.push(root.host)
  }
  return null
}

export function isExcludedElement(element: Element, text?: Text): boolean {
  return createSurfaceCheck()(element, text)
}

const liveExclusions = new WeakMap<Document, { url: string; selector: string; expires: number }>()
export function invalidateLiveExclusions(doc: Document): void {
  liveExclusions.delete(doc)
}
function liveExclusion(doc: Document): string {
  const url = doc.location?.href
  if (!url) return ''
  const cached = liveExclusions.get(doc)
  if (cached?.url === url && (cached.expires === Infinity || performance.now() < cached.expires)) return cached.selector
  const site = liveSite(url, doc)
  const extra =
    site === 'spaces'
      ? ',[data-testid="audioSpacePlayer"],[data-testid="SpaceDock"],[data-testid="SpaceParticipants"],[data-testid="DMDrawer"]'
      : site === 'discord'
        ? ',[data-testid="voice-call"],[data-testid="voice-panel"],[data-list-id="chat-messages"],[class*="voiceConnection_"]'
        : site === 'podcast'
          ? ',audio,[data-podcast-player],[data-testid="episode-player"]'
          : ''
  const selector = site ? liveSelectors[site].root + ',' + liveControls + extra : ''
  // YouTube can announce live status after a watch page mounts. All other decisions depend only on the route.
  const expires = /\.youtube\.com\/watch\?/.test(url) ? performance.now() + 250 : Infinity
  liveExclusions.set(doc, { url, selector, expires })
  return selector
}
function excludedHere(element: Element): boolean {
  const live = liveExclusion(element.ownerDocument)
  if (live && (nativeMatches ?? Element.prototype.matches).call(element, live)) return true
  const tag: string = localNameGetter ? localNameGetter.call(element) : element.localName
  if (excludedTags.has(tag)) return true
  const attributes: NamedNodeMap = attributesGetter ? attributesGetter.call(element) : element.attributes
  for (let i = 0; i < attributes.length; i++) {
    const attribute = attributes[i]!
    const name = attribute.name
    if (isEditorMarker(name, attribute.value)) return true
    // The browser resolves HTML case folding, quirks-mode class selectors and Catalyst ancestry.
    // Only elements carrying a possible surface marker need to invoke its selector engine.
    if (name === 'class') {
      if (
        !/notranslate|ytp-caption-window-container|player-timedtext|bpx-player-subtitle|bilibili-player-video-subtitle/i.test(
          attribute.value,
        ) &&
        !(element.ownerDocument.compatMode === 'BackCompat' && /editor|mirror|tiptap|xterm/i.test(attribute.value))
      )
        continue
    } else if (
      name !== 'translate' &&
      name !== 'data-sensitive' &&
      name !== 'data-wt-root' &&
      name !== 'data-wt-bilingual' &&
      name !== 'data-target'
    )
      continue
    if (nativeMatches ? nativeMatches.call(element, excludedSurface) : element.matches(excludedSurface)) return true
    break
  }
  return (element instanceof HTMLElement && element.isContentEditable) || isColabContent(element, closestComposed)
}

function projectedSlot(element: Element): HTMLSlotElement | null {
  return assignedSlotGetter ? assignedSlotGetter.call(element) : element.assignedSlot
}

/** The light parent has already passed the current walk. A slot has independent composed ancestry. */
export function isExcludedChild(element: Element): boolean {
  if (excludedHere(element)) return true
  const slot = projectedSlot(element)
  return Boolean(slot && isExcludedElement(slot))
}

/** Recheck arbitrary queued nodes as one synchronous batch. Test each shared ancestor once,
 * from the root downward. A protected ancestor also shields descendants queued before a move. */
export function createSurfaceCheck(): (element: Element, text?: Text) => boolean {
  const known = new WeakMap<Element, boolean>()
  function check(element: Element, projections = 0): boolean {
    if (projections >= 128) return true
    const path: Element[] = []
    let current: Element | null = element
    let blocked = false
    while (current) {
      const cached = known.get(current)
      if (cached !== undefined) {
        blocked = cached
        break
      }
      path.push(current)
      const parent: Element | null = parentElGetter ? parentElGetter.call(current) : current.parentElement
      if (parent) current = parent
      else {
        // The parent of a shadow tree's top-level element is its ShadowRoot, even when detached.
        const parentNode: Node | null = current.parentNode
        current = parentNode instanceof ShadowRoot ? parentNode.host : null
      }
    }
    for (let i = path.length - 1; i >= 0; i--) {
      const item = path[i]!
      if (!blocked) {
        const slot = projectedSlot(item)
        blocked = excludedHere(item) || Boolean(slot && check(slot, projections + 1))
      }
      known.set(item, blocked)
    }
    return blocked
  }
  return (element, text) => check(element) || Boolean(text?.assignedSlot && check(text.assignedSlot))
}

export function isFixedExcludedElement(element: Element, text?: Text): boolean {
  return isExcludedElement(element, text) || closestComposed(element, FIXED_EXCLUDE_SELECTOR) !== null
}
