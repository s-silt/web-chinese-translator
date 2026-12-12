import { isFrameworkHost, isPendingFrameworkRoot, PENDING_FRAMEWORK_ROOT } from '../core/framework-ownership'
import { createHydrationStart } from '../core/hydration-start'
import { atNativeOpen, smallOverlayNodes } from '../core/opening-overlay'
import {
  EDITOR_MARKERS,
  editorMarkerChanged,
  inEditor,
  isNativeField,
  lightDomOwner,
  restoreTextData,
} from '../shared/editor-surface'
import { createDomScanner, type DomScanner } from './dom-walker'
import { acquireBlockDirection, acquireCaptionDirection, setTranslationDirection } from './text-direction'
import { runFrameWrites, runTaskSlices, visitUiItems } from './live-task-scheduler'
import { isColabAddTextButton, isColabContent, isColabDocument } from '../core/selectors'
import { collectTransientUi, isTransientUi, TRANSIENT_UI_SELECTOR } from '../core/transient-ui'
import { textOwnership } from '../shared/text-ownership'
import { pageIdentity } from './page-lifecycle'
import { backoffDelayMs, isTransientFailure, MAX_ATTEMPTS, MAX_RETRY_AFTER_MS, type FailureInfo } from './failure'
import {
  invalidateLayout,
  observeTextBatch,
  openedTextsFit,
  tryReplaceText,
  tryReplaceTexts,
  tryReplaceTextUnit,
  wasRejected,
  type OpeningTextScope,
  type TextReplacement,
} from './layout'
import { isReadableElement as isVisible, isReadableInViewport } from './reading-context'
import {
  canTranslateFixedAriaLabel,
  canTranslateFixedFormAttributes,
  closestComposed,
  createSurfaceCheck,
  FIXED_ATTRIBUTES,
  FIXED_EXCLUDE_SELECTOR,
  GENERAL_EXCLUDE_SELECTOR,
  fixedTextContext,
  isDevinReviewRowName,
  isExcludedChild,
  isExcludedElement,
  isFixedExcludedElement,
  isFixedUiElement,
  isModelCandidateText,
  joinTranslatedChunks,
  MAX_MODEL_TEXT,
  splitLongText,
} from './sites'
import { inlineUnitFor, inlineUnitKey, isInlineUnitCurrent, parseInlineResult, type InlineUnit } from './inline-units'
import type { PageTranslationProgress } from './messages'
import {
  attachBilingualBlock,
  attachBilingualNode,
  inlineTranslationText,
  removeBilingualNode,
  updateBilingualVariant,
} from './bilingual'
import { attachFrameworkCaption, needsNonstructuralCaption, type FrameworkCaption } from './framework-caption'
import type { BilingualStyle, TranslationDisplayMode } from './preferences-extra'
import type { SourceLanguage, TargetLanguage } from './target-language'

export interface DomEngine {
  /** 地址标识变化时清理上一页的调度和额度，暂停扫描时也可调用。 */
  syncPageIdentity(): void
  start(): void
  setDocumentHidden(hidden: boolean): void
  stop(): void
  restore(): void
  setDisplayMode(mode: TranslationDisplayMode): void
  setBilingualStyle(style: BilingualStyle): void
  isModelTranslated(node: Text): boolean
  dispose(): void
  invalidate(): void
  pauseAuto(): void
  resumeAuto(): void
  isAutoPaused(): boolean
  isCapped(): boolean
  /** 上限来自字符额度，可由用户追加；记录数上限不能追加。 */
  isBudgetCapped(): boolean
  /** 用户要求继续：追加一份额度并释放字符上限；并非字符上限时返回 false。 */
  extendBudget(): boolean
  /** 单页上限设置改变后重新判断：调高后已达上限的页面继续处理 */
  budgetChanged(): void
  /** Reserve against the same page limit as DOM batches. Settle once with the billable character count. */
  reserveCaptionCharacters(chars: number): ((billed: number) => void) | undefined
  /** Reserve against the page character limit for auto-page features (e.g. glosses) independent of caption settings. */
  reserveAutoCharacters(chars: number): ((billed: number) => void) | undefined
  /** 连接变更时重新开始：取消在途批次并清零额度；普通刷新、恢复原文不得调用。 */
  resetBudget(): void
  /** 已放弃、仍保留原文的文本节点数。 */
  failedCount(): number
  /** 模型翻译进度：已计额度字符、当前额度、已译段数、排队与在途段数。 */
  progress(): PageTranslationProgress
  /** 只重新排队已放弃的文本，不动额度；页面未在自动翻译时返回 false。 */
  retryFailed(): boolean
}

/** applied 已写入；retrying 已退回待发或拆分重发；skipped 仅这些条目保留原文，页面继续；dropped 内部取消，静默重排；paused 页面已暂停；stale 批次已失效。 */
export type AutoBatchOutcome = 'applied' | 'retrying' | 'skipped' | 'dropped' | 'paused' | 'stale'

export type AutoBatchApply = (
  results: readonly string[] | undefined,
  failure?: FailureInfo,
  /** 其中由缓存提供的字符数，不计入页面预算。 */
  cachedChars?: number,
) => AutoBatchOutcome

export interface DomEngineOptions {
  captionsEnabled?(): boolean
  fixedEnabled(): boolean
  autoEnabled(): boolean
  /** 当前翻译目标语言；engine 每次判定时调用，允许设置热更新。 */
  targetLanguage(): TargetLanguage
  sourceLanguage?: () => SourceLanguage
  displayMode?: () => TranslationDisplayMode
  bilingualStyle?: () => BilingualStyle
  translateFixed?: (text: string) => string | undefined
  onAutoBatch(texts: string[], apply: AutoBatchApply): void
  onCapped?(): void
  onCapReleased?(): void
  onFailedChanged?(): void
  debounceMs?: number
  /** 单页字符预算；每次判定时读取，0 或 Infinity 为不限。不给时用 DEFAULT_BUDGET */
  autoBudget?: number | (() => number)
  recordBudget?: number
  random?: () => number
}

interface NodeRecord {
  colabTextCell?: boolean
  original: string
  applied: string
  generation: number
  location: string
}

interface ModelRendering {
  readonly changes: readonly TextReplacement[]
  readonly text: string
  readonly block?: Element
}

interface ReplayEntry {
  /** 单节点为一项；行内单元按成员顺序存每个节点的完整译文。 */
  applied: readonly string[]
  /** 行内单元成员原文：只用于廉价预筛，避免对任意文本反复序列化。 */
  members?: readonly string[]
  size: number
  target: TargetLanguage
  source: SourceLanguage
  /** 本时间窗口内，回放过该原文的重绘批次数。 */
  since: number
  count: number
  lastRedraw: number
}

interface AttrRecord {
  original: string
  applied: string
}

/** 超长文本节点的分段进度：全部分段成功才写回节点。 */
interface LongText {
  source: string
  parent: Element
  parts: (string | undefined)[]
  separators: readonly string[]
  remaining: number
}

interface AutoEntry {
  node: Text
  source: string
  request: string
  readyAt: number
  parent: Element
  /** 存在时 request 只是节点文本的一段。 */
  chunk?: { long: LongText; index: number }
  /** 行内单元：nodes[0] 作为锚点 entry.node，request = template，source = '\u0000' 拼接的逐节点原文。 */
  unit?: InlineUnit
  /** 网站在已译节点末尾追加了原文：request 只是新增部分，写回时保留已译前缀 */
  append?: AppendedTail
}

/** 已译前缀与其原文；source 的开头就是 applied */
interface AppendedTail {
  readonly applied: string
  readonly original: string
}

/** 同一原始批次拆分出的全部子请求共用：限制总请求数，并记录是否有过成功。 */
interface AutoLineage {
  subRequests: number
  succeeded: boolean
}

interface AutoBatch {
  texts: string[]
  grouped: Map<string, AutoEntry[]>
  /** 已失败过的、包含这些条目的请求数。 */
  tries: number
  lineage: AutoLineage
  /** 子批次失败后回到 splitQueue；原始批次回到 pending。 */
  isSub: boolean
}

const STABILIZE_MS = 500
const MAX_PENDING = 1000
const MAX_DEFERRED = 1000
const MAX_BATCH_ITEMS = 20
const MAX_BATCH_CHARS = 1500
const MIN_BATCH_CHARS = 400
const BATCH_CHARS_GROWTH = 100
const MAX_SPLIT_REQUESTS = 16
const MAX_BAD_OUTPUT_TRIES = 2
const MAX_FAILED_STREAK = 8
const DEFAULT_BUDGET = 20000
const MAX_TRACKED_NODES = 2048
const TRANSLATION_ATTRIBUTES = new Set([
  'style',
  'class',
  'hidden',
  'aria-hidden',
  'contenteditable',
  'translate',
  'open',
  'role',
  'onclick',
  'type',
  'slot',
  'name',
  ...EDITOR_MARKERS,
  ...FIXED_ATTRIBUTES,
])
const OVERLAY_STATE_ATTRIBUTES = new Set([
  'open',
  'popover',
  'role',
  'cmdk-root',
  'data-state',
  'hidden',
  'aria-hidden',
  'style',
  'class',
])
const RESIZE_SCAN_MS = 400
const VIEWPORT_SCAN_MS = 200
const VISIBILITY_RETRY_MS = 120
const CANCELLED_REQUEUE_MS = 1000
const MIN_BUSY_RETRY_MS = 1000
const MAX_RESTART_RETRIES = 5
/** 同页重绘回放：只存已完整写入的模型译文，按原文精确匹配；条数与字符数都有上限。 */
const MAX_REPLAY_ENTRIES = 512
const MAX_REPLAY_CHARS = 262144
/** 同一原文按重绘批次限流：一次重绘中的相同原文共用一次计数。 */
const REPLAY_WINDOW_MS = 1000
const MAX_REPLAYS_PER_WINDOW = 64
const MAX_FIXED_ATTR_WRITES = 8
const ATTR_WINDOW_MS = 1000
/** 弹窗原因提示：只记少量未解决、仍在页面上的原文节点。 */
const MAX_SKIP_NOTES = 256

type ReplayResult = 'replayed' | 'throttled' | 'blocked' | 'rejected' | 'miss'
const ownership = textOwnership()

export function createDomEngine(options: DomEngineOptions): DomEngine {
  const onColab = isColabDocument(document)
  let frameworkHostSeen = false
  function mutationElement(target: Node): Element | null {
    if (target instanceof Element) return target
    const parent = target.parentNode
    if (parent instanceof Element) return parent
    if (target instanceof ShadowRoot) return target.host
    return parent instanceof ShadowRoot ? parent.host : null
  }
  const debounceMs = options.debounceMs ?? STABILIZE_MS
  const budgetOption = options.autoBudget ?? DEFAULT_BUDGET
  function baseBudgetNow(): number {
    const value = typeof budgetOption === 'function' ? budgetOption() : budgetOption
    return Number.isFinite(value) && value > 0 ? value : Infinity
  }
  /** 本页已追加的额度份数：「继续翻译」每次追加一份基础额度 */
  let budgetShares = 1
  const budgetNow = (): number => baseBudgetNow() * budgetShares
  const random = options.random ?? Math.random
  const requestedRecords = options.recordBudget ?? MAX_TRACKED_NODES
  const recordBudget = Number.isFinite(requestedRecords)
    ? Math.max(1, Math.min(Math.trunc(requestedRecords), MAX_TRACKED_NODES))
    : MAX_TRACKED_NODES
  const records = new WeakMap<Text, NodeRecord>()
  const attrRecords = new WeakMap<Element, Map<string, AttrRecord>>()
  type AttrWrites = Map<string, { source: string; since: number; count: number }>
  let attrWrites = new WeakMap<Element, AttrWrites>()
  const modifiedTexts = new Set<Text>()
  /** 只含模型译文写入的节点：固定词典写入也进 modifiedTexts，不计入翻译进度。 */
  const modelTexts = new Map<Text, ModelRendering>()
  const modifiedElements = new Set<Element>()
  const pending = new Map<Text, AutoEntry>()
  const provisional = new Map<Text, string>()
  let cancelProvisional: (() => void) | undefined
  /** 网站在已译文本末尾追加原文时，记下已译前缀，只翻译新增部分 */
  const appendedTails = new Map<Text, AppendedTail>()
  /** 已属于某个 pending/在途行内单元的文本节点 → 其 AutoEntry；避免重复排队与逐节点抢译。 */
  let unitMembers = new WeakMap<Text, AutoEntry>()
  /** 单元译文解析失败过一次：这些节点退回到逐节点路径，不再尝试单元。 */
  const unitFallback = new WeakSet<Text>()
  const splitQueue: AutoBatch[] = []
  const longTexts = new Map<Text, LongText>()
  const deferred = new Map<Text, Element>()
  const viewportPending = new Map<Element, Set<Text>>()
  const intersectingDeferred = new Set<Element>()
  let observationOverflow = false
  let pendingOverflow = false
  let viewportTimer: ReturnType<typeof setTimeout> | undefined
  let visibilityTimer: ReturnType<typeof setTimeout> | undefined
  let capReason: 'characters' | 'records' | undefined
  let generation = 0
  let navEpoch = 0
  let lastLocation = pageIdentity(location.href)
  let spent = 0
  let budgetGeneration = 0
  let reservedChars = 0
  let capped = false
  let autoPaused = false
  let suspended = true
  let pageRequested = false
  let documentHidden = document.hidden
  let disposed = false
  let cappedNotified = false
  let activeBatch: symbol | undefined
  /** 在途批次的条目数：随 activeBatch 一起失效，progress 只在 activeBatch 存在时读取。 */
  let activeBatchNodes = 0
  let notBefore = 0
  let retryFailures = 0
  let busyRetries = 0
  let restartRetries = 0
  let failedStreak = 0
  let batchCharLimit = MAX_BATCH_CHARS
  const failedItems = new Map<Text, string>()
  // 同一节点的前缀需要还原，后缀需要重试。两个索引共用一个节点额度。
  let failedTailCount = 0
  let flushTimer: ReturnType<typeof setTimeout> | undefined
  let tasks = new AbortController()
  let applyWork: (() => boolean) | undefined
  let resizeTimer: ReturnType<typeof setTimeout> | undefined
  let cleanupScheduled = false
  let cleanupAgain = false
  /** 键：'t'+单节点原文 或 'u'+行内单元精确键 → 已成功显示的完整译文；导航、恢复、失效或设置改变时清空。只存字符串，不引用 DOM。 */
  const replay = new Map<string, ReplayEntry>()
  /** 行内单元成员原文 → 引用计数；未命中时不序列化。 */
  const unitReplayTexts = new Map<string, number>()
  /** 同一时间片内已判过的单元成员：同一段落的其余成员不再重复序列化。 */
  let unitReplaySeen: WeakMap<Text, { source: string; result: ReplayResult }> | undefined
  /** 同一扫描时间片内已排队或核验有效的行内单元：避免同段多节点重复序列化布局。 */
  let unitQueuedSeen: WeakSet<InlineUnit> | undefined
  let replayChars = 0
  let replaySlotsNeeded = 0
  let redrawBatch = 0
  /** 因布局保护或重绘限流保留原文的节点 → 当时原文；计数时清掉已解决或失效的项。 */
  const layoutSkips = new Map<Text, string>()
  const redrawSkips = new Map<Text, string>()

  function textValue(node: Text): string {
    return node.nodeValue ?? ''
  }

  function noteSkip(map: Map<Text, string>, node: Text, source: string): void {
    if (map.has(node) || map.size < MAX_SKIP_NOTES) map.set(node, source)
  }

  function noteLayoutSkips(changes: readonly TextReplacement[]): void {
    for (const change of changes) {
      if (wasRejected(change.node, change.source)) noteSkip(layoutSkips, change.node, change.source)
    }
  }

  function skipCount(map: Map<Text, string>, layout: boolean): number {
    let visible = 0
    for (const [node, source] of map) {
      const parent = node.parentElement
      const stale =
        !node.isConnected ||
        textValue(node) !== source ||
        (records.has(node) && !layoutHidden.has(node)) ||
        parent === null ||
        (layout && !wasRejected(node, source)) ||
        isExcludedElement(parent, node)
      if (stale) map.delete(node)
      else if (isVisible(parent)) visible += 1
    }
    return visible
  }

  function forgetReplay(key: string): void {
    const entry = replay.get(key)
    if (entry === undefined) return
    replay.delete(key)
    replayChars -= entry.size
    for (const text of entry.members ?? []) {
      const left = (unitReplayTexts.get(text) ?? 0) - 1
      if (left > 0) unitReplayTexts.set(text, left)
      else unitReplayTexts.delete(text)
    }
  }

  function clearReplay(): void {
    replay.clear()
    unitReplayTexts.clear()
    unitReplaySeen = undefined
    replayChars = 0
    replaySlotsNeeded = 0
    layoutSkips.clear()
    redrawSkips.clear()
  }

  function storeReplay(key: string, applied: readonly string[], size: number, members?: readonly string[]): void {
    if (size > MAX_REPLAY_CHARS) return
    forgetReplay(key)
    replay.set(key, {
      applied,
      size,
      ...(members === undefined ? {} : { members }),
      target: options.targetLanguage(),
      source: options.sourceLanguage?.() ?? 'auto',
      since: 0,
      count: 0,
      lastRedraw: -1,
    })
    replayChars += size
    for (const text of members ?? []) unitReplayTexts.set(text, (unitReplayTexts.get(text) ?? 0) + 1)
    // 单节点与行内单元共用同一份条数与字符上限
    for (const oldest of replay.keys()) {
      if (replay.size <= MAX_REPLAY_ENTRIES && replayChars <= MAX_REPLAY_CHARS) break
      forgetReplay(oldest)
    }
  }

  /** 只在单节点完整写入成功后调用：分段中途、失败或被拒的结果都不进来。 */
  function rememberReplay(node: Text): void {
    const record = records.get(node)
    if (record === undefined || textValue(node) !== record.applied || record.original === record.applied) return
    storeReplay(`t${record.original}`, [record.applied], record.original.length + record.applied.length + 1)
  }

  /** 只在整个行内单元写入成功后调用；任一成员已被改写就不记。 */
  function rememberUnitReplay(unit: InlineUnit, changes: readonly TextReplacement[]): void {
    const intact = changes.every((change) => {
      const record = records.get(change.node)
      return (
        record !== undefined && record.applied === change.translated && textValue(change.node) === change.translated
      )
    })
    if (!intact) return
    const key = `u${inlineUnitKey(unit)}`
    const applied = changes.map((change) => change.translated)
    const size =
      key.length +
      applied.reduce((sum, text) => sum + text.length, 0) +
      unit.sources.reduce((sum, text) => sum + text.length, 0)
    storeReplay(key, applied, size, unit.sources)
  }

  function replayLanguageMatches(key: string, entry: ReplayEntry): boolean {
    if (entry.target === options.targetLanguage() && entry.source === (options.sourceLanguage?.() ?? 'auto'))
      return true
    forgetReplay(key)
    return false
  }

  function allowReplay(entry: ReplayEntry): boolean {
    const now = Date.now()
    if (now - entry.since >= REPLAY_WINDOW_MS) {
      entry.since = now
      entry.count = 0
      entry.lastRedraw = -1
    }
    if (entry.lastRedraw === redrawBatch) return true
    if (entry.count >= MAX_REPLAYS_PER_WINDOW) return false
    entry.lastRedraw = redrawBatch
    entry.count += 1
    return true
  }

  function touchReplay(key: string, entry: ReplayEntry): void {
    // 刷新最近使用顺序
    replay.delete(key)
    replay.set(key, entry)
  }

  /** 网站按原样重写已译文字（同一节点、新节点或新段落）：本地重放译文，不发请求、不计额度。 */
  function replayModel(node: Text): ReplayResult {
    if (replay.size === 0 || !options.autoEnabled()) return 'miss'
    const source = textValue(node)
    const key = `t${source}`
    const entry = replay.get(key)
    if (entry === undefined || pageIdentity(location.href) !== lastLocation) return 'miss'
    if (!replayLanguageMatches(key, entry)) return 'miss'
    if (!autoCandidate(node) || appendedTails.has(node) || unitMembers.has(node)) return 'miss'
    const parent = node.parentElement!
    if (!isVisible(parent)) return 'miss'
    // 属于多节点行内单元的片段不能单独回放
    if (!unitFallback.has(node) && inlineUnitFor(node, inlineOptions) !== undefined) return 'miss'
    if (trackedCount() >= recordBudget) {
      replaySlotsNeeded = 1
      return 'blocked'
    }
    if (!allowReplay(entry)) {
      noteSkip(redrawSkips, node, source)
      return 'throttled'
    }
    if (writeNode(node, source, entry.applied[0]!) === 0) return 'rejected'
    dropEntry(node)
    touchReplay(key, entry)
    return 'replayed'
  }

  /** 行内单元按原样重绘：逐节点原文与有序标签结构都一致才整体回放，任一成员放不下就全部回滚。 */
  function replayUnit(node: Text): ReplayResult {
    if (options.displayMode?.() === 'bilingual') return 'miss'
    if (unitReplayTexts.size === 0 || !options.autoEnabled()) return 'miss'
    const source = textValue(node)
    if (!unitReplayTexts.has(source) || unitFallback.has(node) || pageIdentity(location.href) !== lastLocation)
      return 'miss'
    const seen = unitReplaySeen?.get(node)
    if (seen !== undefined && seen.source === source) return seen.result
    const unit = inlineUnitFor(node, inlineOptions)
    const result = unit === undefined ? 'miss' : replayUnitNow(unit)
    // 记录位不足时不记：腾出记录后的重扫要能再次回放
    if (result === 'miss' || result === 'throttled') {
      unitReplaySeen ??= new WeakMap()
      for (const member of unit?.nodes ?? [node]) unitReplaySeen.set(member, { source: textValue(member), result })
    }
    return result
  }

  function replayUnitNow(unit: InlineUnit): ReplayResult {
    const key = `u${inlineUnitKey(unit)}`
    const entry = replay.get(key)
    if (entry === undefined || entry.applied.length !== unit.nodes.length || !replayLanguageMatches(key, entry))
      return 'miss'
    const usable = unit.nodes.every((member, i) => {
      const parent = member.parentElement
      const source = unit.sources[i]!
      return (
        member.isConnected &&
        parent !== null &&
        !records.has(member) &&
        ownership.ownerOf(member) !== 'github' &&
        !appendedTails.has(member) &&
        !unitFallback.has(member) &&
        !wasRejected(member, source) &&
        failedItems.get(member) !== source &&
        !isExcludedElement(parent, member)
      )
    })
    if (!usable) return 'miss'
    if (unit.nodes.length > recordBudget - trackedCount()) {
      const slots = unit.nodes.length
      replaySlotsNeeded = replaySlotsNeeded === 0 ? slots : Math.min(replaySlotsNeeded, slots)
      return 'blocked'
    }
    if (!allowReplay(entry)) {
      unit.nodes.forEach((member, i) => noteSkip(redrawSkips, member, unit.sources[i]!))
      return 'throttled'
    }
    const changes = unit.nodes.map((member, i) => ({
      node: member,
      source: unit.sources[i]!,
      translated: entry.applied[i]!,
    }))
    if (!tryReplaceTextUnit(changes)) {
      noteLayoutSkips(changes)
      for (const member of unit.nodes) dropEntry(member)
      return 'rejected'
    }
    rememberRendering({ changes, block: unit.block, text: entry.applied.join('') })
    for (const change of changes) {
      rememberWrite(change)
      const anchored = unitMembers.get(change.node)
      if (anchored !== undefined) {
        clearUnit(anchored)
        if (pending.get(anchored.node) === anchored) dropEntry(anchored.node)
      }
      dropEntry(change.node)
    }
    touchReplay(key, entry)
    return 'replayed'
  }

  function rememberWrite(change: TextReplacement): void {
    layoutSkips.delete(change.node)
    redrawSkips.delete(change.node)
    records.set(change.node, {
      original: change.source,
      applied: change.translated,
      generation,
      location: lastLocation,
    })
    ownership.claim(change.node, 'web', change.translated)
    modifiedTexts.add(change.node)
  }

  const bilingualNodes = new Map<
    Text,
    {
      line?: HTMLElement
      caption?: FrameworkCaption
      releaseCaptionDirection?: () => void
      inline: boolean
      members: readonly Text[]
    }
  >()
  const bilingualBlocks = new WeakMap<Element, Text>()
  /** 原位替换被布局拒绝的模型译文仍在原有记录预算内，能回到双语但不计作已展示。 */
  const layoutHidden = new Map<Text, Element | null>()

  const directions = new WeakMap<Text, { block: HTMLElement; parent: Element | null; release: () => void }>()
  let directionStyles = new WeakMap<Element, { before: string | null; after: string | null }>()
  function trackDirectionStyle<T>(block: HTMLElement, write: () => T): T {
    if (suspended) return write()
    const before = block.getAttribute('style')
    const result = write()
    const after = block.getAttribute('style')
    if (after !== before) directionStyles.set(block, { before, after })
    return result
  }

  function setNodeDirection(node: Text, block?: Element | null): void {
    const previous = directions.get(node)
    if (previous && previous.block === block && previous.parent === node.parentElement) return
    if (previous) trackDirectionStyle(previous.block, previous.release)
    directions.delete(node)
    if (block instanceof HTMLElement && block !== document.body && block !== document.documentElement) {
      const source = records.get(node)?.original ?? provisional.get(node)
      const release = trackDirectionStyle(block, () =>
        acquireBlockDirection(block, [node], options.targetLanguage(), source),
      )
      if (release) directions.set(node, { block, parent: node.parentElement, release })
    }
  }

  // Measure the actual translated presentation. Adding dir/style after validation would
  // dirty layout again before the next visibility read, and could invalidate the fit result.
  const freshDirection = {
    apply: (node: Text) => setNodeDirection(node, node.parentElement),
    revert: (node: Text) => setNodeDirection(node),
  }
  function canStageDirection(node: Text): boolean {
    const parent = node.parentElement
    return (
      parent instanceof HTMLElement &&
      !directions.has(node) &&
      !parent.localName.includes('-') &&
      !parent.hasAttribute('is')
    )
  }

  const provisionalDirection = {
    apply(node: Text) {
      provisional.set(node, node.data)
      freshDirection.apply(node)
      ownership.claim(node, 'web', node.data)
    },
    revert(node: Text) {
      provisional.delete(node)
      ownership.release(node, 'web')
      freshDirection.revert(node)
    },
  }
  function plainLeaf(entry: AutoEntry): boolean {
    return (
      !entry.unit &&
      !entry.chunk &&
      !entry.append &&
      (options.displayMode?.() ?? 'replace') === 'replace' &&
      entry.parent !== document.body &&
      entry.parent !== document.documentElement &&
      !isNativeField(entry.parent) &&
      entry.parent.firstChild === entry.node &&
      entry.parent.lastChild === entry.node
    )
  }
  function paddedTranslation(source: string, translated: string): string {
    return (
      source.slice(0, source.length - source.trimStart().length) + translated + source.slice(source.trimEnd().length)
    )
  }

  function rememberRendering(rendering: ModelRendering): void {
    for (const { node } of rendering.changes) {
      modelTexts.set(node, rendering)
      setNodeDirection(node, rendering.block ?? node.parentElement)
    }
  }

  function recordOrdinary(change: TextReplacement): void {
    rememberWrite(change)
    rememberRendering({ changes: [change], text: change.translated })
    rememberReplay(change.node)
  }

  function showBilingual(rendering: ModelRendering): boolean {
    const { block, changes, text } = rendering
    const anchor = changes[0]!.node
    const host = block ?? anchor.parentElement
    if (
      !host ||
      changes.some(
        ({ node }) => !node.isConnected || !node.parentElement || isExcludedElement(node.parentElement, node),
      )
    )
      return false
    const style = options.bilingualStyle?.()
    const owned = Boolean(anchor.assignedSlot) || needsNonstructuralCaption(host)
    const caption = owned ? attachFrameworkCaption(host, text, style) : undefined
    const line = owned
      ? undefined
      : block
        ? attachBilingualBlock(block, text, style)
        : attachBilingualNode(anchor, text, style)
    if (!owned && !line) return false
    if (line) setTranslationDirection(line)
    // When both pseudo-elements belong to the page, keep each translation on its own Text.
    const inline = owned && !caption
    if (block) bilingualBlocks.set(block, anchor)
    const group = {
      line,
      caption,
      inline,
      releaseCaptionDirection: caption && acquireCaptionDirection(host),
      members: changes.map((change) => change.node),
    }
    for (const { node, source, translated } of changes) {
      const original = records.get(node)?.original ?? source
      // A paragraph separator retains the bidi boundary even when the page collapses newlines.
      const applied =
        inline && translated.trim() && translated.trim() !== original.trim()
          ? original + '\u2029' + translated
          : original
      if (node.data !== applied) node.data = applied
      setNodeDirection(node, inline ? host : undefined)
      layoutHidden.delete(node)
      bilingualNodes.set(node, group)
      layoutSkips.delete(node)
      redrawSkips.delete(node)
      records.set(node, { original, applied, generation, location: lastLocation })
      if (applied === original) ownership.release(node, 'web')
      else ownership.claim(node, 'web', applied)
      modifiedTexts.add(node)
      modelTexts.set(node, rendering)
    }
    return true
  }

  function displayRendering(mode: TranslationDisplayMode, rendering: ModelRendering): void {
    const { changes, block } = rendering
    const anchor = changes[0]!.node
    const bilingual = bilingualNodes.get(anchor)
    const hidden = layoutHidden.has(anchor)
    if (!hidden && (mode === 'bilingual') === (bilingual !== undefined)) return
    const current = changes.filter(
      ({ node }) =>
        node.isConnected &&
        modelTexts.get(node) === rendering &&
        records.get(node)?.applied === node.data &&
        (!block || (block.contains(node) && !isExcludedElement(block))) &&
        node.parentElement !== null &&
        !isExcludedElement(node.parentElement, node) &&
        (!hidden || layoutHidden.get(node) === node.parentElement),
    )
    if (current.length !== changes.length) {
      for (const { node } of changes) {
        if (!current.some((item) => item.node === node)) forgetNode(node)
      }
      if (hidden || current.length === 0) return
    }
    if (mode === 'bilingual') {
      if (current.length === changes.length) showBilingual(rendering)
      else for (const change of current) showBilingual({ changes: [change], text: change.translated })
    } else if (bilingual && current.length === changes.length) {
      const replacements = changes.map((change) => ({ ...change, source: records.get(change.node)!.original }))
      removeBilingualNode(bilingual.line)
      bilingual.caption?.remove()
      bilingual.releaseCaptionDirection?.()
      if (bilingual.inline) {
        for (const { node } of replacements) {
          restoreInlineCaption(node)
          setNodeDirection(node)
        }
      }
      const measurable = current.every(({ node }) => node.parentElement !== null && isVisible(node.parentElement, node))
      if (!measurable || !tryReplaceTextUnit(replacements)) {
        noteLayoutSkips(replacements)
        for (const { node } of replacements) layoutHidden.set(node, node.parentElement)
        return
      }
      if (block) bilingualBlocks.delete(block)
      for (const change of replacements) {
        bilingualNodes.delete(change.node)
        layoutHidden.delete(change.node)
        rememberWrite(change)
        setNodeDirection(change.node, block ?? change.node.parentElement)
      }
    }
  }

  let displayTask: AbortController | undefined
  let pendingMode: TranslationDisplayMode | undefined
  let pendingStyle: BilingualStyle | undefined

  function scheduleDisplay(): void {
    displayTask?.abort()
    displayTask = undefined
    const mode = pendingMode
    const style = pendingStyle
    if (suspended || disposed || (!mode && !style)) return
    const seen = new WeakSet<ModelRendering>()
    const task = (displayTask = new AbortController())
    visitUiItems(
      modelTexts.values(),
      (rendering) => {
        if (seen.has(rendering)) return
        seen.add(rendering)
        if (mode) displayRendering(mode, rendering)
        if (style) {
          const group = bilingualNodes.get(rendering.changes[0]!.node)
          if (group?.line) updateBilingualVariant(group.line, style)
          group?.caption?.setStyle(style)
        }
      },
      () => {
        displayTask = undefined
        pendingMode = undefined
        pendingStyle = undefined
      },
      task.signal,
    )
  }

  function restoreInlineCaption(node: Text): void {
    const record = records.get(node)
    if (record && node.data === record.applied && record.applied !== record.original) {
      restoreTextData(node, record.original)
      record.applied = record.original
      ownership.release(node, 'web')
    }
  }

  function forgetNode(node: Text): void {
    const group = bilingualNodes.get(node)
    const block = modelTexts.get(node)?.block
    if (group && block && bilingualBlocks.get(block) === group.members[0]) {
      bilingualBlocks.delete(block)
    }
    removeBilingualNode(group?.line)
    group?.caption?.remove()
    group?.releaseCaptionDirection?.()
    for (const member of group?.members ?? [node]) {
      if (group?.inline) restoreInlineCaption(member)
      setNodeDirection(member)
      bilingualNodes.delete(member)
      layoutHidden.delete(member)
      records.delete(member)
      modifiedTexts.delete(member)
      modelTexts.delete(member)
      ownership.release(member, 'web')
    }
  }

  function isAppended(node: Text, record: AppendedTail, value: string): boolean {
    return (
      record.applied.length > 0 &&
      !bilingualNodes.has(node) &&
      value.length > record.applied.length &&
      value.startsWith(record.applied)
    )
  }

  function restorePrefix(node: Text, record: AppendedTail): void {
    const value = textValue(node)
    if (value === record.applied) restoreTextData(node, record.original)
    else if (isAppended(node, record, value))
      restoreTextData(node, record.original + value.slice(record.applied.length))
  }

  function restoreAppends(): void {
    for (const [node, tail] of appendedTails) restorePrefix(node, tail)
    appendedTails.clear()
    failedTailCount = 0
  }

  function forgetTail(node: Text): void {
    if (appendedTails.delete(node) && failedItems.has(node)) failedTailCount--
  }

  function forgetFailure(node: Text): void {
    if (failedItems.delete(node) && appendedTails.has(node)) failedTailCount--
  }

  function forgetChangedText(node: Text, record: NodeRecord): void {
    // A streaming page can append original text to a translated prefix, even while observation is suspended.
    const value = textValue(node)
    if (isAppended(node, record, value)) {
      if (failedItems.has(node) && !appendedTails.has(node)) failedTailCount++
      appendedTails.set(node, { applied: record.applied, original: record.original })
    } else {
      forgetTail(node)
    }
    forgetNode(node)
    releaseRecordCap()
  }

  function writeNode(node: Text, source: string, translated: string): number {
    if (wasRejected(node, source)) return 0
    if (!modifiedTexts.has(node) && !appendedTails.has(node) && trackedCount() >= recordBudget) {
      markCapped('records')
      return 0
    }
    if ((options.displayMode?.() ?? 'replace') === 'bilingual') {
      if (textValue(node) !== source) return 0
      if (bilingualNodes.has(node)) forgetNode(node)
      return showBilingual({ changes: [{ node, source, translated }], text: translated }) ? 1 : 0
    }
    const change = { node, source, translated },
      changes = [change]
    const appearance = canStageDirection(node) ? freshDirection : undefined
    if (!tryReplaceText(node, source, translated, appearance)) {
      if (wasRejected(node, source)) noteSkip(layoutSkips, node, source)
      return 0
    }
    rememberWrite(change)
    rememberRendering({ changes, text: translated })
    return 1
  }

  const fixedWrites = new Map<Text, TextReplacement & { parent: Element; colabTextCell: boolean }>()
  let openingWriteScope: OpeningTextScope | undefined
  const fixedRescanBlocks = new Set<Element>()
  let recordCapDeferred = false

  function flushFixedWrites(): void {
    const queued = [...fixedWrites.values()]
    const rescanBlocks = [...fixedRescanBlocks]
    const recheck = recordCapDeferred
    fixedWrites.clear()
    fixedRescanBlocks.clear()
    recordCapDeferred = false
    if (disposed || suspended || !options.fixedEnabled()) return
    const blocked = createSurfaceCheck()
    const changes = queued.filter(
      ({ node, source, parent, colabTextCell }) =>
        node.isConnected &&
        node.parentElement === parent &&
        textValue(node) === source &&
        (!openingWriteScope || ownership.ownerOf(node) !== 'github') &&
        (!colabTextCell || isColabAddTextButton(parent)) &&
        !blocked(parent, node) &&
        !closestComposed(parent, FIXED_EXCLUDE_SELECTOR) &&
        fixedTextContext(parent, source),
    )
    const applied = tryReplaceTexts(changes, openingWriteScope)
    changes.forEach((change, index) => {
      if (applied[index]) {
        rememberWrite(change)
        setNodeDirection(change.node, change.parent)
        if (change.colabTextCell) records.get(change.node)!.colabTextCell = true
      }
    })
    // 暂存只控制准入；提交后的真实占用才触发上限及清理副作用。
    if (recheck && retainedRecordCount() >= recordBudget) markCapped('records')
    releaseRecordCap()
    // 字符上限不能挡住本地词典；被暂存占位跳过的候选也需要重扫。
    if (recheck && retainedRecordCount() < recordBudget && !disposed && !suspended && document.body !== null) {
      scanner.queue(document.body)
      return
    }
    if (rescanBlocks.length > 0 && autoActive()) {
      for (const block of rescanBlocks) {
        if (block.isConnected && !isExcludedElement(block)) scanner.queue(block)
      }
    }
  }

  function applyFixedText(node: Text): number {
    const translate = options.translateFixed
    if (translate === undefined || !options.fixedEnabled()) return 0
    const parent = node.parentElement
    const source = textValue(node)
    if (parent === null) return 0
    if (ownership.ownerOf(node) === 'github') return 0
    const record = records.get(node)
    if (record !== undefined && record.applied === source) return 0
    let translated = translate(source)
    // The visible caption "Text" abbreviates the "Text cell" menu item for this command.
    const colabTextCell =
      translated === undefined && onColab && source.trim() === 'Text' && isColabAddTextButton(parent)
    if (colabTextCell) translated = translate(source.replace('Text', 'Text cell'))
    if (translated === undefined || translated === source) return 0
    // The walker has pruned general exclusions. Only a dictionary hit needs UI context;
    // flushFixedWrites revalidates ownership immediately before committing the text.
    if (closestComposed(parent, FIXED_EXCLUDE_SELECTOR) || !fixedTextContext(parent, source)) return 0
    if (wasRejected(node, source)) return 0
    if (!modifiedTexts.has(node) && !fixedWrites.has(node) && trackedCount() >= recordBudget) {
      markCapped('records')
      return 0
    }
    fixedWrites.set(node, { node, source, translated, parent, colabTextCell })
    const anchored = unitMembers.get(node)
    if (anchored?.unit !== undefined) {
      const block = anchored.unit.block
      clearUnit(anchored)
      if (pending.get(anchored.node) === anchored) pending.delete(anchored.node)
      unitQueuedSeen = undefined
      fixedRescanBlocks.add(block)
    }
    return 1
  }

  function releaseStaleAttributes(element: Element): void {
    const map = attrRecords.get(element)
    if (map === undefined) return
    for (const [name, record] of map) {
      if (element.getAttribute(name) !== record.applied) map.delete(name)
    }
    if (map.size === 0) {
      attrRecords.delete(element)
      modifiedElements.delete(element)
      releaseRecordCap()
    }
  }

  // An attribute restored by the host loses its write record. Keep the short-lived guard independent.
  function allowAttributeWrite(element: Element, name: string, source: string): boolean {
    let byName = attrWrites.get(element)
    if (!byName) {
      byName = new Map()
      attrWrites.set(element, byName)
    }
    const prior = byName.get(name)
    const now = performance.now()
    if (!prior || prior.source !== source || now - prior.since >= ATTR_WINDOW_MS) {
      byName.set(name, { source, since: now, count: 1 })
      return true
    }
    if (prior.count >= MAX_FIXED_ATTR_WRITES) return false
    prior.count++
    return true
  }

  function applyFixedAttributes(element: Element, fromWalk = false): number {
    releaseStaleAttributes(element)
    const translate = options.translateFixed
    if (translate === undefined || !options.fixedEnabled()) return 0
    if (!element.hasAttribute('title') && !element.hasAttribute('aria-label') && !element.hasAttribute('placeholder'))
      return 0
    const nativeField = isNativeField(element)
    const formAttributes = nativeField && canTranslateFixedFormAttributes(element)
    if (
      !formAttributes &&
      (nativeField ||
        (fromWalk ? closestComposed(element, FIXED_EXCLUDE_SELECTOR) !== null : isFixedExcludedElement(element)))
    )
      return 0
    const standardAttributes = formAttributes || isFixedUiElement(element)
    if (!standardAttributes && !canTranslateFixedAriaLabel(element)) return 0
    let writes = 0
    for (const name of FIXED_ATTRIBUTES) {
      if (!standardAttributes && name !== 'aria-label') continue
      if (name === 'placeholder' && !formAttributes) continue
      const value = element.getAttribute(name)
      if (value === null || isDevinReviewRowName(element, value)) continue
      const record = attrRecords.get(element)?.get(name)
      if (record !== undefined && record.applied === value) continue
      const translated = translate(value)
      if (translated === undefined || translated === value) continue
      if (!modifiedElements.has(element) && trackedCount() >= recordBudget) {
        markCapped('records')
        return writes
      }
      if (!allowAttributeWrite(element, name, value)) continue
      let map = attrRecords.get(element)
      if (map === undefined) {
        map = new Map()
        attrRecords.set(element, map)
      }
      map.set(name, { original: value, applied: translated })
      modifiedElements.add(element)
      element.setAttribute(name, translated)
      writes += 1
    }
    return writes
  }

  function autoCandidate(node: Text): boolean {
    if (!node.isConnected || records.has(node)) return false
    if (ownership.ownerOf(node) === 'github') return false
    const parent = node.parentElement
    if (parent === null || isExcludedElement(parent, node)) return false
    const source = textValue(node)
    const tail = appendedTail(node, source)
    const judged = tail === undefined ? source : source.slice(tail.applied.length)
    return (
      !wasRejected(node, source) &&
      failedItems.get(node) !== source &&
      isModelCandidateText(judged, options.targetLanguage(), options.sourceLanguage?.() ?? 'auto')
    )
  }

  /** 节点当前值仍以记下的已译前缀开头时返回它；否则作废 */
  function appendedTail(node: Text, source: string): AppendedTail | undefined {
    const tail = appendedTails.get(node)
    if (tail === undefined) return undefined
    if (isAppended(node, tail, source)) return tail
    forgetTail(node)
    releaseRecordCap()
    return undefined
  }

  const inlineOptions = {
    isExcluded: (el: Element) => isExcludedElement(el) || !isVisible(el),
    isFrozen: (text: Text) =>
      (text.assignedSlot !== null && text.assignedSlot !== undefined && isExcludedElement(text.assignedSlot)) ||
      records.has(text) ||
      provisional.has(text) ||
      fixedWrites.has(text) ||
      appendedTails.has(text) ||
      ownership.ownerOf(text) === 'github' ||
      wasRejected(text, textValue(text)) ||
      failedItems.get(text) === textValue(text),
  }

  function unitCurrent(unit: InlineUnit): boolean {
    return isInlineUnitCurrent(unit, inlineOptions)
  }

  /** 只删自己的登记：迟到的旧 entry 不得清掉新单元的成员登记 */
  function clearUnit(entry: AutoEntry): void {
    if (entry.unit === undefined) return
    for (const member of entry.unit.nodes) {
      if (unitMembers.get(member) === entry) unitMembers.delete(member)
    }
  }

  function dropEntry(node: Text): void {
    const entry = pending.get(node)
    if (entry !== undefined) clearUnit(entry)
    pending.delete(node)
    const parent = deferred.get(node)
    if (parent === undefined) return
    deferred.delete(node)
    const set = viewportPending.get(parent)
    set?.delete(node)
    if (set?.size === 0) {
      viewportPending.delete(parent)
      intersectingDeferred.delete(parent)
      observerIo?.unobserve(parent)
    }
  }

  function defer(node: Text, parent: Element): void {
    const entry = pending.get(node)
    if (entry !== undefined) clearUnit(entry)
    pending.delete(node)
    if (deferred.get(node) === parent) return
    dropEntry(node)
    if (deferred.size >= MAX_DEFERRED) {
      observationOverflow = true
      return
    }
    deferred.set(node, parent)
    let set = viewportPending.get(parent)
    if (set === undefined) {
      set = new Set()
      viewportPending.set(parent, set)
    }
    set.add(node)
    observerIo?.observe(parent)
  }

  function queueAuto(node: Text): void {
    if (provisional.has(node) || !options.autoEnabled() || autoPaused || capped) return
    // 在途批次的预扣可能被缓存退回，只按已结算的字符判断
    if (spent - reservedChars >= budgetNow()) {
      markCapped('characters')
      return
    }
    if (!autoCandidate(node)) {
      dropEntry(node)
      return
    }
    const parent = node.parentElement!
    // 原文或父元素变化时作废旧分段，让当前节点按新位置重新排队。
    const long = longTexts.get(node)
    if (long?.source === textValue(node) && long.parent === parent) return
    if (long !== undefined) longTexts.delete(node)
    // 行内单元：该节点已属于 pending/在途单元 → 快照仍有效则不再排队；失效则清理并重建
    const anchored = unitMembers.get(node)
    if (anchored?.unit !== undefined) {
      if (unitQueuedSeen?.has(anchored.unit) || unitCurrent(anchored.unit)) {
        unitQueuedSeen ??= new WeakSet()
        unitQueuedSeen.add(anchored.unit)
        return
      }
      clearUnit(anchored)
      if (pending.get(anchored.node) === anchored) pending.delete(anchored.node)
    }
    const unit = unitFallback.has(node) || appendedTails.has(node) ? undefined : inlineUnitFor(node, inlineOptions)
    if (unit !== undefined) {
      const anchor = unit.nodes[0]!
      const block = unit.block
      if (!isReadableInViewport(block)) {
        defer(anchor, block)
        return
      }
      if (trackedCount() >= recordBudget) {
        markCapped('records')
        return
      }
      dropEntry(anchor)
      if (pending.size >= MAX_PENDING) {
        pendingOverflow = true
        return
      }
      const entry: AutoEntry = {
        node: anchor,
        source: unit.sources.join('\u0000'),
        request: unit.template,
        readyAt: Date.now() + debounceMs,
        parent: block,
        unit,
      }
      pending.set(anchor, entry)
      for (const member of unit.nodes) unitMembers.set(member, entry)
      unitQueuedSeen ??= new WeakSet()
      unitQueuedSeen.add(unit)
      scheduleFlush()
      return
    }
    if (!isReadableInViewport(parent)) {
      defer(node, parent)
      return
    }
    if (!appendedTails.has(node) && trackedCount() >= recordBudget) {
      markCapped('records')
      return
    }
    const prior = pending.get(node)
    if (prior !== undefined && prior.parent === parent) {
      if (prior.source !== textValue(node)) {
        prior.source = textValue(node)
        prior.append = appendedTail(node, prior.source)
        prior.request = requestFor(prior.source, prior.append)
        prior.readyAt = Date.now() + debounceMs
      }
      scheduleFlush()
      return
    }
    dropEntry(node)
    if (pending.size >= MAX_PENDING) {
      pendingOverflow = true
      return
    }
    const source = textValue(node)
    const append = appendedTail(node, source)
    pending.set(node, {
      node,
      source,
      request: requestFor(source, append),
      readyAt: Date.now() + debounceMs,
      parent,
      ...(append === undefined ? {} : { append }),
    })
    scheduleFlush()
  }

  function requestFor(source: string, append: AppendedTail | undefined): string {
    return (append === undefined ? source : source.slice(append.applied.length)).trim()
  }

  function scheduleFlush(): void {
    if (disposed || suspended || autoPaused || capped || activeBatch !== undefined || flushTimer !== undefined) {
      return
    }
    let earliest = splitQueue.length > 0 ? 0 : Infinity
    for (const entry of pending.values()) {
      if (!entry.node.isConnected) continue
      if (entry.readyAt < earliest) earliest = entry.readyAt
    }
    if (earliest === Infinity) return
    flushTimer = setTimeout(flush, Math.max(0, Math.max(earliest, notBefore) - Date.now()))
  }

  function clearFlush(): void {
    if (flushTimer !== undefined) {
      clearTimeout(flushTimer)
      flushTimer = undefined
    }
  }

  function liveEntry(entry: AutoEntry): 'live' | 'dead' | 'hidden' | 'soon' {
    if (entry.unit !== undefined) {
      const unit = entry.unit
      if (!unit.block.isConnected || !unitCurrent(unit)) return 'dead'
      if (isExcludedElement(unit.block)) return 'dead'
      if (!options.autoEnabled() || autoPaused || capped) return 'dead'
      const anyMemberDead = unit.nodes.some(
        (member, i) =>
          wasRejected(member, unit.sources[i]!) || records.has(member) || failedItems.get(member) === unit.sources[i],
      )
      if (anyMemberDead) return 'dead'
      if (!isReadableInViewport(unit.block)) return 'hidden'
      return entry.readyAt <= Date.now() ? 'live' : 'soon'
    }
    if (!entry.node.isConnected || textValue(entry.node) !== entry.source) return 'dead'
    const parent = entry.node.parentElement
    if (parent === null || parent !== entry.parent) return 'dead'
    if (isExcludedElement(parent, entry.node) || wasRejected(entry.node, entry.source)) return 'dead'
    if (records.has(entry.node) || failedItems.get(entry.node) === entry.source) return 'dead'
    if (entry.chunk !== undefined && longTexts.get(entry.node) !== entry.chunk.long) return 'dead'
    if (!options.autoEnabled() || autoPaused || capped) return 'dead'
    if (!isReadableInViewport(parent)) return 'hidden'
    return entry.readyAt <= Date.now() ? 'live' : 'soon'
  }

  function markCapped(reason: 'characters' | 'records'): void {
    if (reason === 'records' && fixedWrites.size > 0 && retainedRecordCount() < recordBudget) {
      recordCapDeferred = true
      return
    }
    if (capReason !== 'characters') capReason = reason
    capped = true
    clearPending(reason === 'characters')
    if (cappedNotified) return
    cappedNotified = true
    options.onCapped?.()
  }

  function releaseRecordCap(): void {
    const recordCapped = capped && capReason === 'records'
    if (!recordCapped && replaySlotsNeeded === 0) return
    const slots = recordBudget - trackedCount()
    const releaseCap = recordCapped && slots > 0
    const replayReady = replaySlotsNeeded > 0 && slots >= replaySlotsNeeded
    if (!releaseCap && !replayReady) return
    if (replayReady) replaySlotsNeeded = 0
    if (releaseCap) {
      capped = false
      capReason = undefined
      cappedNotified = false
      options.onCapReleased?.()
    }
    if (disposed || suspended || document.body === null) return
    // 分片清理腾出记录后，字符仍封顶或模型仍暂停时也要接续本地回放。
    if ((releaseCap && options.fixedEnabled()) || (options.autoEnabled() && (replayReady || !autoPaused))) {
      scanner.queue(document.body)
    }
  }

  function releaseCharacterCap(): void {
    if (!capped || capReason !== 'characters' || spent >= budgetNow()) return
    capped = false
    capReason = undefined
    cappedNotified = false
    options.onCapReleased?.()
    if (disposed || suspended || autoPaused || !options.autoEnabled() || document.body === null) return
    scanner.queue(document.body)
  }

  /** 尚未收到有效结果的批次预扣；失效时由引擎释放，不依赖迟到回包。 */
  function releaseBatchReservation(): boolean {
    const released = reservedChars
    spent -= released
    reservedChars = 0
    return released > 0
  }

  function requeueEntries(entries: readonly AutoEntry[]): void {
    if (capped) return
    for (const entry of entries) {
      clearUnit(entry)
      if (pending.has(entry.node) || deferred.has(entry.node)) continue
      if (pending.size >= MAX_PENDING) {
        pendingOverflow = true
        continue
      }
      pending.set(entry.node, entry)
      if (entry.unit !== undefined) for (const member of entry.unit.nodes) unitMembers.set(member, entry)
    }
  }

  function clearPending(keepSplitBatches = false): void {
    pending.clear()
    if (!keepSplitBatches) {
      splitQueue.length = 0
      longTexts.clear()
    }
    deferred.clear()
    viewportPending.clear()
    intersectingDeferred.clear()
    unitMembers = new WeakMap()
    unitQueuedSeen = undefined
    fixedRescanBlocks.clear()
    observationOverflow = false
    pendingOverflow = false
    if (viewportTimer !== undefined) {
      clearTimeout(viewportTimer)
      viewportTimer = undefined
    }
    if (visibilityTimer !== undefined) {
      clearTimeout(visibilityTimer)
      visibilityTimer = undefined
    }
    observerIo?.disconnect()
    clearFlush()
  }

  function flush(): void {
    flushTimer = undefined
    if (disposed || suspended || autoPaused || capped || activeBatch !== undefined || !options.autoEnabled()) {
      return
    }
    if (Date.now() < notBefore) {
      scheduleFlush()
      return
    }
    const sub = takeSplitBatch()
    if (sub !== undefined) {
      sendBatch(sub)
      return
    }
    const texts: string[] = []
    const grouped = new Map<string, AutoEntry[]>()
    let chars = 0
    let entries = 0
    const slots = recordBudget - trackedCount()
    let budgetBlocked = false
    let recordsBlocked = false
    const now = Date.now()
    for (const entry of pending.values()) {
      if (entry.readyAt > now) continue
      const state = liveEntry(entry)
      if (state === 'dead') {
        const staleUnitBlock =
          entry.unit !== undefined &&
          entry.unit.block.isConnected &&
          !isExcludedElement(entry.unit.block) &&
          !unitCurrent(entry.unit)
            ? entry.unit.block
            : undefined
        dropEntry(entry.node)
        if (staleUnitBlock !== undefined && autoActive()) scanner.queue(staleUnitBlock)
        continue
      }
      if (state === 'hidden') {
        defer(entry.node, entry.parent)
        continue
      }
      if (state === 'soon') continue
      const cost = entry.unit?.nodes.length ?? (appendedTails.has(entry.node) ? 0 : 1)
      if (entry.unit !== undefined && cost > slots) {
        // 单元节点数超过全部记录余位：丢弃并退回逐节点路径，避免以单元反复零延迟重试
        dropEntry(entry.node)
        for (const member of entry.unit.nodes) {
          unitFallback.add(member)
          queueAuto(member)
        }
        continue
      }
      if (entries + cost > slots) {
        recordsBlocked = true
        continue
      }
      if (entry.request.length > MAX_MODEL_TEXT) {
        if (texts.length > 0) continue
        // 比整份额度还长：等它会卡住全页其余内容，直接计为失败
        if (entry.request.length > budgetNow()) {
          recordFailures([entry])
          dropEntry(entry.node)
          continue
        }
        if (spent + entry.request.length > budgetNow()) {
          budgetBlocked = true
          continue
        }
        startLongText(entry)
        const first = takeSplitBatch()
        if (first !== undefined) sendBatch(first)
        else scheduleFlush()
        return
      }
      if (!grouped.has(entry.request)) {
        if (texts.length >= MAX_BATCH_ITEMS) continue
        // 上限收缩后，单条长文本仍要能独立成批
        if (texts.length > 0 && chars + entry.request.length > batchCharLimit) continue
        if (spent + chars + entry.request.length > budgetNow()) {
          budgetBlocked = true
          continue
        }
        grouped.set(entry.request, [])
        texts.push(entry.request)
        chars += entry.request.length
      }
      grouped.get(entry.request)?.push(entry)
      entries += cost
    }
    if (texts.length === 0) {
      if (budgetBlocked) markCapped('characters')
      else if (recordsBlocked && slots <= 0) markCapped('records')
      scheduleFlush()
      return
    }
    sendBatch({ texts, grouped, tries: 0, lineage: { subRequests: 0, succeeded: false }, isSub: false })
  }

  /** 取下一个仍有存活条目的拆分批次；优先于新内容发送，保持每页只有一个在途批次。 */
  function takeSplitBatch(): AutoBatch | undefined {
    for (let batch = splitQueue.shift(); batch !== undefined; batch = splitQueue.shift()) {
      const reservedNodes = new Set<Text>()
      let slots = recordBudget - trackedCount()
      const grouped = new Map<string, AutoEntry[]>()
      for (const request of batch.texts) {
        const live = (batch.grouped.get(request) ?? []).filter((entry) => {
          const state = liveEntry(entry)
          // 分段缺一段就无法写回：作废这一轮，再次可见时重新分段，已译分段由缓存退款。
          if (state !== 'live' && entry.chunk !== undefined && longTexts.get(entry.node) === entry.chunk.long) {
            longTexts.delete(entry.node)
          }
          // 在途单元已离开 pending，defer 清不掉成员登记。
          if (state !== 'live' && entry.unit !== undefined) clearUnit(entry)
          if (state === 'hidden') defer(entry.node, entry.parent)
          if (state !== 'live') return false
          const members = entry.unit?.nodes ?? [entry.node]
          // 同一长文本的多个 chunk 共用节点，只占一个记录位。
          const cost = members.filter((node) => !reservedNodes.has(node) && !appendedTails.has(node)).length
          if (cost > slots) {
            if (entry.unit !== undefined) {
              clearUnit(entry)
              for (const member of members) unitFallback.add(member)
              for (const member of members) queueAuto(member)
              return false
            }
            if (entry.chunk !== undefined && longTexts.get(entry.node) === entry.chunk.long)
              longTexts.delete(entry.node)
            queueAuto(entry.node)
            return false
          }
          for (const member of members) reservedNodes.add(member)
          slots -= cost
          return true
        })
        if (live.length > 0) grouped.set(request, live)
      }
      if (grouped.size > 0) return { ...batch, texts: [...grouped.keys()], grouped }
    }
    return undefined
  }

  function subBatch(parent: AutoBatch, texts: string[], tries: number): AutoBatch {
    const grouped = new Map(texts.map((request) => [request, parent.grouped.get(request) ?? []]))
    return { texts, grouped, tries, lineage: parent.lineage, isSub: true }
  }

  /** 把长文本节点拆成分段批次排入 splitQueue；分段大小固定，只有批次大小随上限收缩。 */
  function startLongText(entry: AutoEntry): void {
    const { chunks, separators } = splitLongText(entry.request)
    const long: LongText = {
      source: entry.source,
      parent: entry.parent,
      parts: [],
      separators,
      remaining: chunks.length,
    }
    longTexts.set(entry.node, long)
    dropEntry(entry.node)
    let current: AutoBatch | undefined
    let chars = 0
    chunks.forEach((request, index) => {
      const full =
        current !== undefined && (current.texts.length >= MAX_BATCH_ITEMS || chars + request.length > batchCharLimit)
      if (current === undefined || (full && !current.grouped.has(request))) {
        current = {
          texts: [],
          grouped: new Map(),
          tries: 0,
          lineage: { subRequests: 0, succeeded: false },
          isSub: true,
        }
        chars = 0
        splitQueue.push(current)
      }
      let group = current.grouped.get(request)
      if (group === undefined) {
        group = []
        current.grouped.set(request, group)
        current.texts.push(request)
        chars += request.length
      }
      group.push({ ...entry, request, readyAt: 0, chunk: { long, index } })
    })
  }

  /** 记下一段译文；最后一段到齐时返回整节点译文。 */
  function collectChunk(entry: AutoEntry, translated: string): string | undefined {
    const chunk = entry.chunk
    if (chunk === undefined) return translated
    const { long, index } = chunk
    if (longTexts.get(entry.node) !== long) return undefined
    long.parts[index] = translated
    long.remaining -= 1
    if (long.remaining > 0) return undefined
    longTexts.delete(entry.node)
    return joinTranslatedChunks(long.parts as string[], long.separators, options.targetLanguage())
  }

  function retainedRecordCount(): number {
    return modifiedTexts.size + modifiedElements.size + failedItems.size + appendedTails.size - failedTailCount
  }

  function trackedCount(): number {
    let count = retainedRecordCount() + provisional.size
    for (const node of fixedWrites.keys()) if (!modifiedTexts.has(node)) count += 1
    return count
  }

  function pruneFailed(): boolean {
    let changed = false
    for (const [node, source] of failedItems) {
      if (node.isConnected && textValue(node) === source) continue
      forgetFailure(node)
      changed = true
    }
    if (changed) releaseRecordCap()
    return changed
  }

  function clearFailed(): void {
    if (failedItems.size === 0) return
    failedItems.clear()
    failedTailCount = 0
    releaseRecordCap()
    options.onFailedChanged?.()
  }

  function recordFailures(entries: readonly AutoEntry[]): void {
    pruneFailed()
    for (const entry of entries) {
      const items =
        entry.unit === undefined
          ? [{ node: entry.node, source: entry.source }]
          : entry.unit.nodes.map((node, i) => ({ node, source: entry.unit!.sources[i]! }))
      if (entry.unit !== undefined) {
        clearUnit(entry)
        for (const member of entry.unit.nodes) unitFallback.add(member)
      }
      for (const item of items) {
        if (!item.node.isConnected || textValue(item.node) !== item.source || records.has(item.node)) continue
        const tail = appendedTails.has(item.node)
        const fresh = !failedItems.has(item.node)
        if (fresh && !tail && trackedCount() >= recordBudget) {
          markCapped('records')
          continue
        }
        if (fresh && tail) failedTailCount++
        failedItems.set(item.node, item.source)
        if (entry.chunk !== undefined) longTexts.delete(entry.node)
        if (!tail && trackedCount() >= recordBudget) markCapped('records')
      }
    }
    options.onFailedChanged?.()
  }

  function markItemsFailed(batch: AutoBatch): void {
    recordFailures([...batch.grouped.values()].flat())
  }

  /** 排入子批次并计入请求上限；额度用尽时这些条目保留原文，返回 false。 */
  function queueSubBatches(batch: AutoBatch, children: AutoBatch[]): boolean {
    if (batch.lineage.subRequests + children.length > MAX_SPLIT_REQUESTS) {
      markItemsFailed(batch)
      return false
    }
    batch.lineage.subRequests += children.length
    splitQueue.unshift(...children)
    return true
  }

  function pausePage(): AutoBatchOutcome {
    autoPaused = true
    retryFailures = 0
    restartRetries = 0
    failedStreak = 0
    for (const batch of splitQueue) {
      for (const groupedEntries of batch.grouped.values()) {
        for (const entry of groupedEntries) clearUnit(entry)
      }
    }
    for (const entry of pending.values()) clearUnit(entry)
    splitQueue.length = 0
    longTexts.clear()
    releaseCharacterCap()
    return 'paused'
  }

  /** 超时或输出不合格：拆半重发，单条用尽尝试后只放弃该条。全部失败才说明问题不在个别条目，此时暂停。 */
  function failSplittable(
    batch: AutoBatch,
    code: 'timeout' | 'bad_output',
    retryAfterMs: number | undefined,
  ): AutoBatchOutcome {
    const timedOut = code === 'timeout'
    failedStreak += 1
    if (timedOut) batchCharLimit = Math.max(MIN_BATCH_CHARS, Math.floor(batchCharLimit / 2))
    const tries = batch.tries + 1
    const single = batch.texts.length === 1
    let outcome: AutoBatchOutcome = 'retrying'
    if (single && tries >= (timedOut ? MAX_ATTEMPTS : MAX_BAD_OUTPUT_TRIES)) {
      markItemsFailed(batch)
      outcome = 'skipped'
    } else {
      const middle = Math.ceil(batch.texts.length / 2)
      const children = single
        ? [subBatch(batch, batch.texts, tries)]
        : [subBatch(batch, batch.texts.slice(0, middle), tries), subBatch(batch, batch.texts.slice(middle), tries)]
      if (!queueSubBatches(batch, children)) outcome = 'skipped'
    }
    const lineage = batch.lineage
    const allTimedOut = timedOut && !lineage.succeeded && !splitQueue.some((item) => item.lineage === lineage)
    if (failedStreak >= MAX_FAILED_STREAK || allTimedOut) return pausePage()
    const delay = retryAfterMs ?? (timedOut ? backoffDelayMs(failedStreak, random) : 0)
    notBefore = Date.now() + Math.min(delay, MAX_RETRY_AFTER_MS)
    releaseCharacterCap()
    scheduleFlush()
    return outcome
  }

  function sendBatch(batch: AutoBatch): void {
    const { texts, grouped } = batch
    const chars = texts.reduce((sum, request) => sum + request.length, 0)
    if (spent + chars > budgetNow()) {
      // A caption or a budget change can consume the balance between split requests.
      if (batch.isSub) splitQueue.unshift(batch)
      markCapped('characters')
      return
    }
    for (const request of texts) {
      for (const entry of grouped.get(request) ?? []) pending.delete(entry.node)
    }
    activeBatchNodes = texts.reduce((sum, request) => sum + (grouped.get(request) ?? []).length, 0)
    const ticket = Symbol('batch')
    activeBatch = ticket
    const gen = generation
    const batchNav = navEpoch
    const href = pageIdentity(location.href)
    spent += chars
    reservedChars = chars
    let settled = false
    const fail = (failure: FailureInfo | undefined): AutoBatchOutcome => {
      activeBatch = undefined
      releaseBatchReservation()
      const code = failure?.code ?? 'unknown'
      if (code === 'timeout' || code === 'bad_output') return failSplittable(batch, code, failure?.retryAfterMs)
      const cancelled = code === 'cancelled'
      const busy = code === 'queue_full' || code === 'queue_paused' || code === 'queue_timeout'
      // 后台重启不是请求失败：不计尝试次数；发送消息会唤醒后台，退避后重发。额度用尽才说明后台确实回不来了。
      const restarting = code === 'disconnected'
      if (restarting) {
        restartRetries += 1
        if (restartRetries > MAX_RESTART_RETRIES) return pausePage()
      } else if (!cancelled && !busy) {
        retryFailures += 1
        if (!isTransientFailure(code) || retryFailures >= MAX_ATTEMPTS) return pausePage()
      }
      let delay = CANCELLED_REQUEUE_MS
      if (restarting) {
        delay = Math.max(MIN_BUSY_RETRY_MS, backoffDelayMs(restartRetries, random))
      } else if (!cancelled) {
        if (busy) busyRetries += 1
        delay =
          failure?.retryAfterMs ??
          (busy
            ? Math.max(MIN_BUSY_RETRY_MS, backoffDelayMs(busyRetries, random))
            : backoffDelayMs(retryFailures, random))
      }
      notBefore = Date.now() + Math.min(delay, MAX_RETRY_AFTER_MS)
      releaseCharacterCap()
      if (!batch.isSub) requeueEntries(texts.flatMap((request) => grouped.get(request) ?? []))
      else if (!capped) splitQueue.unshift(batch)
      scheduleFlush()
      return cancelled ? 'dropped' : 'retrying'
    }
    const complete: AutoBatchApply = (results, failure, cachedChars = 0) => {
      if (
        settled ||
        disposed ||
        (suspended && !(documentHidden && pageRequested)) ||
        activeBatch !== ticket ||
        generation !== gen ||
        navEpoch !== batchNav ||
        pageIdentity(location.href) !== href
      ) {
        if (!settled && activeBatch === ticket) {
          settled = true
          activeBatch = undefined
          const released = releaseBatchReservation()
          if (released) releaseCharacterCap()
        }
        return 'stale'
      }
      settled = true
      if (results === undefined) return fail(failure)
      const work: { entry: AutoEntry; translated: string }[] = []
      const bad: string[] = []
      texts.forEach((request, index) => {
        const translated = results[index]
        if (translated === undefined || translated.trim() === '') {
          bad.push(request)
          return
        }
        for (const entry of grouped.get(request) ?? []) {
          work.push({ entry, translated })
        }
      })
      if (bad.length === texts.length) return fail({ code: 'bad_output' })
      reservedChars = 0
      retryFailures = 0
      busyRetries = 0
      restartRetries = 0
      failedStreak = 0
      batch.lineage.succeeded = true
      batchCharLimit = Math.min(MAX_BATCH_CHARS, batchCharLimit + BATCH_CHARS_GROWTH)
      const badChars = bad.reduce((sum, request) => sum + request.length, 0)
      const refund = badChars + Math.min(cachedChars, chars - badChars)
      spent -= refund
      if (refund > 0 && bad.length === 0) releaseCharacterCap()
      if (bad.length > 0) {
        const tries = batch.tries + 1
        const remainder = subBatch(batch, bad, tries)
        if (bad.length === 1 && tries >= MAX_BAD_OUTPUT_TRIES) markItemsFailed(remainder)
        else queueSubBatches(remainder, [remainder])
        releaseCharacterCap()
      }
      let cursor = 0
      let retryThrough = 0
      const remaining = (): boolean => {
        if (suspended || activeBatch !== ticket) return false
        if (cursor < work.length) return true
        applyWork = undefined
        activeBatch = undefined
        if (pendingOverflow && pending.size <= MAX_PENDING / 2) {
          pendingOverflow = false
          if (document.body !== null) scanner.queue(document.body)
        }
        if (pending.size > 0 || splitQueue.length > 0) scheduleFlush()
        return false
      }
      const observeGroup = (): boolean => {
        if (
          cursor < retryThrough ||
          cursor >= work.length ||
          typeof ResizeObserver !== 'function' ||
          typeof requestAnimationFrame !== 'function' ||
          typeof Reflect.get(globalThis, 'scheduler')?.postTask !== 'function'
        )
          return false
        const first = cursor
        const limit = Math.min(work.length - first, MAX_BATCH_ITEMS, recordBudget - trackedCount())
        const group: TextReplacement[] = []
        const start = performance.now()
        for (let i = 0; i < limit && performance.now() - start < 8; i++) {
          const { entry, translated } = work[first + i]!
          const { node, source, parent } = entry
          if (
            !plainLeaf(entry) ||
            node.ownerDocument !== document ||
            !node.isConnected ||
            node.parentElement !== parent ||
            textValue(node) !== source ||
            modifiedTexts.has(node) ||
            fixedWrites.has(node) ||
            ownership.ownerOf(node) === 'github' ||
            wasRejected(node, source) ||
            !canStageDirection(node) ||
            isExcludedElement(parent, node) ||
            !isVisible(parent)
          )
            break
          group.push({ node, source, translated: paddedTranslation(source, translated) })
        }
        if (!group.length) return false
        const end = first + group.length
        retryThrough = end
        const { signal } = tasks
        const valid = (): boolean =>
          !disposed &&
          !suspended &&
          !document.hidden &&
          !autoPaused &&
          options.autoEnabled() &&
          activeBatch === ticket &&
          generation === gen &&
          navEpoch === batchNav &&
          pageIdentity(location.href) === href &&
          trackedCount() <= recordBudget &&
          group.every(({ node }, i) => {
            const { entry } = work[first + i]!
            return (
              plainLeaf(entry) &&
              node.ownerDocument === document &&
              node.isConnected &&
              node.parentElement === entry.parent &&
              !modifiedTexts.has(node) &&
              !fixedWrites.has(node) &&
              ownership.ownerOf(node) === 'web' &&
              !isExcludedElement(entry.parent, node) &&
              isVisible(entry.parent)
            )
          })
        const cancel = observeTextBatch(group, provisionalDirection, signal, valid, (result) => {
          cancelProvisional = undefined
          provisional.clear()
          if (result === 'accepted') {
            cursor = end
            for (const change of group) recordOrdinary(change)
          } else if (result === 'retry' && !signal.aborted && !disposed && !suspended && activeBatch === ticket) {
            // A mutation delivered during staging may already have visited the provisional
            // node. Recheck a new owner/source; never overwrite it with the stale reply.
            group.forEach(({ node, source }, i) => {
              if (
                node.ownerDocument === document &&
                (textValue(node) !== source || node.parentElement !== work[first + i]!.entry.parent)
              )
                scanner.queue(node)
            })
          }
          // Leave the cursor on the paid group after cancellation/rejection. A visible retry
          // rechecks author edits and performs the existing bounded per-item rollback path.
          if (result !== 'cancelled' && !signal.aborted && !disposed && remaining()) runFrameWrites(applyChunk, signal)
        })
        if (!cancel) return false
        cancelProvisional = cancel
        return true
      }
      const applyChunk = (): boolean => {
        if (disposed || suspended || activeBatch !== ticket || generation !== gen) return false
        if (syncPageIdentity()) {
          if (document.body) scanner.queue(document.body)
          return false
        }
        if (cancelProvisional || observeGroup()) return false
        let visited = 0
        const started = performance.now()
        const pendingWrites: TextReplacement[] = []
        const flushWrites = (): void => {
          if (!pendingWrites.length) return
          const appearance = pendingWrites.every((change) => canStageDirection(change.node))
            ? freshDirection
            : undefined
          const applied = tryReplaceTexts(pendingWrites, undefined, appearance)
          pendingWrites.forEach((change, index) => {
            if (applied[index]) recordOrdinary(change)
            else if (wasRejected(change.node, change.source)) noteSkip(layoutSkips, change.node, change.source)
          })
          pendingWrites.length = 0
        }
        // flushWrites validates document geometry synchronously after the loop. Bound that
        // transaction separately: its cost is not covered by the collection time budget.
        while (
          !suspended &&
          activeBatch === ticket &&
          cursor < work.length &&
          visited < 20 &&
          pendingWrites.length < 4 &&
          (visited === 0 || performance.now() - started < 8)
        ) {
          const item = work[cursor]
          cursor += 1
          visited += 1
          if (item === undefined) continue
          const { entry } = item
          const ordinary = plainLeaf(entry) && entry.parent.matches('p,div,li')
          if (!ordinary || trackedCount() + pendingWrites.length >= recordBudget) flushWrites()
          const translated = collectChunk(entry, item.translated)
          if (translated === undefined) continue
          if (entry.unit !== undefined) {
            const unit = entry.unit
            const fallback = (): void => {
              clearUnit(entry)
              if (capped) return
              for (const member of unit.nodes) {
                unitFallback.add(member)
                queueAuto(member)
              }
            }
            if (!unitCurrent(unit)) {
              // 快照失效：丢弃结果，但 block 仍在且活动则重扫重译
              clearUnit(entry)
              if (unit.block.isConnected && autoActive()) scanner.queue(unit.block)
              continue
            }
            const segments = parseInlineResult(translated, unit)
            if (segments === undefined) {
              fallback()
              continue
            }
            if (unit.nodes.length > recordBudget - trackedCount()) {
              // 记录余位不足：不写入、不封顶，退到逐节点路径由普通节点逻辑在真正用满时封顶
              fallback()
              continue
            }
            const changes = unit.nodes.map((member, i) => {
              const source = unit.sources[i]!
              const lead = source.slice(0, source.length - source.trimStart().length)
              const trail = source.slice(source.trimEnd().length)
              return { node: member, source, translated: `${lead}${segments[i]!.trim()}${trail}` }
            })
            const rendering = { changes, block: unit.block, text: inlineTranslationText(translated, unit.placeholders) }
            if ((options.displayMode?.() ?? 'replace') === 'bilingual') {
              const anchor = unit.nodes[0]
              if (anchor !== undefined && rendering.text !== '') {
                if (bilingualNodes.has(anchor)) forgetNode(anchor)
                if (showBilingual(rendering)) {
                  clearUnit(entry)
                  continue
                }
              }
            }
            const flags = tryReplaceTexts(changes)
            if (flags.every(Boolean)) {
              changes.forEach(rememberWrite)
              rememberRendering(rendering)
              rememberUnitReplay(unit, changes)
            } else {
              // 任一成员写回失败：整单元回滚；不写 failedItems，成员退到逐节点路径
              changes.forEach((change, i) => {
                if (flags[i] === true) {
                  rememberWrite({ node: change.node, source: change.source, translated: change.translated })
                  restoreNode(change.node)
                }
              })
              noteLayoutSkips(changes)
              fallback()
              continue
            }
            clearUnit(entry)
            continue
          }
          if (!entry.node.isConnected || textValue(entry.node) !== entry.source) continue
          const parent = entry.node.parentElement
          if (!parent || parent !== entry.parent || isExcludedElement(parent, entry.node)) continue
          if (!isVisible(parent)) {
            defer(entry.node, parent)
            continue
          }
          const append = entry.append
          if (append !== undefined) {
            const added = entry.source.slice(append.applied.length)
            const trail = added.slice(added.trimEnd().length)
            // 恢复原文时还原整段：已译前缀的原文接上新增原文
            if (writeNode(entry.node, entry.source, `${append.applied}${translated}${trail}`) > 0) {
              const record = records.get(entry.node)
              if (record !== undefined) record.original = `${append.original}${added}`
              forgetTail(entry.node)
              rememberReplay(entry.node)
            }
            continue
          }
          const text = paddedTranslation(entry.source, translated)
          if (ordinary && !modifiedTexts.has(entry.node) && trackedCount() < recordBudget) {
            if (!wasRejected(entry.node, entry.source))
              pendingWrites.push({ node: entry.node, source: entry.source, translated: text })
          } else {
            flushWrites()
            if (writeNode(entry.node, entry.source, text) > 0) rememberReplay(entry.node)
          }
        }
        flushWrites()
        return remaining()
      }
      applyWork = applyChunk
      if (!suspended) runFrameWrites(applyChunk, tasks.signal, 'inline')
      return 'applied'
    }
    try {
      options.onAutoBatch(texts, complete)
    } catch {
      complete(undefined)
    }
  }

  const rawScanner: DomScanner = createDomScanner({
    flushWrites() {
      unitReplaySeen = undefined
      unitQueuedSeen = undefined
      flushFixedWrites()
    },
    visitText(node) {
      if (disposed || suspended || provisional.has(node) || startupSkips(node)) return 0
      if (!node.isConnected) return 0
      if (layoutHidden.has(node) && !wasRejected(node, node.data)) {
        displayRendering(options.displayMode?.() ?? 'replace', modelTexts.get(node)!)
      }
      const failedSource = failedItems.get(node)
      if (failedSource !== undefined && failedSource !== textValue(node)) {
        forgetFailure(node)
        releaseRecordCap()
        options.onFailedChanged?.()
      }
      // Validate a reused node even if automatic translation is off. A partial translation
      // belongs to the suffix path, never to a second whole-string dictionary replacement.
      const tail = appendedTails.size && appendedTail(node, textValue(node))
      if (!tail && applyFixedText(node) > 0) return 1
      const record = records.get(node)
      if (record !== undefined && textValue(node) !== record.applied) forgetChangedText(node, record)
      if (record === undefined || textValue(node) !== record.applied) {
        const single = replayModel(node)
        const result = single === 'miss' ? replayUnit(node) : single
        if (result === 'replayed') return 1
        // 限流或暂无足够记录位时保留原文，不把已译内容重新发送给模型。
        if (result === 'throttled' || result === 'blocked') {
          dropEntry(node)
          return 0
        }
      }
      queueAuto(node)
      return 0
    },
    visitElement(node) {
      if (disposed || suspended || startupSkips(node)) return 0
      if (!node.isConnected) return 0
      if (isFrameworkHost(node)) frameworkHostSeen = true
      observeNewShadow(node)
      return applyFixedAttributes(node, true)
    },
  })

  let liveOverlays: WeakSet<Element> | undefined
  const hydration = createHydrationStart(
    document,
    () => {
      if (!suspended && !disposed && document.body) rawScanner.queue(document.body)
    },
    isExcludedChild,
    () => {
      if (document.body) hydration.queueOutside(document.body, rawScanner.queue)
    },
  )

  function startupSkips(node: Node): boolean {
    if (!hydration.pending || !hydration.holds(node)) return false
    // Only mutation delivery or a native toggle can grant priority. A scan never searches for a popup.
    for (let current: Node | null = node; current;) {
      if (current instanceof Element && liveOverlays?.has(current)) return false
      current = current.parentNode ?? (current instanceof ShadowRoot ? current.host : null)
    }
    return true
  }

  const scanner: DomScanner = {
    queue(node) {
      if (suspended || disposed) return
      if (hydration.pending) hydration.queueOutside(node, rawScanner.queue)
      else rawScanner.queue(node)
    },
    expedite(overlay, immediate) {
      if (suspended || disposed) return
      if (hydration.pending) {
        liveOverlays ??= new WeakSet()
        liveOverlays.add(overlay)
      }
      rawScanner.expedite(overlay, immediate)
    },
    cancel: rawScanner.cancel,
    get busy() {
      return rawScanner.busy
    },
  }

  function isOwnTextWrite(node: Text): boolean {
    const record = records.get(node)
    return (
      (record !== undefined && textValue(node) === record.applied) ||
      (provisional.size > 0 && provisional.get(node) === textValue(node))
    )
  }

  function* cleanupRecords(): Generator<void> {
    const pendingFramework = frameworkHostSeen && document.querySelector(PENDING_FRAMEWORK_ROOT) !== null
    if (pruneFailed()) options.onFailedChanged?.()
    for (const map of [layoutSkips, redrawSkips]) {
      for (const node of map.keys()) if (!node.isConnected) map.delete(node)
    }
    for (const node of modifiedTexts) {
      const record = records.get(node)
      const parent = node.parentElement
      if (
        !node.isConnected ||
        (pendingFramework && parent?.closest(PENDING_FRAMEWORK_ROOT)) ||
        (record?.colabTextCell && !isColabAddTextButton(parent)) ||
        (parent !== null &&
          (inEditor(parent) ||
            isNativeField(parent) ||
            (node.assignedSlot && inEditor(node.assignedSlot)) ||
            (onColab && isColabContent(parent, closestComposed, node))))
      ) {
        restoreNode(node)
      } else if (record !== undefined && textValue(node) !== record.applied) {
        forgetChangedText(node, record)
      } else if (record === undefined || (layoutHidden.has(node) && layoutHidden.get(node) !== node.parentElement)) {
        forgetNode(node)
      } else {
        const direction = directions.get(node)
        if (direction && (direction.parent !== parent || !direction.block.contains(node))) {
          const block = direction.block.contains(node) ? direction.block : parent
          setNodeDirection(node, parent && !isExcludedElement(parent, node) ? block : undefined)
        }
      }
      releaseRecordCap()
      yield
    }
    for (const [node, tail] of appendedTails) {
      const parent = node.parentElement
      if (!node.isConnected || !parent || isExcludedElement(parent, node)) {
        restorePrefix(node, tail)
        forgetTail(node)
        releaseRecordCap()
      } else {
        appendedTail(node, textValue(node))
      }
      yield
    }
    for (const element of modifiedElements) {
      releaseStaleAttributes(element)
      if (
        !element.isConnected ||
        inEditor(element) ||
        (isNativeField(element) && !canTranslateFixedFormAttributes(element)) ||
        (pendingFramework && element.closest(PENDING_FRAMEWORK_ROOT)) ||
        (onColab && isColabContent(element, closestComposed))
      ) {
        for (const [name, record] of attrRecords.get(element) ?? []) {
          if (element.getAttribute(name) === record.applied) element.setAttribute(name, record.original)
        }
        modifiedElements.delete(element)
        attrRecords.delete(element)
      }
      releaseRecordCap()
      yield
    }
    for (const [node, parent] of [...deferred.entries()]) {
      if (!node.isConnected || !parent.isConnected) {
        dropEntry(node)
      } else {
        const anchoredUnit = unitMembers.get(node)?.unit
        const moved =
          anchoredUnit !== undefined
            ? !parent.contains(node) || !unitCurrent(anchoredUnit)
            : node.parentElement !== parent
        if (moved) {
          dropEntry(node)
          queueAuto(node)
        }
      }
      yield
    }
    for (const entry of pending.values()) {
      if (!entry.node.isConnected) dropEntry(entry.node)
      else if (entry.unit !== undefined ? !unitCurrent(entry.unit) : entry.node.parentElement !== entry.parent) {
        // 单元用快照判断（锚点可在行内元素内）；失效后重扫整块重建而不是只重排锚点
        const block = entry.unit?.block
        dropEntry(entry.node)
        if (block !== undefined && block.isConnected) scanner.queue(block)
        else queueAuto(entry.node)
      }
      yield
    }
  }

  function scheduleCleanup(): void {
    if (suspended || disposed) return
    if (cleanupScheduled) {
      cleanupAgain = true
      return
    }
    cleanupScheduled = true
    let work = cleanupRecords()
    const { signal } = tasks
    runTaskSlices(
      'background',
      () => {
        const started = performance.now()
        let visited = 0
        do {
          if (work.next().done) {
            cleanupScheduled = cleanupAgain
            if (cleanupAgain) work = cleanupRecords()
            cleanupAgain = false
            return cleanupScheduled
          }
          visited += 1
        } while (!signal.aborted && visited < 100 && performance.now() - started < 4)
        return true
      },
      signal,
    )
  }

  const OBSERVER_INIT: MutationObserverInit = {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeOldValue: true,
  }
  let observedShadows = new WeakSet<ShadowRoot>()
  let shadowEvents = new AbortController()
  function observeNewShadow(host: Element): ShadowRoot | undefined {
    const shadow = host.shadowRoot
    if (shadow === null || observedShadows.has(shadow) || !host.isConnected || isExcludedElement(host)) return
    observer.observe(shadow, OBSERVER_INIT)
    // Native popover toggle events do not cross the shadow boundary.
    shadow.addEventListener('beforetoggle', expediteToggle, { capture: true, signal: shadowEvents.signal })
    observedShadows.add(shadow)
    return shadow
  }

  const observer = new MutationObserver((mutations) => {
    if (suspended || disposed) return
    hydration.track(mutations)
    const roots = new Set<Node>()
    const notebookContents = onColab ? new WeakMap<Element, boolean>() : undefined
    const editorMemo = new WeakMap<Element, boolean>()
    // attachShadow 本身不通知宿主。自定义属性仅用来发现新根，不计入正文重扫的条数和时间预算。
    const translationMutations = mutations.filter((mutation) => {
      const target = mutation.target
      const parent = mutationElement(target)
      const slot = target instanceof Text ? target.assignedSlot : null
      const name = mutation.attributeName
      if (parent !== null) {
        // Styling projected text must not rescan the host's entire shadow tree.
        if (name === 'style' && mutation.attributeNamespace === null) {
          const own = directionStyles.get(parent)
          if (own) {
            directionStyles.delete(parent)
            if (mutation.oldValue === own.before && parent.getAttribute(name) === own.after) {
              const shadow = observeNewShadow(parent)
              if (shadow) roots.add(shadow)
              return false
            }
          }
        }
        const slotChange = name === 'slot' || (name === 'name' && parent.localName === 'slot')
        if (slotChange) {
          roots.add(lightDomOwner(parent))
          scheduleCleanup()
        } else if (name !== null) {
          const value = parent.getAttribute(name)
          const clearedEditor =
            value === null &&
            (name === 'contenteditable' || name === 'data-lexical-editor' || name === 'data-slate-editor')
          if (clearedEditor || editorMarkerChanged(name, mutation.oldValue, value)) {
            scheduleCleanup()
            // A retired editor still owns its existing draft. Only projected nodes physically
            // owned outside the former editor can become visible controls on this change alone.
            if (parent.getRootNode() instanceof ShadowRoot && !inEditor(parent, editorMemo)) {
              const slots = parent instanceof HTMLSlotElement ? [parent] : parent.querySelectorAll('slot')
              for (const candidate of slots) {
                for (const assigned of candidate.assignedNodes({ flatten: true })) {
                  if (!parent.contains(assigned)) roots.add(assigned)
                }
              }
            }
            return false
          }
          if (name === 'type' && isNativeField(parent)) scheduleCleanup()
        }
        if (inEditor(parent, editorMemo) || (slot && inEditor(slot, editorMemo))) {
          return false
        }
      }
      if (notebookContents) {
        if (parent !== null) {
          if (
            parent.localName === 'colab-toolbar-button' &&
            (mutation.attributeName === 'id' || mutation.attributeName === 'command')
          ) {
            roots.add(parent)
            scheduleCleanup()
          }
          let excluded = notebookContents.get(parent)
          if (excluded === undefined) {
            excluded = isColabContent(parent, closestComposed)
            notebookContents.set(parent, excluded)
          }
          if (excluded || (slot && isColabContent(slot, closestComposed))) {
            // A class/slot change can move previously written content across the boundary without removing a node.
            if (mutation.attributeName === 'class') scheduleCleanup()
            return false
          }
        }
      }
      if (mutation.attributeName === null) return true
      if (mutation.target instanceof Element) {
        const name = mutation.attributeName
        const host = name === 'data-target' ? mutation.target.parentElement : mutation.target
        if ((name === 'class' || name === 'data-target' || name === 'data-ssr') && host && isFrameworkHost(host)) {
          frameworkHostSeen = true
          const candidates = name === 'data-target' ? [mutation.target] : host.children
          for (const candidate of candidates) {
            if (!isPendingFrameworkRoot(candidate)) continue
            for (const text of modifiedTexts) if (candidate.contains(text)) restoreNode(text)
            for (const element of modifiedElements) if (candidate.contains(element)) restoreElementAttributes(element)
          }
          scheduleCleanup()
          return true
        }
      }
      if (mutation.attributeNamespace === null && TRANSLATION_ATTRIBUTES.has(mutation.attributeName)) return true
      if (
        OVERLAY_STATE_ATTRIBUTES.has(mutation.attributeName) &&
        mutation.target instanceof Element &&
        isTransientUi(mutation.target)
      )
        return true
      if (mutation.target instanceof Element) {
        const shadow = observeNewShadow(mutation.target)
        if (shadow !== undefined) roots.add(shadow)
      }
      return false
    })
    if (translationMutations.length === 0 && roots.size === 0) return
    const navigated = syncPageIdentity()
    if (options.fixedEnabled()) {
      const overlays = new Set<Element>()
      const populated = new Set<Element>()
      const excludedParents = new WeakMap<Element, boolean>()
      const excludeOverlay = (child: Element): boolean =>
        child.matches(GENERAL_EXCLUDE_SELECTOR) ||
        Boolean(child.assignedSlot && inEditor(child.assignedSlot, editorMemo)) ||
        (onColab && isColabContent(child, closestComposed))
      for (const mutation of translationMutations) {
        if (mutation.type === 'childList') {
          if (!mutation.addedNodes.length) continue
          const parent = mutationElement(mutation.target)
          if (parent) {
            let excluded = excludedParents.get(parent)
            if (excluded === undefined) {
              excluded = isExcludedElement(parent)
              excludedParents.set(parent, excluded)
            }
            if (excluded) continue
            populated.add(parent)
          }
          for (const node of mutation.addedNodes) {
            if (node instanceof Element) collectTransientUi(node, overlays, excludeOverlay)
          }
        } else if (
          mutation.type === 'characterData' &&
          mutation.target instanceof Text &&
          mutation.target.parentElement &&
          !isOwnTextWrite(mutation.target)
        ) {
          populated.add(mutation.target.parentElement)
        } else if (
          mutation.attributeName &&
          OVERLAY_STATE_ATTRIBUTES.has(mutation.attributeName) &&
          mutation.target instanceof Element &&
          isTransientUi(mutation.target)
        ) {
          overlays.add(mutation.target)
        }
      }
      const isPopoverOpen = (el: Element): boolean => {
        try {
          return el.matches(':popover-open')
        } catch {
          return false
        }
      }
      const populatedOpen = new Set<Element>()
      for (const target of populated) {
        if (overlays.has(target) || isExcludedElement(target)) continue
        const host = closestComposed(target, TRANSIENT_UI_SELECTOR)
        if (!host) continue
        overlays.add(target)
        if (
          (host.localName !== 'dialog' || (host as HTMLDialogElement).open) &&
          (!host.hasAttribute('popover') || isPopoverOpen(host))
        ) {
          populatedOpen.add(target)
        }
      }
      let triedSlice = false
      for (const overlay of overlays) {
        if (overlay.closest('[data-wt-root]')) continue
        const candidate: boolean =
          !triedSlice &&
          !hydration.pending &&
          (populatedOpen.has(overlay) ||
            (isTransientUi(overlay) && overlay.localName !== 'dialog' && !overlay.hasAttribute('popover')))
        const immediate = candidate && smallOverlayNodes(overlay, isExcludedChild) !== undefined
        triedSlice ||= candidate
        scanner.expedite(overlay, immediate)
      }
    }
    const fixedAttrTargets = new Set<Element>()
    let removed = false
    let inspected = 0
    const started = performance.now()
    const fullScan = (): void => {
      removed = true
      roots.clear()
      fixedAttrTargets.clear()
      if (document.body !== null) roots.add(document.body)
    }
    if (navigated) fullScan()
    else {
      mutationLoop: for (const mutation of translationMutations) {
        if (mutation.target instanceof Element && mutation.target.closest('[data-wt-root]') !== null) {
          continue
        }
        if (++inspected > 200 || performance.now() - started >= 4) {
          fullScan()
          break
        }
        if (mutation.type === 'childList') {
          if (
            bilingualNodes.size &&
            [...mutation.addedNodes, ...mutation.removedNodes].some(
              (item) => !(item instanceof Element && item.hasAttribute('data-wt-bilingual')),
            )
          ) {
            let block = mutation.target instanceof Element ? mutation.target : null
            while (block) {
              const member = bilingualBlocks.get(block)
              if (member) {
                forgetNode(member)
                roots.add(block)
                break
              }
              block = block.parentElement
            }
          }
          removed ||= mutation.removedNodes.length > 0
          for (const added of mutation.addedNodes) {
            if (added instanceof Element && added.closest('[data-wt-root]') !== null) continue
            if (++inspected > 200 || performance.now() - started >= 4) {
              fullScan()
              break mutationLoop
            }
            if (!rootsContain(roots, added)) roots.add(added)
          }
        } else if (mutation.type === 'characterData' && mutation.target instanceof Text) {
          const node = mutation.target
          if (node.parentElement?.closest('[data-wt-root]')) continue
          if (isOwnTextWrite(node)) continue
          const record = records.get(node)
          if (record !== undefined) forgetChangedText(node, record)
          if (!rootsContain(roots, node)) roots.add(node)
        } else if (mutation.type === 'attributes' && mutation.target instanceof Element) {
          const element = mutation.target
          if (mutation.attributeName !== null && FIXED_ATTRIBUTES.includes(mutation.attributeName)) {
            const shadow = observeNewShadow(element)
            if (shadow !== undefined) roots.add(shadow)
            const record = attrRecords.get(element)?.get(mutation.attributeName)
            if (record !== undefined && element.getAttribute(mutation.attributeName) === record.applied) continue
            releaseStaleAttributes(element)
            fixedAttrTargets.add(element)
            continue
          }
          if (!rootsContain(roots, element)) roots.add(element)
        }
      }
      if (removed) scheduleCleanup()
    }
    if (navigated) scheduleCleanup()
    if (roots.size > 0) redrawBatch += 1
    for (const element of fixedAttrTargets) {
      if (!element.isConnected || rootsContain(roots, element) || startupSkips(element)) continue
      if (isExcludedElement(element) && !canTranslateFixedFormAttributes(element)) continue
      applyFixedAttributes(element)
    }
    for (const root of roots) {
      if (root instanceof Element && root.closest('[data-wt-root]') !== null) continue
      if (root instanceof Element && isExcludedElement(root) && !canTranslateFixedFormAttributes(root)) continue
      scanner.queue(root)
    }
  })

  // A boundary touch already counts as intersecting; also notify when actual area enters the viewport.
  const observerIo =
    typeof IntersectionObserver === 'function'
      ? new IntersectionObserver(
          (entries) => {
            if (suspended || disposed) return
            for (const entry of entries) {
              const parent = entry.target
              if (entry.isIntersecting) {
                if (viewportPending.has(parent)) {
                  intersectingDeferred.add(parent)
                  scanner.queue(parent)
                }
              } else {
                intersectingDeferred.delete(parent)
              }
            }
            scheduleVisibilityRecheck()
          },
          { threshold: [0, Number.EPSILON] },
        )
      : undefined

  function autoActive(): boolean {
    return !disposed && !suspended && !capped && !autoPaused && options.autoEnabled()
  }

  function scheduleVisibilityRecheck(): void {
    if (visibilityTimer !== undefined || intersectingDeferred.size === 0 || !autoActive()) return
    visibilityTimer = setTimeout(() => {
      visibilityTimer = undefined
      if (!autoActive()) return
      for (const parent of intersectingDeferred) {
        if (viewportPending.has(parent)) scanner.queue(parent)
      }
    }, VISIBILITY_RETRY_MS)
  }

  function scheduleViewportScan(): void {
    if (viewportTimer !== undefined || !autoActive()) return
    if (!observationOverflow && !(observerIo === undefined && deferred.size > 0)) return
    viewportTimer = setTimeout(() => {
      viewportTimer = undefined
      if (autoActive() && document.body !== null) scanner.queue(document.body)
    }, VIEWPORT_SCAN_MS)
  }

  function revealTarget(target: EventTarget | null, force = false): void {
    if (!(target instanceof Element)) return
    // 原生弹层打开时可能没有可观察的属性变化；模型暂停或封顶仍允许本地回贴。
    const canReplay =
      force && !disposed && !suspended && (replay.size > 0 || layoutHidden.size > 0) && options.autoEnabled()
    if (!autoActive() && !canReplay) return
    if (target.closest('[data-wt-root]') !== null || isExcludedElement(target)) return
    if (force || observationOverflow) {
      const container = force
        ? target
        : (target.closest('button,a,[role="button"]')?.parentElement ?? target.parentElement ?? target)
      if (
        container instanceof Element &&
        container.closest('[data-wt-root]') === null &&
        !isExcludedElement(container)
      ) {
        scanner.queue(container)
      }
    } else {
      scanner.queue(target)
    }
    scheduleVisibilityRecheck()
  }

  const onScroll = (): void => {
    scheduleViewportScan()
  }
  const onReveal = (event: Event): void => {
    revealTarget(event.target)
  }
  function expediteToggle(event: Event): void {
    if (suspended || disposed) return
    if (event.type === 'beforetoggle') {
      atNativeOpen(event, document, (root, opening) => {
        if (
          suspended ||
          disposed ||
          !options.fixedEnabled() ||
          hydration.pending ||
          document.readyState === 'loading' ||
          isExcludedElement(root) ||
          closestComposed(root, '[data-wt-root],[hidden],[inert],[aria-hidden="true" i]')
        )
          return
        const nodes = smallOverlayNodes(root, isExcludedChild, true)
        if (
          !nodes ||
          nodes.some((node) =>
            node instanceof Text ? records.has(node) : node instanceof Element && attrRecords.has(node),
          )
        ) {
          return
        }
        const { signal } = tasks
        const previousScope = openingWriteScope
        try {
          openingWriteScope = {
            root,
            nodes: new Set(nodes),
            active: () =>
              !suspended &&
              !disposed &&
              !signal.aborted &&
              !opening.defaultPrevented &&
              root.isConnected &&
              root.ownerDocument === document,
          }
          scanner.expedite(root, true)
        } finally {
          openingWriteScope = previousScope
        }
        // A closed panel has no visible geometry. Recheck the same writes against the opened
        // panel before paint; a translation that clips must roll back through the normal guard.
        const texts = nodes.flatMap((node) => {
          const record = node instanceof Text ? records.get(node) : undefined
          return node instanceof Text && record ? [{ node, record }] : []
        })
        const attrs = nodes.flatMap((node) => {
          const record = node instanceof Element ? attrRecords.get(node) : undefined
          return node instanceof Element && record ? [{ node, record }] : []
        })
        if (!texts.length && !attrs.length) return
        const rollback = (): void => {
          for (const { node, record } of texts) if (records.get(node) === record) restoreNode(node)
          for (const { node, record } of attrs) if (attrRecords.get(node) === record) restoreElementAttributes(node)
        }
        if (signal.aborted) {
          rollback()
          return
        }
        signal.addEventListener('abort', rollback, { once: true })
        queueMicrotask(() => {
          signal.removeEventListener('abort', rollback)
          if (suspended || disposed || signal.aborted) return
          const canceled = opening.defaultPrevented || !root.isConnected || !smallOverlayNodes(root, isExcludedChild)
          if (canceled) {
            rollback()
            return
          }
          const changes: TextReplacement[] = []
          for (const { node, record } of texts) {
            if (records.get(node) !== record || textValue(node) !== record.applied) continue
            const parent = node.parentElement
            if (!parent || !root.contains(node) || isExcludedElement(parent, node)) restoreNode(node)
            else changes.push({ node, source: record.original, translated: record.applied })
          }
          if (changes.length && !openedTextsFit(changes)) {
            for (const change of changes) restoreTextData(change.node, change.source)
            const fits = tryReplaceTexts(changes)
            changes.forEach((change, i) => {
              if (!fits[i]) forgetNode(change.node)
            })
            noteLayoutSkips(changes)
          }
        })
      })
      return
    }
    if (
      !suspended &&
      !disposed &&
      options.fixedEnabled() &&
      event.target instanceof Element &&
      isTransientUi(event.target) &&
      !event.target.closest('[data-wt-root]') &&
      (!('newState' in event) || event.newState !== 'closed')
    ) {
      scanner.expedite(event.target)
    }
  }
  const onToggle = (event: Event): void => {
    expediteToggle(event)
    revealTarget(event.target, true)
  }
  const onHint = (event: Event): void => {
    if (!(event.target instanceof Element) || !autoActive()) return
    if (observationOverflow) {
      const container =
        event.target.closest('button,a,[role="button"]')?.parentElement ?? event.target.parentElement ?? event.target
      if (
        container instanceof Element &&
        container.closest('[data-wt-root]') === null &&
        !isExcludedElement(container)
      ) {
        scanner.queue(container)
      }
    }
    scheduleVisibilityRecheck()
  }

  function rootsContain(roots: Set<Node>, node: Node): boolean {
    let current: Node | null = node
    while (current !== null) {
      if (roots.has(current)) return true
      current = current.parentNode
    }
    return false
  }

  function syncPageIdentity(): boolean {
    const current = pageIdentity(location.href)
    if (current === lastLocation) return false
    navEpoch += 1
    for (const node of layoutHidden.keys()) forgetNode(node)
    lastLocation = current
    // A synchronous SPA transition may precede delivery of the characterData mutation.
    for (const node of modifiedTexts) {
      const record = records.get(node)
      if (record && isAppended(node, record, textValue(node))) restoreNode(node)
    }
    restoreAppends()
    attrWrites = new WeakMap()
    releaseBatchReservation()
    spent = 0
    budgetGeneration++
    budgetShares = 1
    capped = false
    capReason = undefined
    cappedNotified = false
    autoPaused = false
    invalidateLayout()
    stopPending()
    return true
  }

  function cancelScheduledWork(): void {
    tasks.abort()
    tasks = new AbortController()
    displayTask?.abort()
    displayTask = undefined
    scanner.cancel()
    fixedWrites.clear()
    fixedRescanBlocks.clear()
    unitReplaySeen = undefined
    recordCapDeferred = false
    cleanupScheduled = cleanupAgain = false
    clearTimeout(resizeTimer)
    resizeTimer = undefined
  }

  function stopPending(): void {
    generation += 1
    cancelScheduledWork()
    applyWork = undefined
    clearReplay()
    const released = releaseBatchReservation()
    activeBatch = undefined
    notBefore = 0
    retryFailures = 0
    busyRetries = 0
    restartRetries = 0
    failedStreak = 0
    clearPending()
    clearFailed()
    if (released) releaseCharacterCap()
    if (pendingMode || pendingStyle) scheduleDisplay()
  }

  function restoreNode(node: Text): void {
    const record = records.get(node)
    if (record !== undefined) restorePrefix(node, record)
    forgetNode(node)
  }

  function restoreElementAttributes(element: Element): void {
    for (const [name, record] of attrRecords.get(element) ?? []) {
      if (element.getAttribute(name) === record.applied) element.setAttribute(name, record.original)
    }
    attrRecords.delete(element)
    modifiedElements.delete(element)
  }

  let bodyReadyWaiting = false
  const onBodyReady = (): void => {
    bodyReadyWaiting = false
    startScanning()
  }

  function clearBodyReadyWait(): void {
    if (!bodyReadyWaiting) return
    bodyReadyWaiting = false
    document.removeEventListener('DOMContentLoaded', onBodyReady)
  }

  function disconnectScanner(): void {
    clearBodyReadyWait()
    suspended = true
    directionStyles = new WeakMap()
    hydration.stop()
    liveOverlays = undefined
    observer.disconnect()
    shadowEvents.abort()
    shadowEvents = new AbortController()
    observedShadows = new WeakSet()
  }

  function restore(): void {
    pageRequested = false
    disconnectScanner()
    stopPending()
    pendingMode = undefined
    pendingStyle = undefined
    for (const node of modifiedTexts) {
      restoreNode(node)
    }
    restoreAppends()
    attrWrites = new WeakMap()
    for (const element of modifiedElements) {
      restoreElementAttributes(element)
    }
    modifiedTexts.clear()
    modelTexts.clear()
    modifiedElements.clear()
    releaseRecordCap()
  }

  const onResize = (): void => {
    if (suspended || disposed) return
    invalidateLayout()
    if (resizeTimer !== undefined || document.body === null) return
    resizeTimer = setTimeout(() => {
      resizeTimer = undefined
      if (!suspended && !disposed) scanner.queue(document.body)
    }, RESIZE_SCAN_MS)
  }

  function startScanning(): void {
    if (disposed || documentHidden || !pageRequested) return
    if (document.body === null) {
      if (!bodyReadyWaiting && document.readyState === 'loading') {
        bodyReadyWaiting = true
        document.addEventListener('DOMContentLoaded', onBodyReady, { once: true })
      }
      return
    }
    clearBodyReadyWait()
    syncPageIdentity()
    if (!suspended) {
      if (!hydration.pending) scanner.queue(document.body)
      return
    }
    suspended = false
    observer.observe(document.documentElement, OBSERVER_INIT)
    if (!hydration.start()) scanner.queue(document.body)
    scheduleDisplay()
    if (applyWork) runFrameWrites(applyWork, tasks.signal)
    else scheduleFlush()
  }

  function setDocumentHidden(hidden: boolean): void {
    if (disposed || hidden === documentHidden) return
    documentHidden = hidden
    if (hidden) {
      if (suspended) return
      disconnectScanner()
      cancelScheduledWork()
      // The provider may have received this batch already. Settle its budget once
      // and recheck ownership of its results after this document becomes visible.
      clearPending(true)
      return
    }
    if (!pageRequested) return
    invalidateLayout()
    startScanning()
    if (modifiedTexts.size || modifiedElements.size || failedItems.size || appendedTails.size) scheduleCleanup()
  }
  window.addEventListener('resize', onResize)
  window.addEventListener('scroll', onScroll, { capture: true, passive: true })
  document.addEventListener('beforetoggle', expediteToggle, true)
  document.addEventListener('toggle', onToggle, true)
  document.addEventListener('transitionend', onReveal, true)
  document.addEventListener('animationend', onReveal, true)
  document.addEventListener('pointerover', onHint, true)
  document.addEventListener('focusin', onHint, true)

  function reserveBudgetCharacters(enabled: boolean, chars: number): ((billed: number) => void) | undefined {
    if (disposed || autoPaused || capped || !enabled || !Number.isSafeInteger(chars) || chars < 1) return
    if (spent + chars > budgetNow()) {
      markCapped('characters')
      return
    }
    const generationAtStart = budgetGeneration
    spent += chars
    let settled = false
    return (billed) => {
      if (settled || generationAtStart !== budgetGeneration) return
      settled = true
      const refund = chars - Math.min(chars, Math.max(0, billed))
      if (refund > 0) {
        spent -= refund
        releaseCharacterCap()
      }
    }
  }

  return {
    syncPageIdentity,
    setDocumentHidden,
    setDisplayMode(mode) {
      pendingMode = mode
      scheduleDisplay()
    },
    setBilingualStyle(style) {
      pendingStyle = style
      scheduleDisplay()
    },
    isModelTranslated(node) {
      return modelTexts.has(node) && !layoutHidden.has(node) && records.get(node)?.applied === node.data
    },
    start() {
      pageRequested = true
      startScanning()
    },
    stop() {
      restore()
    },
    restore,
    dispose() {
      if (disposed) return
      clearBodyReadyWait()
      restore()
      disposed = true
      window.removeEventListener('resize', onResize)
      window.removeEventListener('scroll', onScroll, true)
      document.removeEventListener('beforetoggle', expediteToggle, true)
      document.removeEventListener('toggle', onToggle, true)
      document.removeEventListener('transitionend', onReveal, true)
      document.removeEventListener('animationend', onReveal, true)
      document.removeEventListener('pointerover', onHint, true)
      document.removeEventListener('focusin', onHint, true)
      modifiedTexts.clear()
      modelTexts.clear()
      modifiedElements.clear()
    },
    invalidate() {
      stopPending()
    },
    pauseAuto() {
      autoPaused = true
      const released = releaseBatchReservation()
      activeBatch = undefined
      applyWork = undefined
      cancelProvisional?.()
      clearPending()
      if (released) releaseCharacterCap()
    },
    resumeAuto() {
      autoPaused = false
      notBefore = 0
      retryFailures = 0
      busyRetries = 0
      restartRetries = 0
      failedStreak = 0
      clearFailed()
      if (!capped && !suspended && !disposed && document.body !== null) scanner.queue(document.body)
    },
    isAutoPaused() {
      return autoPaused
    },
    isCapped() {
      return capped
    },
    isBudgetCapped() {
      return capped && capReason === 'characters'
    },
    extendBudget() {
      if (!capped || capReason !== 'characters') return false
      budgetShares += 1
      releaseCharacterCap()
      return true
    },
    budgetChanged() {
      releaseCharacterCap()
    },
    reserveCaptionCharacters(chars) {
      // The page scanner stays suspended when only captions have been authorized.
      const enabled = options.captionsEnabled ? options.captionsEnabled() : pageRequested && options.autoEnabled()
      return reserveBudgetCharacters(enabled, chars)
    },
    reserveAutoCharacters(chars) {
      return reserveBudgetCharacters(options.autoEnabled(), chars)
    },
    resetBudget() {
      stopPending()
      spent = 0
      budgetGeneration++
      budgetShares = 1
      if (capReason === 'characters') {
        capped = false
        capReason = undefined
      }
      cappedNotified = capped
    },
    failedCount() {
      pruneFailed()
      return failedItems.size
    },
    progress() {
      const limit = budgetNow()
      let queued = pending.size
      for (const batch of splitQueue) {
        for (const entries of batch.grouped.values()) queued += entries.length
      }
      if (activeBatch !== undefined) queued += activeBatchNodes
      const layoutSkipped = skipCount(layoutSkips, true)
      const redrawSkipped = skipCount(redrawSkips, false)
      return {
        spent: Math.max(0, Math.trunc(spent)),
        budget: Number.isFinite(limit) ? Math.trunc(limit) : 0,
        translated: modelTexts.size - layoutHidden.size,
        queued,
        ...(layoutSkipped > 0 ? { layoutSkipped } : {}),
        ...(redrawSkipped > 0 ? { redrawSkipped } : {}),
      }
    },
    retryFailed() {
      if (!autoActive()) {
        if (!(!disposed && !suspended && capped && capReason === 'records' && !autoPaused && options.autoEnabled()))
          return false
      }
      const wasRecordCapped = capped && capReason === 'records'
      const nodes = [...failedItems.keys()]
      failedStreak = 0
      clearFailed()
      if (wasRecordCapped && trackedCount() < recordBudget) {
        capped = false
        capReason = undefined
        cappedNotified = false
      }
      for (const node of nodes) queueAuto(node)
      return true
    },
  }
}
