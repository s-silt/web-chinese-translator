import type { Applier, EngineState } from './applier'
import { isPendingFrameworkRoot } from './framework-ownership'
import { createHydrationStart } from './hydration-start'
import type { createMutationBatch } from './mutation-batch'
import type { Scanner } from './scanner'
import { elementMatches } from './selectors'

/** The initial scan can yield without retaining mutation records. Newly mounted controls still
 * use the normal scanner. The final scan sees the then-current DOM, also after stop or locale changes. */
export function createHydrationScan(
  s: EngineState,
  scanner: Scanner,
  applier: Applier,
  batch: Pick<ReturnType<typeof createMutationBatch>, 'onMutations' | 'mountedOverlays'>,
) {
  let visited = new WeakSet<Element>()
  const live = new Set<WeakRef<Element>>()

  function walk(element: Element): void {
    if (visited.has(element) || (element.parentElement && applier.insideSkipped(element.parentElement))) return
    visited.add(element)
    live.add(new WeakRef(element))
    scanner.walk(element, 'translate')
  }

  function clear(): void {
    visited = new WeakSet()
    live.clear()
  }

  function protectedElement(element: Element): boolean {
    const slot = element.assignedSlot
    return (
      elementMatches(s.hardSkipIndex, element) ||
      elementMatches(s.ignore, element) ||
      isPendingFrameworkRoot(element) ||
      Boolean(slot && applier.editorElement(slot))
    )
  }

  const startup = createHydrationStart(
    s.doc,
    () => {
      clear()
      if (s.active) {
        scanner.walkDocument('translate')
        applier.syncTitle()
      }
    },
    protectedElement,
    (blocked) => {
      const ancestors = new Set<Element>()
      for (const root of blocked) {
        for (let el = root.parentElement; el && !ancestors.has(el); el = el.parentElement) ancestors.add(el)
      }
      // Remove only the unresolved branch from this walk. Sibling islands can finish independently.
      const queue: Element[] = [s.doc.documentElement]
      applier.beginRound()
      try {
        for (const element of queue) {
          if (blocked.has(element) || applier.insideSkipped(element)) continue
          if (ancestors.has(element)) for (const child of element.children) queue.push(child)
          else walk(element)
        }
      } finally {
        applier.endRound()
      }
    },
  )

  function insideEarlyRegion(node: Node): boolean {
    if (live.size === 0) return false
    for (let el = node.nodeType === 1 ? (node as Element) : node.parentElement; el; el = el.parentElement) {
      if (visited.has(el)) return true
    }
    return false
  }

  function mutations(records: MutationRecord[]): void {
    startup.track(records)
    if (!startup.pending) return batch.onMutations(records)
    const additions = new Set<Element>()
    const early: MutationRecord[] = []
    for (const record of records) {
      if (insideEarlyRegion(record.target)) early.push(record)
      else if (record.type === 'childList') {
        for (const node of record.addedNodes) if (node.nodeType === 1) additions.add(node as Element)
      }
    }
    if (early.length) batch.onMutations(early)
    if (!s.active) return
    applier.beginRound()
    try {
      for (const ref of live) {
        const element = ref.deref()
        if (element?.isConnected && element.getRootNode() === s.doc) continue
        if (element) {
          visited.delete(element)
          applier.restoreSubtree(element)
        }
        live.delete(ref)
      }
      if (s.doc.readyState !== 'loading' || s.doc.defaultView?.navigator.userActivation?.hasBeenActive) {
        for (const overlay of batch.mountedOverlays(additions)) walk(overlay)
      }
    } finally {
      applier.endRound()
    }
  }

  return {
    get pending(): boolean {
      return startup.pending
    },
    get watchingParser(): boolean {
      return startup.watchingParser
    },
    start(): boolean {
      if (!startup.discoverDuringWalk()) return startup.start()
      let declared = false
      // A compound rule can reach a later island before the document walker sees its host.
      // Both paths withhold the source, then leave the outer scanner round before bootstrapping.
      s.discoverHydrationRoot = (element) => {
        if (!element.firstChild) return false
        for (let parent: Element | null = element; parent; parent = parent.parentElement) {
          if (protectedElement(parent)) return false
        }
        declared = true
        return true
      }
      try {
        scanner.walkDocument('translate')
      } finally {
        s.discoverHydrationRoot = undefined
      }
      if (!s.active) return true
      if (declared && !startup.start()) return false
      if (!startup.pending) applier.syncTitle()
      return true
    },
    mutations,
    retranslate(): void {
      applier.beginRound()
      try {
        for (const ref of live) {
          const el = ref.deref()
          if (el?.isConnected && el.getRootNode() === s.doc) {
            if (el.parentElement && applier.insideSkipped(el.parentElement)) applier.restoreSubtree(el)
            else scanner.walk(el, 'retranslate')
          }
        }
      } finally {
        applier.endRound()
      }
    },
    stop(): void {
      startup.stop()
      clear()
    },
  }
}
