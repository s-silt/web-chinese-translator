import {
  canTranslateFixedFormAttributes,
  fixedTextContext,
  FIXED_ATTRIBUTES,
  isFixedExcludedElement,
  isFixedUiElement,
} from '../../src/translation/sites'
import type { HarvestedString } from '../harvest-extract'
import * as siteRules from '../../src/translation/sites'

// Older extension builds predate the standalone Colab pane label.
const standaloneAriaLabel = (siteRules as { canTranslateFixedAriaLabel?: (el: Element) => boolean })
  .canTranslateFixedAriaLabel

/**
 * Measure the same controls across the extension's restore/resume cycle. The
 * JSHandle retained by the caller belongs to one page visit and is disposed
 * before that tab is closed. The audit never persists form values.
 */
export interface Observation {
  node: Node
  attribute: string | null
  source: string
}

export interface AuditSnapshot {
  observations: Observation[]
  selectors: { hits: string[]; invalid: string[] }
  documentTitle: string
  visibleTextLength: number
  longTaskCutoff: number
}

export function takeSnapshot(args: {
  colab: boolean
  controls: string
  exclude: string
  selectors: string[]
}): AuditSnapshot {
  const observations: Observation[] = []
  // Newer builds inspect Text.assignedSlot as well as the light-DOM parent.
  const textExcluded: (element: Element, text: Text) => boolean = isFixedExcludedElement
  const hits = new Set<string>()
  const invalid = new Set<string>()
  const visitedRoots: (Document | ShadowRoot)[] = [document]
  const isControl = (element: Element): boolean => {
    let current: Element | null = element
    while (current) {
      if (current.closest(args.controls)) return true
      const root = current.getRootNode()
      current = root instanceof ShadowRoot ? root.host : null
    }
    return false
  }
  const add = (node: Node, raw: string | null, attribute: string | null): void => {
    const value = raw?.trim().replace(/\s+/g, ' ')
    if (value && value.length <= 200 && /[a-z]/i.test(value)) {
      observations.push({ node, attribute, source: value })
    }
  }
  for (const root of visitedRoots) {
    for (const selector of args.selectors) {
      if (hits.has(selector) || invalid.has(selector)) continue
      try {
        if (root.querySelector(selector)) hits.add(selector)
      } catch {
        invalid.add(selector)
      }
    }
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!(node instanceof Element)) return NodeFilter.FILTER_ACCEPT
        if (args.colab && canTranslateFixedFormAttributes(node)) return NodeFilter.FILTER_ACCEPT
        if (args.colab ? isFixedExcludedElement(node) : node.matches(args.exclude)) return NodeFilter.FILTER_REJECT
        return NodeFilter.FILTER_ACCEPT
      },
    })
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node instanceof Element) {
        if (node.shadowRoot) visitedRoots.push(node.shadowRoot)
        if (args.colab ? canTranslateFixedFormAttributes(node) || isFixedUiElement(node) : isControl(node)) {
          for (const name of FIXED_ATTRIBUTES) {
            if (args.colab && name === 'placeholder' && !canTranslateFixedFormAttributes(node)) continue
            add(node, node.getAttribute(name), name)
          }
        } else if (args.colab && standaloneAriaLabel?.(node)) {
          add(node, node.getAttribute('aria-label'), 'aria-label')
        }
      } else if (
        node instanceof Text &&
        node.parentElement &&
        (args.colab
          ? !textExcluded(node.parentElement, node) && fixedTextContext(node.parentElement, node.data)
          : isControl(node.parentElement))
      ) {
        add(node, node.data, null)
      }
    }
  }
  return {
    observations,
    selectors: { hits: [...hits], invalid: [...invalid] },
    documentTitle: document.title,
    visibleTextLength: document.body.innerText.trim().length,
    longTaskCutoff: performance.now(),
  }
}

export function harvestFixed(snapshot: AuditSnapshot): HarvestedString[] {
  const counts = new Map<string, HarvestedString>()
  for (const { source, attribute } of snapshot.observations) {
    const kind = attribute === null ? 'text' : 'attr'
    const key = kind + '\0' + source
    const old = counts.get(key)
    counts.set(key, { text: source, kind, count: (old?.count ?? 0) + 1 })
  }
  return [...counts.values()]
}

export function readObserved(
  snapshot: AuditSnapshot,
): { source: string; result: string | null; kind: 'attr' | 'text' }[] {
  return snapshot.observations.map(({ node, attribute, source }) => {
    const raw = !node.isConnected
      ? null
      : attribute === null
        ? node.nodeValue
        : (node as Element).getAttribute(attribute)
    return {
      source,
      kind: attribute === null ? 'text' : 'attr',
      result: raw == null ? null : raw.trim().replace(/\s+/g, ' '),
    }
  })
}

export function startLongTaskLog(): void {
  const recorded: { start: number; duration: number }[] = []
  const state = window as Window & { wctAuditLongTasks?: typeof recorded }
  if (!PerformanceObserver.supportedEntryTypes.includes('longtask')) return
  state.wctAuditLongTasks = recorded
  new PerformanceObserver((list) => {
    for (const task of list.getEntries()) recorded.push({ start: task.startTime, duration: task.duration })
  }).observe({ type: 'longtask', buffered: true })
}

export function longTaskLog(): { start: number; duration: number }[] | null {
  return (window as Window & { wctAuditLongTasks?: { start: number; duration: number }[] }).wctAuditLongTasks ?? null
}
