import { describe, expect, it } from 'vitest'
import {
  LIMITS,
  normalizeDictionaryHost,
  parseDictionaryHostInput,
  parseDictionaryJson,
  parseEntryLines,
  sanitizeCustomDictionaries,
  serializeDictionary,
  serializeEntryLines,
  stripInvalidEntryLines,
} from '../../../src/translation/custom-dictionaries'

describe('sanitizeCustomDictionaries', () => {
  it('丢弃非法项、超限截断、非法 id 丢弃', () => {
    const result = sanitizeCustomDictionaries([
      {
        id: 'custom:abcd1234',
        label: 'Good',
        hosts: ['Example.COM', 'https://app.example.com/x'],
        entries: { A: '甲' },
        enabled: true,
      },
      { id: 'not-an-id', label: 'bad', hosts: ['x.com'], entries: { A: '甲' }, enabled: true },
      'garbage',
      { id: 'custom:dup1', label: 'x', hosts: ['bad host!'], entries: { '': '空' } },
      { id: 'custom:dup1', label: 'x', hosts: [], entries: {} },
    ])
    expect(result).toHaveLength(2)
    expect(result[0]).toMatchObject({
      id: 'custom:abcd1234',
      enabled: true,
      hosts: ['example.com', 'app.example.com'],
      entries: { A: '甲' },
    })
    expect(result[1]).toMatchObject({ id: 'custom:dup1', hosts: [], entries: {} })
    const over = sanitizeCustomDictionaries(
      Array.from({ length: 25 }, (_, i) => ({
        id: `custom:i${i.toString().padStart(4, '0')}`,
        label: 'x',
        hosts: [],
        entries: {},
      })),
    )
    expect(over).toHaveLength(LIMITS.dictionaries)
  })

  it('超长的键值对丢弃', () => {
    const result = sanitizeCustomDictionaries([
      { id: 'custom:a1b2c3', label: 'x', hosts: [], entries: { ['k'.repeat(300)]: 'v', ok: '好' }, enabled: false },
    ])
    expect(result[0]?.entries).toEqual({ ok: '好' })
  })
})

describe('parseEntryLines / serializeEntryLines', () => {
  it('支持 `原文 = 译文` 与 `原文<TAB>译文`，空行忽略、非法行进 invalid', () => {
    const { entries, invalid } = parseEntryLines('Settings = 设置\nCancel\t取消\n\n= bad\nNoValue =\nbroken line')
    expect(entries).toEqual({ Settings: '设置', Cancel: '取消' })
    expect(invalid).toHaveLength(3)
  })

  it('序列化往返一致（含尾部箭头、井号开头、JSON 数组字面量、内嵌操作符与扁平元字段名）', () => {
    const entries = {
      Settings: '设置',
      Cancel: '取消',
      'Next →': '下一步 →',
      'Learn more ->': '了解更多',
      'Continue =>': '继续',
      '# of results': '结果数',
      '#': '井号',
      '["a","b"]': '数组字面量',
      'a ＝ b': '甲等于乙',
      'Score = 1': '得分 = 1',
      '| pipe |': '管道',
    }
    const serialized = serializeEntryLines(entries)
    const parsedBack = parseEntryLines(serialized)
    expect(parsedBack.invalid).toEqual([])
    expect(parsedBack.entries).toEqual(entries)

    // 扁平词条对象中 label / host 若不构成包装结构，保留为普通词条（m1）
    expect(parseDictionaryJson('{"label":"标签","host":"主机","Settings":"设置"}')).toEqual({
      label: '',
      hosts: [],
      entries: { label: '标签', host: '主机', Settings: '设置' },
    })

    // 多行 Markdown 表格自动跳过表头行与分隔行，且 x == y 拒绝误拆（m2 / m3）
    const mdAndOps = parseEntryLines(
      [
        '| 原文 | 译文 |',
        '| --- | --- |',
        '| Hydrate | 水合 |',
        'Note： x = y',
        'pipeline= 阶段 A -> 阶段 B',
        'x == y',
      ].join('\n'),
    )
    expect(mdAndOps.entries).toEqual({
      Hydrate: '水合',
      'Note： x': 'y',
      pipeline: '阶段 A -> 阶段 B',
    })
    expect(mdAndOps.invalid).toEqual(['x == y'])
  })
})

describe('parseDictionaryJson / serializeDictionary', () => {
  it('接受完整形状与纯词条对象', () => {
    const full = parseDictionaryJson('{"label":"My","hosts":["example.com"],"entries":{"A":"甲"},"enabled":true}')
    expect(full).toMatchObject({ label: 'My', hosts: ['example.com'], entries: { A: '甲' }, enabled: true })
    const bare = parseDictionaryJson('{"A":"甲"}')
    expect(bare).toMatchObject({ label: '', hosts: [], entries: { A: '甲' } })
    expect(parseDictionaryJson('[]')).toBeUndefined()
    expect(parseDictionaryJson('{"a":1}')).toBeUndefined()
  })

  it('导出的 JSON 可重新解析', () => {
    const d = { id: 'custom:a1b2c3', label: 'My', hosts: ['example.com'], entries: { A: '甲' }, enabled: true }
    expect(parseDictionaryJson(serializeDictionary(d))).toMatchObject({
      label: 'My',
      entries: { A: '甲' },
      enabled: true,
    })
  })

  it('拒绝单标签主机与公共后缀，保留具体站点', () => {
    const draft = parseDictionaryJson(
      '{"hosts":["com","co.uk","github.io","localhost","com.vn","CO.UK.","https://com/",' +
        '"example.com","app.example.com","example.co.uk","user.github.io","a.co.uk"],"entries":{"a":"b"}}',
    )
    expect(draft?.hosts).toEqual(['example.com', 'app.example.com', 'example.co.uk', 'user.github.io', 'a.co.uk'])
    const stored = sanitizeCustomDictionaries([
      {
        id: 'custom:a1b2c3',
        label: 'x',
        hosts: ['com', 'co.uk', 'com.vn', 'example.com'],
        entries: { a: 'b' },
        enabled: true,
      },
    ])
    expect(stored[0]?.hosts).toEqual(['example.com'])
  })

  it('parseEntryLines 支持无空格等号、全角符号、箭头、TSV、Markdown 表格及无效行精准剔除', () => {
    const raw = [
      '# 金融词条',
      'A=B',
      'Ｃ＝Ｄ',
      'E -> F',
      'G => H',
      'Key：Value',
      'Arrow→译文',
      'ExcelCol1\tExcelCol2',
      '| TableSrc | TableDst |',
      '| :--- | ---: |',
      'a=b -> A = B',
      'broken line',
      '= empty',
      '| | emptyKey |',
    ].join('\n')
    const { entries, invalid, invalidLines } = parseEntryLines(raw)
    expect(entries).toEqual({
      A: 'B',
      Ｃ: 'Ｄ',
      E: 'F',
      G: 'H',
      Key: 'Value',
      Arrow: '译文',
      ExcelCol1: 'ExcelCol2',
      TableSrc: 'TableDst',
      'a=b': 'A = B',
    })
    expect(invalid).toEqual(['broken line', '= empty', '| | emptyKey |'])
    expect(invalidLines).toEqual([
      { line: 12, text: 'broken line' },
      { line: 13, text: '= empty' },
      { line: 14, text: '| | emptyKey |' },
    ])
    const stripped = stripInvalidEntryLines(raw)
    expect(parseEntryLines(stripped).invalid).toEqual([])
    expect(parseEntryLines(stripped).entries).toEqual(entries)
  })

  it('parseDictionaryHostInput 兼容完整网址与中英文分隔符并去重', () => {
    expect(normalizeDictionaryHost('//www.tradingview.com/chart/?symbol=BTC#top')).toBe('www.tradingview.com')
    const hosts = parseDictionaryHostInput(
      'https://www.tradingview.com/chart/?symbol=BTC，https://WWW.TradingView.com/x；app.example.com/docs、sub.example.org; "foo.bar.com"\nhttps://co.uk/',
    )
    expect(hosts).toEqual(['www.tradingview.com', 'app.example.com', 'sub.example.org', 'foo.bar.com'])
  })

  it('parseDictionaryJson 兼容 BOM、代码块围栏、注释（保留字符串内 https://）、尾逗号、智能弯引号、AI 数组别名与文件名回退', () => {
    const messy = [
      '\uFEFF```json',
      '// AI generated dictionary',
      '{',
      '  “url”: "https://www.tradingview.com/chart/?symbol=BTC", // keep https:// inside string',
      '  "domains": ["https://docs.tradingview.com/path",],',
      '  “entries”: [',
      '    { "source": "Watch", "target": "观察", },',
      '    { “en”: “Candles”, “zh”: “K线” },',
      '    { "key": "Say “Hi”", "value": "说“你好”" },',
      '    { "from": "Buy", "to": "买入" },',
      '    { "term": "Sell", "translation": "卖出" },',
      '    { "original": "Volume", "translated": "成交量", },',
      '  ],',
      '}',
      '```',
    ].join('\n')
    const parsedWithFile = parseDictionaryJson(messy, '  tradingview-pro.json ')
    expect(parsedWithFile).toEqual({
      label: 'tradingview-pro',
      hosts: ['www.tradingview.com', 'docs.tradingview.com'],
      entries: {
        Watch: '观察',
        Candles: 'K线',
        'Say “Hi”': '说“你好”',
        Buy: '买入',
        Sell: '卖出',
        Volume: '成交量',
      },
      enabled: undefined,
    })

    const parsedFallbackHost = parseDictionaryJson(messy, '.json')
    expect(parsedFallbackHost?.label).toBe('www.tradingview.com')

    const topArray = parseDictionaryJson(
      '\uFEFF[\n  { "source": "Deploy", "target": "部署", }, // trailing\n]',
      'ai-terms.json',
    )
    expect(topArray).toEqual({
      label: 'ai-terms',
      hosts: [],
      entries: { Deploy: '部署' },
    })
  })
})
