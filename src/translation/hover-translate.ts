import {
  attachBilingualBlock,
  inlineTranslationText,
  isBilingualElement,
  removeBilingualNode,
  updateBilingualVariant,
} from './bilingual'
import { acquireBlockDirection, setTranslationDirection } from './text-direction'
import { inlineUnitFor, isInlineUnitCurrent, parseInlineResult } from './inline-units'
import type { BilingualStyle, TranslationDisplayMode } from './preferences-extra'
import { isReadableElement } from './reading-context'
import { isExcludedElement } from './sites'
import { postUiTask, visitUiItems } from './live-task-scheduler'

const HOVER_BLOCK_SELECTOR = 'p, li, blockquote, h1, h2, h3, h4, h5, h6, td, th, dd, dt, figcaption'
const HOVER_STYLE_ATTR = 'data-wt-hover-style'
const HOVER_CSS = `
[data-wt-hover-preview="1"] {
  outline: 1.5px dashed color-mix(in srgb, currentColor 45%, transparent);
  outline-offset: 2px;
  border-radius: 3px;
}
[data-wt-hover-loading="1"] {
  outline: 1.5px solid color-mix(in srgb, #3b82f6 65%, transparent);
  outline-offset: 2px;
  cursor: progress !important;
}
`
const HOVER_DELAY_MS = 160
const MIN_HOVER_TEXT_LENGTH = 4
const MAX_HOVER_TEXT_LENGTH = 2000

export interface HoverTranslatorOptions {
  readonly isEnabled: () => boolean
  readonly isPageTranslated?: (node: Text) => boolean
  readonly displayMode: () => TranslationDisplayMode
  readonly bilingualStyle?: () => BilingualStyle
  readonly translateText: (text: string, signal: AbortSignal) => Promise<string | undefined>
}

export interface HoverTranslator {
  restoreAll(): void
  hasTranslated(): boolean
  setBilingualStyle(style: BilingualStyle): void
  dispose(): void
}

interface HoverRecord {
  readonly releaseDirection?: () => void
  readonly changes?: readonly { node: Text; original: string; applied: string }[]
  readonly sourceNodes?: readonly { node: Text; data: string }[]
  readonly bilingualEl?: HTMLElement
}

const inlineOptions = { isExcluded: (element: Element) => !isReadableElement(element) }

function paragraphSource(
  block: HTMLElement,
  isPageTranslated: HoverTranslatorOptions['isPageTranslated'],
  isOwned: (node: Text) => boolean,
) {
  if (!isReadableElement(block)) return
  let inspected = 0
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, (node) => {
    if (++inspected > 200) return NodeFilter.FILTER_ACCEPT
    if (node instanceof Element) return isReadableElement(node) ? NodeFilter.FILTER_SKIP : NodeFilter.FILTER_REJECT
    return node.nodeValue?.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP
  })
  const first = walker.nextNode()
  if (inspected > 200 || !(first instanceof Text)) return
  if (isPageTranslated?.(first) || isOwned(first)) return
  const unit = inlineUnitFor(first, inlineOptions)
  if (unit && unit.block !== block) return
  if (unit && isPageTranslated && unit.nodes.some(isPageTranslated)) return
  if (!unit && walker.nextNode()) return
  const nodes = unit?.nodes ?? [first]
  if (nodes.some((n) => n.parentElement?.closest(HOVER_BLOCK_SELECTOR) !== block || isOwned(n))) return
  const source = unit?.template ?? first.data
  if (source.trim().length < MIN_HOVER_TEXT_LENGTH || source.length > MAX_HOVER_TEXT_LENGTH) return
  return { first, source, unit }
}

function findHoverBlock(target: EventTarget | null): HTMLElement | undefined {
  if (!(target instanceof Element)) return undefined
  if (isBilingualElement(target) || isExcludedElement(target)) return undefined
  const block = target.closest(HOVER_BLOCK_SELECTOR)
  if (!(block instanceof HTMLElement)) return undefined
  if (isExcludedElement(block) || block.isContentEditable || block.getRootNode() !== document) return undefined
  return block
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
}

function setMarker(el: HTMLElement, attr: string, priors: WeakMap<HTMLElement, Map<string, string | null>>): void {
  let map = priors.get(el)
  if (!map) {
    map = new Map()
    priors.set(el, map)
  }
  if (!map.has(attr)) map.set(attr, el.getAttribute(attr))
  el.setAttribute(attr, '1')
}

function restoreMarker(el: HTMLElement, attr: string, priors: WeakMap<HTMLElement, Map<string, string | null>>): void {
  const map = priors.get(el)
  if (!map || !map.has(attr)) return
  const prior = map.get(attr)!
  map.delete(attr)
  if (map.size === 0) priors.delete(el)
  if (el.getAttribute(attr) !== '1') return
  if (prior === null) el.removeAttribute(attr)
  else el.setAttribute(attr, prior)
}

/**
 * 按住 Alt 并悬停段落时单独翻译该段落；再次 Alt + 点击该段落可立即恢复原文。
 */
export function createHoverTranslator(options: HoverTranslatorOptions): HoverTranslator {
  const translated = new Map<HTMLElement, HoverRecord>()
  const nodeRecords = new WeakMap<
    Text,
    { readonly element: HTMLElement; readonly original: string; readonly applied: string }
  >()
  const bilingualNodes = new WeakMap<Text, { readonly element: HTMLElement; readonly data: string }>()
  const markerPriors = new WeakMap<HTMLElement, Map<string, string | null>>()
  const activeRequests = new Map<HTMLElement, { readonly controller: AbortController }>()
  let timer: ReturnType<typeof setTimeout> | undefined
  let lastTarget: HTMLElement | undefined
  let suppressedTarget: HTMLElement | undefined
  let previewTask: AbortController | undefined
  let styleTask: AbortController | undefined
  let pendingStyle: BilingualStyle | undefined
  let navHref = typeof location === 'undefined' ? '' : location.href
  let navEpoch = 0
  let ownedStyle: HTMLStyleElement | undefined
  let disposed = false
  let internalDomMutation = false

  function syncNavEpoch(): number {
    const href = typeof location === 'undefined' ? '' : location.href
    if (href !== navHref) {
      navHref = href
      navEpoch += 1
      cancelAllRequests()
    }
    return navEpoch
  }

  function acquireStyle(): void {
    if (typeof document === 'undefined' || !document.head) return
    if (ownedStyle?.isConnected) return
    if (document.head.querySelector(`[${HOVER_STYLE_ATTR}="1"]`)) return
    const style = document.createElement('style')
    style.setAttribute(HOVER_STYLE_ATTR, '1')
    style.textContent = HOVER_CSS
    document.head.appendChild(style)
    ownedStyle = style
  }

  function releaseStyle(): void {
    if (ownedStyle !== undefined) {
      ownedStyle.remove()
      ownedStyle = undefined
    }
  }

  let mutationObserver: MutationObserver | undefined
  function disconnectIdleObserver(): void {
    if (translated.size || activeRequests.size) return
    mutationObserver?.disconnect()
    mutationObserver = undefined
  }
  const isBilingualMutation = (rec: MutationRecord): boolean => {
    const nodes = [...rec.addedNodes, ...rec.removedNodes]
    return nodes.length > 0 && nodes.every((n) => isBilingualElement(n))
  }
  const processMutationRecords = (records: MutationRecord[]): void => {
    for (const rec of records) {
      if (rec.type === 'characterData' && rec.target instanceof Text) {
        const owned = nodeRecords.get(rec.target)
        if (owned !== undefined) {
          nodeRecords.delete(rec.target)
          const elRec = translated.get(owned.element)
          if (elRec?.changes && !elRec.changes.some((c) => nodeRecords.has(c.node))) {
            restoreElement(owned.element)
          }
        }
        const bi = bilingualNodes.get(rec.target)
        if (bi !== undefined && rec.target.data !== bi.data) {
          restoreElement(bi.element)
        }
      }
    }
    for (const [el, req] of activeRequests) {
      if (!el.isConnected || el.getRootNode() !== document) {
        req.controller.abort()
        activeRequests.delete(el)
        restoreMarker(el, 'data-wt-hover-loading', markerPriors)
      }
    }
    const dropElements = new Set<HTMLElement>()
    for (const [el, rec] of translated) {
      if (
        !el.isConnected ||
        el.getRootNode() !== document ||
        (rec.bilingualEl !== undefined && (!rec.bilingualEl.isConnected || rec.bilingualEl.parentElement !== el))
      ) {
        dropElements.add(el)
      }
    }
    for (const rec of records) {
      if (rec.type !== 'childList') continue
      if (internalDomMutation && isBilingualMutation(rec)) continue
      const onlyInternalBi = isBilingualMutation(rec)
      for (const [el, r] of translated) {
        if (
          onlyInternalBi &&
          r.bilingualEl !== undefined &&
          r.bilingualEl.parentElement === el &&
          r.bilingualEl.isConnected
        ) {
          continue
        }
        if (el === rec.target || el.contains(rec.target)) dropElements.add(el)
      }
    }
    for (const el of dropElements) restoreElement(el)
    disconnectIdleObserver()
  }
  const ensureObserver = (): void => {
    if (
      disposed ||
      mutationObserver !== undefined ||
      typeof MutationObserver !== 'function' ||
      typeof document === 'undefined'
    ) {
      return
    }
    mutationObserver = new MutationObserver(processMutationRecords)
    mutationObserver.observe(document, { childList: true, subtree: true, characterData: true })
  }

  function restoreElement(el: HTMLElement): void {
    const rec = translated.get(el)
    if (!rec) return
    translated.delete(el)
    rec.releaseDirection?.()
    for (const { node } of rec.sourceNodes ?? []) {
      if (bilingualNodes.get(node)?.element === el) bilingualNodes.delete(node)
    }
    internalDomMutation = true
    try {
      removeBilingualNode(rec.bilingualEl)
      mutationObserver?.takeRecords()
    } finally {
      internalDomMutation = false
    }
    for (const { node, original, applied } of rec.changes ?? []) {
      const owned = nodeRecords.get(node)
      if (owned?.element === el) {
        nodeRecords.delete(node)
        if (owned.applied === applied && node.data === applied) {
          node.data = original
        }
      }
    }
    restoreMarker(el, 'data-wt-hover-translated', markerPriors)
  }

  async function translateBlock(el: HTMLElement, startedNavEpoch: number): Promise<void> {
    if (
      disposed ||
      document.hidden ||
      !options.isEnabled() ||
      !el.isConnected ||
      el.getRootNode() !== document ||
      translated.has(el)
    )
      return
    if (syncNavEpoch() !== startedNavEpoch) return
    const snapshot = paragraphSource(el, options.isPageTranslated, (n) => nodeRecords.has(n))
    if (!snapshot) return
    const { source, first, unit } = snapshot
    acquireStyle()
    ensureObserver()
    const prev = activeRequests.get(el)
    if (prev !== undefined) prev.controller.abort()
    const request = { controller: new AbortController() }
    activeRequests.set(el, request)
    restoreMarker(el, 'data-wt-hover-preview', markerPriors)
    setMarker(el, 'data-wt-hover-loading', markerPriors)
    const applyResult = (result: string | undefined): void => {
      if (
        disposed ||
        document.hidden ||
        request.controller.signal.aborted ||
        activeRequests.get(el) !== request ||
        syncNavEpoch() !== startedNavEpoch ||
        !el.isConnected ||
        !options.isEnabled() ||
        !result?.trim() ||
        result.trim() === source.trim()
      ) {
        return
      }
      const current = paragraphSource(el, options.isPageTranslated, (n) => nodeRecords.has(n))
      if (
        !current ||
        current.first !== first ||
        current.source !== source ||
        (unit && !isInlineUnitCurrent(unit, inlineOptions))
      )
        return
      const segments = unit ? parseInlineResult(result, unit) : [result.trim()]
      if (!segments) return
      if (options.displayMode() === 'bilingual') {
        const sourceNodes = (unit?.nodes ?? [first]).map((node) => ({ node, data: node.data }))
        if (mutationObserver) processMutationRecords(mutationObserver.takeRecords())
        if (disposed || activeRequests.get(el) !== request || !el.isConnected || el.getRootNode() !== document) return
        internalDomMutation = true
        let bilingualEl: HTMLElement | undefined
        try {
          bilingualEl = attachBilingualBlock(
            el,
            unit ? inlineTranslationText(result) : result,
            options.bilingualStyle?.(),
          )
          mutationObserver?.takeRecords()
        } finally {
          internalDomMutation = false
        }
        if (!bilingualEl) return
        setTranslationDirection(bilingualEl)
        for (const { node, data } of sourceNodes) bilingualNodes.set(node, { element: el, data })
        translated.set(el, { bilingualEl, sourceNodes })
      } else {
        const changes = (unit?.nodes ?? [first]).map((node, i) => {
          const original = node.data
          const applied = unit ? segments[i]! : original.replace(/\S[\s\S]*\S|\S/, () => segments[i]!)
          return { node, original, applied }
        })
        if (mutationObserver) processMutationRecords(mutationObserver.takeRecords())
        if (disposed || activeRequests.get(el) !== request || !el.isConnected || el.getRootNode() !== document) return
        for (const change of changes) {
          nodeRecords.set(change.node, { element: el, original: change.original, applied: change.applied })
          change.node.data = change.applied
        }
        mutationObserver?.takeRecords()
        translated.set(el, {
          changes,
          releaseDirection: acquireBlockDirection(
            el,
            changes.map((change) => change.node),
            undefined,
            changes.map((change) => change.original).join(' '),
          ),
        })
      }
      setMarker(el, 'data-wt-hover-translated', markerPriors)
    }
    try {
      const result = await options.translateText(source.trim(), request.controller.signal)
      await postUiTask(() => applyResult(result), request.controller.signal)
    } catch (error) {
      if (!request.controller.signal.aborted && !isAbortError(error)) {
        // Consume unexpected request error silently without surfacing an unhandled rejection
      }
    } finally {
      if (activeRequests.get(el) === request) {
        activeRequests.delete(el)
        restoreMarker(el, 'data-wt-hover-loading', markerPriors)
      }
      disconnectIdleObserver()
    }
  }

  function cancelAllRequests(): void {
    for (const [el, req] of activeRequests) {
      restoreMarker(el, 'data-wt-hover-loading', markerPriors)
      req.controller.abort()
    }
    activeRequests.clear()
    disconnectIdleObserver()
  }

  function clearPreview(abortRequests = true): void {
    previewTask?.abort()
    previewTask = undefined
    clearTimeout(timer)
    timer = undefined
    if (lastTarget !== undefined) {
      restoreMarker(lastTarget, 'data-wt-hover-preview', markerPriors)
      lastTarget = undefined
    }
    if (abortRequests) {
      suppressedTarget = undefined
      cancelAllRequests()
    }
  }

  function onMouseMove(event: MouseEvent): void {
    if (!event.isTrusted || document.hidden) return
    const nav = syncNavEpoch()
    if (!event.altKey) {
      clearPreview(false)
      suppressedTarget = undefined
      return
    }
    const block = !disposed && options.isEnabled() ? findHoverBlock(event.composedPath()[0] ?? null) : undefined
    if (block !== suppressedTarget) suppressedTarget = undefined
    if (block === lastTarget || (block !== undefined && block === suppressedTarget)) return
    clearPreview(false)
    if (!block || translated.has(block) || activeRequests.has(block)) return
    lastTarget = block
    const { signal } = (previewTask = new AbortController())
    const due = Date.now() + HOVER_DELAY_MS
    const onError = (error: unknown): void => {
      if (!signal.aborted) throw error
    }
    void postUiTask(() => {
      if (
        signal.aborted ||
        document.hidden ||
        !options.isEnabled() ||
        !block.isConnected ||
        !paragraphSource(block, options.isPageTranslated, (n) => nodeRecords.has(n))
      ) {
        if (!signal.aborted) clearPreview(false)
        return
      }
      acquireStyle()
      setMarker(block, 'data-wt-hover-preview', markerPriors)
      timer = setTimeout(
        () => {
          timer = undefined
          void postUiTask(() => translateBlock(block, nav), signal).catch(onError)
        },
        Math.max(0, due - Date.now()),
      )
    }, signal).catch(onError)
  }

  function onClick(event: MouseEvent): void {
    if (disposed || !event.isTrusted || !event.altKey || !options.isEnabled()) return
    const block = findHoverBlock(event.composedPath()[0] ?? null)
    if (!block || !translated.has(block)) return
    event.preventDefault()
    event.stopPropagation()
    if (mutationObserver) processMutationRecords(mutationObserver.takeRecords())
    restoreElement(block)
    clearPreview(false)
    suppressedTarget = block
  }

  function restoreAll(): void {
    clearPreview(true)
    styleTask?.abort()
    styleTask = undefined
    pendingStyle = undefined
    if (mutationObserver) processMutationRecords(mutationObserver.takeRecords())
    for (const el of [...translated.keys()]) {
      restoreElement(el)
    }
    mutationObserver?.disconnect()
    mutationObserver = undefined
    releaseStyle()
  }

  function onDeactivate(): void {
    clearPreview(false)
  }

  function onVisibility(): void {
    if (document.hidden) {
      clearPreview(true)
      styleTask?.abort()
      styleTask = undefined
    } else if (pendingStyle) setBilingualStyle(pendingStyle)
  }

  function setBilingualStyle(style: BilingualStyle): void {
    styleTask?.abort()
    pendingStyle = style
    if (disposed || document.hidden || !translated.size) return
    const task = (styleTask = new AbortController())
    visitUiItems(
      translated.values(),
      ({ bilingualEl }) => {
        if (bilingualEl) updateBilingualVariant(bilingualEl, style)
      },
      () => {
        pendingStyle = undefined
        styleTask = undefined
      },
      task.signal,
    )
  }

  function dispose(): void {
    disposed = true
    restoreAll()
    document.removeEventListener('mousemove', onMouseMove, true)
    document.removeEventListener('click', onClick, true)
    document.removeEventListener('keyup', onKeyUp, true)
    document.removeEventListener('mouseleave', onDeactivate)
    document.removeEventListener('visibilitychange', onVisibility)
    window.removeEventListener('blur', onDeactivate)
  }

  function onKeyUp(event: KeyboardEvent): void {
    if (event.key === 'Alt') {
      suppressedTarget = undefined
      clearPreview(false)
    }
  }
  document.addEventListener('mousemove', onMouseMove, true)
  document.addEventListener('click', onClick, true)
  document.addEventListener('keyup', onKeyUp, true)
  document.addEventListener('mouseleave', onDeactivate)
  document.addEventListener('visibilitychange', onVisibility)
  window.addEventListener('blur', onDeactivate)

  return {
    restoreAll,
    hasTranslated: () => translated.size > 0,
    dispose,
    setBilingualStyle,
  }
}
