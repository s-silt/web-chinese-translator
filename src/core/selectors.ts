/**
 * 忽略选择器编译。
 * - 逐条校验，非法选择器丢弃，不影响其余选择器。
 * - 按最右复合选择器中必须出现的特征（类名 / id / 属性 / 标签）建索引，
 *   遍历时只对带有这些特征的元素调用 matches，避免每个元素都匹配整串选择器。
 *   :is() / :where() 展开为多个特征；属性选择器的 *= ^= $= ~= |= 先用字符串预判。
 */

import { COLAB_CONTENT_SELECTOR, MIRROR_ATTRIBUTES, RULE_ONLY_ATTRIBUTES, TRANSLATABLE_ATTRIBUTES } from './ignore'

export function isColabDocument(doc: Document): boolean {
  return doc.location?.hostname === 'colab.research.google.com'
}

export function isColabAddTextButton(element: Element | null): boolean {
  return (
    element?.localName === 'colab-toolbar-button' &&
    isColabDocument(element.ownerDocument) &&
    element.matches('#toolbar-add-text[command="add-text"]') &&
    element.closest('colab-notebook-toolbar') !== null
  )
}

type ComposedClosest = (element: Element, selector: string) => Element | null

function insideNotebookData(element: Element, closest: ComposedClosest): boolean {
  if (closest(element, COLAB_CONTENT_SELECTOR) !== null) return true
  // colab-variables renders data cells in its shadow tree; headers and its selectors are shell UI.
  const cell = closest(element, '.cell.name,.cell.type,.cell.value,.cell.shape')
  return cell !== null && closest(cell, 'colab-variables') !== null
}

/** Text can be assigned to a protected slot while its light-DOM parent remains an ordinary control. */
export function isColabContent(element: Element, closest: ComposedClosest, text?: Text): boolean {
  if (!isColabDocument(element.ownerDocument)) return false
  return (
    insideNotebookData(element, closest) ||
    Boolean(text?.assignedSlot && insideNotebookData(text.assignedSlot, closest))
  )
}

/** 属性条件：运算符与小写值；运算符为空表示只要求属性存在 */
interface AttributeCondition {
  readonly rawName?: string
  readonly name: string
  readonly operator: string
  readonly value: string
}

/** 选择器特征 */
type SelectorKey =
  | { readonly kind: 'class' | 'id' | 'tag'; readonly name: string }
  | { readonly kind: 'attribute'; readonly condition: AttributeCondition }

interface IndexedSelector {
  readonly selector: string
  /** 属性索引的预判条件 */
  readonly condition?: AttributeCondition
}

export interface IgnoreIndex {
  /** 全部有效选择器（逗号连接），用于 closest 判断祖先；没有时为空串 */
  readonly selector: string
  /** 被丢弃的非法选择器 */
  readonly invalid: readonly string[]
  readonly byClass: ReadonlyMap<string, readonly string[]>
  readonly byId: ReadonlyMap<string, readonly string[]>
  /** [name="value"]：小写属性名 → 小写属性值 → 选择器 */
  readonly byValue: ReadonlyMap<string, ReadonlyMap<string, readonly string[]>>
  /** 其他属性选择器：小写属性名 → 选择器与预判条件 */
  readonly byAttribute: ReadonlyMap<string, readonly IndexedSelector[]>
  /** 小写标签名 → 选择器 */
  readonly byTag: ReadonlyMap<string, readonly string[]>
  /** 提取不到特征的选择器：每个元素都要匹配 */
  readonly universal: readonly string[]
}

interface CompoundParts {
  readonly rest: string
  readonly attributes: readonly AttributeCondition[]
  /** :is() / :where() 的参数 */
  readonly alternatives: readonly string[]
}

const IDENT = '[\\w\\u0080-\\uFFFF-]+'
const CLASS_RE = new RegExp(`\\.(${IDENT})`)
const ID_RE = new RegExp(`#(${IDENT})`)
const TAG_RE = /^([a-zA-Z][\w-]*)(?![\w\u0080-\uFFFF-])/
const ATTRIBUTE_RE = new RegExp(
  `^\\[[ \\t\\n\\f\\r]*(${IDENT})[ \\t\\n\\f\\r]*(?:([~|^$*]?=)[ \\t\\n\\f\\r]*(?:"([^"]*)"|'([^']*)'|(${IDENT}))[ \\t\\n\\f\\r]*(?:[is][ \\t\\n\\f\\r]*)?)?\\]$`,
  'i',
)
const ANY_OF_RE = /:(?:is|where|matches|-webkit-any|-moz-any)$/i
const PSEUDO_RE = /::?[\w-]+/g
const WHITESPACE_RE = /[ \t\n\f\r]/
const SPACES_RE = /[ \t\n\f\r]+/
const MAX_DEPTH = 4
const HEX_ESCAPE_SPACE_RE = /\\[0-9a-fA-F]{1,6}[ \t\n\f\r]/

function trimCssSpaces(s: string): string {
  let start = 0
  let end = s.length
  while (start < end && isCssSpaceCode(s.charCodeAt(start))) start++
  while (end > start && isCssSpaceCode(s.charCodeAt(end - 1))) {
    // 逗号前的空格若被奇数个反斜杠转义（例如 #keep\ , .other），属于标识符一部分，不能裁掉
    let bs = 0
    for (let k = end - 2; k >= start && s.charCodeAt(k) === 92; k--) bs++
    if ((bs & 1) === 1) break
    end--
  }
  return start === 0 && end === s.length ? s : s.slice(start, end)
}

function isSelfTerminated(selector: string): boolean {
  const stack: string[] = []
  let quote = ''
  for (let i = 0; i < selector.length; i++) {
    const char = selector[i]!
    if (char === '\\') {
      if (++i >= selector.length) return false
    } else if (quote) {
      if (char === quote) quote = ''
    } else if (char === '/' && selector[i + 1] === '*') {
      const close = selector.indexOf('*/', i + 2)
      if (close < 0) return false
      i = close + 1
    } else if (char === '"' || char === "'") {
      quote = char
    } else if (char === '(' || char === '[' || char === '{') {
      stack.push(char === '(' ? ')' : char === '[' ? ']' : '}')
    } else if (char === ')' || char === '}') {
      if (stack.pop() !== char) return false
    } else if (char === ']') {
      if (stack.length === 0) return false
      if (stack[stack.length - 1] === ']') stack.pop()
    }
  }
  return stack.length === 0 && quote === ''
}

/** 扫描顶层字符（跳过转义、注释、引号、括号内容），对每个顶层字符回调 */
function scanTopLevel(selector: string, onChar: (char: string, index: number) => void): void {
  const stack: string[] = []
  let quote = ''
  for (let i = 0; i < selector.length; i++) {
    const char = selector[i]!
    if (char === '\\') {
      i++
    } else if (quote) {
      if (char === quote) quote = ''
    } else if (char === '/' && selector[i + 1] === '*') {
      const close = selector.indexOf('*/', i + 2)
      if (close < 0) break
      i = close + 1
    } else if (char === '"' || char === "'") {
      quote = char
    } else if (char === '(' || char === '[') {
      stack.push(char === '(' ? ')' : ']')
    } else if (char === ')') {
      if (stack[stack.length - 1] === ')') stack.pop()
    } else if (char === ']') {
      if (stack[stack.length - 1] === ']') stack.pop()
    } else if (stack.length === 0) {
      onChar(char, i)
    }
  }
}

/** 按顶层逗号拆分选择器列表 */
export function splitSelectorList(selector: string): string[] {
  const parts: string[] = []
  let start = 0
  scanTopLevel(selector, (char, index) => {
    if (char !== ',') return
    parts.push(selector.slice(start, index))
    start = index + 1
  })
  parts.push(selector.slice(start))
  return parts.map(trimCssSpaces).filter(Boolean)
}

/** 最右复合选择器（最后一个顶层组合符之后的部分） */
function rightmostCompound(selector: string): string {
  let start = 0
  scanTopLevel(selector, (char, index) => {
    if (char === '>' || char === '+' || char === '~' || WHITESPACE_RE.test(char)) start = index + 1
  })
  return trimCssSpaces(selector.slice(start))
}

function asciiLower(s: string): string {
  return /[A-Z]/.test(s) ? s.replace(/[A-Z]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 32)) : s
}

/** 只从单一选择器的最右复合段读取显式、无限定的元素类型。 */
export function requiredSelectorTag(selector: string): string | undefined {
  if (/[\\|&{}]/.test(selector) || selector.includes('/*') || selector.includes('::') || selector.includes('\0')) return
  const parts = splitSelectorList(selector)
  const single = parts[0]
  if (parts.length !== 1 || !single || single !== trimCssSpaces(selector)) return
  const compound = rightmostCompound(single)
  const tag = TAG_RE.exec(compound)?.[1]
  if (!tag) return
  const next = compound[tag.length]
  if (next !== undefined && next !== '[' && next !== '.' && next !== '#') return
  let simple = true
  scanTopLevel(compound, (char) => {
    if (!/[\w.#-]/.test(char)) simple = false
  })
  if (!simple) return
  return asciiLower(tag)
}

function parseAttribute(group: string): AttributeCondition | undefined {
  const match = ATTRIBUTE_RE.exec(group)
  if (!match) return undefined
  const rawName = match[1]!
  const name = asciiLower(rawName)
  const operator = match[2] ?? ''
  const value = asciiLower(match[3] ?? match[4] ?? match[5] ?? '')
  return rawName === name ? { name, operator, value } : { rawName, name, operator, value }
}

/** 拆分复合选择器：属性条件、:is() 参数与其余部分；遇到无法识别的属性选择器返回 undefined */
function splitCompound(compound: string): CompoundParts | undefined {
  const attributes: AttributeCondition[] = []
  const alternatives: string[] = []
  let rest = ''
  let depth = 0
  let quote = ''
  let bracketStart = -1
  let argumentStart = -1
  let anyOf = false
  for (let i = 0; i < compound.length; i++) {
    const char = compound[i]!
    if (quote) {
      if (char === quote) quote = ''
    } else if ((char === '"' || char === "'") && (bracketStart >= 0 || depth > 0)) {
      quote = char
    } else if (bracketStart >= 0) {
      if (char !== ']') continue
      const attribute = parseAttribute(compound.slice(bracketStart, i + 1))
      if (!attribute) return undefined
      attributes.push(attribute)
      bracketStart = -1
    } else if (char === '(') {
      if (depth === 0) {
        argumentStart = i + 1
        anyOf = ANY_OF_RE.test(rest)
      }
      depth++
    } else if (char === ')') {
      depth--
      if (depth === 0 && anyOf) alternatives.push(compound.slice(argumentStart, i))
    } else if (depth === 0) {
      if (char === '[') bracketStart = i
      else rest += char
    }
  }
  return { rest: rest.replace(PSEUDO_RE, ''), attributes, alternatives }
}

/** 属性条件的选择性：= 最高，其次带值的运算符，最后仅要求存在 */
function attributeRank(condition: AttributeCondition): number {
  if (condition.operator === '=') return 0
  return condition.operator ? 1 : 2
}

/**
 * 提取选择器必须满足的特征：元素至少具备其中之一才可能命中。
 * 提取不到返回 undefined（需要对每个元素匹配）。
 */
export function selectorKeys(selector: string, depth = 0): SelectorKey[] | undefined {
  if (selector.includes('/*') || selector.includes('\0') || HEX_ESCAPE_SPACE_RE.test(selector)) return undefined
  const compound = rightmostCompound(selector)
  if (!compound || compound.includes('\\') || depth > MAX_DEPTH) return undefined
  const parts = splitCompound(compound)
  if (!parts) return undefined
  const className = CLASS_RE.exec(parts.rest)?.[1]
  if (className) return [{ kind: 'class', name: className }]
  const id = ID_RE.exec(parts.rest)?.[1]
  if (id) return [{ kind: 'id', name: id }]
  const attribute = [...parts.attributes].sort((a, b) => attributeRank(a) - attributeRank(b))[0]
  if (attribute) return [{ kind: 'attribute', condition: attribute }]
  const tag = TAG_RE.exec(parts.rest)?.[1]
  if (tag) return [{ kind: 'tag', name: tag.toLowerCase() }]
  // 只剩 :is() / :where()：任一分支命中即可，取各分支特征的并集
  if (parts.alternatives.length !== 1) return undefined
  const keys: SelectorKey[] = []
  for (const alternative of splitSelectorList(parts.alternatives[0]!)) {
    const alternativeKeys = selectorKeys(alternative, depth + 1)
    if (!alternativeKeys) return undefined
    for (const k of alternativeKeys) keys.push(k)
  }
  return keys.length > 0 ? keys : undefined
}

/** 属性值是否可能满足条件（ASCII 折叠比较，宁多勿漏） */
export function conditionHolds(condition: AttributeCondition, value: string): boolean {
  return !condition.operator || foldedConditionHolds(condition, asciiLower(value))
}

function foldedConditionHolds(condition: AttributeCondition, actual: string): boolean {
  const expected = condition.value
  switch (condition.operator) {
    case '~=':
      return !SPACES_RE.test(expected) && hasClassToken(actual, expected)
    case '|=':
      return actual === expected || actual.startsWith(`${expected}-`)
    case '^=':
      return expected !== '' && actual.startsWith(expected)
    case '$=':
      return expected !== '' && actual.endsWith(expected)
    case '*=':
      return expected !== '' && actual.includes(expected)
    case '=':
      return actual === expected
    default:
      return true
  }
}

function isValidSelector(selector: unknown, probe: Element): selector is string {
  if (typeof selector !== 'string' || !trimCssSpaces(selector) || !isSelfTerminated(selector)) return false
  try {
    if (nativeMatches) nativeMatches.call(probe, selector)
    else probe.matches(selector)
    return true
  } catch {
    return false
  }
}

function push<T>(map: Map<string, T[]>, key: string, item: T): void {
  const list = map.get(key)
  if (list) list.push(item)
  else map.set(key, [item])
}

/**
 * 编译忽略选择器。
 * @param probe 用于校验选择器的元素（与页面同一文档）
 */
export function compileIgnoreIndex(selectors: readonly unknown[], probe: Element): IgnoreIndex {
  const valid: string[] = []
  const invalid: string[] = []
  const byClass = new Map<string, string[]>()
  const byId = new Map<string, string[]>()
  const byValue = new Map<string, Map<string, string[]>>()
  const byAttribute = new Map<string, IndexedSelector[]>()
  const byTag = new Map<string, string[]>()
  const universal: string[] = []

  const add = (key: SelectorKey, selector: string): void => {
    if (key.kind !== 'attribute') {
      push(key.kind === 'class' ? byClass : key.kind === 'id' ? byId : byTag, key.name, selector)
      return
    }
    const { condition } = key
    if (condition.operator === '=') {
      const values = byValue.get(condition.name) ?? new Map<string, string[]>()
      byValue.set(condition.name, values)
      push(values, condition.value, selector)
    } else {
      push(byAttribute, condition.name, { selector, condition })
    }
  }

  for (const selector of new Set(selectors)) {
    if (!isValidSelector(selector, probe)) {
      let raw: string
      try {
        raw = String(selector)
      } catch {
        raw = '[non-string selector]'
      }
      invalid.push(raw)
      continue
    }
    valid.push(selector)
    for (const complex of splitSelectorList(selector)) {
      const keys = selectorKeys(complex)
      if (!keys) universal.push(complex)
      else for (const key of keys) add(key, complex)
    }
  }
  return { selector: valid.join(', '), invalid, byClass, byId, byValue, byAttribute, byTag, universal }
}

const SIMPLE_CLASS_RE = /^\.([A-Za-z0-9_-]+)$/
const SIMPLE_ID_RE = /^#([A-Za-z0-9_-]+)$/
const SIMPLE_TAG_RE = /^[a-z][a-z0-9-]*$/
const MAX_GUARD_CACHE = 4096
const compiledGuardCache = new Map<string, (el: Element) => boolean>()
const parentElementGetter =
  typeof Node !== 'undefined' ? Object.getOwnPropertyDescriptor(Node.prototype, 'parentElement')?.get : undefined
const ownerDocumentGetter =
  typeof Node !== 'undefined' ? Object.getOwnPropertyDescriptor(Node.prototype, 'ownerDocument')?.get : undefined
const compatModeGetter =
  typeof Document !== 'undefined' ? Object.getOwnPropertyDescriptor(Document.prototype, 'compatMode')?.get : undefined
const localNameGetter =
  typeof Element !== 'undefined' ? Object.getOwnPropertyDescriptor(Element.prototype, 'localName')?.get : undefined
const attributesGetter =
  typeof Element !== 'undefined' ? Object.getOwnPropertyDescriptor(Element.prototype, 'attributes')?.get : undefined
const idGetter =
  typeof Element !== 'undefined' ? Object.getOwnPropertyDescriptor(Element.prototype, 'id')?.get : undefined
const nativeGetAttribute = typeof Element !== 'undefined' ? Element.prototype.getAttribute : undefined
const nativeMatches = typeof Element !== 'undefined' ? Element.prototype.matches : undefined

function getParentElement(el: Element): Element | null {
  return parentElementGetter
    ? parentElementGetter.call(el)
    : el.parentNode?.nodeType === 1
      ? (el.parentNode as Element)
      : null
}

function getOwnerDocument(el: Element): Document | null | undefined {
  return ownerDocumentGetter ? ownerDocumentGetter.call(el) : el.ownerDocument
}

function isBackCompat(el: Element): boolean {
  const doc = getOwnerDocument(el)
  return doc ? (compatModeGetter ? compatModeGetter.call(doc) : doc.compatMode) === 'BackCompat' : false
}

function getLocalName(el: Element): string {
  return localNameGetter ? localNameGetter.call(el) : el.tagName.toLowerCase()
}

/** 基准可先加载模块再创建 DOM，从探针所属窗口取得原型 getter，避开实例同名属性。 */
export function createElementTagReader(probe: Element): ((element: Element) => string | null) | undefined {
  const prototype = localNameGetter ? undefined : getOwnerDocument(probe)?.defaultView?.Element?.prototype
  const getter = localNameGetter ?? (prototype && Object.getOwnPropertyDescriptor(prototype, 'localName')?.get)
  if (!getter) return
  return (element) => {
    try {
      const name: unknown = getter.call(element)
      // XML 大小写、非 ASCII 名称等交回原生 CSS。
      return typeof name === 'string' && SIMPLE_TAG_RE.test(name) ? name : null
    } catch {
      // 不兼容的跨 realm 接收者仍可使用原有匹配路径。
      return null
    }
  }
}

function getAttributes(el: Element): NamedNodeMap {
  return attributesGetter ? attributesGetter.call(el) : el.attributes
}

function getId(el: Element): string {
  const id = idGetter ? idGetter.call(el) : getAttr(el, 'id')
  return typeof id === 'string' ? id : ''
}

function getAttr(el: Element, name: string): string | null {
  return nativeGetAttribute ? nativeGetAttribute.call(el, name) : el.getAttribute(name)
}

function hasClassToken(classAttr: string | null, token: string): boolean {
  if (!classAttr || token === '') return false
  let pos = 0
  const n = token.length
  const len = classAttr.length
  while ((pos = classAttr.indexOf(token, pos)) >= 0) {
    const startOk = pos === 0 || isCssSpaceCode(classAttr.charCodeAt(pos - 1))
    const endOk = pos + n === len || isCssSpaceCode(classAttr.charCodeAt(pos + n))
    if (startOk && endOk) return true
    pos += n
  }
  return false
}

function isCssSpaceCode(code: number): boolean {
  return code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0c || code === 0x0d
}

function matchesSelectorKey(el: Element, key: SelectorKey): boolean {
  switch (key.kind) {
    case 'class':
      return isBackCompat(el) ? true : hasClassToken(getAttr(el, 'class'), key.name)
    case 'id':
      return isBackCompat(el) ? true : getId(el) === key.name
    case 'tag':
      return asciiLower(getLocalName(el)) === key.name
    case 'attribute': {
      let val = key.condition.rawName ? getAttr(el, key.condition.rawName) : null
      if (val === null) val = getAttr(el, key.condition.name)
      return val !== null && (!key.condition.operator || conditionHolds(key.condition, val))
    }
  }
}

function lastTopCombinator(selector: string): { readonly type: string; readonly sepStart: number } | undefined {
  let depth = 0
  let quote = ''
  let inComb = false
  let curCombStart = 0
  let curCombType = ' '
  let lastSepStart = -1
  let lastCombType = ''
  for (let i = 0; i < selector.length; i++) {
    const char = selector[i]!
    if (quote) {
      if (char === '\\') i++
      else if (char === quote) quote = ''
      continue
    }
    if (depth > 0) {
      if (char === '\\') i++
      else if (char === '"' || char === "'") quote = char
      else if (char === '(' || char === '[') depth++
      else if (char === ')' || char === ']') depth--
      continue
    }
    if (char === '>' || char === '+' || char === '~' || isCssSpaceCode(char.charCodeAt(0))) {
      if (!inComb) {
        inComb = true
        curCombStart = i
        curCombType = isCssSpaceCode(char.charCodeAt(0)) ? ' ' : char
      } else if (char === '>' || char === '+' || char === '~') {
        curCombType = char
      }
      continue
    }
    if (inComb) {
      lastSepStart = curCombStart
      lastCombType = curCombType
      inComb = false
    }
    if (char === '\\') i++
    else if (char === '"' || char === "'") quote = char
    else if (char === '(' || char === '[') depth++
  }
  return lastSepStart >= 0 ? { type: lastCombType, sepStart: lastSepStart } : undefined
}

let selectorRoundDepth = 0
let selectorRoundId = 0
// Repeated class strings in a list have the same eligible attribute rules. Cache only that
// string comparison. The selector itself must still match the current element and its ancestry.
let roundClassRules: WeakMap<readonly IndexedSelector[], Map<string, readonly string[]>> | undefined

export function beginSelectorRound(): void {
  if (selectorRoundDepth === 0) {
    selectorRoundId++
    roundClassRules = new WeakMap()
  }
  selectorRoundDepth++
}

export function endSelectorRound(): void {
  if (selectorRoundDepth > 0) selectorRoundDepth--
  if (selectorRoundDepth === 0) roundClassRules = undefined
}

const MEMO_UNSAFE_ATTRS: ReadonlySet<string> = new Set([
  ...TRANSLATABLE_ATTRIBUTES,
  ...RULE_ONLY_ATTRIBUTES,
  ...MIRROR_ATTRIBUTES,
  'alt',
])

function compileSelectorGuard(selector: string): (el: Element) => boolean {
  const cm = SIMPLE_CLASS_RE.exec(selector)
  if (cm) {
    const cls = cm[1]!
    return (el) => (!isBackCompat(el) ? hasClassToken(getAttr(el, 'class'), cls) : safeMatches(el, selector))
  }
  const im = SIMPLE_ID_RE.exec(selector)
  if (im) {
    const id = im[1]!
    return (el) => (!isBackCompat(el) ? getId(el) === id : safeMatches(el, selector))
  }
  if (SIMPLE_TAG_RE.test(selector)) {
    return (el) => getLocalName(el) === selector
  }
  const trimmed = trimCssSpaces(selector)
  if (!trimmed.includes('/*') && !HEX_ESCAPE_SPACE_RE.test(trimmed) && splitSelectorList(trimmed).length === 1) {
    const last = lastTopCombinator(trimmed)
    if (last !== undefined && (last.type === '>' || last.type === ' ')) {
      const prevCompound = rightmostCompound(trimmed.slice(0, last.sepStart))
      const prevKeys = selectorKeys(prevCompound)
      if (prevKeys !== undefined && prevKeys.length === 1) {
        const prevKey = prevKeys[0]!
        if (last.type === '>') {
          return (el) => {
            const p = getParentElement(el)
            return p !== null && matchesSelectorKey(p, prevKey) && safeMatches(el, selector)
          }
        }
        const canMemo = prevKey.kind !== 'attribute' || !MEMO_UNSAFE_ATTRS.has(prevKey.condition.name)
        let localRound = 0
        let localMemo = new WeakMap<Element, boolean>()
        return (el) => {
          if (!canMemo || selectorRoundDepth === 0) {
            for (let p = getParentElement(el); p !== null; p = getParentElement(p)) {
              if (matchesSelectorKey(p, prevKey)) return safeMatches(el, selector)
            }
            return false
          }
          if (localRound !== selectorRoundId) {
            localRound = selectorRoundId
            localMemo = new WeakMap()
          }
          let cur: Element | null = getParentElement(el)
          const seen: Element[] = []
          let hit = false
          while (cur !== null) {
            const cached = localMemo.get(cur)
            if (cached !== undefined) {
              hit = cached
              break
            }
            if (matchesSelectorKey(cur, prevKey)) {
              hit = true
              localMemo.set(cur, true)
              break
            }
            seen.push(cur)
            cur = getParentElement(cur)
          }
          for (let i = 0; i < seen.length; i++) localMemo.set(seen[i]!, hit)
          return hit && safeMatches(el, selector)
        }
      }
    }
  }
  return (el) => safeMatches(el, selector)
}

/** matches 出错（个别引擎对已通过校验的选择器仍可能在匹配时抛错）按未命中处理 */
export function safeMatches(element: Element, selector: string): boolean {
  try {
    return nativeMatches ? nativeMatches.call(element, selector) : element.matches(selector)
  } catch {
    return false
  }
}

function fastSafeMatches(element: Element, selector: string): boolean {
  if (typeof Element !== 'undefined' && !(element instanceof Element)) return safeMatches(element, selector)
  let guard = compiledGuardCache.get(selector)
  if (guard === undefined) {
    if (compiledGuardCache.size >= MAX_GUARD_CACHE) compiledGuardCache.clear()
    guard = compileSelectorGuard(selector)
    compiledGuardCache.set(selector, guard)
  }
  return guard(element)
}

function anyMatches(element: Element, selectors: readonly string[] | undefined): boolean {
  if (!selectors) return false
  for (let i = 0; i < selectors.length; i++) {
    if (fastSafeMatches(element, selectors[i]!)) return true
  }
  return false
}

/** class 属性值中命中索引的选择器是否匹配 */
function classMatches(index: IgnoreIndex, element: Element, classValue: string): boolean {
  if (index.byClass.size === 0) return false
  if (getOwnerDocument(element)?.compatMode === 'BackCompat') {
    for (const selectors of index.byClass.values()) {
      if (anyMatches(element, selectors)) return true
    }
    return false
  }
  const len = classValue.length
  let i = 0
  while (i < len) {
    while (i < len && isCssSpaceCode(classValue.charCodeAt(i))) i++
    if (i >= len) break
    const start = i
    while (i < len && !isCssSpaceCode(classValue.charCodeAt(i))) i++
    const token = start === 0 && i === len ? classValue : classValue.slice(start, i)
    if (anyMatches(element, index.byClass.get(token))) return true
  }
  return false
}

function classRuleCandidates(entries: readonly IndexedSelector[], value: string): readonly string[] | undefined {
  if (!roundClassRules || value.length > 512) return undefined
  let byClass = roundClassRules.get(entries)
  if (!byClass) {
    byClass = new Map()
    roundClassRules.set(entries, byClass)
  }
  const cached = byClass.get(value)
  if (cached) return cached
  if (byClass.size >= 256) return undefined
  const eligible: string[] = []
  const folded = asciiLower(value)
  for (const entry of entries) {
    if (!entry.condition?.operator || foldedConditionHolds(entry.condition, folded)) eligible.push(entry.selector)
  }
  byClass.set(value, eligible)
  return eligible
}

/** 单个属性（名、值）命中索引的选择器是否匹配 */
export function attributeMatches(index: IgnoreIndex, element: Element, name: string, value: string): boolean {
  const keyName = asciiLower(name)
  const indexed = index.byAttribute.get(keyName)
  // Multiple page rules can examine the same class/href. Its ASCII fold is local to this read.
  let folded: string | undefined
  const classRules = keyName === 'class' && indexed ? classRuleCandidates(indexed, value) : undefined
  if (classRules) {
    if (anyMatches(element, classRules)) return true
  } else if (indexed) {
    for (let i = 0; i < indexed.length; i++) {
      const entry = indexed[i]!
      if (entry.condition?.operator && !foldedConditionHolds(entry.condition, (folded ??= asciiLower(value)))) continue
      if (fastSafeMatches(element, entry.selector)) return true
    }
  }
  const byValue = index.byValue.get(keyName)
  if (byValue && anyMatches(element, byValue.get(folded ?? asciiLower(value)))) return true
  if (keyName === 'class') return classMatches(index, element, value)
  if (keyName !== 'id') return false
  if (getOwnerDocument(element)?.compatMode === 'BackCompat') {
    for (const selectors of index.byId.values()) if (anyMatches(element, selectors)) return true
    return false
  }
  return anyMatches(element, index.byId.get(value))
}

/** 不依赖属性的选择器（标签、无特征）是否匹配 */
export function tagMatches(index: IgnoreIndex, element: Element, localName: string): boolean {
  return anyMatches(element, index.byTag.get(asciiLower(localName))) || anyMatches(element, index.universal)
}

/** 元素自身是否命中忽略选择器 */
export function elementMatches(index: IgnoreIndex, element: Element): boolean {
  if (tagMatches(index, element, getLocalName(element))) return true
  const attributes = getAttributes(element)
  for (let i = 0; i < attributes.length; i++) {
    const attribute = attributes[i]!
    if (attributeMatches(index, element, attribute.name, attribute.value)) return true
  }
  return false
}
