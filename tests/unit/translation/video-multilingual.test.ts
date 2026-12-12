import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DICTIONARY_LANGUAGES } from '../../../src/translation/dictionaries'
import { mergeFixedEntries, type DictionaryLoader } from '../../../src/translation/dictionaries/entries'
import { createDomEngine, type AutoBatchApply, type DomEngine } from '../../../src/translation/dom'
import { createTranslationPanel } from '../../../src/translation/panel'
import { TARGET_LANGUAGES } from '../../../src/translation/target-language'
import { installShadowRootCapture, requireCapturedShadowRoot } from '../shared/shadow-roots'

const mixedTranslation = 'الإصدار 2.1 من Web API جاهز.'

function expectTextDirection(element: HTMLElement, text: string): void {
  expect(element.textContent).toBe(text)
  expect(element.getAttribute('dir')).toBe('auto')
  expect(element.style.getPropertyValue('unicode-bidi')).toBe('plaintext')
}

describe('网页翻译的双向文字', () => {
  let engine: DomEngine | undefined
  let mode: 'replace' | 'bilingual'

  beforeEach(() => {
    mode = 'replace'
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'] })
    const rect = new DOMRect(0, 0, 80, 20)
    vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([rect] as unknown as DOMRectList)
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(rect)
  })

  afterEach(() => {
    engine?.dispose()
    engine = undefined
    document.body.replaceChildren()
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  async function translatePage(source: string, result: string): Promise<DomEngine> {
    const batch = vi.fn<(texts: string[], apply: AutoBatchApply) => void>()
    engine = createDomEngine({
      targetLanguage: () => 'ar',
      sourceLanguage: () => 'en',
      fixedEnabled: () => false,
      autoEnabled: () => true,
      displayMode: () => mode,
      debounceMs: 10,
      onAutoBatch: batch,
    })
    engine.start()
    await vi.advanceTimersByTimeAsync(200)
    expect(batch.mock.calls.map(([texts]) => texts)).toEqual([[source]])
    batch.mock.calls[0]![1]([result])
    await vi.advanceTimersByTimeAsync(100)
    return engine
  }

  it('原位译文使用自身的文字方向，恢复原文后移除添加的方向设置', async () => {
    const source = 'The Web API version is ready.'
    const paragraph = document.createElement('p')
    paragraph.textContent = source
    document.body.append(paragraph)
    const originalNode = paragraph.firstChild
    const page = await translatePage(source, mixedTranslation)
    expectTextDirection(paragraph, mixedTranslation)
    page.restore()
    expect(paragraph.firstChild).toBe(originalNode)
    expect(paragraph.textContent).toBe(source)
    expect(paragraph.hasAttribute('dir')).toBe(false)
    expect(paragraph.style.getPropertyValue('unicode-bidi')).toBe('')
  })

  it('恢复时保留网页后来设定的方向与样式', async () => {
    const source = 'The Web API version is ready.'
    const paragraph = document.createElement('p')
    paragraph.textContent = source
    document.body.append(paragraph)
    const page = await translatePage(source, mixedTranslation)
    paragraph.dir = 'rtl'
    paragraph.style.setProperty('unicode-bidi', 'isolate', 'important')
    paragraph.style.color = 'red'
    page.restore()
    expect(paragraph.textContent).toBe(source)
    expect(paragraph.dir).toBe('rtl')
    expect(paragraph.style.getPropertyValue('unicode-bidi')).toBe('isolate')
    expect(paragraph.style.getPropertyPriority('unicode-bidi')).toBe('important')
    expect(paragraph.style.color).toBe('red')
  })

  it('框架占用伪元素时在同一文本节点中分隔原文与译文的方向', async () => {
    mode = 'bilingual'
    const source = 'The Web API version is ready.'
    document.body.innerHTML = '<div data-v-app><p data-wt-caption-style="page"></p></div>'
    const paragraph = document.querySelector('p')!
    paragraph.textContent = source
    const node = paragraph.firstChild
    const page = await translatePage(source, mixedTranslation)
    expect(paragraph.childNodes).toHaveLength(1)
    expect(paragraph.firstChild).toBe(node)
    expectTextDirection(paragraph, source + '\u2029' + mixedTranslation)
    page.restore()
    expect(paragraph.textContent).toBe(source)
    expect(paragraph.hasAttribute('dir')).toBe(false)
    expect(paragraph.getAttribute('data-wt-caption-style')).toBe('page')
  })

  it('译文中的 bdo 不沿用原文强制排序，还原时恢复作者指定的方向', async () => {
    document.body.innerHTML = '<p>Read <bdo dir="ltr">the guide</bdo> today.</p>'
    const override = document.querySelector('bdo')!
    const page = await translatePage('Read <1>the guide</1> today.', 'اقرأ <1>دليل API</1> اليوم.')
    expectTextDirection(override, 'دليل API')
    page.restore()
    expect(override.dir).toBe('ltr')
    expect(override.style.unicodeBidi).toBe('')
    expect(override.textContent).toBe('the guide')
  })

  it('含链接的整句在双语和替换间切换时保留原文方向、样式优先级和链接', async () => {
    document.body.innerHTML =
      '<p dir="ltr" style="unicode-bidi: isolate !important">Read <a href="/guide">the guide</a> today.</p>'
    const paragraph = document.querySelector('p')!
    const link = paragraph.querySelector('a')!
    const original = paragraph.textContent
    const page = await translatePage('Read <1>the guide</1> today.', 'اقرأ <1>دليل API</1> اليوم.')
    expect(paragraph.getAttribute('dir')).toBe('auto')
    expect(paragraph.style.getPropertyValue('unicode-bidi')).toBe('plaintext')
    expect(link.textContent).toBe('دليل API')

    mode = 'bilingual'
    page.setDisplayMode(mode)
    await vi.advanceTimersByTimeAsync(50)
    const line = paragraph.querySelector<HTMLElement>('[data-wt-bilingual="1"]')!
    expectTextDirection(line, 'اقرأ دليل API اليوم.')
    expect(paragraph.getAttribute('dir')).toBe('ltr')
    expect(paragraph.style.getPropertyValue('unicode-bidi')).toBe('isolate')
    expect(paragraph.style.getPropertyPriority('unicode-bidi')).toBe('important')
    expect(link.textContent).toBe('the guide')

    mode = 'replace'
    page.setDisplayMode(mode)
    await vi.advanceTimersByTimeAsync(50)
    expect(line.isConnected).toBe(false)
    expect(paragraph.getAttribute('dir')).toBe('auto')
    expect(link.textContent).toBe('دليل API')
    page.restore()
    expect(paragraph.querySelector('a')).toBe(link)
    expect(paragraph.textContent).toBe(original)
    expect(paragraph.getAttribute('dir')).toBe('ltr')
    expect(paragraph.style.getPropertyValue('unicode-bidi')).toBe('isolate')
    expect(paragraph.style.getPropertyPriority('unicode-bidi')).toBe('important')
  })
})

it('划词结果、折叠原文和解释分别隔离混排文字', () => {
  const restoreCapture = installShadowRootCapture()
  const panel = createTranslationPanel()
  try {
    const source = 'Version 2.1 is ready.'
    const note = 'يتضمن الإصدار Web API.'
    panel.showSelectionResult(source, [mixedTranslation])
    const shadow = requireCapturedShadowRoot(document.querySelector('[data-wt-root]'))
    expectTextDirection(shadow.querySelector<HTMLElement>('.panel-target')!, mixedTranslation)
    expectTextDirection(shadow.querySelector<HTMLElement>('details.panel-source > div')!, source)
    panel.showAssist(source, { decision: 'show', intent: 'explain', translation: mixedTranslation, explanation: note })
    expectTextDirection(shadow.querySelector<HTMLElement>('.panel-note')!, note)
    expectTextDirection(shadow.querySelector<HTMLElement>('.panel-target')!, mixedTranslation)
  } finally {
    panel.dispose()
    restoreCapture()
  }
})

describe('固定词典的目标语言', () => {
  const custom = [{ entries: { Settings: '中文覆盖', CustomOnly: '自定义词条' } }]
  const readBundled: DictionaryLoader = async (id, language) =>
    JSON.parse(readFileSync(`public/dictionaries/${language}/${id}.json`, 'utf8')) as Record<string, string>

  it.each(['zh-CN', 'zh-TW'] as const)('%s 使用自定义中文覆盖', async (language) => {
    const load = vi.fn(readBundled)
    const merged = await mergeFixedEntries(['devin'], custom, language, load)
    expect(merged).toMatchObject(custom[0]!.entries)
    expect(load).toHaveBeenCalledWith('devin', language)
  })

  it.each(DICTIONARY_LANGUAGES.filter((l) => l !== 'zh-CN' && l !== 'zh-TW'))(
    '%s 只加载相应的内置译表，不混入无语种标记的中文自定义词条',
    async (language) => {
      const load = vi.fn(readBundled)
      const merged = await mergeFixedEntries(['devin'], custom, language, load)
      expect(typeof merged['Settings']).toBe('string')
      expect(merged['Settings']?.length).toBeGreaterThan(0)
      expect(merged['CustomOnly']).toBeUndefined()
      expect(load.mock.calls).toEqual([
        ['common', language],
        ['devin', language],
      ])
      load.mockClear()
      expect(await mergeFixedEntries([], custom, language, load)).toEqual({})
      expect(load).not.toHaveBeenCalled()
    },
  )

  it.each(TARGET_LANGUAGES.filter((language) => !(DICTIONARY_LANGUAGES as readonly string[]).includes(language)))(
    '%s（其余 16 语）返回空静态表走模型翻译',
    async (language) => {
      const load = vi.fn(readBundled)
      expect(await mergeFixedEntries(['devin'], custom, language, load)).toEqual({})
      expect(load).not.toHaveBeenCalled()
    },
  )
})
