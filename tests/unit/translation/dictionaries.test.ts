import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import {
  BUILTIN_DICTIONARY_META,
  DICTIONARY_CATEGORIES,
  DICTIONARY_LANGUAGES,
  dictionariesForHostname,
  fixedTranslationWith,
  hostMatchPattern,
  builtinHostPatterns,
  matchesHost,
  MAX_FIXED_ENTRIES,
} from '../../../src/translation/dictionaries/index'
import {
  createBuiltinLoader,
  mergeFixedEntries,
  type DictionaryLoader,
} from '../../../src/translation/dictionaries/entries'
import { TARGET_LANGUAGES } from '../../../src/translation/target-language'

/** 测试用本地文件 loader：读 public/dictionaries/<lang>/<id>.json，不经网络。 */
const readLocalFixture: DictionaryLoader = async (id, language) => {
  const raw = readFileSync(`public/dictionaries/${language}/${id}.json`, 'utf8')
  return Object.freeze(JSON.parse(raw) as Record<string, string>)
}

const DEVIN = BUILTIN_DICTIONARY_META.find((d) => d.id === 'devin')!
const LANGS = DICTIONARY_LANGUAGES
/** 原有 27 站的安装期权限：升级不得新增（Chrome 会因新增权限停用扩展并提示） */
const INSTALL_PATTERNS = [
  'https://*.aistudio.google.com/*',
  'https://*.app.netlify.com/*',
  'https://*.askubuntu.com/*',
  'https://*.bolt.new/*',
  'https://*.claude.ai/*',
  'https://*.colab.research.google.com/*',
  'https://*.console.anthropic.com/*',
  'https://*.cursor.com/*',
  'https://*.dashboard.render.com/*',
  'https://*.dev.to/*',
  'https://*.devin.ai/*',
  'https://*.figma.com/*',
  'https://*.hub.docker.com/*',
  'https://*.huggingface.co/*',
  'https://*.kaggle.com/*',
  'https://*.leetcode.com/*',
  'https://*.linear.app/*',
  'https://*.lovable.dev/*',
  'https://*.medium.com/*',
  'https://*.news.ycombinator.com/*',
  'https://*.npmjs.com/*',
  'https://*.openrouter.ai/*',
  'https://*.producthunt.com/*',
  'https://*.quora.com/*',
  'https://*.railway.com/*',
  'https://*.replit.com/*',
  'https://*.serverfault.com/*',
  'https://*.stackexchange.com/*',
  'https://*.supabase.com/*',
  'https://*.superuser.com/*',
  'https://*.vercel.com/*',
]

describe('BUILTIN_DICTIONARY_META', () => {
  it('id 唯一、hosts 规范化小写、patterns 覆盖两站', () => {
    const ids = BUILTIN_DICTIONARY_META.map((d) => d.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const meta of BUILTIN_DICTIONARY_META) {
      for (const host of meta.hosts) {
        expect(host).toBe(host.toLowerCase())
        expect(host).toMatch(/^[a-z0-9.-]+$/)
      }
    }
    const patterns = builtinHostPatterns()
    expect(patterns).toContain('https://*.devin.ai/*')
    expect(patterns).toContain('https://*.cursor.com/*')
  })

  it('安装期权限精确等于原 27 站；新增站点全部按需授权', () => {
    expect(builtinHostPatterns()).toEqual(INSTALL_PATTERNS)
    const installed = BUILTIN_DICTIONARY_META.filter((d) => d.optionalHost !== true)
    expect(installed).toHaveLength(27)
    const optional = BUILTIN_DICTIONARY_META.filter((d) => d.optionalHost === true)
    expect(optional.length).toBeGreaterThanOrEqual(60)
    for (const meta of optional) {
      for (const host of meta.hosts) expect(INSTALL_PATTERNS, meta.id).not.toContain(hostMatchPattern(host))
    }
  })

  it('词典语言锁定 14 大主力语言，且全部属于 30 种目标语言；其余 16 语种内置表自动返回空表', async () => {
    expect(TARGET_LANGUAGES).toHaveLength(30)
    expect(DICTIONARY_LANGUAGES).toEqual([
      'zh-CN',
      'zh-TW',
      'ja',
      'ko',
      'es',
      'fr',
      'de',
      'pt',
      'ru',
      'it',
      'ar',
      'vi',
      'th',
      'id',
    ])
    for (const lang of DICTIONARY_LANGUAGES) expect(TARGET_LANGUAGES).toContain(lang)
    expect(DICTIONARY_LANGUAGES).not.toContain('en')
    const spy = vi.fn(readLocalFixture)
    const loader = createBuiltinLoader(spy)
    for (const modelOnlyLang of ['nl', 'pl', 'tr', 'fa', 'he', 'hi'] as const) {
      expect(await mergeFixedEntries(['devin', 'tradingview'], [], modelOnlyLang, loader)).toEqual({})
    }
    expect(spy).not.toHaveBeenCalled()
  })
})

describe('matchesHost', () => {
  it('精确匹配与子域匹配，边界不误伤', () => {
    expect(matchesHost(['devin.ai'], 'devin.ai')).toBe(true)
    expect(matchesHost(['devin.ai'], 'app.devin.ai')).toBe(true)
    expect(matchesHost(['devin.ai'], 'notdevin.ai')).toBe(false)
    expect(matchesHost(['devin.ai'], 'devin.ai.evil.example')).toBe(false)
    expect(matchesHost(['cursor.com'], 'cursor.com.cn')).toBe(false)
    expect(matchesHost(['devin.ai'], 'DEVIN.AI')).toBe(true)
  })
})

describe('dictionariesForHostname / hostMatchPattern', () => {
  it('按主机名选出词典、生成权限 pattern', () => {
    expect(dictionariesForHostname(BUILTIN_DICTIONARY_META, 'app.devin.ai')).toEqual([DEVIN])
    expect(dictionariesForHostname(BUILTIN_DICTIONARY_META, 'github.com')).toEqual([])
    expect(dictionariesForHostname(BUILTIN_DICTIONARY_META, 'APP.DEVIN.AI')).toEqual([DEVIN])
    expect(dictionariesForHostname(BUILTIN_DICTIONARY_META, 'devin.ai.evil.example')).toEqual([])
    expect(dictionariesForHostname(BUILTIN_DICTIONARY_META, 'notdevin.ai')).toEqual([])
    expect(dictionariesForHostname(BUILTIN_DICTIONARY_META, '')).toEqual([])
    expect(hostMatchPattern('devin.ai')).toBe('https://*.devin.ai/*')
  })

  it('后缀匹配与逐项比对结果一致，顺序随输入数组', () => {
    const hosts = BUILTIN_DICTIONARY_META.flatMap((d) =>
      d.hosts.flatMap((h) => [h, `www.${h}`, `a.b.${h}`, `${h}.cn`, `x${h}`]),
    )
    for (const host of hosts) {
      expect(dictionariesForHostname(BUILTIN_DICTIONARY_META, host), host).toEqual(
        BUILTIN_DICTIONARY_META.filter((d) => matchesHost(d.hosts, host)),
      )
    }
    const nested = [
      { id: 'outer', hosts: ['example.com'] },
      { id: 'inner', hosts: ['app.example.com', 'example.com'] },
    ]
    expect(dictionariesForHostname(nested, 'x.app.example.com').map((d) => d.id)).toEqual(['outer', 'inner'])
    const custom = [{ id: 'custom', hosts: ['tools.example.org'] }]
    expect(dictionariesForHostname(custom, 'tools.example.org')).toEqual(custom)
  })

  it('单次查找与词典数量无关：百站规模平均 < 0.005 ms', () => {
    const many = Array.from({ length: 1000 }, (_, i) => ({ hosts: [`site${i}.example.com`] }))
    const probes = ['a.b.c.site500.example.com', 'www.youtube.com', 'scholar.google.com', 'unknown.example.net']
    for (let i = 0; i < 2000; i++) dictionariesForHostname(many, probes[i % 4]!)
    const rounds = 20000
    const started = performance.now()
    for (let i = 0; i < rounds; i++) {
      dictionariesForHostname(many, probes[i % 4]!)
      dictionariesForHostname(BUILTIN_DICTIONARY_META, probes[i % 4]!)
    }
    expect((performance.now() - started) / (rounds * 2)).toBeLessThan(0.005)
  })

  it('退役域名不在安装期权限；按需站点匹配新增域名；用户托管子域与敏感站点永不匹配', () => {
    const patterns = new Set(builtinHostPatterns())
    const retiredHosts = [
      'gitlab.com',
      'pypi.org',
      'dash.cloudflare.com',
      'notion.so',
      'notion.site',
      'atlassian.net',
      'slack.com',
      'chatgpt.com',
      'chat.openai.com',
      'perplexity.ai',
      'x.com',
      'twitter.com',
      'reddit.com',
      'linkedin.com',
      'threads.net',
      'threads.com',
      'discord.com',
      'gemini.google.com',
      'stackoverflow.com',
    ]
    for (const host of retiredHosts) {
      expect(patterns.has(hostMatchPattern(host)), host).toBe(false)
    }
    const optionalHosts: ReadonlyArray<readonly [string, string]> = [
      ['gitlab.com', 'gitlab'],
      ['pypi.org', 'pypi'],
      ['dash.cloudflare.com', 'cloudflare'],
      ['www.notion.so', 'notion'],
      ['app.slack.com', 'slack'],
      ['chatgpt.com', 'chatgpt'],
      ['platform.openai.com', 'chatgpt'],
      ['www.perplexity.ai', 'perplexity'],
      ['x.com', 'x'],
      ['www.reddit.com', 'reddit'],
      ['discord.com', 'discord'],
      ['www.youtube.com', 'youtube'],
      ['scholar.google.com', 'googlescholar'],
      ['finance.yahoo.com', 'yahoofinance'],
      ['meet.google.com', 'meet'],
      ['en.wikipedia.org', 'wikipedia'],
    ]
    for (const [host, expectedId] of optionalHosts) {
      expect(
        dictionariesForHostname(BUILTIN_DICTIONARY_META, host).map((d) => d.id),
        host,
      ).toEqual([expectedId])
      expect(patterns.has(hostMatchPattern(host)), host).toBe(false)
    }
    for (const host of [
      'notion.site',
      'demo.notion.site',
      'twitter.com',
      'threads.net',
      'gemini.google.com',
      'stackoverflow.com',
      'de.wikipedia.org',
      'mail.yahoo.com',
    ]) {
      expect(dictionariesForHostname(BUILTIN_DICTIONARY_META, host), host).toEqual([])
    }

    const activeHosts: ReadonlyArray<readonly [string, string]> = [
      ['aistudio.google.com', 'gemini'],
      ['colab.research.google.com', 'colab'],
      ['openrouter.ai', 'openrouter'],
      ['bolt.new', 'bolt'],
      ['lovable.dev', 'lovable'],
      ['app.netlify.com', 'netlify'],
      ['railway.com', 'railway'],
      ['dashboard.render.com', 'render'],
    ]
    for (const [host, expectedId] of activeHosts) {
      expect(
        dictionariesForHostname(BUILTIN_DICTIONARY_META, host).map((d) => d.id),
        host,
      ).toEqual([expectedId])
      expect(patterns.has(hostMatchPattern(host)), host).toBe(true)
    }

    const userAppHosts = [
      'netlify.app',
      'demo.netlify.app',
      'onrender.com',
      'app.onrender.com',
      'railway.app',
      'up.railway.app',
      'vercel.app',
      'my-app.vercel.app',
      'bolt.host',
      'lovable.app',
      'colab.research.google.com.example.org',
      'colab.googleusercontent.com',
      'abc-dot-colab.googleusercontent.com',
    ]
    for (const host of userAppHosts) {
      expect(dictionariesForHostname(BUILTIN_DICTIONARY_META, host), host).toEqual([])
      expect(patterns.has(hostMatchPattern(host)), host).toBe(false)
    }
    // 即使词典（含自定义词典）覆盖了它们，用户托管子域与邮箱、银行站点也不匹配
    const broad = [{ hosts: ['vercel.app', 'netlify.app', 'google.com', 'yahoo.com', 'chase.com', 'example.com'] }]
    for (const host of [
      'x.vercel.app',
      'x.netlify.app',
      'mail.google.com',
      'accounts.google.com',
      'mail.yahoo.com',
      'secure.chase.com',
      'bank.example.com',
      'my-bank.example.com',
      'webmail.example.com',
    ]) {
      expect(dictionariesForHostname(broad, host), host).toEqual([])
    }
    expect(dictionariesForHostname(broad, 'tools.example.com')).toEqual(broad)
  })
})

describe('mergeFixedEntries', () => {
  it('common 兜底，后项覆盖前项：自定义 > 内置 > 底表', async () => {
    const custom = [{ entries: { Settings: '自定义设置', Sessions: '自定义会话' } }]
    const merged = await mergeFixedEntries(['devin'], custom, 'zh-CN', readLocalFixture)
    expect(merged['Settings']).toBe('自定义设置')
    expect(merged['Sessions']).toBe('自定义会话')
    const builtin = await mergeFixedEntries(['devin'], [], 'zh-CN', readLocalFixture)
    expect(builtin['Settings']).toBe('设置')
    expect(builtin['Sessions']).toBe('会话')
    expect(builtin['Models']).toBeUndefined()
    expect((await mergeFixedEntries(['cursor'], [], 'zh-CN', readLocalFixture))['Models']).toBe('模型')
  })

  it('en 目标不加载内置表、超限按插入顺序截断到 MAX_FIXED_ENTRIES', async () => {
    const spy = vi.fn(readLocalFixture)
    expect(Object.keys(await mergeFixedEntries(['devin', 'cursor'], [], 'en', createBuiltinLoader(spy)))).toHaveLength(
      0,
    )
    expect(spy).not.toHaveBeenCalled()
    const big = {
      id: 'custom:b',
      label: 'b',
      hosts: [],
      entries: Object.fromEntries(Array.from({ length: 6000 }, (_, i) => [`K${i}`, `V${i}`])),
      enabled: true,
    }
    expect(Object.keys(await mergeFixedEntries(['devin'], [big], 'zh-CN', readLocalFixture))).toHaveLength(
      MAX_FIXED_ENTRIES,
    )
  })

  it('三本各 2000 条自定义词截断时保留最后一本，冲突键仍以自定义为准', async () => {
    const host = ['example.com']
    const words = (prefix: string, extra: Record<string, string> = {}) => {
      const entries: Record<string, string> = { ...extra }
      const need = 2000 - Object.keys(extra).length
      for (let index = 0; index < need; index += 1) entries[`${prefix}${index}`] = `值${prefix}${index}`
      return { hosts: host, entries }
    }
    const last = words('C', { Settings: '自定义设置' })
    expect(Object.keys(last.entries)).toHaveLength(2000)
    const merged = await mergeFixedEntries(['devin'], [words('A'), words('B'), last], 'zh-CN', readLocalFixture)
    expect(Object.keys(merged)).toHaveLength(MAX_FIXED_ENTRIES)
    for (const [key, value] of Object.entries(last.entries)) expect(merged[key]).toBe(value)
    expect(merged['Settings']).toBe('自定义设置')
  })

  it('无匹配词典不加载表；unknown id 被跳过，自定义词典仍加载 common', async () => {
    const spy = vi.fn(readLocalFixture)
    await mergeFixedEntries([], [], 'zh-CN', spy)
    expect(spy).not.toHaveBeenCalled()
    await mergeFixedEntries(['nonexistent'], [{ entries: { A: 'B' } }], 'zh-CN', spy)
    expect(spy).toHaveBeenCalledWith('common', 'zh-CN')
    expect(spy).not.toHaveBeenCalledWith('nonexistent', 'zh-CN')
  })

  it('退役 id（未恢复为内置词典）无自定义词典时 loader 完全不调用；自定义词典覆盖仍有效', async () => {
    const retiredIds = ['jira', 'linkedin', 'threads', 'twitter']
    const spy = vi.fn(readLocalFixture)
    expect(await mergeFixedEntries(retiredIds, [], 'zh-CN', spy)).toEqual({})
    expect(spy).not.toHaveBeenCalled()

    const withCustom = await mergeFixedEntries(
      retiredIds,
      [{ entries: { Settings: '自定义设置', CustomKey: '自定义值' } }],
      'zh-CN',
      spy,
    )
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy).toHaveBeenCalledWith('common', 'zh-CN')
    expect(withCustom['Settings']).toBe('自定义设置')
    expect(withCustom['CustomKey']).toBe('自定义值')
  })

  it('空原型合并不拷贝原型链属性、保留反序键序与特殊键名且不共享可变输出', async () => {
    const inherited = Object.assign(Object.create({ Leaked: '泄漏' }) as Record<string, string>, {
      First: 'A1',
      Shared: 'A',
      constructor: '构造A',
    })
    const latest = {
      Shared: 'B',
      Second: 'B2',
      toString: '转串B',
    }
    const load: DictionaryLoader = async (id): Promise<Record<string, string>> =>
      id === 'common' ? { CommonOnly: '底表', Shared: '底' } : { SiteOnly: '站点' }
    const first = await mergeFixedEntries(['cursor'], [{ entries: inherited }, { entries: latest }], 'zh-CN', load)
    const second = await mergeFixedEntries(['cursor'], [{ entries: inherited }, { entries: latest }], 'zh-CN', load)
    expect(Object.getPrototypeOf(first)).toBeNull()
    expect(first).not.toBe(second)
    expect(first).not.toBe(latest)
    expect(first['Leaked']).toBeUndefined()
    expect(first['valueOf']).toBeUndefined()
    expect(first['constructor']).toBe('构造A')
    expect(first['toString']).toBe('转串B')
    expect(Object.keys(first)).toEqual([
      'Shared',
      'Second',
      'toString',
      'First',
      'constructor',
      'SiteOnly',
      'CommonOnly',
    ])
  })
})

describe('built-in dictionary assets', () => {
  it('元数据与各语言资产目录集合一致；category 合法、id 唯一非空；逐站各语言键集合与 zh-CN 一致、键非空、值有界限', () => {
    const ids = BUILTIN_DICTIONARY_META.map((d) => d.id)
    expect(ids.length).toBeGreaterThan(0)
    expect(new Set(ids).size).toBe(ids.length)
    for (const meta of BUILTIN_DICTIONARY_META) {
      expect(meta.id.trim()).not.toBe('')
      expect(DICTIONARY_CATEGORIES).toContain(meta.category)
    }

    expect(readdirSync('public/dictionaries').sort()).toEqual([...LANGS].sort())
    const expectedAssetIds = [...ids, 'common'].sort()
    for (const lang of LANGS) {
      const actualIds = readdirSync(`public/dictionaries/${lang}`)
        .filter((file) => file.endsWith('.json'))
        .map((file) => file.slice(0, -5))
        .sort()
      expect(actualIds, lang).toEqual(expectedAssetIds)
    }

    for (const meta of [...BUILTIN_DICTIONARY_META, { id: 'common' }]) {
      const zhCN = JSON.parse(readFileSync(`public/dictionaries/zh-CN/${meta.id}.json`, 'utf8')) as Record<
        string,
        string
      >
      const expectedKeys = Object.keys(zhCN).sort()
      expect(expectedKeys.length).toBeGreaterThan(0)
      for (const lang of LANGS) {
        const table = JSON.parse(readFileSync(`public/dictionaries/${lang}/${meta.id}.json`, 'utf8')) as Record<
          string,
          string
        >
        expect(Object.keys(table).sort(), `${meta.id}/${lang}`).toEqual(expectedKeys)
        const invalid = Object.entries(table).filter(
          ([key, value]) =>
            ['__proto__', 'prototype', 'constructor'].includes(key) ||
            key.trim() === '' ||
            key.length > 200 ||
            typeof value !== 'string' ||
            value.trim() === '' ||
            value !== value.trim() ||
            value.length > 400,
        )
        expect(invalid, `${meta.id}/${lang}`).toEqual([])
      }
    }
  })

  it('旧 Devin/Cursor 词条保留；site 覆盖 common、自定义覆盖 site', async () => {
    const devin = await readLocalFixture('devin', 'zh-CN')
    const cursor = await readLocalFixture('cursor', 'zh-CN')
    expect(devin['Settings']).toBe('设置')
    expect(cursor['Models']).toBe('模型')
    const merged = await mergeFixedEntries(
      ['devin'],
      [{ entries: { Settings: '我的覆盖' } }],
      'zh-CN',
      readLocalFixture,
    )
    expect(merged['Settings']).toBe('我的覆盖')
  })

  it('Devin 审查词条只随审查页加载，其他页面仍可使用旧词条和自定义词条', async () => {
    const review = new URL('https://app.devin.ai/org/fixture-org/settings/review')
    const other = new URL('https://app.devin.ai/org/fixture-org/settings/appearance')
    const reviewEntries = await mergeFixedEntries(['devin'], [], 'zh-CN', readLocalFixture, review)
    const otherEntries = await mergeFixedEntries(['devin'], [], 'zh-CN', readLocalFixture, other)
    expect(reviewEntries['Analyze']).toBe('分析')
    expect(otherEntries['Analyze']).toBeUndefined()
    expect(otherEntries['Settings']).toBe('设置')
    const custom = await mergeFixedEntries(
      ['devin'],
      [{ entries: { Analyze: '自定义分析' } }],
      'zh-CN',
      readLocalFixture,
      other,
    )
    expect(custom['Analyze']).toBe('自定义分析')
  })

  it('Claude 限定官方域名；ChatGPT 改为按需站点并限定官方域名', () => {
    const chatgpt = BUILTIN_DICTIONARY_META.find((d) => d.id === 'chatgpt')
    const claude = BUILTIN_DICTIONARY_META.find((d) => d.id === 'claude')
    expect(chatgpt?.hosts).toEqual(['chatgpt.com', 'platform.openai.com'])
    expect(chatgpt?.optionalHost).toBe(true)
    expect(claude).toBeDefined()
    expect(claude!.hosts).toEqual(expect.arrayContaining(['claude.ai', 'console.anthropic.com']))
  })

  it('金融、音视频与协作站点行业多义术语在 14 语种静态词典中精确纠偏', async () => {
    expect((await readLocalFixture('tradingview', 'de'))['Candles']).toBe('Kerzen')
    expect((await readLocalFixture('tradingview', 'de'))['Bars']).toBe('Balken')
    expect((await readLocalFixture('tradingview', 'es'))['Candles']).toBe('Velas')
    expect((await readLocalFixture('tradingview', 'fr'))['Candles']).toBe('Bougies')
    expect((await readLocalFixture('tradingview', 'ja'))['Candles']).toBe('ローソク足')
    expect((await readLocalFixture('tradingview', 'ja'))['Heikin Ashi']).toBe('平均足')
    expect((await readLocalFixture('tradingview', 'vi'))['Options']).toBe('Quyền chọn')
    expect((await readLocalFixture('tradingview', 'ru'))['Options']).toBe('Опционы')
    expect((await readLocalFixture('yahoofinance', 'ar'))['Futures']).toBe('العقود الآجلة')
    expect((await readLocalFixture('fred', 'fr'))['Volume']).toBe('Volume')
    expect((await readLocalFixture('x', 'ja'))['Spaces']).toBe('スペース')
    expect((await readLocalFixture('x', 'ja'))['Volume']).toBe('音量')
    expect((await readLocalFixture('meet', 'vi'))['Host']).toBe('Người tổ chức')
    expect((await readLocalFixture('webflow', 'vi'))['Hosting']).toBe('Lưu trữ web')
  })
})

describe('createBuiltinLoader', () => {
  it('同 key 并发只 read 一次；不同语言隔离；未知 id 不读取；超过 8 项淘汰', async () => {
    const read = vi.fn(readLocalFixture)
    const loader = createBuiltinLoader(read)
    const [a, b] = await Promise.all([loader('devin', 'zh-CN'), loader('devin', 'zh-CN')])
    expect(a).toBe(b)
    expect(read).toHaveBeenCalledTimes(1)
    const ja = await loader('devin', 'ja')
    expect(ja).not.toBe(a)
    expect(read).toHaveBeenCalledTimes(2)
    // 不存在的 id 直接 EMPTY（IDS 之外的 id 不触发 read）
    expect(await loader('ghost', 'zh-CN')).toEqual({})
    expect(read).toHaveBeenCalledTimes(2)
    // 超过 8 项淘汰最旧
    for (const id of [
      'cursor',
      'claude',
      'linear',
      'figma',
      'vercel',
      'supabase',
      'npm',
      'dockerhub',
      'openrouter',
      'railway',
    ]) {
      await loader(id, 'zh-CN')
    }
    const reads = read.mock.calls.length
    await loader('devin', 'zh-CN')
    expect(read.mock.calls.length).toBe(reads + 1)
  })

  it('打包表读取首次失败立即重试，同一次调用可恢复；第三次不再读', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    try {
      fetchMock
        .mockRejectedValueOnce(new Error('temporary'))
        .mockResolvedValueOnce(new Response(JSON.stringify({ Settings: '设定' }), { status: 200 }))
      const recovered = createBuiltinLoader()
      await expect(recovered('devin', 'ja')).resolves.toEqual({ Settings: '设定' })
      expect(fetchMock).toHaveBeenCalledTimes(2)

      fetchMock.mockReset()
      fetchMock
        .mockRejectedValueOnce(new Error('1'))
        .mockRejectedValueOnce(new Error('2'))
        .mockResolvedValueOnce(new Response(JSON.stringify({ Nope: '不该读到' }), { status: 200 }))
      const exhausted = createBuiltinLoader()
      await expect(exhausted('cursor', 'ko')).resolves.toEqual({})
      expect(fetchMock).toHaveBeenCalledTimes(2)

      const parsed = JSON.parse('{"Direct":"冻结原对象"}') as Record<string, string>
      fetchMock.mockReset()
      fetchMock.mockResolvedValueOnce({ ok: true, json: async () => parsed } as Response)
      const direct = await createBuiltinLoader()('devin', 'de')
      expect(direct).toEqual(parsed)
      expect(Object.isFrozen(direct)).toBe(true)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('read reject 后返回空表，下一次相同 key 可重新读取', async () => {
    const read = vi.fn().mockRejectedValueOnce(new Error('synthetic')).mockResolvedValueOnce({ Settings: '設定' })
    const loader = createBuiltinLoader(read)
    expect(await loader('devin', 'ja')).toEqual({})
    expect(await loader('devin', 'ja')).toEqual({ Settings: '設定' })
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('超过 8 个未结算并发时首 key 仍复用同一 Promise 且不重复读取；跨语言并发隔离；拒绝不挤占成功 LRU 且可恢复', async () => {
    interface Deferred {
      resolve: (entries: Record<string, string>) => void
      reject: (error: Error) => void
    }
    const deferred = new Map<string, Deferred>()
    const impl: DictionaryLoader = (id, language) =>
      new Promise<Record<string, string>>((resolve, reject) => {
        deferred.set(`${language}:${id}`, { resolve, reject })
      })
    const read = vi.fn(impl)
    const loader = createBuiltinLoader(read)
    const ids = [
      'devin',
      'cursor',
      'claude',
      'linear',
      'figma',
      'vercel',
      'supabase',
      'npm',
      'dockerhub',
      'openrouter',
    ] as const

    const firstZh = loader(ids[0], 'zh-CN')
    const firstJa = loader(ids[0], 'ja')
    const firstDe = loader(ids[0], 'de')
    const restZh = ids.slice(1).map((id) => loader(id, 'zh-CN'))
    const cursorJa = loader('cursor', 'ja')

    await Promise.resolve()
    expect(deferred.size).toBe(13)
    expect(read).toHaveBeenCalledTimes(13)
    expect(loader(ids[0], 'zh-CN')).toBe(firstZh)
    expect(loader(ids[0], 'ja')).toBe(firstJa)
    expect(loader(ids[0], 'de')).toBe(firstDe)
    expect(firstJa).not.toBe(firstZh)
    expect(firstDe).not.toBe(firstZh)
    expect(read).toHaveBeenCalledTimes(13)

    for (const id of ids.slice(1, 9)) {
      deferred.get(`zh-CN:${id}`)!.resolve({ Id: id })
    }
    await Promise.all(restZh.slice(0, 8))
    expect(loader(ids[0], 'zh-CN')).toBe(firstZh)
    expect(read).toHaveBeenCalledTimes(13)

    const duplicateFailingZh = loader('openrouter', 'zh-CN')
    expect(duplicateFailingZh).toBe(restZh[8]!)
    deferred.get('zh-CN:openrouter')!.reject(new Error('boom-zh'))
    deferred.get('ja:cursor')!.reject(new Error('boom-ja'))
    await expect(restZh[8]!).resolves.toEqual({})
    await expect(duplicateFailingZh).resolves.toEqual({})
    await expect(cursorJa).resolves.toEqual({})

    const callsBeforeHit = read.mock.calls.length
    for (const id of ids.slice(2, 9)) {
      await expect(loader(id, 'zh-CN')).resolves.toEqual({ Id: id })
    }
    await expect(loader('cursor', 'zh-CN')).resolves.toEqual({ Id: 'cursor' })
    expect(read).toHaveBeenCalledTimes(callsBeforeHit)

    deferred.get('zh-CN:devin')!.resolve({ Lang: 'zh-CN' })
    deferred.get('ja:devin')!.resolve({ Lang: 'ja' })
    deferred.get('de:devin')!.resolve({ Lang: 'de' })
    await expect(firstZh).resolves.toEqual({ Lang: 'zh-CN' })
    await expect(firstJa).resolves.toEqual({ Lang: 'ja' })
    await expect(firstDe).resolves.toEqual({ Lang: 'de' })

    const callsAfterSettle = read.mock.calls.length
    await expect(loader('cursor', 'zh-CN')).resolves.toEqual({ Id: 'cursor' })
    await expect(loader('devin', 'zh-CN')).resolves.toEqual({ Lang: 'zh-CN' })
    await expect(loader('devin', 'ja')).resolves.toEqual({ Lang: 'ja' })
    await expect(loader('devin', 'de')).resolves.toEqual({ Lang: 'de' })
    expect(read).toHaveBeenCalledTimes(callsAfterSettle)

    const retryZh = loader('openrouter', 'zh-CN')
    const retryJa = loader('cursor', 'ja')
    await Promise.resolve()
    expect(read).toHaveBeenCalledTimes(callsAfterSettle + 2)
    deferred.get('zh-CN:openrouter')!.resolve({ Recovered: 'zh-CN' })
    deferred.get('ja:cursor')!.resolve({ Recovered: 'ja' })
    await expect(retryZh).resolves.toEqual({ Recovered: 'zh-CN' })
    await expect(retryJa).resolves.toEqual({ Recovered: 'ja' })
    expect(await loader('openrouter', 'zh-CN')).toBe(await retryZh)
    expect(await loader('cursor', 'ja')).toBe(await retryJa)
    expect(read).toHaveBeenCalledTimes(callsAfterSettle + 2)
  })
})

describe('fixedTranslationWith', () => {
  it('保留首尾空白、只替换 trim 后的键', async () => {
    const entries = await mergeFixedEntries(['devin'], [], 'zh-CN', readLocalFixture)
    expect(fixedTranslationWith(entries, 'Settings')).toBe('设置')
    expect(fixedTranslationWith(entries, '  Settings  ')).toBe('  设置  ')
    expect(fixedTranslationWith(entries, 'Settingsx')).toBeUndefined()
    expect(fixedTranslationWith(entries, '   ')).toBeUndefined()
  })
})
