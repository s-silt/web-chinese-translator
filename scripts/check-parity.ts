/**
 * 校验繁体词典与简体词典结构一致：
 * 支持多文件目录模式（默认/测试夹具）与单源编译模式（zh-TW/overrides.ts + replacers.ts）。
 */
import { existsSync, readdirSync, statSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { tableEntries } from '../src/core/table'
import type { AttributeRule, InlineRule, LocaleBundle, PageDictionary } from '../src/core/types'

const CN_DIR = resolve('src/locales/zh-CN')
const TW_DIR = resolve('src/locales/zh-TW')
const NON_DICTIONARY_FILES = new Set(['index.ts', 'helpers.ts', 'overrides.ts', 'replacers.ts'])
const CJK_QUOTED_RE = /"[^"]*[一-鿿][^"]*"|'[^']*[一-鿿][^']*'/g
const TABLE_FIELDS = ['static', 'scoped', 'labels', 'labelDescriptions', 'listNames'] as const
const RULE_FIELDS = ['regexp', 'labelRegexp'] as const

function listFiles(dir: string, base = dir): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) return listFiles(full, base)
    const rel = relative(base, full).replace(/\\/g, '/')
    return name.endsWith('.ts') && !NON_DICTIONARY_FILES.has(rel) ? [rel] : []
  })
}

const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error))

function diffKeys(label: string, cn: unknown, tw: unknown): string[] {
  const cnKeys = new Set(tableEntries(cn as PageDictionary['static']).map(([k]) => k))
  const twKeys = new Set(tableEntries(tw as PageDictionary['static']).map(([k]) => k))
  return [
    ...[...cnKeys].filter((k) => !twKeys.has(k)).map((k) => `${label} 缺少 ${JSON.stringify(k)}`),
    ...[...twKeys].filter((k) => !cnKeys.has(k)).map((k) => `${label} 多出 ${JSON.stringify(k)}`),
  ]
}

const selectorShape = (sel: unknown): unknown =>
  typeof sel === 'string' ? sel.replace(CJK_QUOTED_RE, (q) => `${q[0]}…${q[0]}`) : sel

const describePattern = (p: string | RegExp | undefined): string =>
  p === undefined ? '缺失' : p instanceof RegExp ? `/${p.source}/${p.flags}` : JSON.stringify(p)

function diffTupleList<T extends readonly unknown[]>(
  label: string,
  cnList: readonly T[],
  twList: readonly T[],
  describe: (item: T | undefined) => string,
): string[] {
  const problems: string[] = []
  if (cnList.length !== twList.length) problems.push(`${label} 数量不同：简体 ${cnList.length}，繁体 ${twList.length}`)
  cnList.forEach((item, index) => {
    const a = describe(item)
    const b = describe(twList[index])
    if (a !== b) problems.push(`${label}[${index}] 不同：${a} ≠ ${b}`)
  })
  return problems
}

function diffDictionary(cn: PageDictionary, tw: PageDictionary): string[] {
  const descSel = (label: string, a: readonly string[] | undefined, b: readonly string[] | undefined): string[] => {
    const shape = (l: readonly string[] | undefined): string => JSON.stringify((l ?? []).map(selectorShape))
    return shape(a) === shape(b) ? [] : [`${label} 不同：${JSON.stringify(a ?? [])} ≠ ${JSON.stringify(b ?? [])}`]
  }
  return [
    ...TABLE_FIELDS.flatMap((f) => diffKeys(f, cn[f], tw[f])),
    ...RULE_FIELDS.flatMap((f) => diffTupleList(f, cn[f] ?? [], tw[f] ?? [], (r) => describePattern(r?.[0]))),
    ...descSel('ignore', cn.ignore, tw.ignore),
    ...diffTupleList<AttributeRule>('attributeRules', cn.attributeRules ?? [], tw.attributeRules ?? [], (r) =>
      r ? `${String(selectorShape(r[0]))} [${r[1]}] ${describePattern(r[2])}` : '缺失',
    ),
    ...diffTupleList<InlineRule>('inline', cn.inline ?? [], tw.inline ?? [], (r) => describePattern(r?.[0])),
    ...descSel('mergeText', cn.mergeText, tw.mergeText),
  ]
}

async function loadBundles(): Promise<{ problems: string[]; cn?: LocaleBundle; tw?: LocaleBundle }> {
  const twIndex = join(TW_DIR, 'index.ts')
  if (!existsSync(twIndex)) return { problems: ['繁体 index.ts 缺失'] }
  try {
    const { zhCN } = (await import(pathToFileURL(join(CN_DIR, 'index.ts')).href)) as { zhCN?: LocaleBundle }
    const { zhTW } = (await import(pathToFileURL(twIndex).href)) as { zhTW?: LocaleBundle }
    if (!Array.isArray(zhCN) || !Array.isArray(zhTW)) return { problems: ['index.ts 没有导出语言包数组 zhCN / zhTW'] }
    const cnPages = zhCN.map(([p]) => p).join(',')
    const twPages = zhTW.map(([p]) => p).join(',')
    return {
      cn: zhCN,
      tw: zhTW,
      problems: cnPages === twPages ? [] : [`index.ts 注册顺序不同：\n  简体 ${cnPages}\n  繁体 ${twPages}`],
    }
  } catch (error) {
    return { problems: [`index.ts 加载失败：${errorMessage(error)}`] }
  }
}

async function compareFile(file: string): Promise<string[]> {
  const cnFile = join(CN_DIR, file)
  const twFile = join(TW_DIR, file)
  if (!existsSync(cnFile)) return ['简体无对应文件']
  if (!existsSync(twFile)) return ['繁体文件缺失']
  type Mod = Readonly<Record<string, unknown>> & { readonly default?: PageDictionary }
  let cnMod: Mod, twMod: Mod
  try {
    cnMod = (await import(pathToFileURL(cnFile).href)) as Mod
  } catch (e) {
    return [`简体加载失败：${errorMessage(e)}`]
  }
  try {
    twMod = (await import(pathToFileURL(twFile).href)) as Mod
  } catch (e) {
    return [`繁体加载失败：${errorMessage(e)}`]
  }
  return [...diffKeys('导出', cnMod, twMod), ...diffDictionary(cnMod.default ?? {}, twMod.default ?? {})]
}

const inside = (dir: string, file: string): boolean => {
  const rel = relative(dir, file)
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}

function selectedFiles(args: readonly string[]): string[] {
  return args.map((arg) => {
    const full = resolve(arg)
    const base = [CN_DIR, TW_DIR].find((dir) => inside(dir, full))
    if (!base) throw new Error(`不在词典目录下：${arg}`)
    return relative(base, full).replaceAll('\\', '/')
  })
}

async function main(): Promise<void> {
  let selected: string[]
  try {
    selected = [...new Set(selectedFiles(process.argv.slice(2)))]
  } catch (error) {
    process.stderr.write(`${errorMessage(error)}\n`)
    process.exitCode = 1
    return
  }
  const whole = selected.length === 0
  const compiledTW = existsSync(join(TW_DIR, 'overrides.ts')) && existsSync(join(TW_DIR, 'replacers.ts'))
  const report = new Map<string, string[]>()
  let checkedCount = 0

  if (compiledTW && whole) {
    const { problems, cn, tw } = await loadBundles()
    if (problems.length > 0) report.set('index.ts', problems)
    if (cn && tw && problems.length === 0) {
      cn.forEach(([page, cnDict], i) => {
        const diff = diffDictionary(cnDict, tw[i]![1])
        if (diff.length > 0) report.set(`slot[${i}] ${page}`, diff)
      })
      checkedCount = cn.length
    }
  } else {
    const cnFiles = whole ? listFiles(CN_DIR) : selected
    checkedCount = cnFiles.length
    for (const file of cnFiles) {
      const problems =
        file === 'index.ts' ? (await loadBundles()).problems : compiledTW ? [] : await compareFile(file)
      if (problems.length > 0) report.set(file, problems)
    }
    if (whole) {
      for (const file of existsSync(TW_DIR) ? listFiles(TW_DIR) : []) {
        if (!cnFiles.includes(file)) report.set(file, ['简体无对应文件'])
      }
      const { problems } = await loadBundles()
      if (problems.length > 0) report.set('index.ts', problems)
    }
  }

  let count = 0
  for (const [file, problems] of report) {
    process.stdout.write(`✖ ${file}\n${problems.map((p) => `    ${p}`).join('\n')}\n`)
    count += problems.length
  }
  process.stdout.write(count === 0 ? `✔ 简繁结构一致（${checkedCount} 个文件）\n` : `共 ${count} 处不一致\n`)
  process.exitCode = count === 0 ? 0 : 1
}

await main()
