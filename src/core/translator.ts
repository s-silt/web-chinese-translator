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
import { OBSERVE_OPTIONS, createMutationBatch } from './mutation-batch'
import { createScanner } from './scanner'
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

  function retranslate(): void {
    scanner.walkDocument('retranslate')
    applier.syncTitle()
  }

  function checkLocation(): boolean {
    if (!s.active) return false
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
      s.lastHref = s.host.location.href
      s.untranslated.startVisit()
      applier.updateCollectHere()
      s.pages = s.resolvePages()
      s.pagesKey = s.pages.join('|')
      applier.compileIgnore()
      s.timeText.attach()
      s.observer = new s.host.MutationObserver(batch.onMutations)
      s.observer.observe(s.doc, OBSERVE_OPTIONS)
      scanner.walkDocument('translate')
      if (!s.active) return
      applier.syncTitle()
      if (s.active && s.doc.readyState === 'loading') s.doc.addEventListener('DOMContentLoaded', batch.restoreParsed)
    },

    stop() {
      if (!s.active) return
      s.active = false
      scanner.stop()
      s.observer?.disconnect()
      s.observer = null
      s.doc.removeEventListener('DOMContentLoaded', batch.restoreParsed)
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
      batch.flushMutations()
      if (!s.active) return
      applier.compileIgnore()
      retranslate()
    },

    setLocale(next, lang) {
      s.matcher = next
      s.timeLang = lang
      if (!s.active) return
      batch.flushMutations()
      if (!s.active) return
      applier.compileIgnore()
      retranslate()
    },

    setFeatures(next) {
      const previous = s.features
      s.features = { ...s.features, ...next }
      if (!s.active) return
      batch.flushMutations()
      if (!s.active) return
      if (previous.translateTime !== s.features.translateTime) applier.processAllTime()
      if (previous.translateTitle !== s.features.translateTitle) applier.syncTitle()
      if (previous.collectUntranslated === s.features.collectUntranslated) return
      if (!s.features.collectUntranslated) {
        applier.clearUntranslated()
        return
      }
      applier.updateCollectHere()
      scanner.walkDocument('translate')
    },

    checkLocation() {
      return batch.flushMutations() || checkLocation()
    },
    flush() {
      batch.flushMutations()
    },

    translatedCount() {
      return s.active ? applier.countTranslated() : 0
    },

    drainUntranslated() {
      return s.untranslated.drain()
    },
  }
}
