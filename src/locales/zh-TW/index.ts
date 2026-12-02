import { tableEntries, type Table } from '../../core/table'
import type { AttributeRule, InlineRule, LocaleBundle, PageDictionary, PageKey, RegExpRule } from '../../core/types'
import { s2tw } from '../../shared/s2tw'
import { attachDictTables, readDictTables } from '../shared/helpers'
import cnPages from '../zh-CN/common/pages'
import cnRegions from '../zh-CN/common/regions'
import cnSecurityPages from '../zh-CN/common/security-pages'
import cnAgentsDict, {
  COMPOSER_SHARED_RULES as CN_AGENT_COMPOSER_RULES,
  TASK_FAILURE_RULES as CN_TASK_FAILURE_RULES,
} from '../zh-CN/copilot/agents'
import cnChatDict, { COMPOSER_SHARED_RULES as CN_CHAT_COMPOSER_RULES } from '../zh-CN/copilot/chat'
import cnModels from '../zh-CN/copilot/models'
import cnSkillsDict, { COMPOSER_SHARED_RULES as CN_SKILL_COMPOSER_RULES } from '../zh-CN/copilot/skills'
import { zhCN } from '../zh-CN/index'
import {
  BYPASS_ACTOR_ACTIONS_RULE as CN_BYPASS_ACTOR_ACTIONS_RULE,
  DEPENDABOT_RULES_REGEXP as CN_DEPENDABOT_RULES_REGEXP,
} from '../zh-CN/org-settings/security'
import cnStacks from '../zh-CN/pulls/stacks'
import { OVERRIDES, type SlotOverrides } from './overrides'
import {
  bindZhTWSlotReader,
  DEPENDABOT_RULES_SCOPED,
  LABEL_SUGGESTION_IGNORE,
  SLOT_FN_SPEC,
  SORT_VALUE,
  STAR_LIST_NAMES,
  TW_FNS,
  labelName,
} from './replacers'

export {
  DEPENDABOT_RULES_SCOPED,
  LABEL_SUGGESTION_IGNORE,
  SLOT_FN_SPEC,
  SORT_VALUE,
  STAR_LIST_NAMES,
  labelName,
}

const SEP_ENTRY = '\u001e'
const SEP_FIELD = '\u001f'

function parseKvMap(raw: string | undefined): Map<string, string> {
  const map = new Map<string, string>()
  if (!raw) return map
  for (const item of raw.split(SEP_ENTRY)) {
    const sep = item.indexOf(SEP_FIELD)
    if (sep >= 0) map.set(item.slice(0, sep), item.slice(sep + 1))
  }
  return map
}

function parseIdxMap(raw: string | undefined): Map<number, string> {
  const map = new Map<number, string>()
  if (!raw) return map
  for (const item of raw.split(SEP_ENTRY)) {
    const sep = item.indexOf(SEP_FIELD)
    if (sep >= 0) map.set(Number(item.slice(0, sep)), item.slice(sep + 1))
  }
  return map
}

function parseFnMaps(
  spec: string | undefined,
): [Map<number, number>, Map<number, number>, Map<number, number>, Map<number, number>] {
  const maps: [Map<number, number>, Map<number, number>, Map<number, number>, Map<number, number>] = [
    new Map(),
    new Map(),
    new Map(),
    new Map(),
  ]
  if (!spec) return maps
  for (const item of spec.split(',')) {
    if (!item) continue
    const [secStr, idxStr, fnStr] = item.split(':')
    maps[Number(secStr)]!.set(Number(idxStr), Number(fnStr))
  }
  return maps
}

function setRecordEntry(target: Record<string, string>, key: string, value: string): void {
  if (key === '__proto__') {
    Object.defineProperty(target, key, { value, enumerable: true, configurable: true, writable: true })
  } else {
    target[key] = value
  }
}

function compileTable(table: Table | undefined, overrideRaw: string | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  const entries = tableEntries(table)
  if (entries.length === 0) return out
  const ov = parseKvMap(overrideRaw)
  for (const [k, v] of entries) {
    setRecordEntry(out, k, ov.get(k) ?? s2tw(v))
  }
  return out
}

const compiledRuleMap = new WeakMap<object, unknown>()

function s2twTuple<T extends readonly unknown[]>(rule: T): T {
  const last = rule[rule.length - 1]
  return (typeof last === 'string' ? [...rule.slice(0, -1), s2tw(last)] : rule) as unknown as T
}

function compileRules(
  cnRules: readonly RegExpRule[] | undefined,
  strRaw: string | undefined,
  fnMap: Map<number, number>,
): readonly RegExpRule[] | undefined {
  if (!cnRules) return undefined
  const ov = parseIdxMap(strRaw)
  return cnRules.map((cnTuple, idx): RegExpRule => {
    const [pattern, cnRepl] = cnTuple
    const fnIdx = fnMap.get(idx)
    let out: RegExpRule
    if (fnIdx !== undefined) {
      out = [pattern, TW_FNS[fnIdx] as unknown as RegExpRule[1]]
    } else if (ov.has(idx)) {
      out = [pattern, ov.get(idx)!]
    } else if (typeof cnRepl === 'function') {
      throw new Error(`zh-TW missing SLOT_FN_SPEC function mapping at regexp[${idx}] (${String(pattern)})`)
    } else {
      out = [pattern, s2tw(cnRepl)]
    }
    compiledRuleMap.set(cnTuple, out)
    return out
  })
}

function compileAttributeRules(
  cnRules: readonly AttributeRule[] | undefined,
  strRaw: string | undefined,
  fnMap: Map<number, number>,
): readonly AttributeRule[] | undefined {
  if (!cnRules) return undefined
  const ov = parseIdxMap(strRaw)
  return cnRules.map((cnTuple, idx): AttributeRule => {
    const [selector, attr, pattern, cnRepl] = cnTuple
    const fnIdx = fnMap.get(idx)
    let out: AttributeRule
    if (fnIdx !== undefined) {
      out = [selector, attr, pattern, TW_FNS[fnIdx] as unknown as AttributeRule[3]]
    } else if (ov.has(idx)) {
      out = [selector, attr, pattern, ov.get(idx)!]
    } else if (typeof cnRepl === 'function') {
      throw new Error(`zh-TW missing SLOT_FN_SPEC function mapping at attributeRules[${idx}] (${selector})`)
    } else {
      out = [selector, attr, pattern, s2tw(cnRepl)]
    }
    compiledRuleMap.set(cnTuple, out)
    return out
  })
}

function compileInlineRules(
  cnRules: readonly InlineRule[] | undefined,
  strRaw: string | undefined,
  fnMap: Map<number, number>,
): readonly InlineRule[] | undefined {
  if (!cnRules) return undefined
  const ov = parseIdxMap(strRaw)
  return cnRules.map((cnTuple, idx): InlineRule => {
    const [pattern, cnRepl] = cnTuple
    const fnIdx = fnMap.get(idx)
    let out: InlineRule
    if (fnIdx !== undefined) {
      out = [pattern, TW_FNS[fnIdx] as unknown as InlineRule[1]]
    } else if (ov.has(idx)) {
      out = [pattern, ov.get(idx)!]
    } else if (typeof cnRepl === 'function') {
      throw new Error(`zh-TW missing SLOT_FN_SPEC function mapping at inline[${idx}] (${String(pattern)})`)
    } else {
      out = [pattern, s2tw(cnRepl)]
    }
    compiledRuleMap.set(cnTuple, out)
    return out
  })
}

function compileStrings(list: readonly string[] | undefined, raw: string | undefined): readonly string[] | undefined {
  if (!list) return undefined
  const ov = parseIdxMap(raw)
  if (ov.size === 0) return list
  return list.map((item, idx) => ov.get(idx) ?? item)
}

function buildSlot(cnDict: PageDictionary, ov: SlotOverrides, fnSpec: string): PageDictionary {
  const [rFns, lrFns, aFns, iFns] = parseFnMaps(fnSpec)
  const [cnStatic, cnScoped] = readDictTables(cnDict)
  const out: Record<string, unknown> = {}
  const st = cnStatic !== undefined ? compileTable(cnStatic, ov.s) : undefined
  const sc = cnScoped !== undefined ? compileTable(cnScoped, ov.sc) : undefined
  if (cnDict.labels) out.labels = compileTable(cnDict.labels, ov.l)
  if (cnDict.labelDescriptions) out.labelDescriptions = compileTable(cnDict.labelDescriptions, ov.ld)
  if (cnDict.listNames) out.listNames = compileTable(cnDict.listNames, ov.ln)
  if (cnDict.regexp) out.regexp = compileRules(cnDict.regexp, ov.r, rFns)
  if (cnDict.labelRegexp) out.labelRegexp = compileRules(cnDict.labelRegexp, ov.lr, lrFns)
  if (cnDict.attributeRules) out.attributeRules = compileAttributeRules(cnDict.attributeRules, ov.a, aFns)
  if (cnDict.inline) out.inline = compileInlineRules(cnDict.inline, ov.i, iFns)
  if (cnDict.ignore) out.ignore = compileStrings(cnDict.ignore, ov.ig)
  if (cnDict.mergeText) out.mergeText = compileStrings(cnDict.mergeText, ov.m)
  return attachDictTables(out, st, sc)
}

function pickTable(sub: Table | undefined, parent: Table | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  const entries = tableEntries(sub)
  if (entries.length === 0) return out
  const parentMap = new Map(tableEntries(parent))
  for (const [k, v] of entries) setRecordEntry(out, k, parentMap.get(k) ?? s2tw(v))
  return out
}

function ruleIdentityKey(rule: readonly unknown[]): string {
  return rule.length === 4 ? `${String(rule[0])}\0${String(rule[1])}\0${String(rule[2])}` : String(rule[0])
}

function pickRules<T extends readonly unknown[]>(
  sub: readonly T[] | undefined,
  parent: readonly T[] | undefined,
): readonly T[] | undefined {
  if (!sub) return undefined
  const byPat = new Map<string, T[]>()
  for (const rule of parent ?? []) {
    const key = ruleIdentityKey(rule)
    const arr = byPat.get(key) ?? []
    arr.push(rule)
    byPat.set(key, arr)
  }
  const seen = new Map<string, number>()
  return sub.map((rule) => {
    const compiled = compiledRuleMap.get(rule) as T | undefined
    if (compiled !== undefined) return compiled
    const key = ruleIdentityKey(rule)
    const idx = seen.get(key) ?? 0
    seen.set(key, idx + 1)
    return byPat.get(key)?.[idx] ?? s2twTuple(rule)
  })
}

const twToCnDict = new WeakMap<PageDictionary, PageDictionary>()

const rawSlots = zhCN.map(([page, cnDict], slot): readonly [PageKey, PageDictionary] => {
  const built = buildSlot(cnDict, OVERRIDES[slot] ?? {}, SLOT_FN_SPEC[slot] ?? '')
  twToCnDict.set(built, cnDict)
  return [page, built]
})

// Link dashboard (slot 2) shared regexp tuples to copilot (slot 28) tuples only when shared in zhCN and unoverridden in slot 2
const copilotDict = rawSlots[28]![1]
const dashDict = rawSlots[2]![1]
const cnDashRegexp = zhCN[2]![1].regexp
const cnCopilotRegexp = zhCN[28]![1].regexp
if (cnDashRegexp && dashDict.regexp && cnCopilotRegexp && copilotDict.regexp) {
  const [dashRFns] = parseFnMaps(SLOT_FN_SPEC[2])
  const dashOv = parseIdxMap(OVERRIDES[2]?.r)
  const copilotByCnTuple = new Map<RegExpRule, RegExpRule>()
  cnCopilotRegexp.forEach((cnRule, j) => {
    const twRule = copilotDict.regexp![j]
    if (twRule) copilotByCnTuple.set(cnRule, twRule)
  })
  const linked = dashDict.regexp.map((twRule, idx) => {
    const cnRule = cnDashRegexp[idx]
    const copilotTw = cnRule ? copilotByCnTuple.get(cnRule) : undefined
    if (!copilotTw) return twRule
    if (!dashRFns.has(idx) && !dashOv.has(idx)) return copilotTw
    return copilotTw[1] === twRule[1] ? copilotTw : twRule
  })
  const [dashStatic, dashScoped] = readDictTables(dashDict)
  const updatedDash = attachDictTables({ ...dashDict, regexp: linked }, dashStatic, dashScoped)
  twToCnDict.set(updatedDash, zhCN[2]![1])
  rawSlots[2] = [rawSlots[2]![0], updatedDash]
}

/** 繁体中文语言包：由 zhCN + s2tw + 台湾用语覆盖/替换函数确定性编译生成 */
export const zhTW: LocaleBundle = rawSlots

bindZhTWSlotReader((slot) => zhTW[slot]![1])

function projectSelectors(
  cnSubList: readonly string[] | undefined,
  cnParentList: readonly string[] | undefined,
  twParentList: readonly string[] | undefined,
): readonly string[] | undefined {
  if (!cnSubList) return undefined
  return cnSubList.map((sel) => {
    const idx = cnParentList ? cnParentList.indexOf(sel) : -1
    return idx >= 0 && twParentList?.[idx] !== undefined ? twParentList[idx]! : sel
  })
}

function deriveSubDict(cnSub: PageDictionary, twParent: PageDictionary): PageDictionary {
  const cnParent = twToCnDict.get(twParent)
  const [cnStatic, cnScoped] = readDictTables(cnSub)
  const [parentStatic, parentScoped] = readDictTables(twParent)
  const out: Record<string, unknown> = {}
  const st = cnStatic !== undefined ? pickTable(cnStatic, parentStatic) : undefined
  const sc = cnScoped !== undefined ? pickTable(cnScoped, parentScoped) : undefined
  if (cnSub.labels) out.labels = pickTable(cnSub.labels, twParent.labels)
  if (cnSub.labelDescriptions) out.labelDescriptions = pickTable(cnSub.labelDescriptions, twParent.labelDescriptions)
  if (cnSub.listNames) out.listNames = pickTable(cnSub.listNames, twParent.listNames)
  if (cnSub.regexp) out.regexp = pickRules(cnSub.regexp, twParent.regexp)
  if (cnSub.labelRegexp) out.labelRegexp = pickRules(cnSub.labelRegexp, twParent.labelRegexp)
  if (cnSub.attributeRules) out.attributeRules = pickRules(cnSub.attributeRules, twParent.attributeRules)
  if (cnSub.inline) out.inline = pickRules(cnSub.inline, twParent.inline)
  if (cnSub.ignore) out.ignore = projectSelectors(cnSub.ignore, cnParent?.ignore, twParent.ignore)
  if (cnSub.mergeText) out.mergeText = projectSelectors(cnSub.mergeText, cnParent?.mergeText, twParent.mergeText)
  return attachDictTables(out, st, sc)
}

export const twCommon = zhTW[0]![1]
export const twCommonUi = zhTW[1]![1]
export const twDashboard = zhTW[2]![1]
export const twRepository = zhTW[6]![1]
export const twCode = zhTW[7]![1]
export const twCommits = zhTW[8]![1]
export const twActions = zhTW[11]![1]
export const twOrgSettings = zhTW[22]![1]
export const twCopilot = zhTW[28]![1]
export const twMarketplace = zhTW[30]![1]
export const twStatus = zhTW[34]![1]

export const DEPENDABOT_RULES_REGEXP = pickRules(CN_DEPENDABOT_RULES_REGEXP, twOrgSettings.regexp)!
export const BYPASS_ACTOR_ACTIONS_RULE = pickRules([CN_BYPASS_ACTOR_ACTIONS_RULE], twOrgSettings.regexp)![0]!

export const twPagesDictionary = deriveSubDict(cnPages, twCommon)
export const twRegionsDictionary = deriveSubDict(cnRegions, twCommon)
export const twRegions = twRegionsDictionary
export const twSecurityPages = deriveSubDict(cnSecurityPages, twCommon)
export const twModels = deriveSubDict(cnModels, twCopilot)
export const twStacks = deriveSubDict(cnStacks, zhTW[10]![1])

const twAgentsDefault = deriveSubDict(cnAgentsDict, twCopilot)
const twChatDefault = deriveSubDict(cnChatDict, twCopilot)
const twSkillsDefault = deriveSubDict(cnSkillsDict, twCopilot)

export const TASK_FAILURE_RULES = pickRules(
  CN_TASK_FAILURE_RULES as unknown as readonly RegExpRule[],
  twAgentsDefault.regexp,
) as readonly (readonly [RegExp, string])[]

export const twAgentsModule = {
  default: twAgentsDefault,
  TASK_FAILURE_RULES,
  COMPOSER_SHARED_RULES: pickRules(CN_AGENT_COMPOSER_RULES, twAgentsDefault.regexp) ?? [],
}
export const twChatModule = {
  default: twChatDefault,
  COMPOSER_SHARED_RULES: pickRules(CN_CHAT_COMPOSER_RULES, twChatDefault.regexp) ?? [],
}
export const twSkillsModule = {
  default: twSkillsDefault,
  COMPOSER_SHARED_RULES: pickRules(CN_SKILL_COMPOSER_RULES, twSkillsDefault.regexp) ?? [],
}
