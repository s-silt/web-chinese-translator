/**
 * 翻译引擎协调层：组合 applier（文本/属性/时间改写与还原）、scanner（DOM 与重入区域遍历）和
 * mutation-batch（MutationObserver 增量批处理），对外提供稳定的生命周期与定位接口。
 */
import {
  createApplier,
  createEngineState,
  defaultHourCycle,
  type TranslatorFeatures,
  type TranslatorHost,
  type TranslatorOptions,
} from './applier'
import type { Matcher } from './matcher'
import { isPendingFrameworkRoot } from './framework-ownership'
import { elementMatches } from './selectors'
import { createHydrationScan } from './hydration-scan'
import { OBSERVE_OPTIONS, PARSING_OBSERVE_OPTIONS, createMutationBatch } from './mutation-batch'
import { createScanner } from './scanner'
import { atNativeOpen, smallOverlayNodes } from './opening-overlay'
import type { PageKey } from './types'
import type { UntranslatedDelta } from './untranslated'

export { defaultHourCycle, type TranslatorFeatures, type TranslatorHost, type TranslatorOptions }

export interface Translator {
  readonly active: boolean
  /** 当前页面类型 */
  readonly pages: readonly PageKey[]
  readonly features: TranslatorFeatures
  /** 变动回调次数（诊断用） */
  readonly batches: number
  /** 全量翻译并开始观察 */
  start(): void
  /** 隐藏标签页休眠：暂停观察但保留已有译文与记录，恢复可见时增量补译 */
  setHidden(hidden: boolean): void
  /** 断开观察并还原全部文本、属性、标题、时间元素属性 */
  stop(): void
  /** 更换匹配器（自定义词条变化）：基于原文重译 */
  setMatcher(matcher: Matcher): void
  /** 更换语言：匹配器与时间元素的 lang、hour-cycle 一并更换，基于原文重译 */
  setLocale(matcher: Matcher, timeLang: string): void
  setFeatures(features: Partial<TranslatorFeatures>): void
  /** 比较地址；页面类型变化时基于原文重译。返回是否已全量重译 */
  checkLocation(): boolean
  /** 立即处理尚未回调的变动 */
  flush(): void
  /** 已翻译的文本节点与属性数 */
  translatedCount(): number
  /** 取出未翻译增量（诊断用） */
  drainUntranslated(): UntranslatedDelta[]
}

export function createTranslator(options: TranslatorOptions): Translator {
  const s = createEngineState(options)
  const applier = createApplier(s)
  const scanner = createScanner(s, applier)
  let hidden = false
  let pendingRetranslate = false
  let resumeStartup = false

  function retranslate(): void {
    if (hydration.pending) {
      hydration.retranslate()
      return
    }
    scanner.walkDocument('retranslate')
    applier.syncTitle()
  }

  function checkLocation(): boolean {
    if (!s.active || hidden) return false
    const href = s.host.location.href
    if (href === s.lastHref) return false
    s.lastHref = href
    s.untranslated.startVisit()
    applier.updateCollectHere()
    s.onLocationChange?.(href)
    if (!s.active) return false
    const next = s.resolvePages()
    const key = next.join('|')
    if (key === s.pagesKey) {
      applier.syncTitle()
      return false
    }
    s.pages = next
    s.pagesKey = key
    applier.compileIgnore()
    retranslate()
    return true
  }

  const batch = createMutationBatch(s, scanner, applier, checkLocation)
  const hydration = createHydrationScan(s, scanner, applier, batch)

  function onOpening(event: Event): void {
    atNativeOpen(event, s.doc, (root, opening) => {
      if (
        !s.active ||
        hidden ||
        hydration.pending ||
        s.doc.readyState === 'loading' ||
        s.roundSources !== null ||
        root.getRootNode() !== s.doc ||
        s.lastHref !== s.host.location.href ||
        root.closest('[hidden],[inert],[aria-hidden="true" i]') ||
        applier.insideSkipped(root) ||
        (root.parentElement && applier.closestMerge(root.parentElement))
      )
        return
      // The external ancestry was checked above. Inside this bounded light tree each parent
      // precedes its children; a protected element ends this fast path before its text is read.
      const excludedHere = (el: Element): boolean =>
        elementMatches(s.hardSkipIndex, el) || elementMatches(s.ignore, el) || isPendingFrameworkRoot(el)
      const nodes = smallOverlayNodes(root, excludedHere, true)
      if (
        !nodes ||
        nodes.some((node) =>
          node.nodeType === 3
            ? s.records.hasText(node as Text)
            : node.nodeType === 1 && s.records.translatedNames(node as Element).length > 0,
        )
      )
        return
      const observer = s.observer
      applier.beginRound()
      try {
        scanner.walk(root, 'translate')
      } finally {
        applier.endRound()
      }
      // A later handler registered during dispatch can still cancel. Only this fresh panel was written.
      queueMicrotask(() => {
        if (
          !s.active ||
          observer !== s.observer ||
          (!opening.defaultPrevented &&
            root.isConnected &&
            !applier.insideSkipped(root) &&
            smallOverlayNodes(root, excludedHere))
        )
          return
        for (const node of nodes) {
          if (node.nodeType === 3) s.records.restoreText(node as Text)
          else if (node.nodeType === 1) s.records.restoreAttributes(node as Element)
        }
      })
    })
  }

  function flush(): boolean {
    if (!hydration.pending && !hydration.watchingParser) return batch.flushMutations()
    const pending = s.observer?.takeRecords()
    if (pending?.length) hydration.mutations(pending)
    return false
  }

  function restoreParsed(): void {
    // Earlier DOMContentLoaded listeners can synchronously append more server content. Consume
    // those records under the same startup rule before running the existing structural cleanup.
    if (hydration.pending || hydration.watchingParser) flush()
    s.observer?.observe(s.doc, OBSERVE_OPTIONS)
    batch.restoreParsed()
  }

  return {
    get active() {
      return s.active
    },
    get pages() {
      return s.active ? s.pages : s.resolvePages()
    },
    get features() {
      return s.features
    },
    get batches() {
      return s.batches
    },

    start() {
      if (s.active) return
      s.active = true
      pendingRetranslate = false
      resumeStartup = hidden
      s.lastHref = s.host.location.href
      s.untranslated.startVisit()
      applier.updateCollectHere()
      s.pages = s.resolvePages()
      s.pagesKey = s.pages.join('|')
      applier.compileIgnore()
      s.observer = new s.host.MutationObserver(hydration.mutations)
      s.doc.addEventListener('beforetoggle', onOpening, true)
      if (hidden) {
        pendingRetranslate = true
        return
      }
      s.timeText.attach()
      s.observer.observe(s.doc, s.doc.readyState === 'loading' ? PARSING_OBSERVE_OPTIONS : OBSERVE_OPTIONS)
      if (!hydration.start()) {
        scanner.walkDocument('translate')
        if (!s.active) return
        applier.syncTitle()
      }
      if (s.active && s.doc.readyState === 'loading') s.doc.addEventListener('DOMContentLoaded', restoreParsed)
    },

    setHidden(next) {
      if (next === hidden) return
      hidden = next
      if (!s.active) return
      if (next) {
        flush()
        resumeStartup = hydration.pending || hydration.watchingParser
        hydration.stop()
        scanner.stop()
        s.observer?.disconnect()
        s.doc.removeEventListener('DOMContentLoaded', restoreParsed)
        s.timeText.detach()
        return
      }
      s.timeText.attach()
      s.observer?.observe(s.doc, s.doc.readyState === 'loading' ? PARSING_OBSERVE_OPTIONS : OBSERVE_OPTIONS)
      if (s.doc.readyState === 'loading') s.doc.addEventListener('DOMContentLoaded', restoreParsed)
      const full = pendingRetranslate
      pendingRetranslate = false
      if (full) applier.compileIgnore()
      // stop() drops unresolved roots. Re-establish their boundary before any URL or locale rescan.
      const scanned = resumeStartup && hydration.start()
      resumeStartup = false
      if (!s.active) return
      if (checkLocation()) return
      if (full) {
        retranslate()
        if (s.active && !hydration.pending) applier.processAllTime()
      } else if (!scanned && !hydration.pending) {
        scanner.walkDocument('translate')
        if (!s.active) return
        applier.syncTitle()
        applier.processAllTime()
      }
    },

    stop() {
      if (!s.active) return
      s.active = false
      pendingRetranslate = false
      hydration.stop()
      scanner.stop()
      s.observer?.disconnect()
      s.observer = null
      s.doc.removeEventListener('beforetoggle', onOpening, true)
      s.doc.removeEventListener('DOMContentLoaded', restoreParsed)
      s.timeText.detach()
      const root = s.doc.documentElement
      if (root) applier.restoreAll(root)
      s.records.clear()
      s.inline.reset()
      s.fitting.reset()
      s.mergedOnce = new WeakSet()
    },

    setMatcher(next) {
      s.matcher = next
      if (!s.active) return
      if (hidden) {
        pendingRetranslate = true
        return
      }
      flush()
      if (!s.active) return
      applier.compileIgnore()
      retranslate()
    },

    setLocale(next, lang) {
      s.matcher = next
      s.timeLang = lang
      if (!s.active) return
      if (hidden) {
        pendingRetranslate = true
        return
      }
      flush()
      if (!s.active) return
      applier.compileIgnore()
      retranslate()
    },

    setFeatures(next) {
      const previous = s.features
      s.features = { ...s.features, ...next }
      if (!s.active) return
      if (hidden) {
        pendingRetranslate = true
        return
      }
      flush()
      if (!s.active) return
      if (!hydration.pending && previous.translateTime !== s.features.translateTime) applier.processAllTime()
      if (!hydration.pending && previous.translateTitle !== s.features.translateTitle) applier.syncTitle()
      if (previous.collectUntranslated === s.features.collectUntranslated) return
      if (!s.features.collectUntranslated) {
        applier.clearUntranslated()
        return
      }
      applier.updateCollectHere()
      if (!hydration.pending) scanner.walkDocument('translate')
    },

    checkLocation() {
      return flush() || checkLocation()
    },
    flush() {
      flush()
    },

    translatedCount() {
      return s.active ? applier.countTranslated() : 0
    },

    drainUntranslated() {
      return s.untranslated.drain()
    },
  }
}
