/**
 * 构建时压缩词典的词条表：把 src/locales 中纯字符串的 static / scoped 对象字面量改写成一个字符串
 * （格式与读取见 src/core/table.ts）。词典脚本在 document_start 同步编译执行，几万个对象属性编译、建对象都慢；
 * 改成字符串后编译只扫一个字面量，由 matcher 在建表时拆开。
 * 只改「键全是字符串字面量或标识符、值全是字符串字面量、没有展开和计算键」的对象，其余原样保留；
 * 键为 __proto__（对象字面量里设置的是原型，不是条目）、原文或译文含分隔符的表不改写。
 * 插件挂在 wxt.config.ts 的 vite 配置上，wxt build 与 wxt dev 都经过这一步；vitest 与 scripts/ 下的检查脚本直接导入源码，
 * 用的是源码对象。
 */
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { runInThisContext } from 'node:vm'
import esbuild from 'esbuild'
import MagicString, { type SourceMap } from 'magic-string'
import type { ESTree, Plugin } from 'vite'
import { packTable, tableEntries } from '../src/core/table'
import type { LocaleBundle, PageDictionary } from '../src/core/types'
import { DATE_SOURCE, MONTH_SOURCE, RELATIVE_SOURCE, TIME_SOURCE } from '../src/locales/shared/helpers'

/** 可改写的词条表 */
interface TableLiteral {
  /** 对象字面量在代码中的起止位置 */
  readonly start: number
  readonly end: number
  /** 条目：同原对象的 Object.entries（重复的原文后者覆盖，整数样式的原文排在前面） */
  readonly entries: readonly (readonly [string, string])[]
  /** 改写成的字符串 */
  readonly packed: string
}

/** 改写结果 */
interface PackedModule {
  readonly code: string
  readonly map: SourceMap
}

/** 代码中可能有词条表 */
const TABLE_KEY_RE = /\b(?:static|scoped)\b/

/** 遍历语法树：visit 返回 true 时不再深入该节点 */
function walk(node: unknown, visit: (node: ESTree.Node) => boolean): void {
  if (Array.isArray(node)) {
    for (const child of node) walk(child, visit)
    return
  }
  if (typeof node !== 'object' || node === null) return
  if (typeof (node as { type?: unknown }).type === 'string' && visit(node as ESTree.Node)) return
  for (const [key, value] of Object.entries(node)) {
    if (key !== 'parent' && typeof value === 'object' && value !== null) walk(value, visit)
  }
}

/** 属性名：标识符或字符串字面量；其他（数字、计算键等）返回 undefined */
function keyName(key: ESTree.PropertyKey): string | undefined {
  if (key.type === 'Identifier') return key.name
  return key.type === 'Literal' && typeof key.value === 'string' ? key.value : undefined
}

/** 纯字符串的对象字面量；不符合条件时返回 undefined */
function tableLiteral(object: ESTree.ObjectExpression): TableLiteral | undefined {
  if (object.properties.length === 0) return undefined
  // 按对象字面量的语义求条目：重复的原文后者覆盖、位置不变，整数样式的原文排在前面（同 Object.keys）
  const record: Record<string, string> = Object.create(null)
  for (const property of object.properties) {
    if (property.type !== 'Property' || property.kind !== 'init') return undefined
    if (property.method || property.shorthand || property.computed) return undefined
    const key = keyName(property.key)
    if (key === undefined || key === '__proto__') return undefined
    const value = property.value
    if (value.type !== 'Literal' || typeof value.value !== 'string') return undefined
    record[key] = value.value
  }
  const entries = Object.entries(record)
  const packed = packTable(entries)
  return packed === undefined ? undefined : { start: object.start, end: object.end, entries, packed }
}

/** 代码中可改写的 static / scoped 对象字面量（按出现顺序） */
export function findTables(program: ESTree.Program): TableLiteral[] {
  const tables: TableLiteral[] = []
  walk(program, (node) => {
    if (node.type !== 'Property' || node.computed || node.value.type !== 'ObjectExpression') return false
    const name = keyName(node.key)
    if (name !== 'static' && name !== 'scoped') return false
    const table = tableLiteral(node.value)
    if (!table) return false
    tables.push(table)
    return true
  })
  return tables
}

/** 把代码中可改写的词条表换成字符串字面量，并生成源码映射；没有可改写的表时返回 undefined */
export function packTables(code: string, program: ESTree.Program, source?: string): PackedModule | undefined {
  const tables = findTables(program)
  if (tables.length === 0) return undefined
  const output = new MagicString(code)
  for (const { start, end, packed } of tables) output.overwrite(start, end, JSON.stringify(packed))
  return { code: output.toString(), map: output.generateMap({ source, includeContent: true, hires: 'boundary' }) }
}

/** 文件在目录下（含子目录） */
function isInside(file: string, dir: string): boolean {
  const rel = relative(dir, file)
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}

const FRAG_REFS: readonly (readonly [string, string])[] = [
  [TIME_SOURCE, 'TIME_SOURCE'],
  [RELATIVE_SOURCE, 'RELATIVE_SOURCE'],
  [DATE_SOURCE, 'DATE_SOURCE'],
  [MONTH_SOURCE, 'MONTH_SOURCE'],
]

function buildSourceExpr(src: string, startIdx = 0): { expr: string; used: Set<string> } | undefined {
  for (let i = startIdx; i < FRAG_REFS.length; i++) {
    const [frag, name] = FRAG_REFS[i]!
    const at = src.indexOf(frag)
    if (at < 0) continue
    const used = new Set<string>([name])
    const parts: string[] = []
    const pushSub = (sub: string) => {
      if (!sub) return
      const inner = buildSourceExpr(sub, i)
      if (inner) {
        for (const u of inner.used) used.add(u)
        parts.push(inner.expr)
      } else parts.push(JSON.stringify(sub))
    }
    pushSub(src.slice(0, at))
    parts.push(name)
    pushSub(src.slice(at + frag.length))
    return { expr: parts.join('+'), used }
  }
  return undefined
}

function emitRegex(pattern: RegExp, usedImports: Set<string>): string {
  const s = pattern.source
  const literal = /[\r\n\u2028\u2029]/.test(s)
    ? `new RegExp(${JSON.stringify(s)},${JSON.stringify(pattern.flags)})`
    : pattern.toString()
  if (s.length <= 80) return literal
  const built = buildSourceExpr(s)
  if (!built) return literal
  const candidate = `new RegExp(${built.expr}${pattern.flags ? `,${JSON.stringify(pattern.flags)}` : ''})`
  if (candidate.length >= literal.length) return literal
  for (const u of built.used) usedImports.add(u)
  return candidate
}

function collectTranslationTokens(dir: string, out: Set<string>, watch?: (file: string) => void): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) collectTranslationTokens(full, out, watch)
    else if (entry.name.endsWith('.ts') || entry.name.endsWith('.vue')) {
      watch?.(full)
      const src = readFileSync(full, 'utf8')
      for (const m of src.matchAll(/'([A-Za-z][A-Za-z0-9]*)'|"([A-Za-z][A-Za-z0-9]*)"|`([A-Za-z][A-Za-z0-9]*)`/g)) {
        out.add((m[1] ?? m[2] ?? m[3])!)
      }
    }
  }
}

function loadI18nMessages(
  srcDir: string,
  browser: string,
  watch?: (file: string) => void,
): Record<string, Record<string, string>> {
  const built = esbuild.buildSync({
    entryPoints: [resolve(srcDir, 'i18n/index.ts')],
    define: { 'import.meta.env': JSON.stringify({ BROWSER: browser }) },
    bundle: true,
    write: false,
    metafile: true,
    format: 'cjs',
    target: 'es2022',
  })
  if (watch && built.metafile) {
    for (const input of Object.keys(built.metafile.inputs)) watch(resolve(input))
  }
  const mod = { exports: {} as Record<string, unknown> }
  const runner = runInThisContext(`(function(module, exports){${built.outputFiles[0]!.text}\n})`) as (
    m: typeof mod,
    e: typeof mod.exports,
  ) => void
  runner(mod, mod.exports)
  return mod.exports.MESSAGES as Record<string, Record<string, string>>
}

function pickI18nSubset(
  srcDir: string,
  scanDirs: readonly string[],
  browser: string,
  watch?: (file: string) => void,
): Record<string, Record<string, string>> {
  const messages = loadI18nMessages(srcDir, browser, watch)
  const tokens = new Set<string>()
  for (const sub of scanDirs) collectTranslationTokens(resolve(srcDir, sub), tokens, watch)
  const keys = Object.keys(messages.en!).filter((k) => tokens.has(k))
  const subset: Record<string, Record<string, string>> = {}
  for (const [lang, dict] of Object.entries(messages)) {
    const pick: Record<string, string> = {}
    for (const k of keys) pick[k] = dict[k]!
    subset[lang] = pick
  }
  return subset
}

function packSurfaceI18n(srcDir: string, browser: string, watch?: (file: string) => void): string {
  const subset = pickI18nSubset(srcDir, ['translation'], browser, watch)
  return [
    `const SURFACE_MESSAGES = ${JSON.stringify(subset)}`,
    `const PARAM_RE = /\\{(\\w+)\\}/g`,
    `export function translateMessage(language, key, params) {`,
    `  const dict = SURFACE_MESSAGES[language] ?? SURFACE_MESSAGES.en`,
    `  const text = dict[key] ?? key`,
    `  if (!params) return text`,
    `  return text.replace(PARAM_RE, (match, name) => (Object.hasOwn(params, name) ? String(params[name]) : match))`,
    `}`,
    '',
  ].join('\n')
}

function packLiteI18n(srcDir: string, browser: string, watch?: (file: string) => void): string {
  const subset = pickI18nSubset(
    srcDir,
    ['entrypoints/popup', 'entrypoints/translate', 'components', 'shared'],
    browser,
    watch,
  )
  return `export const MESSAGES = ${JSON.stringify(subset)}\n`
}

/** Build the same locale module for production and the offline packing-size sweep. */
export function packTwBundle(twIndexFile: string, watch?: (file: string) => void, minSharedChars = 64): string {
  const built = esbuild.buildSync({
    entryPoints: [twIndexFile],
    bundle: true,
    write: false,
    metafile: true,
    format: 'cjs',
    target: 'es2022',
  })
  if (watch && built.metafile) {
    for (const input of Object.keys(built.metafile.inputs)) watch(resolve(input))
  }
  const mod = { exports: {} as Record<string, unknown> }
  const runner = runInThisContext(`(function(module, exports){${built.outputFiles[0]!.text}\n})`) as (
    m: typeof mod,
    e: typeof mod.exports,
  ) => void
  runner(mod, mod.exports)

  const zhTW = mod.exports.zhTW as LocaleBundle
  const fnSpecs = (mod.exports.SLOT_FN_SPEC as readonly string[] | undefined) ?? []
  const fnLookups = fnSpecs.map((spec) => {
    const bySec: [Map<number, number>, Map<number, number>, Map<number, number>, Map<number, number>] = [
      new Map(),
      new Map(),
      new Map(),
      new Map(),
    ]
    for (const item of spec ? spec.split(',') : []) {
      const [s, i, f] = item.split(':')
      bySec[Number(s)]!.set(Number(i), Number(f))
    }
    return bySec
  })

  const localesDir = dirname(dirname(twIndexFile))
  const cnIndexSrc = readFileSync(resolve(localesDir, 'zh-CN/index.ts'), 'utf8')
  const importSpec = new Map<string, string>()
  for (const m of cnIndexSrc.matchAll(/^import\s+(\w+)\s+from\s+'([^']+)'/gm)) {
    importSpec.set(m[1]!, m[2]!)
  }
  const slotVarNames: string[] = []
  for (const m of cnIndexSrc.matchAll(/^\s*\[\s*'[^']+'\s*,\s*(\w+)\s*\]/gm)) {
    slotVarNames.push(m[1]!)
  }
  const leafSlots = zhTW.map((_, slot) => {
    const varName = slotVarNames[slot]
    const spec = varName ? importSpec.get(varName) : undefined
    if (!spec) return false
    return !readFileSync(resolve(localesDir, 'zh-CN', `${spec.replace(/\.ts$/, '')}.ts`), 'utf8').includes(
      'mergeDictionaries(',
    )
  })

  type ObjSection = 'static' | 'scoped'
  type Seg = { shared: boolean; items: (readonly [string, string])[] }
  const rawTables: {
    slot: number
    sec: ObjSection
    entries: readonly (readonly [string, string])[]
    packable: boolean
  }[] = []
  const pairFreq = new Map<string, number>()
  for (let slot = 0; slot < zhTW.length; slot++) {
    const dict = zhTW[slot]![1]
    for (const sec of ['static', 'scoped'] as const) {
      const table = dict[sec]
      if (!table) continue
      const entries = tableEntries(table)
      if (entries.length === 0) continue
      const packable = entries.every(([k, v]) => !k.includes('\u001f') && !v.includes('\u001f'))
      rawTables.push({ slot, sec, entries, packable })
      if (packable) {
        for (const [k, v] of entries) {
          const kv = `${k}\u001f${v}`
          pairFreq.set(kv, (pairFreq.get(kv) ?? 0) + 1)
        }
      }
    }
  }
  const segsByTable = new Map<string, Seg[]>()
  const chunkCount = new Map<string, number>()
  for (const { slot, sec, entries, packable } of rawTables) {
    if (!packable) continue
    const segs: Seg[] = []
    for (const entry of entries) {
      const shared = (pairFreq.get(`${entry[0]}\u001f${entry[1]}`) ?? 0) >= 2
      const last = segs.at(-1)
      if (last && last.shared === shared) last.items.push(entry)
      else segs.push({ shared, items: [entry] })
    }
    const coalesced: Seg[] = []
    for (const seg of segs) {
      const packed = seg.shared ? packTable(seg.items)! : undefined
      const asShared = packed !== undefined && packed.length >= minSharedChars
      const last = coalesced.at(-1)
      if (!asShared && last && !last.shared) {
        last.items.push(...seg.items)
      } else if (asShared) {
        coalesced.push(seg)
        chunkCount.set(packed, (chunkCount.get(packed) ?? 0) + 1)
      } else {
        coalesced.push({ shared: false, items: [...seg.items] })
      }
    }
    segsByTable.set(`${slot}:${sec}`, coalesced)
  }
  const tblIds = new Map<string, number>()
  const tblExprs: string[] = []
  const packObjTable = (slot: number, sec: ObjSection, table: PageDictionary['static'], isLeaf: boolean): string => {
    const entries = tableEntries(table)
    if (entries.length === 0) return '{}'
    const segs = segsByTable.get(`${slot}:${sec}`)
    if (!segs) {
      return `{${entries.map(([k, v]) => `${k === '__proto__' ? '["__proto__"]' : JSON.stringify(k)}:${JSON.stringify(v)}`).join(',')}}`
    }
    if (isLeaf) return JSON.stringify(packTable(entries)!)
    const mergedSegs: Seg[] = []
    for (const seg of segs) {
      const packed = packTable(seg.items)!
      const cnt = chunkCount.get(packed) ?? 0
      const usePool = seg.shared && cnt >= 2 && (cnt - 1) * packed.length > 24
      const last = mergedSegs.at(-1)
      if (!usePool && last && !last.shared) last.items.push(...seg.items)
      else mergedSegs.push({ shared: usePool, items: [...seg.items] })
    }
    const parts = mergedSegs.map((seg) => {
      const packed = packTable(seg.items)!
      if (!seg.shared) return JSON.stringify(packed)
      let id = tblIds.get(packed)
      if (id === undefined) {
        id = tblExprs.length
        tblIds.set(packed, id)
        tblExprs.push(JSON.stringify(packed))
      }
      return `TW_TBL[${id}]`
    })
    return `[${parts.reverse().join(',')}]`
  }

  const reCounts = new Map<string, number>()
  for (const [, dict] of zhTW) {
    for (const list of [dict.regexp, dict.labelRegexp, dict.attributeRules, dict.inline] as const) {
      for (const tuple of (list as readonly unknown[][] | undefined) ?? []) {
        for (const v of tuple.slice(0, -1)) {
          if (v instanceof RegExp) {
            const key = v.toString()
            reCounts.set(key, (reCounts.get(key) ?? 0) + 1)
          }
        }
      }
    }
  }
  const usedHelperImports = new Set<string>()
  const rePoolIds = new Map<string, number>()
  const rePoolExprs: string[] = []
  const refRegex = (re: RegExp): string => {
    const key = re.toString()
    if ((reCounts.get(key) ?? 0) >= 2) {
      let idx = rePoolIds.get(key)
      if (idx === undefined) {
        idx = rePoolExprs.length
        rePoolIds.set(key, idx)
        rePoolExprs.push(emitRegex(re, usedHelperImports))
      }
      return `TW_RE[${idx}]`
    }
    return emitRegex(re, usedHelperImports)
  }

  const slotCode = zhTW.map(([page, dict], slot) => {
    const isLeaf = leafSlots[slot]!
    const fns = fnLookups[slot] ?? [new Map(), new Map(), new Map(), new Map()]
    const fields: string[] = []
    if (dict.static) fields.push(`static:${packObjTable(slot, 'static', dict.static, isLeaf)}`)
    if (dict.scoped) fields.push(`scoped:${packObjTable(slot, 'scoped', dict.scoped, isLeaf)}`)
    if (dict.labels) fields.push(`labels:${JSON.stringify(dict.labels)}`)
    if (dict.labelDescriptions) fields.push(`labelDescriptions:${JSON.stringify(dict.labelDescriptions)}`)
    if (dict.listNames) fields.push(`listNames:${JSON.stringify(dict.listNames)}`)
    if (dict.ignore) fields.push(`ignore:${JSON.stringify(dict.ignore)}`)
    if (dict.mergeText) fields.push(`mergeText:${JSON.stringify(dict.mergeText)}`)

    const emitTupleList = (
      secName: 'regexp' | 'labelRegexp' | 'attributeRules' | 'inline',
      secIdx: number,
      rules: readonly unknown[][] | undefined,
    ) => {
      if (!rules) return
      const items = rules.map((tuple, idx) => {
        const fnId = fns[secIdx]!.get(idx)
        const hasFnRepl = typeof tuple[tuple.length - 1] === 'function'
        if (fnId === undefined && hasFnRepl) {
          throw new Error(`pack-tables: missing SLOT_FN_SPEC mapping for slot ${slot} ${secName}[${idx}]`)
        }
        if (fnId !== undefined && !hasFnRepl) {
          throw new Error(`pack-tables: invalid SLOT_FN_SPEC mapping for slot ${slot} ${secName}[${idx}]`)
        }
        const parts = tuple.slice(0, -1).map((v) => (v instanceof RegExp ? refRegex(v) : JSON.stringify(v)))
        const tail = fnId !== undefined ? `TW_FNS[${fnId}]` : JSON.stringify(tuple[tuple.length - 1])
        return `[${parts.join(',')},${tail}]`
      })
      fields.push(`${secName}:[${items.join(',')}]`)
    }
    emitTupleList('regexp', 0, dict.regexp as readonly unknown[][] | undefined)
    emitTupleList('labelRegexp', 1, dict.labelRegexp as readonly unknown[][] | undefined)
    emitTupleList('attributeRules', 2, dict.attributeRules as readonly unknown[][] | undefined)
    emitTupleList('inline', 3, dict.inline as readonly unknown[][] | undefined)
    return `[${JSON.stringify(page)},{${fields.join(',')}}]`
  })

  const lines = [`import { bindZhTWSlotReader, TW_FNS } from './replacers'`]
  if (usedHelperImports.size > 0) {
    lines.push(`import { ${[...usedHelperImports].sort().join(', ')} } from '../shared/helpers'`)
  }
  if (tblExprs.length > 0) lines.push(`const TW_TBL = [${tblExprs.join(',')}]`)
  if (rePoolExprs.length > 0) lines.push(`const TW_RE = [${rePoolExprs.join(',')}]`)
  lines.push(`export const zhTW = [${slotCode.join(',')}]`, `bindZhTWSlotReader((slot) => zhTW[slot][1])`, '')
  return lines.join('\n')
}

/** Vite 插件：改写 dir（词典目录 src/locales）下各模块的词条表与 surface/lite i18n；代码已由 Vite 转成 JS，用插件上下文的 parse 解析 */
export function packTablesPlugin(dir: string, browser = 'chrome'): Plugin {
  const twIndex = resolve(dir, 'zh-TW/index.ts')
  const surfaceFile = resolve(dir, '../i18n/surface.ts')
  const liteFile = resolve(dir, '../i18n/lite.ts')
  const srcDir = resolve(dir, '..')
  return {
    name: 'github-chinese:pack-tables',
    transform: {
      filter: { id: /[\\/]src[\\/](?:locales[\\/]|i18n[\\/](?:surface|lite)\.ts)/ },
      handler(code, id) {
        const file = id.split('?', 1)[0]!
        const watch = (dep: string) => this.addWatchFile(dep)
        if (resolve(file) === surfaceFile) return { code: packSurfaceI18n(srcDir, browser, watch), map: null }
        if (resolve(file) === liteFile) return { code: packLiteI18n(srcDir, browser, watch), map: null }
        if (resolve(file) === twIndex) return { code: packTwBundle(twIndex, watch), map: null }
        if (!isInside(file, dir) || !TABLE_KEY_RE.test(code)) return null
        return packTables(code, this.parse(code), file) ?? null
      },
    },
  }
}
