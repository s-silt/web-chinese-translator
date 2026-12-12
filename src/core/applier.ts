import { isPendingFrameworkRoot, PENDING_FRAMEWORK_ROOT } from './framework-ownership'
import { inEditor, isFormUiAttribute, isNativeField } from '../shared/editor-surface'
import { textOwnership } from '../shared/text-ownership'
import {
  applyAttributeRules,
  compileAttributeRules,
  EMPTY_ATTRIBUTE_RULES,
  type AttributeRuleSet,
} from './attribute-rules'
import { SHOW_ELEMENT, SHOW_TEXT, TEXT_NODE, TIME_TAGS, childTexts, isTextNode, titleElement } from './dom'
import { createTextFit, type TextFit } from './fit'
import { hasLatin, hasNonSpace, isSpaceOnly } from './text'
import {
  CODE_CONTAINER_SELECTORS,
  EXIT_SELECTORS,
  IGNORE_SELECTORS,
  IGNORE_TAGS,
  LABEL_DESCRIPTION_SELECTORS,
  LABEL_SELECTORS,
  LIST_NAME_SELECTORS,
  MIRROR_ATTRIBUTES,
  MIRROR_SELECTOR,
  REENTRY_SELECTORS,
  SKIP_TAG_RELEASE_SELECTORS,
  TRANSLATABLE_ATTRIBUTES,
} from './ignore'
import { createInlineFragments, isFullPunct, isHalfPunct, kbdSpans, sentenceOf, type InlineFragments } from './inline'
import { normalizeText, type Matcher } from './matcher'
import { detectPages } from './page'
import { createPositionMemo, type PositionMemo } from './position-memo'
import { CONTESTED, createRecordStore, type Contested, type RecordStore } from './records'
import {
  beginSelectorRound,
  compileIgnoreIndex,
  elementMatches,
  endSelectorRound,
  safeMatches,
  splitSelectorList,
  type IgnoreIndex,
} from './selectors'
import { createTimeText, type TimeText } from './time-text'
import { translateTitleText } from './title'
import type { LabelPart, PageKey } from './types'
import { createUntranslatedBuffer, isSensitivePath, type UntranslatedBuffer } from './untranslated'

export interface TranslatorFeatures {
  /** <relative-time> 等时间元素改用中文格式 */
  readonly translateTime: boolean
  /** 翻译标签页标题 */
  readonly translateTitle: boolean
  /** 收集未翻译文本（诊断用，仅测试启用，见 core/untranslated） */
  readonly collectUntranslated: boolean
}

export interface TranslatorHost {
  readonly document: Document
  readonly location: Location
  readonly MutationObserver: typeof MutationObserver
  readonly performance?: { now(): number }
}

export interface TranslatorOptions extends Partial<TranslatorFeatures> {
  readonly matcher: Matcher
  readonly host?: TranslatorHost
  readonly resolvePages?: (location: Location) => readonly PageKey[]
  readonly onLocationChange?: (href: string) => void
  readonly maxUntranslated?: number
  readonly timeLang?: string
}

export const TIME_LANG = 'zh-CN'
export const TIME_ATTRIBUTES: readonly string[] = ['lang', 'prefix', 'hour-cycle']
const HOUR_CYCLES: ReadonlySet<string> = new Set(['h11', 'h12', 'h23', 'h24'])

export function defaultHourCycle(locales: string | readonly string[]): string | undefined {
  try {
    return new Intl.DateTimeFormat(locales as string | string[], { hour: 'numeric' }).resolvedOptions().hour12 === true
      ? 'h12'
      : 'h23'
  } catch {
    return undefined
  }
}

const TIME_SELECTOR = [...TIME_TAGS].join(', ')
export const SKIP_TAGS: ReadonlySet<string> = new Set([...[...IGNORE_TAGS].map((t) => t.toLowerCase()), 'head'])
const SKIP_TAG_SELECTOR = [...SKIP_TAGS, ...TIME_TAGS].join(', ')
export const REENTRY_SELECTOR = REENTRY_SELECTORS.join(', ')
const RELEASE_SELECTOR = SKIP_TAG_RELEASE_SELECTORS.join(', ')
export const HARD_SKIP_SELECTOR = [
  SKIP_TAG_SELECTOR,
  ...EXIT_SELECTORS,
  ...CODE_CONTAINER_SELECTORS,
  PENDING_FRAMEWORK_ROOT,
].join(', ')
export const EXIT_SELECTOR = EXIT_SELECTORS.join(', ')
export const LABEL_SELECTOR = LABEL_SELECTORS.join(', ')
export const TRANSLATABLE: ReadonlySet<string> = new Set(TRANSLATABLE_ATTRIBUTES)
export const MIRROR: ReadonlySet<string> = new Set(MIRROR_ATTRIBUTES)
const UNMERGEABLE_TAGS: ReadonlySet<string> = new Set(['a', 'button', 'input', 'select', ...SKIP_TAGS, ...TIME_TAGS])
const STRUCTURAL_RE = /:has\(|:empty|-child|-of-type|\+|~(?!=)/

interface StaticLabelIndices {
  readonly labelIndex: IgnoreIndex
  readonly descriptionIndex: IgnoreIndex
  readonly listIndex: IgnoreIndex
  readonly hardSkipIndex: IgnoreIndex
}

interface CompiledIgnoreState {
  readonly ignore: IgnoreIndex
  readonly structuralSelector: string
  readonly attributeRules: AttributeRuleSet
  readonly mergeIndex: IgnoreIndex
  readonly inlineEnabled: boolean
  readonly labelsEnabled: boolean
  readonly skipSelector: string
}

const EMPTY_IGNORE_INDEX: IgnoreIndex = {
  selector: '',
  invalid: [],
  byClass: new Map(),
  byId: new Map(),
  byValue: new Map(),
  byAttribute: new Map(),
  byTag: new Map(),
  universal: [],
}
const STATIC_LABEL_CACHE = new WeakMap<object, StaticLabelIndices>()
const COMPILED_IGNORE_CACHE = new WeakMap<Matcher, WeakMap<object, Map<string, CompiledIgnoreState>>>()

function docCacheKey(doc: Document): object {
  const proto = Object.getPrototypeOf(doc) as object | null
  return proto !== null && proto !== Object.prototype ? proto : doc
}

export type WalkMode = 'translate' | 'retranslate'

export interface EngineState {
  readonly doc: Document
  readonly host: TranslatorHost
  readonly resolvePages: () => readonly PageKey[]
  readonly onLocationChange?: (href: string) => void
  readonly records: RecordStore
  readonly ownership: ReturnType<typeof textOwnership>
  readonly untranslated: UntranslatedBuffer
  readonly labelIndex: IgnoreIndex
  readonly descriptionIndex: IgnoreIndex
  readonly listIndex: IgnoreIndex
  readonly hardSkipIndex: IgnoreIndex
  readonly sensitiveNodes: WeakSet<Node>
  readonly hourCycles: Map<string, string | undefined>
  browserHourCycle: string | undefined
  matcher: Matcher
  timeLang: string
  features: TranslatorFeatures
  active: boolean
  pages: readonly PageKey[]
  pagesKey: string
  lastHref: string
  ignore: IgnoreIndex
  structuralSelector: string
  attributeRules: AttributeRuleSet
  mergeIndex: IgnoreIndex
  mergedRegions: Map<Element, boolean>
  releasedRegions: Set<Element>
  mergedOnce: WeakSet<Element>
  roundSources: Map<Text, string | Contested> | null
  inlineEnabled: boolean
  labelsEnabled: boolean
  skipSelector: string
  observer: MutationObserver | null
  batches: number
  textMisses: WeakMap<Text, string>
  attributeMisses: WeakMap<Element, Map<string, string>>
  collectHere: boolean
  visitedSensitive: boolean
  mirrorPending: Element[] | null
  rejectedPending: Element[] | null
  fitting: TextFit
  inline: InlineFragments
  timePositions: PositionMemo
  timeText: TimeText
  scanHooks?: {
    walk(root: Element, mode: WalkMode, inSkipped?: boolean): void
    walkSubtree(root: Element, mode: WalkMode, merged: Element | null): void
    translateLabelsAt(element: Element): void
    collecting(mode: WalkMode, task: () => void, root?: Element): void
  }
  discoverHydrationRoot?: (element: Element) => boolean
}

export function closestOf(element: Element, selector: string): Element | null {
  try {
    return element.closest(selector)
  } catch {
    return null
  }
}

export function isReleasedTag(element: Element): boolean {
  const tag = element.localName
  if (tag !== 'pre' && tag !== 'svg') return false
  return RELEASE_SELECTOR !== '' && safeMatches(element, RELEASE_SELECTOR)
}

export function isReentry(element: Element): boolean {
  return (
    safeMatches(element, REENTRY_SELECTOR) &&
    !(element.parentElement && closestOf(element.parentElement, HARD_SKIP_SELECTOR))
  )
}

export function isMirrorElement(element: Element): boolean {
  return MIRROR_ATTRIBUTES.some((name) => element.hasAttribute(name)) && safeMatches(element, MIRROR_SELECTOR)
}

function meaningfulCount(sources: readonly string[]): number {
  let count = 0
  for (const source of sources) if (hasNonSpace(source)) count++
  return count
}

export function createEngineState(options: TranslatorOptions): EngineState {
  const host = options.host ?? (globalThis as unknown as TranslatorHost)
  const doc = host.document
  const clock = (): number => host.performance?.now() ?? Date.now()
  const resolveFn = options.resolvePages ?? detectPages
  const resolvePages = (): readonly PageKey[] => resolveFn(host.location)
  const key = docCacheKey(doc)
  let labels = STATIC_LABEL_CACHE.get(key)
  if (!labels) {
    const probe = doc.createElement('div')
    labels = {
      labelIndex: compileIgnoreIndex(LABEL_SELECTORS, probe),
      descriptionIndex: compileIgnoreIndex(LABEL_DESCRIPTION_SELECTORS, probe),
      listIndex: compileIgnoreIndex(LIST_NAME_SELECTORS, probe),
      hardSkipIndex: compileIgnoreIndex([SKIP_TAG_SELECTOR, ...EXIT_SELECTORS, ...CODE_CONTAINER_SELECTORS], probe),
    }
    STATIC_LABEL_CACHE.set(key, labels)
  }
  const state: EngineState = {
    doc,
    host,
    resolvePages,
    onLocationChange: options.onLocationChange,
    records: createRecordStore(clock, () => state.observer !== null),
    ownership: textOwnership(),
    untranslated: createUntranslatedBuffer({ maxPending: options.maxUntranslated }),
    labelIndex: labels.labelIndex,
    descriptionIndex: labels.descriptionIndex,
    listIndex: labels.listIndex,
    hardSkipIndex: labels.hardSkipIndex,
    sensitiveNodes: new WeakSet(),
    hourCycles: new Map(),
    browserHourCycle: undefined,
    matcher: options.matcher,
    timeLang: options.timeLang ?? TIME_LANG,
    features: {
      translateTime: options.translateTime ?? true,
      translateTitle: options.translateTitle ?? true,
      collectUntranslated: options.collectUntranslated ?? false,
    },
    active: false,
    pages: resolvePages(),
    pagesKey: '',
    lastHref: '',
    ignore: EMPTY_IGNORE_INDEX,
    structuralSelector: '',
    attributeRules: EMPTY_ATTRIBUTE_RULES,
    mergeIndex: EMPTY_IGNORE_INDEX,
    mergedRegions: new Map(),
    releasedRegions: new Set(),
    mergedOnce: new WeakSet(),
    roundSources: null,
    inlineEnabled: false,
    labelsEnabled: false,
    skipSelector: SKIP_TAG_SELECTOR,
    observer: null,
    batches: 0,
    textMisses: new WeakMap(),
    attributeMisses: new WeakMap(),
    collectHere: true,
    visitedSensitive: false,
    mirrorPending: null,
    rejectedPending: null,
    fitting: null as unknown as TextFit,
    inline: null as unknown as InlineFragments,
    timePositions: null as unknown as PositionMemo,
    timeText: null as unknown as TimeText,
  }
  state.pagesKey = state.pages.join('|')
  return state
}

export function createApplier(s: EngineState) {
  const docKey = docCacheKey(s.doc)
  let editorMemo: WeakMap<Element, boolean> | undefined
  // A synchronous walk has already checked these elements, their ancestry and their slots.
  // Incremental entry points, siblings outside the walk and the next observer delivery recheck ownership.
  let scannedOpen: WeakSet<Element> | undefined
  const entered = (element: Element): void => {
    scannedOpen?.add(element)
  }
  const editorElement = (element: Element): boolean => !scannedOpen?.has(element) && inEditor(element, editorMemo)
  const editorText = (node: Text): boolean => {
    const parent = node.parentElement
    const slot = node.assignedSlot
    return Boolean(slot && editorElement(slot)) || (parent !== null && (isNativeField(parent) || editorElement(parent)))
  }

  /** Ordinary walk parents are already certified. Look up only members touched out of order
   * by a compound rule, deferred punctuation or a direct subtree entry. */
  function withheldAtStartup(element: Element | null): boolean {
    const discover = s.discoverHydrationRoot
    if (!discover) return false
    for (let el = element; el && !scannedOpen?.has(el); el = el.parentElement) {
      if ((el.hasAttribute('data-reactroot') || el.hasAttribute('data-v-app')) && discover(el)) return true
    }
    return false
  }

  function isReleasedSkipTag(element: Element): boolean {
    return SKIP_TAGS.has(element.localName) && isReleasedTag(element) && !elementMatches(s.ignore, element)
  }

  function closestSkipped(element: Element): Element | null {
    for (let current: Element | null = element; current;) {
      let skipped: Element | null
      try {
        skipped = current.closest(s.skipSelector)
      } catch {
        skipped = current.closest(SKIP_TAG_SELECTOR)
      }
      if (!skipped || !isReleasedSkipTag(skipped)) return skipped
      current = skipped.parentElement
    }
    return null
  }

  function insideSkipped(element: Element): boolean {
    if (scannedOpen?.has(element)) return false
    if (editorElement(element)) return true
    const skipped = closestSkipped(element)
    if (!skipped) return false
    const reentry = closestOf(element, REENTRY_SELECTOR)
    return (
      !(reentry && reentry !== skipped && skipped.contains(reentry) && isReentry(reentry)) ||
      reentry.closest(PENDING_FRAMEWORK_ROOT) !== null
    )
  }

  function elementState(element: Element): 'inside' | 'root' | 'open' {
    if (isPendingFrameworkRoot(element) || editorElement(element)) return 'inside'
    const parent = element.parentElement
    if (parent !== null && insideSkipped(parent) && (!isReentry(element) || element.closest(PENDING_FRAMEWORK_ROOT)))
      return 'inside'
    return elementMatches(s.ignore, element) ? 'root' : 'open'
  }

  function isSkippedElement(element: Element): boolean {
    return elementState(element) !== 'open'
  }

  s.timePositions = createPositionMemo(isSkippedElement)
  s.timeText = createTimeText(
    s.doc,
    (element) =>
      s.features.translateTime && element.getAttribute('lang') === s.timeLang && !s.timePositions.get(element),
    s.host.MutationObserver,
    (element) => elementMatches(s.ignore, element),
  )

  function compileIgnore(): void {
    let byDoc = COMPILED_IGNORE_CACHE.get(s.matcher)
    let byPages = byDoc?.get(docKey)
    let compiled = byPages?.get(s.pagesKey)
    if (!compiled) {
      const probe = s.doc.createElement('div')
      const ignore = compileIgnoreIndex([...IGNORE_SELECTORS, ...s.matcher.ignoreSelectors(s.pages)], probe)
      const skipSelector = [SKIP_TAG_SELECTOR, PENDING_FRAMEWORK_ROOT, ignore.selector].filter(Boolean).join(', ')
      const structuralSelector = splitSelectorList(ignore.selector)
        .filter((sel) => STRUCTURAL_RE.test(sel))
        .join(', ')
      const attributeRules = compileAttributeRules(s.matcher.attributeRules(s.pages), probe)
      const mergeIndex = compileIgnoreIndex(s.matcher.mergeSelectors(s.pages), probe)
      compiled = {
        ignore,
        skipSelector,
        structuralSelector,
        attributeRules,
        mergeIndex,
        inlineEnabled: s.matcher.hasInline(s.pages),
        labelsEnabled: s.matcher.hasLabels(),
      }
      if (!byDoc) COMPILED_IGNORE_CACHE.set(s.matcher, (byDoc = new WeakMap()))
      if (!byPages) byDoc.set(docKey, (byPages = new Map()))
      if (byPages.size >= 16) byPages.clear()
      byPages.set(s.pagesKey, compiled)
    }
    s.ignore = compiled.ignore
    s.skipSelector = compiled.skipSelector
    s.structuralSelector = compiled.structuralSelector
    s.attributeRules = compiled.attributeRules
    s.mergeIndex = compiled.mergeIndex
    s.inlineEnabled = compiled.inlineEnabled
    s.labelsEnabled = compiled.labelsEnabled
    s.timePositions.invalidate()
  }

  const translate = (source: string): string | undefined =>
    hasLatin(source) ? s.matcher.translateRaw(source, s.pages) : undefined

  const currentPage = (): PageKey => s.pages[s.pages.length - 1] ?? 'common'

  function shouldCollect(node: Node, source: string): boolean {
    if (!s.collectHere) {
      s.sensitiveNodes.add(node)
      return false
    }
    return s.features.collectUntranslated && hasLatin(source) && !s.sensitiveNodes.has(node)
  }

  function markDocument(): void {
    const root = s.doc.documentElement
    if (!root) return
    s.sensitiveNodes.add(root)
    const walker = s.doc.createTreeWalker(root, SHOW_ELEMENT | SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) s.sensitiveNodes.add(node)
  }

  function updateCollectHere(): void {
    const next = !isSensitivePath(s.host.location.pathname)
    if (!next) s.visitedSensitive = true
    if (next && (!s.collectHere || s.visitedSensitive) && s.features.collectUntranslated) {
      markDocument()
      s.visitedSensitive = false
    }
    s.collectHere = next
  }

  function noteTextMiss(node: Text, source: string): void {
    if (!shouldCollect(node, source)) return
    const text = normalizeText(source)
    if (s.textMisses.get(node) === text) return
    s.textMisses.set(node, text)
    s.untranslated.add(text, 'text', currentPage())
  }

  function noteRunMiss(nodes: readonly Text[], source: string): void {
    const first = nodes[0]
    if (!first) return
    if (!s.collectHere || nodes.some((node) => s.sensitiveNodes.has(node))) {
      for (const node of nodes) s.sensitiveNodes.add(node)
      return
    }
    noteTextMiss(first, source)
  }

  function noteAttributeMiss(element: Element, name: string, source: string): void {
    if (!shouldCollect(element, source)) return
    const text = normalizeText(source)
    let seen = s.attributeMisses.get(element)
    if (seen?.get(name) === text) return
    if (!seen) s.attributeMisses.set(element, (seen = new Map()))
    seen.set(name, text)
    s.untranslated.add(text, 'attr', currentPage())
  }

  s.fitting = createTextFit(
    s.records,
    (node) =>
      node.parentElement !== null && !insideSkipped(node.parentElement) && !withheldAtStartup(node.parentElement),
  )

  function sourceOf(node: Text): string | Contested {
    const known = s.roundSources?.get(node)
    if (known !== undefined) return known
    if (s.roundSources === null || !s.records.hasText(node) || s.records.ownText(node))
      return s.records.textSource(node)
    const source = s.records.textSource(node)
    s.roundSources.set(node, source)
    return source
  }

  function restoreSource(node: Text, source: string): void {
    if (isHalfPunct(source) && isFullPunct(node.data) && s.records.ownText(node)) return
    const desired = isSpaceOnly(source) ? s.fitting.space(node, source) : source
    if (node.data !== desired || s.records.hasText(node)) s.records.writeText(node, source, desired)
  }

  function applyText(node: Text, source: string | Contested, collect: boolean): void {
    if (!editorText(node)) applyAvailableText(node, source, collect)
  }

  function applyAvailableText(node: Text, source: string | Contested, collect: boolean): void {
    if (source === CONTESTED) return
    const translated = translate(source)
    if (translated !== undefined) {
      s.records.writeText(node, source, s.fitting.fit(node, translated))
      return
    }
    restoreSource(node, source)
    if (collect) noteTextMiss(node, source)
  }

  function applyJoined(nodes: readonly Text[], sources: readonly (string | Contested)[]): boolean {
    if (sources.includes(CONTESTED) || meaningfulCount(sources as string[]) < 2) return false
    const translated = translate((sources as string[]).join(''))
    if (translated === undefined) return false
    nodes.forEach((node, i) =>
      s.records.writeText(node, sources[i] as string, i === 0 ? s.fitting.fit(node, translated) : ''),
    )
    return true
  }

  function applyRun(run: readonly Text[], sources: readonly (string | Contested)[], collect: boolean): void {
    if (!run.some(unavailableText)) applyAvailableRun(run, sources, collect)
  }

  function applyAvailableRun(run: readonly Text[], sources: readonly (string | Contested)[], collect: boolean): void {
    if (run.length <= 1) {
      if (run[0]) applyAvailableText(run[0], sources[0]!, collect)
      return
    }
    if (applyJoined(run, sources)) return
    const clean = !sources.includes(CONTESTED)
    let hits = 0
    const misses: [Text, string][] = []
    run.forEach((node, i) => {
      const source = sources[i]!
      if (source === CONTESTED) return
      const translated = translate(source)
      if (translated === undefined) {
        restoreSource(node, source)
        misses.push([node, source])
      } else {
        s.records.writeText(node, source, s.fitting.fit(node, translated))
        hits++
      }
    })
    if (!collect) return
    if (clean && hits === 0) noteRunMiss(run, (sources as string[]).join(''))
    else for (const [node, source] of misses) noteTextMiss(node, source)
  }

  s.inline = createInlineFragments({
    records: s.records,
    textSource: sourceOf,
    translate,
    fit: (node, translated) => s.fitting.fit(node, translated),
    applyRun,
    noteRunMiss,
    translateInline: (key) => s.matcher.translateInline(key, s.pages),
    inlineEnabled: () => s.inlineEnabled,
    touch: (node) => s.fitting.touch(node),
    skipped: (element) => insideSkipped(element) || withheldAtStartup(element),
  })

  function beginRound(): void {
    scannedOpen = new WeakSet()
    editorMemo = new WeakMap()
    s.mergedRegions = new Map()
    s.releasedRegions = new Set()
    s.roundSources = new Map()
    beginSelectorRound()
    s.inline.beginRound()
    s.fitting.beginRound()
  }

  function endRound(): void {
    try {
      s.inline.endRound()
      s.fitting.endRound()
    } finally {
      editorMemo = undefined
      scannedOpen = undefined
      endSelectorRound()
      s.mergedRegions = new Map()
      s.releasedRegions = new Set()
      s.roundSources = null
    }
  }

  const webOwned = (node: Text): boolean => s.ownership.ownerOf(node) === 'web'
  const unavailableText = (node: Text): boolean =>
    webOwned(node) || editorText(node) || withheldAtStartup(node.parentElement)

  function hasWebOwnedText(root: Node): boolean {
    if (isTextNode(root)) return unavailableText(root)
    const first = root.firstChild
    if (first === null) return false
    if (isTextNode(first) && first.nextSibling === null) return unavailableText(first)
    const walker = s.doc.createTreeWalker(root, SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (unavailableText(node as Text)) return true
    }
    return false
  }

  const kbdHasWebOwned = (parent: Element | null): boolean =>
    parent !== null &&
    kbdSpans(parent).some(
      (span) => span.groups.some((group) => group.some(unavailableText)) || span.kbds.some(hasWebOwnedText),
    )

  function sentenceHasWebOwned(parent: Element | null): boolean {
    if (!parent || !s.inline.maybeSentence(parent)) return false
    const sentence = sentenceOf(parent)
    return (
      sentence !== undefined &&
      (sentence.groups.some((group) => group.some(unavailableText)) || sentence.slots.some(hasWebOwnedText))
    )
  }

  const closestMerge = (element: Element): Element | null =>
    s.mergeIndex.selector ? closestOf(element, s.mergeIndex.selector) : null

  function mergeTexts(region: Element): Text[] | undefined {
    if (elementMatches(s.ignore, region) || region.closest(PENDING_FRAMEWORK_ROOT) || withheldAtStartup(region))
      return undefined
    const texts: Text[] = []
    const walker = s.doc.createTreeWalker(region, SHOW_ELEMENT | SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.nodeType === TEXT_NODE) texts.push(node as Text)
      else if (
        UNMERGEABLE_TAGS.has((node as Element).localName) ||
        elementMatches(s.ignore, node as Element) ||
        isPendingFrameworkRoot(node as Element) ||
        (s.discoverHydrationRoot &&
          ((node as Element).hasAttribute('data-reactroot') || (node as Element).hasAttribute('data-v-app')) &&
          s.discoverHydrationRoot(node as Element))
      )
        return undefined
    }
    return texts
  }

  function processMerge(region: Element): boolean {
    let merged = s.mergedRegions.get(region)
    if (merged !== undefined) return merged
    const texts = mergeTexts(region)
    if (texts?.some(unavailableText)) {
      s.mergedRegions.set(region, true)
      return true
    }
    merged = texts !== undefined && applyJoined(texts, texts.map(sourceOf))
    s.mergedRegions.set(region, merged)
    if (merged) {
      s.mergedOnce.add(region)
      s.inline.noteRewritten(region)
    }
    return merged
  }

  function restoreElement(element: Element): void {
    s.records.restoreAttributes(element)
    if (TIME_TAGS.has(element.localName)) s.timeText.restore(element)
  }

  function restoreSubtree(root: Element): void {
    restoreElement(root)
    const walker = s.doc.createTreeWalker(root, SHOW_ELEMENT | SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.nodeType === TEXT_NODE) s.records.restoreText(node as Text)
      else restoreElement(node as Element)
    }
  }

  function restoreIgnoredWithin(region: Element): void {
    if (!s.ignore.selector) return
    if (elementMatches(s.ignore, region)) {
      restoreSubtree(region)
      return
    }
    let found: NodeListOf<Element>
    try {
      found = region.querySelectorAll(s.ignore.selector)
    } catch {
      return
    }
    for (const element of found) restoreSubtree(element)
  }

  function unmerge(region: Element): boolean {
    if (!s.mergedOnce.delete(region)) return false
    restoreIgnoredWithin(region)
    return true
  }

  function enterMerge(region: Element): boolean {
    if (processMerge(region)) return true
    unmerge(region)
    return false
  }

  function handleMerge(element: Element, mode: WalkMode): Element | null {
    const chain: Element[] = []
    for (let reg = closestMerge(element); reg; reg = reg.parentElement && closestMerge(reg.parentElement)) {
      chain.unshift(reg)
    }
    for (const region of chain) {
      if (processMerge(region) || s.releasedRegions.has(region)) return region
      if (!unmerge(region)) continue
      s.releasedRegions.add(region)
      s.scanHooks!.collecting(mode, () => s.scanHooks!.walkSubtree(region, mode, null))
      return region
    }
    return null
  }

  function translateAttribute(element: Element, name: string, current: string | null): void {
    if (current === null || (isNativeField(element) && !isFormUiAttribute(name))) return
    const source = s.records.attributeSource(element, name, current)
    if (source === CONTESTED || source === null) return
    const translated = applyAttributeRules(s.attributeRules, element, name, source) ?? translate(source)
    if (translated !== undefined || current !== source) {
      s.records.writeAttribute(element, name, current, source, translated ?? source)
    }
    if (translated === undefined) noteAttributeMiss(element, name, source)
  }

  function syncMirror(element: Element): void {
    if (isNativeField(element) || editorElement(element)) return
    const texts = childTexts(element)
    const sources: string[] = []
    for (const node of texts) {
      const source = sourceOf(node)
      if (source === CONTESTED) return
      sources.push(source)
    }
    const textSource = normalizeText(sources.join(''))
    const shown = normalizeText(texts.map((node) => node.data).join(''))
    for (const name of MIRROR_ATTRIBUTES) {
      const current = element.getAttribute(name)
      if (current === null) continue
      const source = s.records.attributeSource(element, name, current)
      if (source === CONTESTED || source === null || normalizeText(source) !== textSource) continue
      const translated = translate(source)
      let desired: string | undefined
      if (translated !== undefined && normalizeText(translated) === shown) desired = translated
      else if (textSource === shown) desired = source
      if (desired !== undefined && (desired !== current || desired !== source)) {
        s.records.writeAttribute(element, name, current, source, desired)
      }
    }
  }

  function forceAttribute(element: Element, name: string, replace: (source: string | null) => string): void {
    const current = element.getAttribute(name)
    const source = s.records.attributeSource(element, name, current)
    if (source === CONTESTED) return
    s.records.writeAttribute(element, name, current, source, replace(source))
  }

  function timePrefix(element: Element, source: string | null): string {
    if (source === null || !source.trim() || source.trim().toLowerCase() === 'on') return ''
    const translated = translate(source)
    if (translated === undefined) noteAttributeMiss(element, 'prefix', source)
    return translated ?? source
  }

  function restoreTime(element: Element): void {
    s.records.restoreAttributes(element, TIME_ATTRIBUTES)
    s.timeText.restore(element)
  }

  function closestAttribute(element: Element, name: string): string | null {
    for (let cur: Element | null = element; cur !== null; cur = cur.parentElement) {
      const value = cur.getAttribute(name)
      if (value !== null) return value
    }
    return null
  }

  const rendersInTimeLang = (element: Element): boolean =>
    (closestAttribute(element, 'lang') ?? '').toLowerCase() === s.timeLang.toLowerCase()

  function timeHourCycle(): string | undefined {
    if (!s.hourCycles.has(s.timeLang)) {
      if (s.hourCycles.size >= 8) s.hourCycles.clear()
      s.hourCycles.set(s.timeLang, defaultHourCycle(s.timeLang))
    }
    return s.hourCycles.get(s.timeLang)
  }

  function hourCycleOf(element: Element): string {
    const value = closestAttribute(element, 'hour-cycle') || s.doc.documentElement.getAttribute('hour-cycle')
    if (value && HOUR_CYCLES.has(value)) return value
    s.browserHourCycle ??= defaultHourCycle([]) ?? 'h23'
    return s.browserHourCycle
  }

  function processTime(element: Element): void {
    if (!s.features.translateTime) {
      restoreTime(element)
      return
    }
    const cycle = timeHourCycle()
    const langMatches = rendersInTimeLang(element)
    const unchanged = langMatches && (cycle === undefined || hourCycleOf(element) === cycle)
    if (!unchanged) s.timeText.reset(element)
    forceAttribute(element, 'lang', () => s.timeLang)
    if (cycle !== undefined) forceAttribute(element, 'hour-cycle', () => cycle)
    if (element.localName === 'relative-time') {
      forceAttribute(element, 'prefix', (source) => timePrefix(element, source))
    }
    if (element.getAttribute('lang') !== s.timeLang) return
    if (unchanged) s.timeText.sync(element)
    else if (langMatches) s.timeText.syncText(element)
  }

  function isTitleIgnored(title: Element): boolean {
    for (let cur: Element | null = title; cur && cur.localName !== 'head'; cur = cur.parentElement) {
      if (elementMatches(s.ignore, cur)) return true
    }
    return false
  }

  function syncTitle(): void {
    const title = titleElement(s.doc)
    if (!title) return
    if (editorElement(title) || isTitleIgnored(title)) {
      for (const node of childTexts(title)) s.records.restoreText(node)
      return
    }
    const texts = childTexts(title)
    if (texts.length === 0) return
    const sources = texts.map((node) => s.records.textSource(node))
    if (sources.includes(CONTESTED)) return
    const originals = sources as string[]
    const normalized = normalizeText(originals.join(''))
    const translated = s.features.translateTitle
      ? translateTitleText(
          normalized,
          (segment) => s.matcher.translate(segment, s.pages),
          s.host.location.pathname,
          s.host.location.hostname,
        )
      : normalized
    const changed = translated !== normalized
    texts.forEach((node, i) => {
      s.records.writeText(node, originals[i]!, !changed ? originals[i]! : i === 0 ? translated : '')
    })
  }

  function applyRootRules(element: Element): void {
    if (editorElement(element)) return
    for (const name of s.attributeRules.keys()) {
      if (isNativeField(element) && !isFormUiAttribute(name)) continue
      const current = element.getAttribute(name)
      if (current === null) continue
      const source = s.records.attributeSource(element, name, current)
      if (source === CONTESTED || source === null) continue
      const desired = applyAttributeRules(s.attributeRules, element, name, source) ?? source
      if (desired !== current || desired !== source) s.records.writeAttribute(element, name, current, source, desired)
    }
  }

  function hasStrayAttributes(element: Element): boolean {
    for (const name of s.records.translatedNames(element)) {
      const source = s.records.attributeSource(element, name, element.getAttribute(name))
      if (typeof source !== 'string' || applyAttributeRules(s.attributeRules, element, name, source) === undefined)
        return true
    }
    return false
  }

  function isAllowedLabelText(text: Text, region: Element): boolean {
    if (!s.labelsEnabled) return false
    if (!elementMatches(s.labelIndex, region) && !elementMatches(s.listIndex, region)) return false
    const parent = text.parentElement
    if (!parent || closestOf(parent, HARD_SKIP_SELECTOR) !== null) return false
    for (let el: Element | null = parent; el; el = el === region ? null : el.parentElement) {
      if (
        elementMatches(s.labelIndex, el) ||
        elementMatches(s.descriptionIndex, el) ||
        elementMatches(s.listIndex, el)
      ) {
        return true
      }
    }
    return false
  }

  function hasRecordsWithin(region: Element): boolean {
    const closed = editorElement(region) || closestOf(region, HARD_SKIP_SELECTOR) !== null
    if (closed ? s.records.translatedNames(region).length > 0 : hasStrayAttributes(region)) return true
    const walker = s.doc.createTreeWalker(region, SHOW_ELEMENT | SHOW_TEXT, {
      acceptNode: (n) => (!closed && n.nodeType !== TEXT_NODE && isReentry(n as Element) ? 2 : 1),
    })
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.nodeType === TEXT_NODE) {
        if (s.records.ownText(node as Text) && (closed || !isAllowedLabelText(node as Text, region))) return true
      } else if (s.records.translatedNames(node as Element).length > 0) {
        return true
      }
    }
    return false
  }

  function ignoredRegion(element: Element): Element | null {
    const region = s.ignore.selector ? closestOf(element, s.ignore.selector) : null
    if (!region) return null
    const reentry = closestOf(element, REENTRY_SELECTOR)
    return reentry && reentry !== region && region.contains(reentry) && isReentry(reentry) ? null : region
  }

  function forgetWithin(region: Element): void {
    s.inline.forget(region)
    for (const merged of s.mergedRegions.keys()) if (region.contains(merged)) s.mergedRegions.delete(merged)
    for (const released of s.releasedRegions) if (region.contains(released)) s.releasedRegions.delete(released)
  }

  function restoreIfWritten(region: Element): void {
    if (hasRecordsWithin(region)) {
      restoreSubtree(region)
      s.inline.noteRewritten(region)
      forgetWithin(region)
      applyRootRules(region)
      s.scanHooks!.walk(region, 'translate', true)
      s.scanHooks!.translateLabelsAt(region)
      s.fitting.touch(region)
    }
    const parent = region.parentElement
    if (parent === null || closestMerge(parent) === null || insideSkipped(parent)) return
    const merged = handleMerge(parent, 'translate')
    if (merged !== null) s.fitting.touch(merged)
  }

  function restoreIgnoredRegion(element: Element): void {
    const region = ignoredRegion(element)
    if (region) restoreIfWritten(region)
  }

  function restoreStructural(element: Element): void {
    if (!s.structuralSelector) return
    let outermost: Element | null = null
    for (
      let reg = closestOf(element, s.structuralSelector);
      reg;
      reg = reg.parentElement && closestOf(reg.parentElement, s.structuralSelector)
    ) {
      outermost = reg
    }
    if (outermost) restoreIfWritten(outermost)
    if (s.structuralSelector.includes('+') || s.structuralSelector.includes('~')) {
      for (let sib = element.nextElementSibling; sib; sib = sib.nextElementSibling) {
        if (sib !== outermost && safeMatches(sib, s.structuralSelector)) restoreIfWritten(sib)
      }
    }
  }

  function processAllTime(): void {
    for (const element of s.doc.querySelectorAll(TIME_SELECTOR)) {
      if (!s.features.translateTime) restoreTime(element)
      else if (!isSkippedElement(element)) processTime(element)
    }
  }

  function clearUntranslated(): void {
    s.untranslated.clear()
    s.textMisses = new WeakMap()
    s.attributeMisses = new WeakMap()
  }

  function countTranslated(): number {
    const root = s.doc.documentElement
    if (!root) return 0
    let count = s.records.translatedAttributes(root)
    const walker = s.doc.createTreeWalker(root, SHOW_ELEMENT | SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.nodeType === TEXT_NODE) count += s.records.ownText(node as Text) && (node as Text).data !== '' ? 1 : 0
      else count += s.records.translatedAttributes(node as Element)
    }
    return count
  }

  function restoreAll(root: Element): void {
    restoreSubtree(root)
  }

  return {
    withheldAtStartup,
    insideSkipped,
    elementState,
    isSkippedElement,
    compileIgnore,
    updateCollectHere,
    sourceOf,
    restoreSource,
    applyText,
    applyAvailableText,
    applyAvailableRun,
    webOwned,
    beginRound,
    endRound,
    unavailableText,
    hasWebOwnedText,
    kbdHasWebOwned,
    sentenceHasWebOwned,
    closestMerge,
    enterMerge,
    handleMerge,
    translateAttribute,
    editorElement,
    entered,
    syncMirror,
    processTime,
    restoreSubtree,
    restoreAll,
    syncTitle,
    applyRootRules,
    ignoredRegion,
    restoreIfWritten,
    restoreIgnoredRegion,
    restoreStructural,
    processAllTime,
    clearUntranslated,
    countTranslated,
  }
}

export type Applier = ReturnType<typeof createApplier>
export type { LabelPart }
