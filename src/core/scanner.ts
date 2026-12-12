import { isPendingFrameworkRoot, PENDING_FRAMEWORK_ROOT } from './framework-ownership'
import {
  closestOf,
  EXIT_SELECTOR,
  isMirrorElement,
  isReentry,
  isReleasedTag,
  LABEL_SELECTOR,
  MIRROR,
  REENTRY_SELECTOR,
  SKIP_TAGS,
  TRANSLATABLE,
  type Applier,
  type EngineState,
  type LabelPart,
  type WalkMode,
} from './applier'
import { EDITOR_MARKERS, editorMarkerChanged, isEditorMarker, lightDomOwner } from '../shared/editor-surface'
import {
  ELEMENT_NODE,
  FILTER_ACCEPT,
  FILTER_REJECT,
  SHOW_ELEMENT,
  SHOW_TEXT,
  TEXT_NODE,
  TIME_TAGS,
  isTextNode,
} from './dom'
import {
  CLASSIC_PREVIEW_SELECTOR,
  CODE_CONTAINER_SELECTORS,
  PLACEHOLDER_SELECTOR,
  PLACEHOLDER_TEXTS,
  REENTRY_CONTAINER_CLASS,
} from './ignore'
import { besideKbd, isKbd } from './inline'
import { normalizeText } from './matcher'
import { CONTESTED } from './records'
import { attributeMatches, elementMatches, safeMatches, tagMatches } from './selectors'
import { hasNonSpace } from './text'

const MAX_LABEL_DEPTH = 6
const CODE_CONTAINER_CLASSES: ReadonlySet<string> = new Set(CODE_CONTAINER_SELECTORS.map((sel) => sel.slice(1)))

function hasCodeContainerClass(value: string): boolean {
  let start = 0
  const len = value.length
  for (let i = 0; i <= len; i++) {
    const code = i < len ? value.charCodeAt(i) : 0x20
    if (code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0c || code === 0x0d) {
      if (i > start && CODE_CONTAINER_CLASSES.has(value.slice(start, i))) return true
      start = i + 1
    }
  }
  return false
}

export function isCovered(element: Element, roots: ReadonlySet<Element>): boolean {
  for (let current: Element | null = element; current; current = current.parentElement) {
    if (roots.has(current)) return true
  }
  return false
}

function soleParagraph(region: Element): Element | null {
  const paragraph = region.firstElementChild
  if (paragraph === null || paragraph !== region.lastElementChild || paragraph.localName !== 'p') return null
  const node = paragraph.firstChild
  if (paragraph.attributes.length > 0 || node === null || node !== paragraph.lastChild || !isTextNode(node)) return null
  for (let child = region.firstChild; child; child = child.nextSibling) {
    if (child !== paragraph && !(isTextNode(child) && !hasNonSpace(child.data))) return null
  }
  return paragraph
}

export function placeholderRegionOf(element: Element): Element {
  const parent = element.localName === 'p' ? element.parentElement : null
  return parent !== null && soleParagraph(parent) === element ? parent : element
}

function isIconOnly(element: Element, depth = 0): boolean {
  if (element.localName === 'svg') return true
  if (depth >= MAX_LABEL_DEPTH) return false
  let icon = false
  for (let child = element.firstChild; child; child = child.nextSibling) {
    if (isTextNode(child)) {
      if (hasNonSpace(child.data)) return false
    } else if (child.nodeType === ELEMENT_NODE) {
      if (!isIconOnly(child as Element, depth + 1)) return false
      icon = true
    }
  }
  return icon
}

function hasReentryWithin(element: Element, scope: Element): boolean {
  for (let current: Element | null = element; current && current !== scope; current = current.parentElement) {
    if (safeMatches(current, REENTRY_SELECTOR)) return true
  }
  return false
}

export function createScanner(s: EngineState, applier: Applier) {
  let shadowObserver: MutationObserver | undefined
  let shadows: WeakSet<ShadowRoot> | undefined

  const containsSlot = (node: Node): boolean =>
    node.nodeType === ELEMENT_NODE &&
    ((node as Element).localName === 'slot' || (node as Element).querySelector('slot') !== null)

  // GitHub translates light DOM. Only changes to slot assignment or an editor around a slot
  // can affect its text; editor completions and decorations entirely inside a shadow root cannot.
  function observeEditorSlots(element: Element): void {
    const root = element.shadowRoot
    if (!root || shadows?.has(root)) return
    shadowObserver ??= new s.host.MutationObserver((mutations) => {
      if (!s.active) return
      const hosts = new Set<Element>()
      for (const mutation of mutations) {
        const target = mutation.target
        if (mutation.type === 'childList') {
          if (![...mutation.addedNodes, ...mutation.removedNodes].some(containsSlot)) continue
        } else {
          const name = mutation.attributeName
          if (!name || !containsSlot(target)) continue
          if (
            name !== 'name' &&
            name !== 'slot' &&
            !editorMarkerChanged(name, mutation.oldValue, (target as Element).getAttribute(name))
          )
            continue
        }
        const host = (target.getRootNode() as Partial<ShadowRoot>).host
        if (host?.isConnected) hosts.add(lightDomOwner(host))
      }
      for (const host of hosts) {
        applier.beginRound()
        try {
          walk(host, 'retranslate')
        } finally {
          applier.endRound()
        }
      }
    })
    shadowObserver.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeOldValue: true,
      attributeFilter: ['class', 'slot', 'name', ...EDITOR_MARKERS],
    })
    shadows ??= new WeakSet()
    shadows.add(root)
    // A projected slot can itself lie in the light children of another custom element.
    for (const slot of root.querySelectorAll('slot')) {
      for (let parent = slot.parentElement; parent; parent = parent.parentElement) {
        if (parent.shadowRoot) observeEditorSlots(parent)
      }
    }
  }

  function stop(): void {
    shadowObserver?.disconnect()
    shadowObserver = undefined
    shadows = undefined
  }

  function placeholderNode(region: Element): Text | null {
    const first = region.firstChild
    const single = first !== null && first === region.lastChild && isTextNode(first)
    const node = single ? first : soleParagraph(region)?.firstChild
    if (!isTextNode(node)) return null
    if (!s.records.hasText(node) && !PLACEHOLDER_TEXTS.has(normalizeText(node.data))) return null
    const selector = single ? PLACEHOLDER_SELECTOR : CLASSIC_PREVIEW_SELECTOR
    return safeMatches(region, selector) && !safeMatches(region, EXIT_SELECTOR) ? node : null
  }

  function isOuterIgnoredRoot(element: Element): boolean {
    const parent = element.parentElement
    return elementMatches(s.ignore, element) && (parent === null || !applier.insideSkipped(parent))
  }

  const placeholderNodes = new WeakMap<Element, Text>()

  function translatePlaceholder(region: Element, node: Text): void {
    const source = applier.sourceOf(node)
    if (source === CONTESTED || !PLACEHOLDER_TEXTS.has(normalizeText(source))) return
    placeholderNodes.set(region, node)
    applier.applyText(node, source, false)
  }

  function translateRegionPlaceholder(region: Element): void {
    const placeholder = placeholderNode(region)
    const previous = placeholderNodes.get(region)
    if (previous !== undefined && previous !== placeholder) {
      s.records.restoreText(previous)
      placeholderNodes.delete(region)
    }
    if (placeholder && isOuterIgnoredRoot(region)) translatePlaceholder(region, placeholder)
  }

  function isLabelWrapper(element: Element): boolean {
    const name = element.localName
    if (SKIP_TAGS.has(name) || TIME_TAGS.has(name)) return false
    if (!elementMatches(s.ignore, element)) return true
    return elementMatches(s.labelIndex, element) && !safeMatches(element, EXIT_SELECTOR)
  }

  function labelTextOf(region: Element): Text | null {
    let element = region
    for (let depth = 0; depth < MAX_LABEL_DEPTH; depth++) {
      let only: ChildNode | null = null
      for (let child = element.firstChild; child; child = child.nextSibling) {
        if (isTextNode(child)) {
          if (!hasNonSpace(child.data)) continue
        } else if (child.nodeType !== ELEMENT_NODE || isIconOnly(child as Element)) continue
        if (only !== null) return null
        only = child
      }
      if (only === null) return null
      if (isTextNode(only)) return only
      if (!isLabelWrapper(only as Element)) return null
      element = only as Element
    }
    return null
  }

  function labelPathOpen(region: Element, root: Element): boolean {
    for (let current: Element | null = region; current !== null && current !== root; current = current.parentElement) {
      if (!isLabelWrapper(current)) return false
    }
    return true
  }

  function labelPartOf(node: Text): LabelPart {
    let region = node.parentElement
    while (region !== null && !elementMatches(s.labelIndex, region)) region = region.parentElement
    if (region === null) return 'name'
    if (elementMatches(s.descriptionIndex, region)) return 'description'
    return elementMatches(s.listIndex, region) ? 'list' : 'name'
  }

  function isLabelText(text: string): boolean {
    return (
      s.matcher.translateLabel(text, 'name') !== undefined ||
      s.matcher.translateLabel(text, 'description') !== undefined ||
      s.matcher.translateLabel(text, 'list') !== undefined
    )
  }

  function translateLabelText(node: Text): void {
    if (applier.unavailableText(node)) return
    if (!s.records.hasText(node) && !isLabelText(node.data)) return
    const part = labelPartOf(node)
    let source = applier.sourceOf(node)
    if (source === CONTESTED) {
      if (!s.records.ownText(node)) return
      source = s.records.peekText(node)
    }
    const translated = s.matcher.translateLabel(source, part)
    if (translated === undefined) applier.restoreSource(node, source)
    else s.records.writeText(node, source, s.fitting.fit(node, translated))
  }

  function translateLabelRoot(root: Element): void {
    if (applier.editorElement(root) || safeMatches(root, EXIT_SELECTOR) || applier.hasWebOwnedText(root)) return
    const sole = labelTextOf(root)
    if (sole !== null) {
      translateLabelText(sole)
      return
    }
    const texts = new Set<Text>()
    if (root.firstElementChild !== null) {
      let regions: NodeListOf<Element> | undefined
      try {
        regions = root.querySelectorAll(LABEL_SELECTOR)
      } catch {
        regions = undefined
      }
      for (const region of regions ?? []) {
        const node = labelPathOpen(region, root) ? labelTextOf(region) : null
        if (node !== null) texts.add(node)
      }
    }
    const walker = s.doc.createTreeWalker(root, SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!texts.has(node as Text) && s.records.ownText(node as Text)) s.records.restoreText(node as Text)
    }
    for (const node of texts) translateLabelText(node)
  }

  function translateLabelsAt(element: Element): void {
    if (!s.labelsEnabled) return
    let root = closestOf(element, LABEL_SELECTOR)
    if (root === null) return
    for (
      let outer = root.parentElement && closestOf(root.parentElement, LABEL_SELECTOR);
      outer;
      outer = outer.parentElement && closestOf(outer.parentElement, LABEL_SELECTOR)
    ) {
      root = outer
    }
    if (isOuterIgnoredRoot(root)) translateLabelRoot(root)
  }

  const singleScratch: [Text] = [null as unknown as Text]
  const singleKbdCheck: [Text] = [null as unknown as Text]

  function processSingle(node: Text, beside: boolean): void {
    const parent = node.parentElement ?? null
    // The tree filter checked the light parent and the Text's own slot before forming this run.
    if (applier.webOwned(node) || (beside ? applier.kbdHasWebOwned(parent) : applier.sentenceHasWebOwned(parent)))
      return
    singleScratch[0] = node
    const claimed = s.inline.claimRun(singleScratch, beside)
    singleScratch[0] = null as unknown as Text
    if (claimed) return
    applier.applyAvailableText(node, applier.sourceOf(node), true)
  }

  function processRun(run: readonly Text[], beside = besideKbd(run), fromWalk = false): void {
    const parent = run[0]?.parentElement ?? null
    if (
      run.some(fromWalk ? applier.webOwned : applier.unavailableText) ||
      (beside ? applier.kbdHasWebOwned(parent) : applier.sentenceHasWebOwned(parent))
    )
      return
    if (s.inline.claimRun(run, beside)) return
    const single = run.length === 1 ? run[0] : undefined
    if (single) {
      applier.applyAvailableText(single, applier.sourceOf(single), true)
      return
    }
    applier.applyAvailableRun(run, run.map(applier.sourceOf), true)
  }

  function inspect(element: Element, mode: WalkMode): number {
    const localName = element.localName
    observeEditorSlots(element)
    const slot = element.parentElement?.shadowRoot ? element.assignedSlot : null
    if (slot && applier.editorElement(slot)) {
      if (mode === 'retranslate') applier.restoreIfWritten(element)
      return FILTER_REJECT
    }
    // Code cells have no translatable descendants. Avoid materializing every Attr when
    // no rule can write the cell itself. Dynamic framework roots still take the normal path.
    const hasAttributes = element.hasAttributes()
    const classes = hasAttributes && mode === 'translate' ? element.getAttribute('class') : null
    if (classes && hasCodeContainerClass(classes)) {
      // Enumerate only the names actually on the cell, not one DOM query per possible rule.
      // Its descendants are known ignored, including any title under the code container.
      if (
        !element
          .getAttributeNames()
          .some(
            (name) =>
              name === 'data-reactroot' ||
              name === 'data-v-app' ||
              name === 'data-target' ||
              s.attributeRules.has(name),
          )
      )
        return FILTER_REJECT
    }
    const attributes = hasAttributes ? element.attributes : undefined
    let ignored = tagMatches(s.ignore, element, localName)
    let codeSkip = false
    let aName0: string | undefined
    let aVal0: string | undefined
    let found: string[] | undefined
    let mirrored = false
    let hasRootRule = false
    for (let i = 0; attributes && i < attributes.length; i++) {
      const attribute = attributes[i]!
      const name = attribute.name
      if ((name === 'data-reactroot' || name === 'data-v-app') && s.discoverHydrationRoot?.(element))
        return FILTER_REJECT
      if (isEditorMarker(name, attribute.value)) {
        if (mode === 'retranslate') applier.restoreIfWritten(element)
        return FILTER_REJECT
      }
      if (name === 'data-target' && isPendingFrameworkRoot(element, attribute.value)) {
        applier.restoreSubtree(element)
        return FILTER_REJECT
      }
      if (!ignored && name === 'class' && hasCodeContainerClass(attribute.value)) {
        ignored = true
        codeSkip = true
      } else if (!ignored && attributeMatches(s.ignore, element, name, attribute.value)) {
        ignored = true
      }
      if (!hasRootRule && s.attributeRules.has(name)) hasRootRule = true
      if (TRANSLATABLE.has(name)) {
        if (aName0 === undefined) {
          aName0 = name
          aVal0 = attribute.value
        } else {
          found ??= [aName0, aVal0!]
          found.push(name, attribute.value)
        }
      } else if (MIRROR.has(name)) mirrored = true
    }
    if (ignored) {
      if (mode === 'retranslate') applier.restoreSubtree(element)
      if (hasRootRule) applier.applyRootRules(element)
      if (!codeSkip) {
        const placeholder = placeholderNode(element)
        if (placeholder) translatePlaceholder(element, placeholder)
        if (
          s.labelsEnabled &&
          (!SKIP_TAGS.has(localName) || isReleasedTag(element)) &&
          elementMatches(s.labelIndex, element)
        ) {
          translateLabelRoot(element)
        }
        if (element.firstElementChild !== null) s.rejectedPending?.push(element)
      }
      return FILTER_REJECT
    }
    if (TIME_TAGS.has(localName)) {
      applier.processTime(element)
      return FILTER_REJECT
    }
    if (found !== undefined) {
      for (let i = 0; i < found.length; i += 2) applier.translateAttribute(element, found[i]!, found[i + 1]!)
    } else if (aName0 !== undefined) {
      applier.translateAttribute(element, aName0, aVal0!)
    }
    if (mirrored && s.mirrorPending && isMirrorElement(element)) s.mirrorPending.push(element)
    if (SKIP_TAGS.has(localName) && !isReleasedTag(element)) return FILTER_REJECT
    applier.entered(element)
    return FILTER_ACCEPT
  }

  function ignoredBetween(root: Element, region: Element): boolean {
    if (root === region) return false
    for (let current = root.parentElement; current && current !== region; current = current.parentElement) {
      if (elementMatches(s.ignore, current)) return true
    }
    return false
  }

  function walkSubtree(root: Element, mode: WalkMode, merged: Element | null): void {
    // A merge can start an independent walk below a protected ancestor.
    if (applier.withheldAtStartup(root)) return
    if (applier.editorElement(root)) {
      if (mode === 'retranslate') applier.restoreIfWritten(root)
      return
    }
    if (inspect(root, mode) === FILTER_REJECT) return
    let merging = merged
    let runFirst: Text | null = null
    let runRest: Text[] | null = null
    let runAfterKbd = false
    let lastElement = null as Element | null
    const flush = (next: Element | null): void => {
      if (runFirst === null) return
      const first = runFirst
      const rest = runRest
      runFirst = null
      runRest = null
      const afterNext = isKbd(next) && next.parentNode === first.parentNode
      if (rest !== null) {
        processRun(rest, runAfterKbd || afterNext || besideKbd(rest), true)
      } else {
        singleKbdCheck[0] = first
        const afterKbd = runAfterKbd || afterNext || besideKbd(singleKbdCheck)
        singleKbdCheck[0] = null as unknown as Text
        processSingle(first, afterKbd)
      }
    }
    const filter = (node: Node): number => {
      if (node.nodeType === TEXT_NODE) {
        // The light parent passed inspect(). A bare Text can still be projected into an editor.
        const slot = node.parentElement?.shadowRoot ? (node as Text).assignedSlot : null
        if (!slot || !applier.editorElement(slot)) return FILTER_ACCEPT
        if (s.records.ownText(node as Text)) {
          s.records.restoreText(node as Text)
          if (node.parentElement) {
            s.inline.noteRewritten(node.parentElement)
            s.fitting.touch(node.parentElement)
          }
        }
        flush(null)
        return FILTER_REJECT
      }
      const element = node as Element
      flush(element)
      lastElement = element
      const result = inspect(element, mode)
      if (
        result === FILTER_ACCEPT &&
        s.mergeIndex.selector &&
        !merging?.contains(element) &&
        elementMatches(s.mergeIndex, element) &&
        applier.enterMerge(element)
      ) {
        merging = element
      }
      return result
    }
    const walker = s.doc.createTreeWalker(root, SHOW_ELEMENT | SHOW_TEXT, filter)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.nodeType !== TEXT_NODE || merging?.contains(node)) continue
      if (runFirst !== null) {
        if (runFirst.parentNode !== node.parentNode) {
          flush(null)
        } else {
          runRest ??= [runFirst]
          runRest.push(node as Text)
          continue
        }
      }
      runFirst = node as Text
      runAfterKbd = isKbd(lastElement) && lastElement.parentNode === node.parentNode
    }
    flush(null)
  }

  function walkTree(root: Element, mode: WalkMode): void {
    if (applier.withheldAtStartup(root)) return
    if (applier.editorElement(root)) {
      if (mode === 'retranslate') applier.restoreIfWritten(root)
      return
    }
    const region = applier.handleMerge(root, mode)
    if (region === null || !s.releasedRegions.has(region)) {
      walkSubtree(root, mode, region)
      return
    }
    if (ignoredBetween(root, region)) walkSubtree(root, mode, null)
  }

  function walkReentries(scope: Element, mode: WalkMode): void {
    if (applier.editorElement(scope) || !scope.firstElementChild || elementMatches(s.hardSkipIndex, scope)) return
    const targets: Element[] = []
    const collect = (container: Element): void => {
      if (hasReentryWithin(container, scope)) return
      for (let child = container.firstElementChild; child; child = child.nextElementSibling) {
        if (isReentry(child)) targets.push(child)
      }
    }
    if (scope.classList.contains(REENTRY_CONTAINER_CLASS)) collect(scope)
    for (const container of scope.getElementsByClassName(REENTRY_CONTAINER_CLASS)) collect(container)
    for (const target of targets) {
      if (!target.closest(PENDING_FRAMEWORK_ROOT)) walkTree(target, mode)
    }
  }

  function collecting(mode: WalkMode, task: () => void): void {
    if (s.mirrorPending !== null) {
      task()
      return
    }
    const mirrors: Element[] = []
    const rejected: Element[] = []
    s.mirrorPending = mirrors
    s.rejectedPending = rejected
    try {
      task()
      for (let i = 0; i < rejected.length; i++) walkReentries(rejected[i]!, mode)
    } finally {
      s.mirrorPending = null
      s.rejectedPending = null
    }
    for (const element of mirrors) applier.syncMirror(element)
  }

  function walk(root: Element, mode: WalkMode, inSkipped = false): void {
    collecting(mode, () => {
      if (inSkipped) walkReentries(root, mode)
      else walkTree(root, mode)
    })
  }

  function walkDocument(mode: WalkMode): void {
    const root = s.doc.documentElement
    if (!root) return
    applier.beginRound()
    try {
      walk(root, mode)
    } finally {
      applier.endRound()
    }
  }

  s.scanHooks = { walk, walkSubtree, translateLabelsAt, collecting }

  return {
    stop,
    walk,
    walkSubtree,
    walkDocument,
    processRun,
    translateRegionPlaceholder,
    translateLabelsAt,
  }
}

export type Scanner = ReturnType<typeof createScanner>
