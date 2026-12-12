import { isColabAddTextButton } from '../core/selectors'

const TOLERANCE = 1
const MAX_ANCESTORS = 6

interface RejectedRecord {
  source: string
  epoch: number
}

const rejected = new WeakMap<Text, RejectedRecord>()
let layoutEpoch = 0

export function invalidateLayout(): void {
  layoutEpoch += 1
}

function isConstrained(element: HTMLElement): boolean {
  const tag = element.tagName
  if (tag === 'BUTTON' || tag === 'TD' || tag === 'TH' || tag === 'A') return true
  const style = getComputedStyle(element)
  const display = style.display
  return (
    display === 'inline-block' ||
    display === 'table-cell' ||
    display.includes('flex') ||
    display.includes('grid') ||
    (style.overflowX !== '' && style.overflowX !== 'visible') ||
    (style.overflowY !== '' && style.overflowY !== 'visible') ||
    style.whiteSpace === 'nowrap'
  )
}

interface ConstraintSnapshot {
  element: HTMLElement
  excessX: number
  excessY: number
  clipped: boolean
}

interface SnapshotReads {
  readonly constraints: Map<HTMLElement, Omit<ConstraintSnapshot, 'clipped'> | null>
  readonly bounds: Map<Element, DOMRect>
}

function readBounds(element: Element, reads?: SnapshotReads): DOMRect {
  const cached = reads?.bounds.get(element)
  if (cached) return cached
  const rect = element.getBoundingClientRect()
  reads?.bounds.set(element, rect)
  return rect
}

function readConstraint(element: HTMLElement, reads?: SnapshotReads): Omit<ConstraintSnapshot, 'clipped'> | null {
  const cached = reads?.constraints.get(element)
  if (cached !== undefined) return cached
  const constraint = isConstrained(element)
    ? {
        element,
        excessX: Math.max(0, element.scrollWidth - element.clientWidth),
        excessY: Math.max(0, element.scrollHeight - element.clientHeight),
      }
    : null
  reads?.constraints.set(element, constraint)
  return constraint
}

interface CollisionSnapshot {
  element: Element
  overlapped: boolean
}

function textRect(node: Text): DOMRect | undefined {
  const range = node.ownerDocument.createRange()
  range.selectNode(node)
  const rect = range.getBoundingClientRect()
  range.detach()
  return rect.width === 0 && rect.height === 0 ? undefined : rect
}

function siblingElements(node: Text): Element[] {
  const parent = node.parentElement
  if (parent === null) return []
  const siblings: Element[] = []
  const prev = node.previousElementSibling ?? parent.previousElementSibling
  const next = node.nextElementSibling ?? parent.nextElementSibling
  if (prev !== null) siblings.push(prev)
  if (next !== null) siblings.push(next)
  return siblings
}

function overlaps(a: DOMRect, b: DOMRect): boolean {
  return (
    Math.min(a.right, b.right) - Math.max(a.left, b.left) > TOLERANCE &&
    Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > TOLERANCE
  )
}

function clippedOutside(rect: DOMRect | undefined, ancestor: HTMLElement, reads?: SnapshotReads): boolean {
  if (rect === undefined) return false
  const bound = readBounds(ancestor, reads)
  return (
    rect.right > bound.right + TOLERANCE ||
    rect.left < bound.left - TOLERANCE ||
    rect.bottom > bound.bottom + TOLERANCE ||
    rect.top < bound.top - TOLERANCE
  )
}

export function wasRejected(node: Text, source: string): boolean {
  const prior = rejected.get(node)
  return prior !== undefined && prior.source === source && prior.epoch === layoutEpoch
}

export interface TextReplacement {
  readonly node: Text
  readonly source: string
  readonly translated: string
}

/** Stage and restore new presentation state in the same transaction as the text. */
interface ReplacementAppearance {
  apply(node: Text): void
  revert(node: Text): void
  beforeFit?(changes: readonly TextReplacement[]): void
}

/** Valid only on the synchronous stack of a verified native beforetoggle(open). */
export interface OpeningTextScope {
  readonly root: Element
  readonly nodes: ReadonlySet<Node>
  readonly active: () => boolean
}

interface ReplacementSnapshot {
  readonly change: TextReplacement
  readonly constraints: ConstraintSnapshot[]
  readonly collisions: CollisionSnapshot[]
  readonly clippedLabel: boolean
}

/** Colab puts this accessible name in an intentionally clipped span inside the toolbar button's shadow. */
function isClippedColabLabel(span: HTMLElement): boolean {
  if (
    span.localName !== 'span' ||
    !span.classList.contains('screenreader-only') ||
    !span.matches('md-text-button#button > span.screenreader-only')
  )
    return false
  const root = span.getRootNode()
  if (!(root instanceof ShadowRoot) || !isColabAddTextButton(root.host)) return false
  const style = getComputedStyle(span)
  return (
    style.position === 'absolute' && style.width === '1px' && style.height === '1px' && style.clipPath === 'inset(50%)'
  )
}

/** Radix duplicates the visible tooltip inside a one-pixel, physically clipped ARIA label. */
function clippedTooltip(element: HTMLElement): HTMLElement | null {
  if (element.localName !== 'p' || element.firstElementChild) return null
  const label = element.parentElement
  if (
    !label ||
    label.localName !== 'span' ||
    label.getAttribute('role') !== 'tooltip' ||
    !label.parentElement?.parentElement?.hasAttribute('data-radix-popper-content-wrapper')
  )
    return null
  const style = getComputedStyle(label)
  if (
    style.position !== 'absolute' ||
    style.width !== '1px' ||
    style.height !== '1px' ||
    (style.overflow !== 'hidden' && (style.overflowX !== 'hidden' || style.overflowY !== 'hidden'))
  )
    return null
  return style.clipPath === 'inset(50%)' || /^rect\(0(?:px)?,?\s+0(?:px)?,?\s+0(?:px)?,?\s+0(?:px)?\)$/.test(style.clip)
    ? label
    : null
}

function canReplace(change: TextReplacement): boolean {
  return (
    change.node.isConnected &&
    change.node.parentElement !== null &&
    change.node.data === change.source &&
    !wasRejected(change.node, change.source)
  )
}

function snapshotReplacement(change: TextReplacement, reads?: SnapshotReads): ReplacementSnapshot {
  const ancestors: HTMLElement[] = []
  let cursor: HTMLElement | null = change.node.parentElement
  while (cursor !== null && ancestors.length < MAX_ANCESTORS) {
    ancestors.push(cursor)
    const next: HTMLElement | null = cursor.parentElement
    if (next !== null) {
      cursor = next
      continue
    }
    const root = cursor.getRootNode()
    cursor = root instanceof ShadowRoot && root.host instanceof HTMLElement ? root.host : null
  }
  const parent = change.node.parentElement!
  const clippedRegion = isClippedColabLabel(parent) ? parent : clippedTooltip(parent)
  const clippedLabel = clippedRegion !== null
  const beforeText = clippedLabel ? undefined : textRect(change.node)
  const constraints: ConstraintSnapshot[] = []
  for (const element of ancestors) {
    if (clippedRegion?.contains(element)) continue
    const geometry = readConstraint(element, reads)
    if (geometry) constraints.push({ ...geometry, clipped: clippedOutside(beforeText, element, reads) })
  }
  const collisions: CollisionSnapshot[] = []
  for (const element of clippedLabel ? [] : siblingElements(change.node)) {
    const bounds = readBounds(element, reads)
    if (bounds.width > 0)
      collisions.push({
        element,
        overlapped: beforeText !== undefined && overlaps(beforeText, bounds),
      })
  }
  return { change, constraints, collisions, clippedLabel }
}

function replacementFits(snapshot: ReplacementSnapshot): boolean {
  const afterText = snapshot.clippedLabel ? undefined : textRect(snapshot.change.node)
  for (const before of snapshot.constraints) {
    const afterX = Math.max(0, before.element.scrollWidth - before.element.clientWidth)
    const afterY = Math.max(0, before.element.scrollHeight - before.element.clientHeight)
    if (afterX - before.excessX > TOLERANCE || afterY - before.excessY > TOLERANCE) return false
    if (!before.clipped && clippedOutside(afterText, before.element)) return false
  }
  if (afterText !== undefined) {
    for (const before of snapshot.collisions) {
      if (!before.overlapped && overlaps(afterText, before.element.getBoundingClientRect())) return false
    }
  }
  return true
}

interface BatchSnapshot {
  readonly epoch: number
  readonly document: HTMLElement
  readonly excessX: number
  readonly replacements: readonly ReplacementSnapshot[]
}

function snapshotBatch(changes: readonly TextReplacement[]): BatchSnapshot {
  const doc = document.documentElement
  // Only this read phase shares element geometry. Every write and rollback uses fresh measurements.
  const reads: SnapshotReads | undefined =
    changes.length > 1 ? { constraints: new Map(), bounds: new Map() } : undefined
  return {
    epoch: layoutEpoch,
    document: doc,
    excessX: Math.max(0, doc.scrollWidth - doc.clientWidth),
    replacements: changes.map((change) => snapshotReplacement(change, reads)),
  }
}

function batchFits(before: BatchSnapshot): boolean {
  return (
    before.epoch === layoutEpoch &&
    before.document.scrollWidth - before.document.clientWidth <= before.excessX + TOLERANCE &&
    before.replacements.every(replacementFits)
  )
}

/** With no current overflow, clipping or collision, none of the original fit checks can fail. */
export function openedTextsFit(changes: readonly TextReplacement[]): boolean {
  const current = snapshotBatch(changes)
  return (
    current.excessX <= TOLERANCE &&
    current.replacements.every(
      ({ constraints, collisions }) =>
        constraints.every((item) => item.excessX <= TOLERANCE && item.excessY <= TOLERANCE && !item.clipped) &&
        collisions.every((item) => !item.overlapped),
    )
  )
}

/** 集中写入后检查原始基线；回退时也检查整批，避免后项挤坏前项。 */
function commitReplacements(
  changes: readonly TextReplacement[],
  before = snapshotBatch(changes),
  appearance?: ReplacementAppearance,
): boolean {
  let prepared = 0
  let ok = false
  try {
    for (const change of changes) change.node.data = change.translated
    if (appearance)
      for (const change of changes) {
        prepared++
        appearance.apply(change.node)
      }
    appearance?.beforeFit?.(changes)
    ok = batchFits(before)
    return ok
  } finally {
    if (!ok) {
      while (prepared > 0) appearance!.revert(changes[--prepared]!.node)
      for (const change of changes) change.node.data = change.source
    }
  }
}

/** First pass for plain model text only. The UA lays out the entire batch once; the
 * initial ResizeObserver delivery reads the resulting boxes before paint. A missing
 * delivery never counts as a fit. The caller retries failures via the synchronous guard. */
export function observeTextBatch(
  changes: readonly TextReplacement[],
  appearance: ReplacementAppearance,
  signal: AbortSignal,
  current: () => boolean,
  settled: (result: 'accepted' | 'retry' | 'cancelled') => void,
): (() => void) | undefined {
  const root = document.documentElement
  if (signal.aborted || !changes.length || !changes.every(canReplace)) return
  const box = root.getBoundingClientRect()
  if (box.width <= 0 || box.height <= 0) return
  const before = snapshotBatch(changes)
  let live = true,
    written = 0,
    prepared = 0
  let frame: number | undefined
  const finish = (result: 'accepted' | 'retry' | 'cancelled'): void => {
    if (!live) return
    live = false
    observer.disconnect()
    if (frame !== undefined) cancelAnimationFrame(frame)
    signal.removeEventListener('abort', cancel)
    if (result !== 'accepted') {
      while (prepared > 0) appearance.revert(changes[--prepared]!.node)
      for (let i = 0; i < written; i++) {
        const change = changes[i]!
        // The page may have edited or recycled a staged node since the write.
        if (change.node.data === change.translated) change.node.data = change.source
      }
    }
    settled(result)
  }
  const cancel = (): void => finish('cancelled')
  const observer = new ResizeObserver(() => {
    let fits = false
    try {
      fits =
        root === document.documentElement &&
        current() &&
        changes.every((change) => change.node.data === change.translated) &&
        batchFits(before)
    } finally {
      finish(fits ? 'accepted' : 'retry')
    }
  })
  try {
    signal.addEventListener('abort', cancel, { once: true })
    observer.observe(root)
    observer.observe(changes[0]!.node.parentElement!)
    // Initial observation can be suppressed if the page removes/hides its boxes.
    // Roll back instead of leaving unverified text installed or waiting indefinitely.
    frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => finish('retry'))
    })
    for (const change of changes) {
      if (!live) break
      written++
      change.node.data = change.translated
      if (!live) break
      prepared++
      appearance.apply(change.node)
    }
  } catch (error) {
    cancel()
    throw error
  }
  return live ? cancel : undefined
}

export function tryReplaceText(
  node: Text,
  source: string,
  translated: string,
  appearance?: ReplacementAppearance,
): boolean {
  const change = { node, source, translated }
  if (!canReplace(change)) return false
  const epoch = layoutEpoch
  const ok = commitReplacements([change], undefined, appearance)
  if (!ok) rejected.set(node, { source, epoch })
  return ok
}

/** 整句回贴只接受整批写入；布局不合适时，整句保留原文直到重新检查布局。 */
export function tryReplaceTextUnit(changes: readonly TextReplacement[]): boolean {
  if (!changes.every(canReplace)) return false
  const epoch = layoutEpoch
  if (commitReplacements(changes)) return true
  for (const { node, source } of changes) rejected.set(node, { source, epoch })
  return false
}

/** 调用方按时间片传入小批次；失败先全量还原，再逐项判断。重复 Text 只接受首个有效项。 */
export function tryReplaceTexts(
  changes: readonly TextReplacement[],
  opening?: OpeningTextScope,
  appearance?: ReplacementAppearance,
): boolean[] {
  const results = changes.map(() => false)
  const seen = new Set<Text>()
  const pending: { change: TextReplacement; index: number }[] = []
  changes.forEach((change, index) => {
    if (seen.has(change.node) || !canReplace(change)) return
    seen.add(change.node)
    pending.push({ change, index })
  })
  if (pending.length === 0) return results
  if (opening && !opening.active()) return results
  // display:none produces no boxes to compare until the UA opens this exact panel. The caller
  // validates the visible batch before paint, using original geometry if any constraint is tight.
  if (
    opening &&
    opening.root.isConnected &&
    opening.root.matches('dialog:not([open]),[popover]') &&
    pending.every(({ change }) => opening.nodes.has(change.node) && opening.root.contains(change.node)) &&
    getComputedStyle(opening.root).display === 'none'
  ) {
    const written: TextReplacement[] = []
    const undo = (): void => {
      for (const change of written) if (change.node.data === change.translated) change.node.data = change.source
    }
    try {
      for (const { change, index } of pending) {
        if (!opening.active()) break
        if (!opening.root.contains(change.node) || !canReplace(change)) continue
        written.push(change)
        change.node.data = change.translated
        results[index] = change.node.data === change.translated
      }
      if (!opening.active()) {
        undo()
        return results.fill(false)
      }
      return results
    } catch (error) {
      undo()
      throw error
    }
  }
  if (pending.length === 1) {
    const { change, index } = pending[0]!
    results[index] = tryReplaceText(change.node, change.source, change.translated, appearance)
    return results
  }
  const batch = pending.map((item) => item.change)
  const before = snapshotBatch(batch)
  if (commitReplacements(batch, before, appearance)) {
    for (const item of pending) results[item.index] = true
    return results
  }
  if (before.epoch !== layoutEpoch) return results
  const accepted: { change: TextReplacement; index: number }[] = []
  let completed = false
  try {
    for (const item of pending) {
      const { change, index } = item
      if (!canReplace(change)) continue
      if (commitReplacements([change], before, appearance)) {
        results[index] = true
        accepted.push(item)
      } else {
        rejected.set(change.node, { source: change.source, epoch: before.epoch })
      }
      if (before.epoch !== layoutEpoch) return results
    }
    completed = true
    return results
  } finally {
    // 异常或布局代次失效不能留下尚未被调用方登记的成功写入。
    if (!completed)
      for (const { change, index } of accepted) {
        change.node.data = change.source
        appearance?.revert(change.node)
        results[index] = false
      }
  }
}
