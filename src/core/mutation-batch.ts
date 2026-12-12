import {
  changedFrameworkRoots,
  isFrameworkHost,
  isPendingFrameworkRoot,
  PENDING_FRAMEWORK_ROOT,
  releasesTranslationFence,
} from './framework-ownership'
import {
  closestOf,
  HARD_SKIP_SELECTOR,
  isMirrorElement,
  isReentry,
  MIRROR,
  TIME_ATTRIBUTES,
  TRANSLATABLE,
  type Applier,
  type EngineState,
} from './applier'
import { editorMarkerChanged } from '../shared/editor-surface'
import { ELEMENT_NODE, TIME_TAGS, isRunNode, isTextNode, textRun } from './dom'
import { SPACE_ONLY_RE } from './fit'
import { EXIT_ATTRIBUTES, MIRROR_ATTRIBUTES, TRANSLATABLE_ATTRIBUTES } from './ignore'
import { isKbd, kbdNeighbor } from './inline'
import { hasLatin } from './text'
import { isCovered, placeholderRegionOf, type Scanner } from './scanner'
import { elementMatches } from './selectors'
import { collectTransientUi, TRANSIENT_UI_SELECTOR } from './transient-ui'

type ParentState = 'covered' | 'open' | 'closed' | 'search'

export const OBSERVE_OPTIONS = {
  childList: true,
  subtree: true,
  characterData: true,
  characterDataOldValue: true,
  attributes: true,
  attributeOldValue: true,
  attributeFilter: [
    ...new Set([
      ...TRANSLATABLE_ATTRIBUTES,
      'slot',
      'class',
      'data-ssr',
      'data-target',
      ...TIME_ATTRIBUTES,
      ...MIRROR_ATTRIBUTES,
      ...EXIT_ATTRIBUTES,
    ]),
  ],
} satisfies MutationObserverInit

// A later parser chunk can declare an SSR root on an element already present in the document.
export const PARSING_OBSERVE_OPTIONS: MutationObserverInit = {
  ...OBSERVE_OPTIONS,
  attributeFilter: [...new Set([...OBSERVE_OPTIONS.attributeFilter, 'id', 'data-reactroot', 'data-v-app'])],
}

export function createMutationBatch(s: EngineState, scanner: Scanner, applier: Applier, checkLocation: () => boolean) {
  const runNeedsWork = (run: readonly Text[]): boolean =>
    run.some((node) => hasLatin(node.data) || s.records.hasText(node)) ||
    SPACE_ONLY_RE.test(run.map((node) => node.data).join(''))

  function seedAnchor(seed: Node): Node | null {
    if (isKbd(seed)) return kbdNeighbor(seed)
    const parent = seed.parentNode
    return isKbd(parent) ? kbdNeighbor(parent) : seed
  }

  function parentState(parent: Element, roots: ReadonlySet<Element>): ParentState {
    if (isCovered(parent, roots)) return 'covered'
    if (!applier.insideSkipped(parent)) return 'open'
    return parent.closest(HARD_SKIP_SELECTOR) ? 'closed' : 'search'
  }

  function mountedOverlays(roots: ReadonlySet<Element>): Set<Element> {
    const overlays = new Set<Element>()
    const parents = new Map<Element, 'closed' | 'overlay' | 'open'>()
    const excluded = (element: Element): boolean =>
      elementMatches(s.hardSkipIndex, element) ||
      elementMatches(s.ignore, element) ||
      isPendingFrameworkRoot(element) ||
      applier.editorElement(element)
    for (const root of roots) {
      if (!root.isConnected || root.getRootNode() !== s.doc) continue
      const parent = root.parentElement
      if (parent) {
        let state = parents.get(parent)
        if (state === undefined) {
          state =
            isCovered(parent, roots) || applier.insideSkipped(parent)
              ? 'closed'
              : parent.closest(TRANSIENT_UI_SELECTOR)
                ? 'overlay'
                : 'open'
          parents.set(parent, state)
        }
        if (state === 'closed') continue
        if (state === 'overlay') {
          if (!excluded(root)) overlays.add(root)
          continue
        }
      }
      collectTransientUi(root, overlays, excluded)
    }
    return overlays
  }

  function processRoots(roots: ReadonlySet<Element>, mounted: ReadonlySet<Element>): void {
    if (roots.size === 0) return
    // Observer delivery precedes rendering. A portal appended behind a large list must receive
    // the same boundary-aware walk before the list consumes that frame's budget.
    if (mounted.size === 0) return walkRoots(roots)
    const overlays = mountedOverlays(mounted)
    if (overlays.size > 0) walkRoots(overlays)
    walkRoots(roots, overlays)
  }

  function walkRoots(roots: ReadonlySet<Element>, walked?: ReadonlySet<Element>): void {
    const states = new Map<Element, ParentState>()
    const stateOf = (parent: Element): ParentState => {
      let state = states.get(parent)
      if (state === undefined) states.set(parent, (state = parentState(parent, roots)))
      return state
    }
    const labelParents = new Set<Element>()
    for (const root of roots) {
      if (walked?.has(root)) continue
      if (!root.isConnected || root.getRootNode() !== s.doc) continue
      const parent = root.parentElement
      const state = parent ? stateOf(parent) : 'open'
      if (state === 'open') scanner.walk(root, 'translate')
      else if (state === 'closed') applier.restoreSubtree(root)
      else if (state === 'search' && parent !== null) {
        scanner.walk(root, 'translate', !isReentry(root))
        if (placeholderRegionOf(root) === parent) scanner.translateRegionPlaceholder(parent)
        if (!labelParents.has(parent)) {
          labelParents.add(parent)
          scanner.translateLabelsAt(parent)
        }
      }
    }
  }

  function processSeeds(seeds: ReadonlySet<Node>, roots: ReadonlySet<Element>): void {
    const heads = new Set<Text>()
    for (const seed of seeds) {
      const node = seed.isConnected && seed.getRootNode() === s.doc ? seedAnchor(seed) : null
      const parent = node?.parentNode
      if (!node || parent?.nodeType !== ELEMENT_NODE) continue
      const element = parent as Element
      const run = textRun(node)
      const head = run[0]
      if (!head || heads.has(head)) continue
      heads.add(head)
      const work = node !== seed || runNeedsWork(run) || s.inline.maybeSentence(element)
      if (!work && !s.mergeIndex.selector && !run.some(s.inline.isPunctNode)) continue
      if (roots.size > 0 && isCovered(element, roots)) continue
      if (applier.insideSkipped(element)) {
        for (const text of run) if (s.records.ownText(text)) s.records.restoreText(text)
        if (element.closest(PENDING_FRAMEWORK_ROOT)) continue
        scanner.translateRegionPlaceholder(placeholderRegionOf(element))
        scanner.translateLabelsAt(element)
        continue
      }
      s.fitting.touch(element)
      const region = applier.handleMerge(element, 'translate')
      if (region !== null) {
        s.fitting.touch(region)
        continue
      }
      if (!work) {
        s.inline.notePunct(run)
        continue
      }
      scanner.processRun(run)
      if (isMirrorElement(element)) applier.syncMirror(element)
    }
  }

  function rejudgeHosts(hosts: ReadonlySet<Element>, roots: ReadonlySet<Element>): void {
    for (const element of hosts) {
      if (
        !element.isConnected ||
        element.getRootNode() !== s.doc ||
        (roots.size > 0 && isCovered(element, roots)) ||
        applier.insideSkipped(element)
      )
        continue
      const region = applier.handleMerge(element, 'translate')
      if (region !== null) {
        s.fitting.touch(region)
        continue
      }
      if (applier.sentenceHasWebOwned(element) || !s.inline.rejudge(element)) continue
      s.fitting.touch(element)
      if (isMirrorElement(element)) applier.syncMirror(element)
    }
  }

  function processReshapedMerges(reshaped: ReadonlySet<Element>): void {
    if (!s.mergeIndex.selector) return
    for (const element of reshaped) {
      if (
        !element.isConnected ||
        element.getRootNode() !== s.doc ||
        applier.closestMerge(element) === null ||
        applier.insideSkipped(element)
      )
        continue
      const region = applier.handleMerge(element, 'translate')
      if (region !== null) s.fitting.touch(region)
    }
  }

  function relevantAttributes(element: Element, names: ReadonlySet<string>): readonly string[] {
    const localName = element.localName
    if (TIME_TAGS.has(localName)) return TIME_ATTRIBUTES.some((name) => names.has(name)) ? TIME_ATTRIBUTES : []
    return [...names].filter((name) => TRANSLATABLE.has(name) || (MIRROR.has(name) && isMirrorElement(element)))
  }

  function processAttributeChanges(
    changed: ReadonlyMap<Element, ReadonlySet<string>>,
    roots: ReadonlySet<Element>,
  ): void {
    for (const [element, names] of changed) {
      if (!element.isConnected || element.getRootNode() !== s.doc) continue
      const isExitChange =
        EXIT_ATTRIBUTES.some((name) => names.has(name)) ||
        (names.has('class') && element.classList.contains('notranslate'))
      if (isExitChange) {
        const region = applier.ignoredRegion(element)
        if (region) {
          applier.restoreIfWritten(region)
          if (applier.elementState(element) === 'root') applier.applyRootRules(element)
        }
      }
      if (roots.size > 0 && isCovered(element, roots)) continue
      const relevant = relevantAttributes(element, names)
      if (relevant.length === 0) continue
      const state = applier.elementState(element)
      if (state === 'root') {
        applier.restoreIfWritten(element)
        applier.applyRootRules(element)
        continue
      }
      if (state === 'inside') {
        applier.restoreIgnoredRegion(element)
        continue
      }
      if (TIME_TAGS.has(element.localName)) {
        applier.processTime(element)
        continue
      }
      for (const name of relevant) {
        if (!MIRROR.has(name)) applier.translateAttribute(element, name, element.getAttribute(name))
      }
      if (relevant.some((name) => MIRROR.has(name))) applier.syncMirror(element)
    }
  }

  function processMutations(
    mutations: readonly MutationRecord[],
    own: ReturnType<typeof s.records.reconcileMutations>,
  ): void {
    const roots = new Set<Element>()
    const seeds = new Set<Node>()
    const changed = new Map<Element, Set<string>>()
    const removed = new Set<Node>()
    const removedFrom = new Set<Node>()
    const addedTo = new Set<Node>()
    const mounted = new Set<Element>()
    const reshaped = new Set<Element>()
    const rewritten = new Set<Element>()
    const editorBoundaries = new Set<Element>()
    const hosts = new Set<Element>()
    const addSeed = (node: Node | null): void => {
      if (isRunNode(node) || isKbd(node)) seeds.add(node)
    }
    const addHost = (element: Element | null): void => {
      if (element !== null) hosts.add(element)
    }
    for (let i = 0; i < mutations.length; i++) {
      const mutation = mutations[i]!
      if (mutation.type === 'childList') {
        if (mutation.target.nodeType === ELEMENT_NODE) reshaped.add(mutation.target as Element)
        if (mutation.addedNodes.length > 0) addedTo.add(mutation.target)
        for (const node of mutation.addedNodes) {
          if (node.nodeType === ELEMENT_NODE) {
            roots.add(node as Element)
            mounted.add(node as Element)
            addSeed(node.previousSibling)
            addSeed(node.nextSibling)
          } else if (isTextNode(node)) {
            seeds.add(node)
          }
        }
        if (mutation.removedNodes.length > 0) {
          addSeed(mutation.previousSibling)
          addSeed(mutation.nextSibling)
          removedFrom.add(mutation.target)
          for (const node of mutation.removedNodes) {
            if (node.nodeType === ELEMENT_NODE || isTextNode(node)) removed.add(node)
          }
        }
      } else if (mutation.type === 'characterData') {
        const target = mutation.target
        if (!isTextNode(target)) continue
        // Ownership was reconciled against every oldValue before this loop. Consecutive writes to
        // one Text have the same final DOM and seed order; the last external write does the work.
        const next = mutations[i + 1]
        if (next?.target === target && next.type === 'characterData' && !own.own.has(next)) continue
        const isOwn = own.own.has(mutation) && s.records.ownText(target)
        if (isOwn) continue
        if (i > (own.lastOwnTextIndex.get(target) ?? -1)) s.records.dropOverwrittenText(target)
        seeds.add(target)
        if (target.parentElement) rewritten.add(target.parentElement)
      } else if (mutation.attributeName) {
        const element = mutation.target as Element
        const name = mutation.attributeName
        if (
          name === 'translate' &&
          !applier.insideSkipped(element) &&
          releasesTranslationFence(element, mutation.oldValue)
        ) {
          roots.add(element)
        }
        if (name === 'data-target' || ((name === 'class' || name === 'data-ssr') && isFrameworkHost(element))) {
          for (const root of changedFrameworkRoots(element, name, mutation.oldValue)) roots.add(root)
        }
        if (
          name === 'slot' ||
          (name === 'contenteditable' && !element.hasAttribute(name)) ||
          editorMarkerChanged(name, mutation.oldValue, element.getAttribute(name))
        ) {
          if (applier.editorElement(element)) {
            editorBoundaries.add(element)
            continue
          }
          // Removing an editor marker does not turn its existing draft into new page content.
          // A moved projection, by contrast, must be evaluated in its new composed location.
          if (name === 'slot') roots.add(element)
        }
        if (name === 'class' && !element.classList.contains('notranslate')) {
          if (mutation.oldValue !== null && /(?:^|[ \t\n\f\r])notranslate(?:$|[ \t\n\f\r])/.test(mutation.oldValue)) {
            roots.add(element)
          }
          if (applier.elementState(element) !== 'root') continue
        }
        const isOwn = own.own.has(mutation) && s.records.ownAttribute(element, name, element.getAttribute(name))
        if (isOwn) continue
        if (i > (own.lastOwnAttrIndex.get(element)?.get(name) ?? -1)) {
          s.records.dropOverwrittenAttribute(element, name)
        }
        const names = changed.get(element)
        if (names) names.add(name)
        else changed.set(element, new Set([name]))
      }
    }
    if (reshaped.size > 0 || changed.size > 0 || editorBoundaries.size > 0) s.timePositions.invalidate()
    for (const element of reshaped) {
      addHost(s.inline.sentenceHost(element))
      addHost(s.inline.slotHost(element))
    }
    for (const element of rewritten) addHost(s.inline.slotHost(element))
    applier.beginRound()
    try {
      // Restoring owned text changes the context of punctuation outside the editor.
      // Keep its invalidations in the same round that recomputes those neighbours.
      for (const region of editorBoundaries) {
        if (region.isConnected && region.getRootNode() === s.doc) applier.restoreIfWritten(region)
      }
      for (const parent of removedFrom) {
        s.inline.noteChildren(parent)
        s.fitting.touch(parent)
      }
      for (const parent of addedTo) s.inline.noteChildren(parent)
      for (const root of roots) s.fitting.touch(root)
      processRoots(roots, mounted)
      processSeeds(seeds, roots)
      rejudgeHosts(hosts, roots)
      processReshapedMerges(reshaped)
      processAttributeChanges(changed, roots)
      for (const element of reshaped)
        if (element.isConnected && element.getRootNode() === s.doc) applier.restoreStructural(element)
      for (const node of removed) {
        if (node.isConnected && node.getRootNode() === s.doc) continue
        if (isTextNode(node)) {
          if (s.records.ownText(node)) s.records.restoreText(node)
        } else {
          applier.restoreSubtree(node as Element)
        }
      }
    } finally {
      applier.endRound()
    }
  }

  function applyMutations(mutations: MutationRecord[]): boolean {
    s.batches++
    const own = s.records.reconcileMutations(mutations)
    if (!s.active) return false
    if (checkLocation()) return true
    if (!s.active) return false
    processMutations(mutations, own)
    applier.syncTitle()
    return false
  }

  function onMutations(mutations: MutationRecord[]): void {
    void applyMutations(mutations)
  }

  function flushMutations(): boolean {
    const pending = s.observer?.takeRecords() ?? []
    return pending.length > 0 ? applyMutations(pending) : false
  }

  function restoreParsed(): void {
    if (!s.active || !s.structuralSelector) return
    const beforeHref = s.lastHref
    flushMutations()
    if (!s.active || !s.structuralSelector || s.lastHref !== beforeHref) return
    let regions: NodeListOf<Element>
    try {
      regions = s.doc.querySelectorAll(s.structuralSelector)
    } catch {
      return
    }
    applier.beginRound()
    for (const region of regions) {
      const outer = region.parentElement && closestOf(region.parentElement, s.structuralSelector)
      if (outer === null && region.isConnected) applier.restoreIfWritten(region)
    }
    applier.endRound()
  }

  return { onMutations, flushMutations, restoreParsed, mountedOverlays }
}
