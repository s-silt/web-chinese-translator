/**
 * 写入记录：每个文本节点 / 属性的原文与最后写入值。
 * - 当前值等于最后写入值：自身写入，原文不变。
 * - 当前值为其他内容：外部改写（如 React 重渲染），当前值成为新原文。
 * - 当前值恰好等于原文：被外部改回原文。React 只在内容变化时写入，不会这样做；
 *   短时间内反复发生说明页面脚本在与翻译互相覆盖，超过上限即暂停处理该节点，避免死循环。
 * - 文档解析期间，解析器把分块到达的文字追加到已写入的文本节点：原文为记录的原文加追加部分（见 appendedPart）。
 */

import { restoreTextData } from '../shared/editor-surface'
import { SHOW_ELEMENT, SHOW_TEXT, TEXT_NODE } from './dom'
import { textOwnership, type TextOwnershipScope } from '../shared/text-ownership'

export const CONTESTED: unique symbol = Symbol('contested')
export type Contested = typeof CONTESTED

/** 统计窗口与上限：窗口内被改回原文超过上限次即暂停 */
export const FIGHT_WINDOW_MS = 1000
export const FIGHT_LIMIT = 8

/** 单词字符：字母、组合附加符号、数字、连接符（下划线） */
const WORD_RE = /[\p{L}\p{M}\p{N}\p{Pc}]/u
const NON_SPACE_RE = /\S/
const ownership = textOwnership()

interface WriteRecord<T extends string | null, W extends string | null = string> {
  readonly original: T
  readonly written: W
  readonly reverts: number
  readonly since: number
}

interface TextRecord extends WriteRecord<string> {
  /** 写入空串时是父元素的最后一个子节点（解析器插入点）；弱引用避免脱离文档时滞留旧子树 */
  readonly tail: boolean
  readonly tailParent: WeakRef<Node> | null
}

type AttributeRecord = WriteRecord<string | null, string | null>

interface TextTransition {
  readonly from: string
  readonly to: string
}

interface AttrTransition {
  readonly from: string | null
  readonly to: string | null
}

export interface ReconciledMutations {
  readonly own: ReadonlySet<MutationRecord>
  readonly lastOwnTextIndex: ReadonlyMap<Text, number>
  readonly lastOwnAttrIndex: ReadonlyMap<Element, ReadonlyMap<string, number>>
}

export interface RecordStore {
  /** 文本节点的原文；与页面脚本互相覆盖、或已译节点刚被解析器追加标点或符号（本次保持现状）时返回 CONTESTED */
  textSource(node: Text): string | Contested
  /** 只读预判原文：当前为自身写入时返回写入前的原文，否则返回当前文字；不计改回次数、不改记录 */
  peekText(node: Text): string
  /** 写入期望值；期望值等于原文时清除记录 */
  writeText(node: Text, source: string, desired: string): void
  /** 节点当前值是否为自身写入（即处于已翻译状态） */
  ownText(node: Text): boolean
  /** 将已记录的本引擎写转换与当前批 MutationRecord 精确对账，返回确认为本引擎发起的变更 */
  reconcileMutations(mutations: readonly MutationRecord[]): ReconciledMutations
  /** 当宿主在最新自有写入之后再次改写节点时，放弃旧的写入记录与所有权 */
  dropOverwrittenText(node: Text): void
  /** 节点是否有写入记录 */
  hasText(node: Text): boolean
  /** 还原节点（仍为自身写入时）并清除记录 */
  restoreText(node: Text): void

  /** 属性的原文（null 表示原本不存在）；与页面脚本互相覆盖时返回 CONTESTED */
  attributeSource(element: Element, name: string, current: string | null): string | null | Contested
  /** 写入期望值（null 表示移除）；期望值等于原文时清除记录 */
  writeAttribute(
    element: Element,
    name: string,
    current: string | null,
    source: string | null,
    desired: string | null,
  ): void
  ownAttribute(element: Element, name: string, current: string | null): boolean
  /** 当宿主在最新自有写入之后再次改写属性时，放弃旧的写入记录 */
  dropOverwrittenAttribute(element: Element, name: string): void
  /** 还原元素属性（全部或指定名称）并清除记录 */
  restoreAttributes(element: Element, names?: readonly string[]): void
  /** 元素上处于已翻译状态的属性数 */
  translatedAttributes(element: Element): number
  /** 元素上处于已翻译状态的属性名 */
  translatedNames(element: Element): string[]
  /** 仅还原 root 子树内本引擎写入过的节点和属性并移除对应记录 */
  restoreAll(root: Element): void
  /** 丢弃全部记录（不还原） */
  clear(): void
}

function nextRecord<T extends string | null, W extends string | null = string>(
  previous: WriteRecord<T, W> | undefined,
  original: T,
  written: W,
): WriteRecord<T, W> {
  const keep = previous !== undefined && previous.original === original
  return { original, written, reverts: keep ? previous.reverts : 0, since: keep ? previous.since : 0 }
}

const nativeGetAttribute = typeof Element !== 'undefined' ? Element.prototype.getAttribute : undefined
const nativeSetAttribute = typeof Element !== 'undefined' ? Element.prototype.setAttribute : undefined
const nativeRemoveAttribute = typeof Element !== 'undefined' ? Element.prototype.removeAttribute : undefined
const ownerDocGetter =
  typeof Node !== 'undefined' ? Object.getOwnPropertyDescriptor(Node.prototype, 'ownerDocument')?.get : undefined
const nativeContains = typeof Node !== 'undefined' ? Node.prototype.contains : undefined

function getOwnerDoc(node: Node): Document | null {
  return ownerDocGetter ? ownerDocGetter.call(node) : node.ownerDocument
}

function hasNode(root: Node, node: Node): boolean {
  return nativeContains ? nativeContains.call(root, node) : root.contains(node)
}

function getAttr(element: Element, name: string): string | null {
  return nativeGetAttribute ? nativeGetAttribute.call(element, name) : element.getAttribute(name)
}

function setAttr(element: Element, name: string, value: string): void {
  if (nativeSetAttribute) nativeSetAttribute.call(element, name, value)
  else element.setAttribute(name, value)
}

function removeAttr(element: Element, name: string): void {
  if (nativeRemoveAttribute) nativeRemoveAttribute.call(element, name)
  else element.removeAttribute(name)
}

function nextTextRecord(previous: TextRecord | undefined, node: Text, original: string, written: string): TextRecord {
  const isTail = node.nextSibling === null
  const needParentRef = isTail && (written === '' || node.ownerDocument?.readyState === 'loading')
  return {
    ...nextRecord(previous, original, written),
    tail: isTail,
    tailParent: needParentRef && node.parentNode !== null ? new WeakRef(node.parentNode) : null,
  }
}

interface FightCounter {
  count: number
  since: number
  lastAt: number
  last: string | null
  other: string | null | undefined
}

function bumpFight(existing: FightCounter | undefined, value: string | null, now: number): FightCounter {
  if (existing === undefined || now - existing.since > FIGHT_WINDOW_MS) {
    return { count: 1, since: now, lastAt: now, last: value, other: undefined }
  }
  // 新的宿主文案可以继续翻译。仅连续复写同一值或在两个值间来回切换时累加。
  if (value !== existing.last && value !== existing.other) {
    return { count: 2, since: existing.lastAt, lastAt: now, last: value, other: existing.last }
  }
  const other = value === existing.last ? existing.other : existing.last
  return { count: existing.count + 1, since: existing.since, lastAt: now, last: value, other }
}

function countRevert<R extends WriteRecord<string | null, string | null>>(record: R, now: number): R {
  const fresh = record.reverts === 0 || now - record.since > FIGHT_WINDOW_MS
  return { ...record, reverts: fresh ? 1 : record.reverts + 1, since: fresh ? now : record.since }
}

/**
 * 解析器追加到已写入节点的文字；不是追加时返回 undefined（按外部改写或改回处理）。
 * 只有文档解析期间（readyState 为 loading）的解析器会往已有文本节点追加，此时 GitHub 的页面脚本（module）尚未运行。
 * - 置空节点（文本组、kbd 片段的非首节点）：置空时须是父元素的最后一个子节点（解析器插入点）。
 *   当前文字全是追加部分，以原文开头或等于原文时也是（「1」+「12」）；
 * - 已译节点：当前文字以译文开头，其后是追加部分（仍须是末子节点）。
 */
function appendedPart(node: Text, record: TextRecord, data: string): string | undefined {
  if (node.ownerDocument?.readyState !== 'loading' || !record.tail) return undefined
  const { original, written, tailParent } = record
  if (tailParent !== null) {
    const parent = tailParent.deref()
    if (parent === undefined || node.parentNode !== parent) return undefined
  } else if (written === '') {
    return undefined
  }
  if (written === '') return data
  if (!data.startsWith(written) || (original.startsWith(written) && data.startsWith(original))) {
    return undefined
  }
  return data.slice(written.length)
}

const MAX_PENDING_WRITES = 64

export function createRecordStore(clock: () => number, isObserving: () => boolean = () => false): RecordStore {
  let texts = new WeakMap<Text, TextRecord>()
  let attributes = new WeakMap<Element, Map<string, AttributeRecord>>()
  let pendingTextWrites = new WeakMap<Text, TextTransition[]>()
  let pendingAttrWrites = new WeakMap<Element, Map<string, AttrTransition[]>>()
  let textFights = new WeakMap<Text, FightCounter>()
  let attrFights = new WeakMap<Element, Map<string, FightCounter>>()
  let scope: TextOwnershipScope = { active: true }

  function pushTextTransition(node: Text, from: string, to: string): void {
    if (!isObserving() || !node.isConnected || from === to) return
    let queue = pendingTextWrites.get(node)
    if (!queue) {
      queue = []
      pendingTextWrites.set(node, queue)
    } else if (queue.length >= MAX_PENDING_WRITES) {
      queue.shift()
    }
    queue.push({ from, to })
  }

  function pushAttrTransition(
    element: Element,
    name: string,
    from: string | null,
    to: string | null,
    wasConnected: boolean = element.isConnected,
  ): void {
    if (!isObserving() || !wasConnected || from === to) return
    let map = pendingAttrWrites.get(element)
    if (!map) {
      map = new Map()
      pendingAttrWrites.set(element, map)
    }
    let queue = map.get(name)
    if (!queue) {
      queue = []
      map.set(name, queue)
    } else if (queue.length >= MAX_PENDING_WRITES) {
      queue.shift()
    }
    queue.push({ from, to })
  }

  function setTextRecord(node: Text, record: TextRecord): void {
    texts.set(node, record)
  }

  function deleteTextRecord(node: Text): void {
    texts.delete(node)
  }

  function getAttributeRecord(element: Element, name: string): AttributeRecord | undefined {
    return attributes.get(element)?.get(name)
  }

  function setAttributeRecord(element: Element, name: string, record: AttributeRecord): void {
    const map = attributes.get(element)
    if (map) map.set(name, record)
    else attributes.set(element, new Map([[name, record]]))
  }

  function deleteAttributeRecord(element: Element, name: string): void {
    const map = attributes.get(element)
    if (!map) return
    map.delete(name)
    if (map.size === 0) attributes.delete(element)
  }

  function restoreTextNode(node: Text): void {
    if (ownership.ownerOf(node) === 'web') {
      texts.delete(node)
      return
    }
    const record = texts.get(node)
    if (record === undefined) return
    const data = node.data
    let next: string | undefined
    if (data === record.written) next = record.original
    else {
      const appended = appendedPart(node, record, data)
      if (appended !== undefined) next = record.original + appended
    }
    if (next !== undefined && next !== data) {
      restoreTextData(node, next)
      pushTextTransition(node, data, next)
    }
    texts.delete(node)
    ownership.release(node, 'github')
  }

  function restoreElementAttrs(element: Element, names?: readonly string[]): void {
    const map = attributes.get(element)
    if (!map) return
    for (const [name, record] of map) {
      if (names && !names.includes(name)) continue
      const current = getAttr(element, name)
      if (current === record.written) {
        if (current !== record.original) {
          const wasConnected = element.isConnected
          if (record.original === null) removeAttr(element, name)
          else setAttr(element, name, record.original)
          pushAttrTransition(element, name, current, record.original, wasConnected)
        }
      }
      map.delete(name)
    }
    if (map.size === 0) attributes.delete(element)
  }

  return {
    textSource(node) {
      if (ownership.ownerOf(node) === 'web') return CONTESTED
      const data = node.data
      const record = texts.get(node)
      if (record === undefined) return data
      if (data === record.written) return record.original
      // 先判断追加：置空节点被追加的文字可能恰好等于原文
      const appended = appendedPart(node, record, data)
      if (appended === undefined) {
        const fight = bumpFight(textFights.get(node), data, clock())
        textFights.set(node, fight)
        if (data === record.original) {
          const counted = countRevert(record, clock())
          texts.set(node, counted)
          return counted.reverts > FIGHT_LIMIT || fight.count > FIGHT_LIMIT ? CONTESTED : data
        }
        if (fight.count > FIGHT_LIMIT) return CONTESTED
        deleteTextRecord(node)
        ownership.release(node, 'github')
        return data
      }
      deleteTextRecord(node)
      ownership.release(node, 'github')
      const source = record.original + appended
      // 追加到置空节点，或追加部分含字母、数字（「编辑」+「 file」、「展开第 1 行」+「2」）、只有空白：
      // 按原文加追加部分重译，未命中时显示原文，与整段一次到达相同
      if (record.written === '' || WORD_RE.test(appended) || !NON_SPACE_RE.test(appended)) return source
      // 只追加标点、符号（「编辑」+「…」）：显示不变，记录改为追加后的原文，停用时能还原。
      // 返回 CONTESTED 让调用方本次跳过；返回当前文字会被当作原文写回（如标题），记录随之清除
      setTextRecord(node, nextTextRecord(record, node, source, data))
      ownership.claim(node, 'github', data, scope)
      return CONTESTED
    },

    peekText(node) {
      const record = texts.get(node)
      return record !== undefined && node.data === record.written ? record.original : node.data
    },

    writeText(node, source, desired) {
      if (ownership.ownerOf(node) === 'web') {
        deleteTextRecord(node)
        return
      }
      const prev = texts.get(node)
      const before = node.data
      if (before !== desired) {
        node.data = desired
        pushTextTransition(node, before, desired)
      }
      if (desired === source) {
        deleteTextRecord(node)
        ownership.release(node, 'github')
      } else {
        setTextRecord(node, nextTextRecord(prev, node, source, desired))
        ownership.claim(node, 'github', desired, scope)
      }
    },

    ownText(node) {
      if (ownership.ownerOf(node) === 'web') return false
      const record = texts.get(node)
      return record !== undefined && node.data === record.written
    },

    reconcileMutations(mutations) {
      const own = new Set<MutationRecord>()
      const lastOwnTextIndex = new Map<Text, number>()
      const lastOwnAttrIndex = new Map<Element, Map<string, number>>()
      const textGroups = new Map<Text, { mutation: MutationRecord; index: number }[]>()
      const attrGroups = new Map<Element, Map<string, { mutation: MutationRecord; index: number }[]>>()
      for (let i = 0; i < mutations.length; i++) {
        const mutation = mutations[i]!
        if (mutation.type === 'characterData') {
          const target = mutation.target as Text
          if (pendingTextWrites.has(target)) {
            let group = textGroups.get(target)
            if (!group) {
              group = []
              textGroups.set(target, group)
            }
            group.push({ mutation, index: i })
          }
        } else if (mutation.type === 'attributes' && mutation.attributeName && mutation.attributeNamespace === null) {
          const element = mutation.target as Element
          const queue = pendingAttrWrites.get(element)?.get(mutation.attributeName)
          if (queue && queue.length > 0) {
            let byAttr = attrGroups.get(element)
            if (!byAttr) {
              byAttr = new Map()
              attrGroups.set(element, byAttr)
            }
            let group = byAttr.get(mutation.attributeName)
            if (!group) {
              group = []
              byAttr.set(mutation.attributeName, group)
            }
            group.push({ mutation, index: i })
          }
        }
      }
      for (const [node, entries] of textGroups) {
        const queue = pendingTextWrites.get(node)
        if (!queue || queue.length === 0) continue
        for (let i = 0; i < entries.length && queue.length > 0; i++) {
          const entry = entries[i]!
          const nextVal = i + 1 < entries.length ? entries[i + 1]!.mutation.oldValue : node.data
          const front = queue[0]!
          const oldVal = entry.mutation.oldValue
          if (
            (oldVal === front.from || oldVal === null) &&
            (nextVal === front.to || (i + 1 < entries.length && nextVal === null))
          ) {
            own.add(entry.mutation)
            lastOwnTextIndex.set(node, entry.index)
            queue.shift()
          }
        }
        if (queue.length === 0) pendingTextWrites.delete(node)
      }
      for (const [element, byAttr] of attrGroups) {
        const elemQueues = pendingAttrWrites.get(element)
        if (!elemQueues) continue
        for (const [name, entries] of byAttr) {
          const queue = elemQueues.get(name)
          if (!queue || queue.length === 0) continue
          for (let i = 0; i < entries.length && queue.length > 0; i++) {
            const entry = entries[i]!
            const nextVal = i + 1 < entries.length ? entries[i + 1]!.mutation.oldValue : getAttr(element, name)
            const front = queue[0]!
            const oldVal = entry.mutation.oldValue
            const fromOk = oldVal === front.from || (oldVal === null && front.from === '')
            const toOk = nextVal === front.to
            if (fromOk && toOk) {
              own.add(entry.mutation)
              let lastByAttr = lastOwnAttrIndex.get(element)
              if (!lastByAttr) {
                lastByAttr = new Map()
                lastOwnAttrIndex.set(element, lastByAttr)
              }
              lastByAttr.set(name, entry.index)
              queue.shift()
            }
          }
          if (queue.length === 0) elemQueues.delete(name)
        }
        if (elemQueues.size === 0) pendingAttrWrites.delete(element)
      }
      return { own, lastOwnTextIndex, lastOwnAttrIndex }
    },

    dropOverwrittenText(node) {
      if (ownership.ownerOf(node) === 'web') return
      const record = texts.get(node)
      if (record !== undefined && node.data === record.written) {
        texts.delete(node)
        ownership.release(node, 'github')
      }
    },

    hasText(node) {
      return texts.has(node)
    },

    restoreText(node) {
      restoreTextNode(node)
    },

    attributeSource(element, name, current) {
      const record = getAttributeRecord(element, name)
      if (record === undefined) return current
      if (current === record.written) return record.original
      let fMap = attrFights.get(element)
      if (!fMap) attrFights.set(element, (fMap = new Map()))
      const fight = bumpFight(fMap.get(name), current, clock())
      fMap.set(name, fight)
      if (current === record.original) {
        const counted = countRevert(record, clock())
        setAttributeRecord(element, name, counted)
        return counted.reverts > FIGHT_LIMIT || fight.count > FIGHT_LIMIT ? CONTESTED : current
      }
      if (fight.count > FIGHT_LIMIT) return CONTESTED
      deleteAttributeRecord(element, name)
      return current
    },

    writeAttribute(element, name, current, source, desired) {
      const prev = getAttributeRecord(element, name)
      if (current !== desired) {
        const wasConnected = element.isConnected
        if (desired === null) removeAttr(element, name)
        else setAttr(element, name, desired)
        pushAttrTransition(element, name, current, desired, wasConnected)
      }
      if (desired === source) deleteAttributeRecord(element, name)
      else setAttributeRecord(element, name, nextRecord(prev, source, desired))
    },

    ownAttribute(element, name, current) {
      const record = getAttributeRecord(element, name)
      return record !== undefined && current === record.written
    },

    dropOverwrittenAttribute(element, name) {
      const record = getAttributeRecord(element, name)
      if (record !== undefined && getAttr(element, name) === record.written) {
        deleteAttributeRecord(element, name)
      }
    },

    restoreAttributes(element, names) {
      restoreElementAttrs(element, names)
    },

    translatedAttributes(element) {
      const map = attributes.get(element)
      if (!map) return 0
      let count = 0
      for (const [name, record] of map) {
        if (getAttr(element, name) === record.written) count++
      }
      return count
    },

    translatedNames(element) {
      const map = attributes.get(element)
      if (!map) return []
      return [...map].filter(([name, record]) => getAttr(element, name) === record.written).map(([name]) => name)
    },

    restoreAll(root) {
      const walker = getOwnerDoc(root)?.createTreeWalker(root, SHOW_ELEMENT | SHOW_TEXT)
      const nodes: Node[] = []
      if (walker) for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n)
      restoreElementAttrs(root)
      for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i]!
        if (!hasNode(root, node)) continue
        if (node.nodeType === TEXT_NODE) restoreTextNode(node as Text)
        else restoreElementAttrs(node as Element)
      }
    },

    clear() {
      // WeakMap 不可遍历；停用旧 scope 使此前登记的所有权在 ownerOf 时失效，其余过期登记由文字比对自然失效
      scope.active = false
      scope = { active: true }
      texts = new WeakMap()
      attributes = new WeakMap()
      pendingTextWrites = new WeakMap()
      pendingAttrWrites = new WeakMap()
      textFights = new WeakMap()
      attrFights = new WeakMap()
    },
  }
}
