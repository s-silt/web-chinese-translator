/**
 * 属性规则（见 types 的 AttributeRule）：按属性名分组；先试正则、再看选择器，首个命中的规则生效。
 */
import { isFormUiAttribute, isNativeField } from '../shared/editor-surface'
import { TRANSLATABLE_ATTRIBUTES } from './ignore'
import { applyRule, normalizeText } from './matcher'
import { createElementTagReader, requiredSelectorTag, safeMatches } from './selectors'
import type { AttributeRule, RegExpRule } from './types'

const SAFE_RULE_ATTRIBUTES: ReadonlySet<string> = new Set(TRANSLATABLE_ATTRIBUTES)

type CompiledRule = readonly [selector: string, rule: RegExpRule, requiredTag?: string]

/** 属性名 → 原优先级顺序的全部规则，含无法提取目标标签的选择器。 */
export interface AttributeRuleSet extends ReadonlyMap<string, readonly CompiledRule[]> {
  readonly readTag?: (element: Element) => string | null
}

export const EMPTY_ATTRIBUTE_RULES: AttributeRuleSet = new Map()

/** 按属性名分组；选择器不合法、非安全可译属性或自矛盾值选择器丢弃 */
export function compileAttributeRules(rules: readonly AttributeRule[], probe: Element): AttributeRuleSet {
  const set = new Map<string, CompiledRule[]>()
  for (const [selector, name, pattern, replacement] of rules) {
    if (!SAFE_RULE_ATTRIBUTES.has(name) || new RegExp(`\\[\\s*${name}\\s*[~|^$*]?=`, 'i').test(selector)) continue
    try {
      probe.matches(selector)
    } catch {
      continue
    }
    const list = set.get(name)
    const entry: CompiledRule = [selector, [pattern, replacement], requiredSelectorTag(selector)]
    if (list) list.push(entry)
    else set.set(name, [entry])
  }
  const readTag = createElementTagReader(probe)
  return readTag ? Object.assign(set, { readTag }) : set
}

/**
 * 属性原文按规则改写的结果：没有规则命中时返回 undefined；替换结果与规范化原文相同时返回原文。
 */
export function applyAttributeRules(
  set: AttributeRuleSet,
  element: Element,
  name: string,
  source: string,
): string | undefined {
  const list = set.get(name)
  if (!list || !SAFE_RULE_ATTRIBUTES.has(name) || (isNativeField(element) && !isFormUiAttribute(name))) return undefined
  const text = normalizeText(source)
  let tag: string | null | undefined
  for (const [selector, rule, requiredTag] of list) {
    rule[0].lastIndex = 0
    if (!rule[0].test(text)) continue
    if (requiredTag !== undefined) {
      if (tag === undefined) tag = set.readTag?.(element) ?? null
      if (tag !== null && tag !== requiredTag) continue
    }
    if (!safeMatches(element, selector)) continue
    rule[0].lastIndex = 0
    const result = applyRule(text, rule)
    if (result !== undefined) return result === text ? source : result
  }
  return undefined
}
