/**
 * 原生时间元素（<relative-time> 等）的显示文字与 title：去掉本地时区名，中文与数字之间补空格。
 *
 * 元素按 lang 用 Intl 把文字渲染进开放的 shadowRoot，zh-CN 输出“3天前”“2024年1月5日”，
 * 与词典的“3 天前”“2024 年 1 月 5 日”不一致。元素每次渲染后同步派发 relative-time-updated
 * （冒泡、穿透 shadow），在监听中改写 shadowRoot 内的文本节点，同一任务内完成，不闪烁；
 * 元素下次渲染写回原样文字时再次改写。
 * 带时刻的写法里，zh-CN 把时区夹在日期与时刻之间（2026年10月7日 GMT+8 15:06），zh-TW 写在末尾（… 下午3:06 [GMT+8]）。
 * 时区名按偏移换算（GMT±h、UTC、PDT、HAST 等，与词典的 isLocalZone 一致），在元素日期那一刻与浏览器本地时区偏移相同就去掉，
 * 只留日期与时刻（2026 年 10 月 7 日 15:06）。元素设了其他时区时保留；元素按 lang 与选项缓存 Intl 格式、不随系统时区更新，
 * 改了系统时区后仍按旧时区生成的写法同样保留（2026 年 10 月 7 日 GMT+8 15:06）。
 *
 * title 由元素按 datetime、lang、小时制生成。改写后元素把它当作自定义 title，不再随 datetime、lang、小时制、时区更新：
 * 日期变了（React 复用元素只改 datetime）就移除改写过的 title，元素按新日期重新生成，渲染后再改写；
 * 显示文字不变（如“昨天”）时元素不派发事件，所以另外观察 datetime 属性。
 * 改写过却没有记录的 title（失效的旧实例写入、克隆体带来）不知按哪个日期生成，同样移除后由元素重新生成。
 * 还原时移除 title，元素重新生成当前语言的 title。只处理含中文的 title：GitHub 自带的 title 是英文。
 *
 * 改了系统时区（Chrome 重设默认时区，页面不刷新）：改写时记下该日期的本地偏移，偏移变了的 title 同样移除，
 * 由元素重新生成后再改写。元素渲染时就会发现；不定时刷新的元素（超过 30 天显示日期、format=datetime）不再派发事件，
 * 所以另在页面重新可见、窗口获得焦点时比较时区探针（见 createZoneWatcher），变化时逐个复位有记录的元素。
 * 普通文本与属性里由词典译出的完整时间另由 core/controller 重建匹配器重译；同一次事件两边的监听只读一次探针。
 */
import { ELEMENT_NODE, SHOW_ELEMENT, SHOW_TEXT, TIME_TAGS } from './dom'

export const TIME_UPDATED_EVENT = 'relative-time-updated'

const CJK_RE = /[一-鿿]/
const SHADOW_SKIP_SELECTOR =
  'code, pre, kbd, samp, var, script, style, textarea, [translate="no" i], .notranslate, [contenteditable=""], [contenteditable="true" i], [contenteditable="plaintext-only" i], [data-gcn-ignore]'
const DATETIME_OPTIONS: MutationObserverInit = { attributes: true, attributeFilter: ['datetime'] }
const TIME_SELECTOR = [...TIME_TAGS].join(', ')

/** 中文与数字相接处补空格：3天前 → 3 天前（无边界需要补空时零分配原样返回） */
export function spaceDigits(text: string): string {
  const len = text.length
  if (len < 2) return text
  let out = ''
  let last = 0
  let prev = text.charCodeAt(0)
  for (let i = 1; i < len; i++) {
    const curr = text.charCodeAt(i)
    const split =
      (prev >= 0x30 && prev <= 0x39 && curr >= 0x4e00 && curr <= 0x9fff) ||
      (prev >= 0x4e00 && prev <= 0x9fff && curr >= 0x30 && curr <= 0x39)
    if (split) {
      out += `${text.slice(last, i)} `
      last = i
    }
    prev = curr
  }
  return last === 0 ? text : `${out}${text.slice(last)}`
}

/** en-US 给美洲时区用的缩写（zh-TW Intl 照写，夏威夷时间写作 HAST）→ 与 UTC 的偏移（分钟） */
const ZONE_ABBREVIATIONS: Readonly<Record<string, number>> = {
  AST: -240,
  ADT: -180,
  EST: -300,
  EDT: -240,
  CST: -360,
  CDT: -300,
  MST: -420,
  MDT: -360,
  PST: -480,
  PDT: -420,
  AKST: -540,
  AKDT: -480,
  HST: -600,
  HDT: -540,
  // 夏威夷-阿留申时间：en-US 给 America/Adak 用，zh-TW 给 Pacific/Honolulu、America/Adak 用
  HAST: -600,
  HADT: -540,
}
const GMT_OFFSET_RE = /^GMT([+-])(\d{1,2})(?::(\d{2}))?$/

/** 时区写法 → 与 UTC 的偏移（分钟）：GMT、UTC、GMT±h[:mm]、PST 等缩写；不认识的返回 undefined */
export function zoneOffset(zone: string): number | undefined {
  if (zone === 'GMT' || zone === 'UTC') return 0
  if (Object.hasOwn(ZONE_ABBREVIATIONS, zone)) return ZONE_ABBREVIATIONS[zone]
  const match = GMT_OFFSET_RE.exec(zone)
  if (!match) return undefined
  const minutes = Number(match[2]) * 60 + Number(match[3] ?? 0)
  return match[1] === '-' ? -minutes : minutes
}

/** 偏移 offset（分钟）就是浏览器本地时区在 time 时刻的偏移（按当前系统时区，改了时区立即生效） */
export function isLocalOffset(offset: number, time: number): boolean {
  return -new Date(time).getTimezoneOffset() === offset
}

/** 可能是时区名的词：GMT±h[:mm]，或大写缩写（GMT、UTC、PDT、HAST 等） */
const ZONE_WORD = 'GMT[+-]\\d{1,2}(?::\\d{2})?|[A-Z]{3,4}'
/** 整个词（zh-TW 写在方括号里），连同两侧的空白 */
const ZONE_WORD_RE = new RegExp(`(^|\\s)(?:\\[(${ZONE_WORD})\\]|(${ZONE_WORD}))(\\s|$)`, 'g')

/** 去掉文字里的本地时区名：先以无大写 ASCII 字母快速跳过，零分配 */
export function stripLocalZone(text: string, time: number): string {
  let hasUpper = false
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    if (c >= 0x41 && c <= 0x5a) {
      hasUpper = true
      break
    }
  }
  if (!hasUpper) return text
  let out = text
  for (let pass = 0; pass < 4; pass++) {
    const next = out.replace(
      ZONE_WORD_RE,
      (match, before: string, bracketed: string | undefined, bare: string | undefined, after: string) => {
        const offset = zoneOffset(bracketed ?? bare ?? '')
        if (offset === undefined || !isLocalOffset(offset, time)) return match
        return before && after ? before : ''
      },
    )
    if (next === out) break
    out = next
  }
  return out
}

/** 浏览器本地时区的探针：IANA 时区名与今年 1 月、7 月的偏移 */
export function zoneProbe(): string {
  const year = new Date().getFullYear()
  const name = Intl.DateTimeFormat().resolvedOptions().timeZone
  return `${name}|${new Date(year, 0, 1).getTimezoneOffset()}|${new Date(year, 6, 1).getTimezoneOffset()}`
}

export interface ZoneWatcher {
  /** 记下当前探针，开始监听 */
  start(): void
  stop(): void
  /** 不等事件，立即比较一次探针，变化时回调；未在监听时不比较 */
  check(): void
}

/** 各次事件读到的探针：同一次事件派发给多个监听（引擎与控制器各一个）时只读一次 */
const eventProbes = new WeakMap<Event, string>()

/** 本次事件的探针：同一事件的其他监听读过就沿用 */
function probeOf(event: Event): string {
  let probe = eventProbes.get(event)
  if (probe === undefined) {
    probe = zoneProbe()
    eventProbes.set(event, probe)
  }
  return probe
}

/**
 * 本地时区变化（改了系统时区，Chrome 重设默认时区、页面不刷新）：页面重新可见（visibilitychange）或窗口获得焦点（focus）时
 * 比较探针，变化时回调。不加定时器，每次事件只读一次探针（多个监听共用）；事件之外要比较的（如恢复翻译前）调用 check
 */
export function createZoneWatcher(doc: Document, onChange: () => void): ZoneWatcher {
  let probe = ''
  let running = false

  function compare(next: string): void {
    if (next === probe) return
    probe = next
    onChange()
  }

  function onEvent(event: Event): void {
    compare(probeOf(event))
  }

  return {
    start() {
      if (running) return
      running = true
      probe = zoneProbe()
      doc.addEventListener('visibilitychange', onEvent)
      doc.defaultView?.addEventListener('focus', onEvent)
    },

    stop() {
      if (!running) return
      running = false
      doc.removeEventListener('visibilitychange', onEvent)
      doc.defaultView?.removeEventListener('focus', onEvent)
    },

    check() {
      if (running) compare(zoneProbe())
    },
  }
}

export interface TimeText {
  /** 开始监听元素渲染与本地时区变化，并观察改写过 title 的元素的 datetime */
  attach(): void
  /** 停止监听 */
  detach(): void
  /** 改写元素当前的显示文字与 title */
  sync(element: Element): void
  /**
   * 只改写元素当前的显示文字：元素将按新的小时制重新渲染（lang 不变），title 留给渲染后的事件处理，
   * 现在改写会被元素当作自定义 title、不再随小时制更新
   */
  syncText(element: Element): void
  /** 移除改写过的 title；显示文字随 lang 还原由元素重新渲染 */
  restore(element: Element): void
  /** 仅还原 root 子树内由本模块写入过 title 的元素 */
  restoreAll(root: Element): void
  /**
   * lang 或小时制将要变化：移除改写过的 title，以及改写过却没有记录的中文 title（失效实例、克隆体留下的）。
   * 元素把它们当作自定义 title 保留，换了 lang、小时制也不会重新生成；移除后元素按新的设置生成，渲染后再改写
   */
  reset(element: Element): void
}

/** 写入或认领的 title，及当时的日期与本地偏移（title 由元素按它们生成） */
interface WrittenTitle {
  readonly title: string
  /** 非日期样式的作者自设 title 原文；日期类 title 由元素自行重新生成，还原时移除属性 */
  readonly original: string | null
  /** datetime 解析出的时刻，同一时刻换种写法不算变化；无效为 NaN */
  readonly time: number
  /** 改写时浏览器本地时区在该时刻的偏移（getTimezoneOffset）；改了系统时区后不同，title 停在旧时区 */
  readonly offset: number
}

/** 元素按 datetime 解析出的时刻（与元素自己解析日期的方式一致） */
function timeOf(element: Element): number {
  return Date.parse(element.getAttribute('datetime') ?? '')
}

/** 浏览器本地时区在 time 时刻的偏移（getTimezoneOffset）；time 无效为 NaN */
function offsetAt(time: number): number {
  return new Date(time).getTimezoneOffset()
}

/** 改写过的 title 仍对得上元素：datetime 是同一时刻，该时刻的本地偏移也没变 */
function isCurrent(element: Element, written: WrittenTitle): boolean {
  const time = timeOf(element)
  return Object.is(time, written.time) && Object.is(offsetAt(time), written.offset)
}

/** 显示文字、title 的改写：去掉本地时区名（按元素的日期判断，datetime 无效时按当前时刻），中文与数字之间补空格 */
function rewrite(element: Element, text: string): string {
  const time = timeOf(element)
  return spaceDigits(stripLocalZone(text, Number.isFinite(time) ? time : Date.now()))
}

const REWRITTEN_DATE_RE = /(?:年|月|日|\d:\d{2})/

/**
 * 改写过的写法：含数字与日期/时刻分隔符且中文与数字之间已有空格（页面自设的非日期中文 title 如「发布截止日期」不算）。
 * 只看空格不看时区：旧版本改写的 title 还带着本地时区名，同样算改写过
 */
function isRewritten(title: string): boolean {
  return /\d/.test(title) && REWRITTEN_DATE_RE.test(title) && spaceDigits(title) === title
}

/** owns：元素是否由引擎设为中文（翻译中、时间本地化开启、lang 为引擎写入） */
export function createTimeText(
  doc: Document,
  owns: (element: Element) => boolean,
  MutationObserverCtor: typeof MutationObserver = globalThis.MutationObserver,
  skipShadowElement?: (element: Element) => boolean,
): TimeText {
  /** 由本模块写入或认领的 title */
  const titles = new WeakMap<Element, WrittenTitle>()
  /** 由本模块改写的开放 shadowRoot 文本节点 */
  const shadowTexts = new WeakMap<Text, { readonly original: string; readonly written: string }>()
  /** 移除过别处 title 的元素：再遇到改写过而没有记录的 title 就直接认领，免得反复移除、渲染 */
  const cleared = new WeakSet<Element>()
  let lifecycleEpoch = 0
  /** 观察改写过 title 的元素的 datetime：日期变了就移除过时的改写 */
  const observer = new MutationObserverCtor((records) => {
    for (const record of records) resetStale(record.target as Element)
  })
  /** 本次 attach 后已观察 datetime 的元素 */
  let watched = new WeakSet<Element>()
  let attached = false
  /** 本地时区变了：没有定时刷新的元素不会再派发事件，逐个复位有记录的 */
  const zoneWatcher = createZoneWatcher(doc, () => {
    for (const element of doc.querySelectorAll(TIME_SELECTOR)) resetStale(element)
  })

  function syncText(element: Element, root: ShadowRoot): void {
    const walker = doc.createTreeWalker(root, SHOW_ELEMENT | SHOW_TEXT, {
      acceptNode(node) {
        if (node.nodeType === ELEMENT_NODE) {
          const el = node as Element
          try {
            if (el.matches?.(SHADOW_SKIP_SELECTOR) || skipShadowElement?.(el)) return 2
          } catch {
            return 3
          }
          return 3
        }
        return 1
      },
    })
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node as Text
      const data = text.data
      const prev = shadowTexts.get(text)
      const original = prev !== undefined && prev.written === data ? prev.original : data
      const rewritten = rewrite(element, original)
      if (rewritten !== original) {
        if (data !== rewritten) text.data = rewritten
        shadowTexts.set(text, { original, written: rewritten })
      } else if (prev !== undefined) {
        shadowTexts.delete(text)
      }
    }
  }

  function restoreShadow(element: Element): void {
    const root = element.shadowRoot
    if (!root) return
    const walker = doc.createTreeWalker(root, SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node as Text
      const record = shadowTexts.get(text)
      if (!record) continue
      if (text.data === record.written) text.data = record.original
      shadowTexts.delete(text)
    }
  }

  function watch(element: Element): void {
    if (!attached || watched.has(element)) return
    watched.add(element)
    observer.observe(element, DATETIME_OPTIONS)
  }

  /**
   * 改写过的 title 仍在而日期已变、或本地时区已变：移除，元素复位自定义标记并按当前日期重新生成（时区以元素的格式为准），
   * 渲染后再改写
   */
  function resetStale(element: Element, expectedEpoch = lifecycleEpoch): void {
    if (expectedEpoch !== lifecycleEpoch) return
    const written = titles.get(element)
    if (written === undefined || element.getAttribute('title') !== written.title) return
    if (isCurrent(element, written)) return
    titles.delete(element)
    element.removeAttribute('title')
  }

  /** 别处改写过的 title 仍在：移除，元素复位自定义标记并按当前日期重新生成，渲染后再改写 */
  function resetForeign(element: Element, title: string, expectedEpoch: number): void {
    if (expectedEpoch !== lifecycleEpoch || !attached || !owns(element)) return
    if (element.getAttribute('title') !== title) return
    cleared.add(element)
    element.removeAttribute('title')
  }

  function syncTitle(element: Element): void {
    const title = element.getAttribute('title')
    if (title === null) return
    const written = titles.get(element)
    if (written?.title === title) {
      // 渲染中移除 title，元素不会再排一次渲染：等这次渲染结束
      if (isCurrent(element, written)) watch(element)
      else {
        const epoch = lifecycleEpoch
        queueMicrotask(() => resetStale(element, epoch))
      }
      return
    }
    if (!CJK_RE.test(title)) return
    // 已改写过：元素不生成这种写法，来自失效的旧实例或克隆体，日期可能已变；同样等渲染结束再移除
    if (isRewritten(title) && !cleared.has(element)) {
      const epoch = lifecycleEpoch
      queueMicrotask(() => resetForeign(element, title, epoch))
      return
    }
    const rewritten = rewrite(element, title)
    if (rewritten === title && !(isRewritten(title) && cleared.has(element))) return
    const original = !REWRITTEN_DATE_RE.test(title) && rewritten !== title ? title : null
    if (rewritten !== title) element.setAttribute('title', rewritten)
    const time = timeOf(element)
    titles.set(element, { title: rewritten, original, time, offset: offsetAt(time) })
    watch(element)
  }

  function sync(element: Element): void {
    const root = element.shadowRoot
    if (root) syncText(element, root)
    syncTitle(element)
  }

  function onUpdated(event: Event): void {
    const target = event.composedPath()[0] as Node | undefined
    if (target?.nodeType !== ELEMENT_NODE) return
    const element = target as Element
    if (TIME_TAGS.has(element.localName) && owns(element)) sync(element)
  }

  function restoreTitle(element: Element): void {
    restoreShadow(element)
    const written = titles.get(element)
    if (written === undefined) return
    titles.delete(element)
    if (element.getAttribute('title') === written.title) {
      if (written.original !== null) element.setAttribute('title', written.original)
      else element.removeAttribute('title')
    }
  }

  return {
    attach() {
      if (attached) return
      attached = true
      doc.addEventListener(TIME_UPDATED_EVENT, onUpdated, true)
      zoneWatcher.start()
    },

    detach() {
      if (!attached) return
      attached = false
      lifecycleEpoch++
      doc.removeEventListener(TIME_UPDATED_EVENT, onUpdated, true)
      zoneWatcher.stop()
      observer.disconnect()
      watched = new WeakSet()
    },

    sync,

    syncText(element) {
      const root = element.shadowRoot
      if (root) syncText(element, root)
    },

    restore: restoreTitle,

    restoreAll(root) {
      lifecycleEpoch++
      if (TIME_TAGS.has(root.localName)) restoreTitle(root)
      for (const el of root.querySelectorAll(TIME_SELECTOR)) restoreTitle(el)
    },

    reset(element) {
      const title = element.getAttribute('title')
      const written = titles.get(element)
      titles.delete(element)
      if (title === null) return
      if (written !== undefined) {
        if (title === written.title) {
          if (written.original !== null) element.setAttribute('title', written.original)
          else element.removeAttribute('title')
        }
        return
      }
      if (CJK_RE.test(title) && isRewritten(title)) {
        cleared.add(element)
        element.removeAttribute('title')
      }
    },
  }
}
