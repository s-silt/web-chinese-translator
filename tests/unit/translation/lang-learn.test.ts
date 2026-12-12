import 'fake-indexeddb/auto'
import fc from 'fast-check'
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { attachBilingualBlock, removeBilingualNode } from '../../../src/translation/bilingual'
import {
  LANGUAGE_CATALOG,
  LANGUAGE_CODES,
  searchLanguages,
  type LanguageCode,
} from '../../../src/translation/language-catalog'
import { detectLanguage, isConfidentlyLanguage, KIN_MARGIN } from '../../../src/translation/language-detect'
import { LANGUAGE_DETECT_MODEL } from '../../../src/translation/language-detect-model'
import {
  chipLanguages,
  clearAllSites,
  complementaryInputLanguage,
  forgetSite,
  languagePreferencesItem,
  nativeLanguageOf,
  pushRecent,
  recordLanguageUse,
  resolveReadingLanguage,
  sanitizeLanguagePreferences,
} from '../../../src/translation/language-preferences'
import {
  bindMaskWindow,
  MASK_CSS,
  MASK_HOST_ATTR,
  MASK_REVEAL_ATTR,
  MASK_TARGET_ATTR,
  setLearningMask,
  toggleMaskReveal,
} from '../../../src/translation/learning-mask'
import { startMediaLoop } from '../../../src/translation/learning-media-loop'
import { DEFAULT_LEARNING_SETTINGS, sanitizeLearningSettings } from '../../../src/translation/learning-settings'
import { parseCoachTip, parseGlossResult } from '../../../src/translation/learning-prompts'
import { collectHits, HIGHLIGHT_NAME, createVaultHighlighter } from '../../../src/translation/learning-vault-highlight'
import { createGlossRuntime, GLOSS_HIGHLIGHT, glossRange, paragraphText } from '../../../src/translation/learning-gloss'
import { handleLearningMessage } from '../../../src/translation/learning-background'
import { createLiveSurface } from '../../../src/translation/live-surface'
import { extractCaptionVocab } from '../../../src/translation/media-vocab'
import { createPlayerSurface } from '../../../src/translation/player-surface'
import { isCandidateDraft, joinsWithoutSpaces, looksLikeTargetLanguage } from '../../../src/translation/target-language'
import {
  exportAnkiTsv,
  exportMarkdown,
  listVocab,
  sanitizeVocabInput,
  saveVocab,
  tsvCell,
  VAULT_LIMIT,
  type VocabEntry,
  type VocabHint,
} from '../../../src/translation/vocab-vault'
import { gzipSync } from 'node:zlib'

describe('30 语目录与检索', () => {
  it('收录三个梯队共 30 种语言，元数据齐全', () => {
    expect(LANGUAGE_CODES).toHaveLength(30)
    for (const code of LANGUAGE_CODES) {
      const info = LANGUAGE_CATALOG[code]
      for (const name of Object.values(info.names)) expect(name.trim()).not.toBe('')
      expect(info.autonym.trim()).not.toBe('')
    }
    expect(LANGUAGE_CODES.filter((c) => LANGUAGE_CATALOG[c].rtl)).toEqual(['ar', 'he', 'fa'])
    expect(LANGUAGE_CODES.filter((c) => joinsWithoutSpaces(c))).toEqual(['zh-CN', 'zh-TW', 'ja', 'th'])
  })

  it.each([
    ['ry', 'ja'],
    ['ri', 'ja'],
    ['ja', 'ja'],
    ['日', 'ja'],
    ['xby', 'es'],
    ['es', 'es'],
    ['spa', 'es'],
    ['Español', 'es'],
    ['espanol', 'es'],
    ['ar', 'ar'],
    ['עברית', 'he'],
    ['fil', 'tl'],
    ['ftzw', 'zh-TW'],
  ] as const)('%s 首位命中 %s', (query, code) => {
    expect(searchLanguages(query)[0]).toBe(code)
  })

  it('属性：每种语言都能用代码、自称、五种界面名称、英文名前缀检索到', () => {
    fc.assert(
      fc.property(fc.constantFrom(...LANGUAGE_CODES), fc.integer({ min: 1, max: 4 }), (code, n) => {
        const info = LANGUAGE_CATALOG[code]
        const keys = [code, info.autonym, ...Object.values(info.names), info.names.en.slice(0, n + 1)]
        for (const key of keys) expect(searchLanguages(key)).toContain(code)
      }),
    )
  })

  it('空检索返回全部，无匹配返回空', () => {
    expect(searchLanguages('')).toHaveLength(30)
    expect(searchLanguages('zzqx')).toEqual([])
  })
})

interface Fixture {
  samples: Record<string, string[]>
}
const fixture = JSON.parse(readFileSync('tests/fixtures/lang-learn/holdout-sample.json', 'utf8')) as Fixture

describe('30 语短句判别器', () => {
  it('模型压缩后不超过 3 KB', () => {
    expect(gzipSync(Buffer.from(LANGUAGE_DETECT_MODEL, 'utf8'), { level: 9 }).length).toBeLessThanOrEqual(3072)
  })

  it('Holdout 抽样：任意互译的判定准确率 ≥ 97%，首选准确率 ≥ 90%', () => {
    let top = 0
    let total = 0
    let pairOk = 0
    let pairs = 0
    for (const [gold, texts] of Object.entries(fixture.samples)) {
      for (const text of texts) {
        const got = detectLanguage(text).language
        total += 1
        if (got === gold) top += 1
        for (const target of LANGUAGE_CODES) {
          pairs += 1
          if ((got === target) === (gold === target)) pairOk += 1
        }
      }
    }
    expect(Object.keys(fixture.samples)).toHaveLength(30)
    expect(pairOk / pairs).toBeGreaterThanOrEqual(0.97)
    expect(top / total).toBeGreaterThanOrEqual(0.9)
  })

  it('同属拉丁字母的语言互译不再误判为已是目标语言', () => {
    expect(looksLikeTargetLanguage('¿Dónde está la estación de tren más cercana?', 'en')).toBe(false)
    expect(looksLikeTargetLanguage('¿Dónde está la estación de tren más cercana?', 'es')).toBe(true)
    expect(isCandidateDraft('Je ne sais pas ce que tu veux dire par là', 'auto', 'en')).toBe(true)
    expect(isCandidateDraft('Je ne sais pas ce que tu veux dire par là', 'auto', 'fr')).toBe(false)
    expect(isCandidateDraft('Ich habe heute leider keine Zeit für das Meeting', 'auto', 'de')).toBe(false)
    expect(isCandidateDraft('I do not have time for the meeting today', 'auto', 'de')).toBe(true)
  })

  it('母语混写草稿交给模型', () => {
    expect(isCandidateDraft('How to 规避这个内存泄漏 before release?', 'auto', 'en')).toBe(true)
    expect(isCandidateDraft('Привет, как дела у тебя сегодня?', 'auto', 'uk')).toBe(true)
    expect(isCandidateDraft('سلام، امروز حالت چطور است؟', 'auto', 'fa')).toBe(false)
  })
})

describe('近亲竞争边际保护', () => {
  it.each([
    ['id', 'ms'],
    ['es', 'it'],
    ['ru', 'uk'],
    ['ar', 'fa'],
  ] as const)('%s 与 %s 分差不足时不认定为目标语言，交给模型', (lang, kin) => {
    const close = { language: lang, margin: 12, kinGap: KIN_MARGIN - 1 }
    expect(isConfidentlyLanguage(close, lang)).toBe(false)
    expect(isConfidentlyLanguage(close, kin)).toBe(false)
    expect(isConfidentlyLanguage({ ...close, kinGap: undefined }, lang)).toBe(false)
    expect(isConfidentlyLanguage({ ...close, kinGap: KIN_MARGIN }, lang)).toBe(true)
    // 非近亲组只看领先
    expect(isConfidentlyLanguage({ language: 'de', margin: 1 }, 'de')).toBe(true)
    // 真实判别结果同样受保护：判为近亲一方但分差不够时，两侧都不跳过
    for (const text of fixture.samples[lang]!) {
      const detected = detectLanguage(text)
      if (detected.language === lang && (detected.kinGap ?? 0) < KIN_MARGIN) {
        expect(looksLikeTargetLanguage(text, lang)).toBe(false)
        expect(looksLikeTargetLanguage(text, kin)).toBe(false)
      }
    }
  })

  it('阿拉伯语与波斯语短句特征不足时保守交给模型，特征充足时才确认目标语', () => {
    for (const ambiguous of ['سلام دوست', 'مرحبا', 'کتاب']) {
      const detected = detectLanguage(ambiguous)
      expect((detected.kinGap ?? 0) < KIN_MARGIN).toBe(true)
      expect(isConfidentlyLanguage(detected, 'ar')).toBe(false)
      expect(isConfidentlyLanguage(detected, 'fa')).toBe(false)
      expect(looksLikeTargetLanguage(ambiguous, 'ar')).toBe(false)
      expect(looksLikeTargetLanguage(ambiguous, 'fa')).toBe(false)
    }
    expect(looksLikeTargetLanguage('سلام، امروز حالت چطور است؟', 'fa')).toBe(true)
    expect(looksLikeTargetLanguage('سلام، امروز حالت چطور است؟', 'ar')).toBe(false)
    expect(looksLikeTargetLanguage('لن أكتب أبدا رسالة أخرى إلى صديقي في هذا المكان.', 'ar')).toBe(true)
    expect(looksLikeTargetLanguage('لن أكتب أبدا رسالة أخرى إلى صديقي في هذا المكان.', 'fa')).toBe(false)
  })
})

describe('RTL 与毛玻璃遮罩', () => {
  it('属性：任意译文行都带 dir="auto"，样式用 unicode-bidi: plaintext', () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 1, maxLength: 40 }),
        fc.constantFrom('مرحبا بالعالم', 'שלום עולם', 'سلام دنیا', ''),
        (text, rtl) => {
          const block = document.body.appendChild(document.createElement('p'))
          block.textContent = 'Hello'
          const line = attachBilingualBlock(block, `${rtl}${text}`)!
          expect(line.dir).toBe('auto')
          expect(document.head.querySelector('[data-wt-bilingual-style]')?.textContent).toContain(
            'unicode-bidi: plaintext',
          )
          removeBilingualNode(line)
          block.remove()
        },
      ),
    )
  })

  it('开启后注入一张遮罩样式表，点击固定显影；关闭后移除', () => {
    setLearningMask(true)
    const block = document.body.appendChild(document.createElement('p'))
    const line = attachBilingualBlock(block, '译文')!
    expect([...document.querySelectorAll('style[data-wt-learning-mask]')]).toHaveLength(1)
    expect(MASK_CSS).toContain('filter: blur(5px)')
    expect(MASK_CSS).toContain('transition: filter 120ms ease')
    line.click()
    expect(line.getAttribute('data-wt-mask-reveal')).toBe('1')
    expect(line.hasAttribute('data-wt-bilingual-collapsed')).toBe(false)
    expect(toggleMaskReveal(line)).toBe(true)
    expect(line.hasAttribute('data-wt-mask-reveal')).toBe(false)
    setLearningMask(false)
    expect(document.querySelector('style[data-wt-learning-mask]')).toBeNull()
    line.click()
    expect(line.getAttribute('data-wt-bilingual-collapsed')).toBe('1')
    removeBilingualNode(line)
    block.remove()
  })
})

class FakeHighlight extends Set<AbstractRange> {
  constructor(...ranges: AbstractRange[]) {
    super(ranges)
  }
}
class FakeStaticRange {
  readonly startContainer: Node
  readonly startOffset: number
  readonly endContainer: Node
  readonly endOffset: number
  readonly collapsed = false
  constructor(init: StaticRangeInit) {
    this.startContainer = init.startContainer
    this.startOffset = init.startOffset
    this.endContainer = init.endContainer
    this.endOffset = init.endOffset
  }
}

function installHighlightApi(): Map<string, FakeHighlight> {
  const registry = new Map<string, FakeHighlight>()
  for (const g of [globalThis, window] as unknown as Record<string, unknown>[]) {
    g.Highlight = FakeHighlight
    g.StaticRange = FakeStaticRange
  }
  // happy-dom 的 CSS 是每次读取都新建的 getter：换成固定对象
  const css = { highlights: registry, supports: () => true, escape: (v: string) => v }
  for (const target of new Set<object>([globalThis, window]))
    Object.defineProperty(target, 'CSS', { configurable: true, value: css })
  return registry
}

const hint = (term: string): VocabHint => ({ term, gloss: 'g', title: 't', seenAt: 0 })

describe('CSS.highlights 生词偶遇', () => {
  it('属性：高亮不改动宿主 DOM（零节点、零属性、零文本变更）', () => {
    const registry = installHighlightApi()
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom('ephemeral', 'serendipity', 'React', 'state', 'hook', 'render'), {
          minLength: 1,
          maxLength: 4,
        }),
        fc.array(
          fc.constantFrom(
            '<p>The ephemeral state</p>',
            '<div><b>React</b> hook <code>render</code></div>',
            '<ul><li>serendipity!</li></ul>',
            '<span>plain</span>',
          ),
          { minLength: 1, maxLength: 5 },
        ),
        (terms, chunks) => {
          document.body.innerHTML = chunks.join('')
          const before = document.documentElement.outerHTML
          const records: MutationRecord[] = []
          const observer = new MutationObserver((list) => records.push(...list))
          observer.observe(document.documentElement, {
            subtree: true,
            childList: true,
            attributes: true,
            characterData: true,
          })
          const highlighter = createVaultHighlighter(document)!
          highlighter.update(terms.map(hint))
          records.push(...observer.takeRecords())
          observer.disconnect()
          expect(records).toEqual([])
          expect(document.documentElement.outerHTML).toBe(before)
          expect(document.querySelector('mark')).toBeNull()
          const ranges = [...(registry.get(HIGHLIGHT_NAME) ?? [])]
          for (const range of ranges) {
            const text = range.startContainer.nodeValue!.slice(range.startOffset, range.endOffset)
            expect(terms.map((t) => t.toLowerCase())).toContain(text.toLowerCase())
            expect(range.startContainer.parentElement?.closest('code')).toBeNull()
          }
          highlighter.dispose()
          expect(registry.has(HIGHLIGHT_NAME)).toBe(false)
        },
      ),
      { numRuns: 60 },
    )
  })

  it('按词边界匹配拉丁词，中日泰等无空格文字直接子串匹配，并跳过代码、可编辑区与隐藏节点', () => {
    installHighlightApi()
    document.body.innerHTML = [
      '<p>stateful state</p>',
      '<p>毎日勉強します</p>',
      '<p>ฉันเรียนภาษาไทย</p>',
      '<code>state</code>',
      '<div contenteditable="true">state</div>',
      '<p style="display:none">state 勉強</p>',
      '<p hidden>state</p>',
    ].join('')
    const hits = collectHits(document.body, [hint('state'), hint('勉強'), hint('ภาษา')])
    expect(hits.map((h) => h.hint.term)).toEqual(['state', '勉強', 'ภาษา'])
    expect(hits[0]!.range.startOffset).toBe(9)
  })

  it('大页面扫描走 scheduler 后台切片让步，隐藏标签页冬眠并在重新可见时恢复', async () => {
    const registry = installHighlightApi()
    const priorities: string[] = []
    let yieldCalls = 0
    const g = globalThis as Record<string, unknown>
    const previousScheduler = g.scheduler
    const hiddenDesc = Object.getOwnPropertyDescriptor(document, 'hidden')
    let isHidden = true
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => isHidden })
    g.scheduler = {
      postTask<T>(cb: () => T, opts: { priority: string }) {
        priorities.push(opts.priority)
        return Promise.resolve().then(cb)
      },
      yield() {
        yieldCalls += 1
        return Promise.resolve()
      },
    }
    try {
      document.body.innerHTML = Array.from(
        { length: 320 },
        (_, i) => `<p>${i === 310 ? 'ephemeral signal' : 'plain filler words'}</p>`,
      ).join('')
      const highlighter = createVaultHighlighter(document)!
      highlighter.update([hint('ephemeral')])
      // 隐藏状态下不派发后台扫描任务，也不提前写入高亮
      await new Promise((r) => setTimeout(r, 10))
      expect(priorities).toEqual([])
      expect(registry.has(HIGHLIGHT_NAME)).toBe(false)

      // 标签页恢复可见后触发后台切片扫描并跨切片 yield
      isHidden = false
      document.dispatchEvent(new Event('visibilitychange'))
      await vi.waitFor(() => expect(registry.get(HIGHLIGHT_NAME)?.size).toBe(1))
      expect(priorities).toEqual(['background'])
      expect(yieldCalls).toBeGreaterThanOrEqual(1)
      highlighter.dispose()
    } finally {
      if (previousScheduler === undefined) delete g.scheduler
      else g.scheduler = previousScheduler
      if (hiddenDesc) Object.defineProperty(document, 'hidden', hiddenDesc)
      else Reflect.deleteProperty(document, 'hidden')
    }
  })
})

describe('音视频同传联动外语学习与原生语言胶囊条', () => {
  function captureClosedShadows() {
    const roots = new Map<Element, ShadowRoot>()
    const orig = Element.prototype.attachShadow
    const spy = vi.spyOn(Element.prototype, 'attachShadow').mockImplementation(function (
      this: Element,
      init: ShadowRootInit,
    ) {
      const root = orig.call(this, init)
      roots.set(this, root)
      return root
    })
    return { roots, restore: () => spy.mockRestore() }
  }

  function trustedClick(el: Element): void {
    const ev = new MouseEvent('click', { bubbles: true, cancelable: true })
    Object.defineProperty(ev, 'isTrusted', { configurable: true, value: true })
    el.dispatchEvent(ev)
  }

  it('点播字幕支持毛玻璃盲听、Alt 跨窗口显影、A-B 循环慢放、生词一键入库与原生语言胶囊切换', async () => {
    const shadows = captureClosedShadows()
    const video = document.createElement('video')
    Object.defineProperty(video, 'getBoundingClientRect', {
      value: () => ({
        left: 0,
        top: 0,
        right: 640,
        bottom: 360,
        width: 640,
        height: 360,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }),
    })
    let mediaTime = 1
    Object.defineProperty(video, 'currentTime', {
      configurable: true,
      get: () => mediaTime,
      set: (v: number) => {
        mediaTime = v
      },
    })
    video.play = vi.fn(async () => undefined)
    document.body.append(video)

    let currentLang: LanguageCode = 'zh-CN'
    const langListeners = new Set<() => void>()
    const picked: LanguageCode[] = []

    const surface = createPlayerSurface(
      video,
      {
        start: '开启字幕',
        stop: '关闭字幕',
        bilingual: '双语',
        translatedOnly: '仅译文',
        loop: '循环慢放',
        saveWord: '收藏生词',
        savedWord: '已收藏',
      },
      () => undefined,
      {
        targetLanguage: () => currentLang,
        languageHooks: {
          current: () => currentLang,
          chips: (cur) => chipLanguages({ pinned: ['ja'], recent: ['es'], sites: {} }, cur, ['zh-CN', 'en']),
          pick: (code) => {
            picked.push(code)
            currentLang = code
            for (const fn of langListeners) fn()
          },
          subscribe: (fn) => {
            langListeners.add(fn)
            return () => {
              langListeners.delete(fn)
            }
          },
        },
        saveVocab: async (item) => {
          const valid = sanitizeVocabInput({ ...item, title: 'Lecture 1', url: 'https://www.youtube.com/watch?v=1' })
          if (!valid) return false
          await saveVocab(valid)
          return true
        },
      },
    )

    try {
      surface.setEnabled(true)
      surface.render({
        startMs: 1000,
        endMs: 4000,
        text: 'The committee reached a tentative consensus after a long debate.\n委员会在漫长辩论后达成了初步共识。',
        translation: '委员会在漫长辩论后达成了初步共识。',
      })
      const host = document.querySelector('[data-wt-root]')!
      const root = shadows.roots.get(host)!

      // 1. 原生语言胶囊条（零 Vue）：展开 HUD 后可点击切换语言并刷新 aria-pressed
      trustedClick(root.querySelector('.media-hud-disclosure')!)
      const jaChip = root.querySelector<HTMLButtonElement>('.media-hud-lang[data-lang="ja"]')!
      expect(jaChip.textContent).toBe('日本語')
      trustedClick(jaChip)
      expect(picked).toEqual(['ja'])
      expect(root.querySelector('.media-hud-lang[data-lang="ja"]')?.getAttribute('aria-pressed')).toBe('true')

      // 2. 毛玻璃盲听：仅译文 bdi 打标，Alt 显影（含置顶小窗窗口绑定），点击译文切换固定显影
      const bdis = [...root.querySelectorAll('.caption bdi')]
      expect(bdis).toHaveLength(2)
      expect(bdis[0]!.hasAttribute(MASK_TARGET_ATTR)).toBe(false)
      expect(bdis[1]!.getAttribute(MASK_TARGET_ATTR)).toBe('1')
      setLearningMask(true)
      expect(host.getAttribute(MASK_HOST_ATTR)).toBe('1')
      const fakePipWin = new EventTarget() as unknown as Window
      const unbindPip = bindMaskWindow(fakePipWin)
      fakePipWin.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt', altKey: true }))
      expect(host.hasAttribute(MASK_HOST_ATTR)).toBe(false)
      fakePipWin.dispatchEvent(new KeyboardEvent('keyup', { key: 'Alt', altKey: false }))
      expect(host.getAttribute(MASK_HOST_ATTR)).toBe('1')
      unbindPip()
      trustedClick(bdis[1]!)
      expect(bdis[1]!.getAttribute(MASK_REVEAL_ATTR)).toBe('1')

      // 3. 单句 A-B 循环慢放：切到 0.8x，越过终点回跳起点，再点恢复原速
      video.playbackRate = 1.25
      await surface.action('ab-loop')
      expect(video.playbackRate).toBe(0.8)
      expect(mediaTime).toBe(1)
      mediaTime = 4.2
      video.dispatchEvent(new Event('timeupdate'))
      expect(mediaTime).toBe(1)
      await surface.action('ab-loop')
      expect(video.playbackRate).toBe(1.25)

      // 4. 字幕生词一键收藏进 vocab-vault（长句自动提取合规核心词）
      const saveResult = await surface.action('vocab-save')
      expect(saveResult.ok).toBe(true)
      expect(root.querySelector('[data-action="vocab-save"]')?.getAttribute('data-saved')).toBe('1')
      const vault = await listVocab()
      expect(vault[0]?.key).toBe('committee')
      expect(vault[0]?.gloss).toBe('委员会在漫长辩论后达成了初步共识。')
    } finally {
      setLearningMask(false)
      surface.dispose()
      video.remove()
      shadows.restore()
    }
  })

  it('会议与 X Spaces 胶囊支持毛玻璃遮罩、点击译文显影不误触抽屉、生词提取入库', async () => {
    const shadows = captureClosedShadows()
    const savedTerms: string[] = []
    const live = createLiveSurface(
      {
        start: '开启',
        stop: '关闭',
        collapse: '收起',
        expand: '展开',
        bilingual: '双语',
        translatedOnly: '仅译文',
        minutes: '记录',
      },
      () => undefined,
      'bilingual',
      undefined,
      'meeting',
      () => 'zh-CN',
      {
        saveVocab: (item) => {
          savedTerms.push(item.term)
          return true
        },
      },
    )
    try {
      live.setEnabled(true)
      live.render([
        {
          id: 1,
          speaker: 'Host',
          text: 'serendipity happens',
          translation: '不期而遇的惊喜',
          committed: true,
          confirmed: true,
        },
      ])
      const host = [...shadows.roots.keys()].at(-1)!
      const root = shadows.roots.get(host)!
      setLearningMask(true)
      expect(host.getAttribute(MASK_HOST_ATTR)).toBe('1')
      const maskedBdi = root.querySelector<HTMLElement>(`.live-lines [${MASK_TARGET_ATTR}="1"]`)!
      expect(maskedBdi.textContent).toBe('不期而遇的惊喜')
      trustedClick(maskedBdi)
      expect(maskedBdi.getAttribute(MASK_REVEAL_ATTR)).toBe('1')
      expect(root.querySelector<HTMLElement>('.minutes')!.hidden).toBe(true)

      const vocab = await live.action('vocab-save')
      expect(vocab.ok).toBe(true)
      expect(savedTerms).toEqual(['serendipity happens'])
      expect(extractCaptionVocab('  tentative consensus! ', 'The tentative consensus', '初步共识')?.term).toBe(
        'tentative consensus',
      )
    } finally {
      setLearningMask(false)
      live.dispose()
      shadows.restore()
    }
  })
})

describe('难词微注不动宿主', () => {
  it('行内代码包进反引号，词条区间落在非代码文本里', () => {
    installHighlightApi()
    document.body.innerHTML = '<p>Call <code>debounce</code> to debounce the ubiquitous handler.</p>'
    const p = document.querySelector('p')!
    expect(paragraphText(p).text).toContain('`debounce`')
    const range = glossRange(p, 'debounce')!
    expect(range.startContainer.parentElement?.tagName).toBe('P')
    const glosses = parseGlossResult(
      [
        [
          { term: 'ubiquitous', gloss: '无处不在' },
          { term: 'debounce', gloss: 'x' },
          { term: 'missing', gloss: 'y' },
        ],
      ],
      ['Call `debounce` to debounce the ubiquitous handler.'],
    )
    expect(glosses).toEqual([
      [
        { term: 'ubiquitous', gloss: '无处不在' },
        { term: 'debounce', gloss: 'x' },
      ],
    ])
    expect(parseGlossResult([[{ term: 'debounce', gloss: 'x' }]], ['only `debounce` here'])).toEqual([[]])
  })

  it('写作点拨不超过 30 字', () => {
    expect([...parseCoachTip({ tip: '一'.repeat(50) })]).toHaveLength(30)
    expect(parseCoachTip({ tip: 'avoid → steer clear of' })).toBe('avoid → steer clear of')
    expect(parseCoachTip('nope')).toBe('')
  })

  it('SPA 路由切换后异步挂载的新段落自动触发微注扫描，且后台 handleLearningMessage 通过 resolveSender 核验最新路由', async () => {
    const registry = installHighlightApi()
    const g = globalThis as unknown as { IntersectionObserver?: unknown }
    const prevIO = g.IntersectionObserver
    const observed: Element[] = []
    class FakeIO {
      private readonly cb: IntersectionObserverCallback
      constructor(cb: IntersectionObserverCallback) {
        this.cb = cb
      }
      observe(target: Element): void {
        observed.push(target)
        this.cb(
          [{ target, isIntersecting: true } as IntersectionObserverEntry],
          this as unknown as IntersectionObserver,
        )
      }
      unobserve(): void {}
      disconnect(): void {}
    }
    g.IntersectionObserver = FakeIO
    const runtimeSend = vi
      .spyOn((await import('wxt/browser')).browser.runtime, 'sendMessage')
      .mockImplementation((async (msg: { type?: string }) => {
        if (msg?.type === 'wt:learn-gloss') {
          return { ok: true, glosses: [[{ term: 'ubiquitous', gloss: '无处不在' }]] }
        }
        return { ok: false, error: 'unexpected' }
      }) as never)

    document.body.innerHTML = '<main></main>'
    const runtime = createGlossRuntime(document)
    expect(runtime).toBeDefined()
    try {
      runtime!.setLevel('advanced')
      // SPA 导航在 pushState 瞬间 reset，随后异步挂载新路由正文段落
      runtime!.reset()
      const p = document.createElement('p')
      p.textContent =
        'Distributed systems rely on ubiquitous consensus protocols to maintain strong fault tolerance across regions.'
      document.querySelector('main')!.append(p)
      await vi.waitFor(() => expect(registry.get(GLOSS_HIGHLIGHT)?.size).toBe(1), { timeout: 2000 })
      expect(observed).toContain(p)

      const { browser } = await import('wxt/browser')
      const seenSenders: string[] = []
      const staleSender = {
        id: browser.runtime.id,
        frameId: 0,
        documentId: 'doc-spa',
        url: 'https://app.devin.ai/route-old',
        tab: { id: 9, incognito: false, url: 'https://app.devin.ai/route-new' },
      }
      const reply = await handleLearningMessage(
        {
          type: 'wt:learn-gloss',
          requestId: 'req-spa-1',
          level: 'advanced',
          paragraphs: [p.textContent],
        },
        staleSender as never,
        async (verifiedSender) => {
          seenSenders.push(verifiedSender.url ?? '')
          return JSON.stringify([[{ term: 'ubiquitous', gloss: '无处不在' }]])
        },
        async (s) => ({ ...s, url: 'https://app.devin.ai/route-new' }),
      )
      expect(reply).toEqual({ ok: true, glosses: [[{ term: 'ubiquitous', gloss: '无处不在' }]] })
      expect(seenSenders).toEqual(['https://app.devin.ai/route-new'])

      const mismatched = await handleLearningMessage(
        {
          type: 'wt:learn-gloss',
          requestId: 'req-spa-2',
          level: 'advanced',
          paragraphs: [p.textContent],
        },
        staleSender as never,
        async () => '[]',
        async () => undefined,
      )
      expect(mismatched).toEqual({ ok: false, error: '页面已变化，请重新操作' })
    } finally {
      runtime?.dispose()
      runtimeSend.mockRestore()
      if (prevIO === undefined) delete g.IntersectionObserver
      else g.IntersectionObserver = prevIO
    }
  })
})

const entry = (term: string): Omit<VocabEntry, 'key'> & { key: string } => ({
  key: term,
  term,
  gloss: 'g',
  context: 'c',
  title: 't',
  url: 'https://e.com/',
  createdAt: 0,
  seenAt: 0,
  encounters: 1,
  starred: false,
})

describe('生词库', () => {
  it('并发收藏同一词不丢计数', async () => {
    await Promise.all(
      Array.from({ length: 20 }, () =>
        saveVocab({ term: 'Concurrency', gloss: '并发', context: '', title: '', url: '' }),
      ),
    )
    const saved = (await listVocab()).find((e) => e.key === 'concurrency')!
    expect(saved.encounters).toBe(20)
  })

  it('超出上限时淘汰最久未见的未钉选词条', async () => {
    const base = 10_000
    for (let i = 0; i < VAULT_LIMIT + 3; i += 1)
      await saveVocab({ term: `w${i}`, gloss: '', context: '', title: '', url: '' }, base + i)
    const all = await listVocab()
    expect(all.length).toBeLessThanOrEqual(VAULT_LIMIT)
    expect(all.some((e) => e.key === `w${VAULT_LIMIT + 2}`)).toBe(true)
  }, 60_000)

  it('属性：Anki TSV 每行恰好 3 列，字段内无制表符与换行，公式前缀被中和', () => {
    fc.assert(
      fc.property(
        fc.array(fc.record({ term: fc.string(), gloss: fc.string(), context: fc.string(), title: fc.string() }), {
          maxLength: 8,
        }),
        (rows) => {
          const tsv = exportAnkiTsv(rows.map((r) => ({ ...entry(r.term), ...r })))
          const lines = tsv
            .trimEnd()
            .split('\n')
            .filter((l) => !l.startsWith('#'))
          expect(lines).toHaveLength(rows.length)
          for (const line of lines) {
            const cells = line.split('\t')
            expect(cells).toHaveLength(3)
            for (const cell of cells) expect(cell).not.toMatch(/^[=+\-@#]/)
          }
        },
      ),
    )
    expect(tsvCell('=HYPERLINK("x")')).toBe(`'=HYPERLINK("x")`)
    expect(exportMarkdown([entry('a*b')], '复习')).toContain('a\\*b')
  })
})

describe('语言偏好与智能默认', () => {
  it('浏览器语言 → 阅读母语与互补输入语', () => {
    expect(nativeLanguageOf(['zh-TW', 'en'])).toBe('zh-TW')
    expect(nativeLanguageOf(['zh-Hans-CN'])).toBe('zh-CN')
    expect(nativeLanguageOf(['fil-PH'])).toBe('tl')
    expect(nativeLanguageOf(['xx'])).toBe('en')
    expect(complementaryInputLanguage('zh-CN', ['zh-CN'])).toBe('en')
    expect(complementaryInputLanguage('en', ['en-US', 'de-DE'])).toBe('de')
    expect(complementaryInputLanguage('en', ['en-US'])).toBe('es')
  })

  it('胶囊条 3 个：钉选优先、含当前值；非法存储被清洗；跨页高亮默认关闭且站点记忆可逐站或全量清除', async () => {
    expect(DEFAULT_LEARNING_SETTINGS.vaultHighlight).toBe(false)
    expect(sanitizeLearningSettings({}).vaultHighlight).toBe(false)
    expect(sanitizeLearningSettings({ vaultHighlight: true }).vaultHighlight).toBe(true)

    const prefs = pushRecent(
      pushRecent(
        sanitizeLanguagePreferences({ pinned: ['ko', 'xx'], recent: [], sites: { 'bad host': { reading: 'ja' } } }),
        'fr',
      ),
      'de',
    )
    expect(prefs.pinned).toEqual(['ko'])
    expect(prefs.sites).toEqual({})
    expect(chipLanguages(prefs, 'ko', ['en'])).toEqual(['ko', 'de', 'fr'])
    expect(chipLanguages(prefs, 'ar' as LanguageCode, ['en'])).toEqual(['ar', 'ko', 'de'])

    await recordLanguageUse('ja', { host: 'youtube.com', slot: 'reading' })
    await recordLanguageUse('de', { host: 'tradingview.com', slot: 'reading' })
    expect(resolveReadingLanguage('zh-CN', await languagePreferencesItem.getValue(), 'youtube.com')).toBe('ja')
    await forgetSite('youtube.com')
    expect(resolveReadingLanguage('zh-CN', await languagePreferencesItem.getValue(), 'youtube.com')).toBe('zh-CN')
    await clearAllSites()
    expect((await languagePreferencesItem.getValue()).sites).toEqual({})
  })

  it('A-B 精听循环在用户拖离区间时自动退出，且不覆盖循环期间手动改过的倍速', () => {
    const audio = document.createElement('audio')
    let t = 0
    Object.defineProperty(audio, 'currentTime', {
      configurable: true,
      get: () => t,
      set: (v: number) => {
        t = v
      },
    })
    audio.play = vi.fn(async () => undefined)
    audio.playbackRate = 1.25
    const loop = startMediaLoop(audio, { startMs: 1000, endMs: 3000, rate: 0.8 })
    expect(audio.playbackRate).toBe(0.8)
    // 用户在循环期间手动调为 1.5x
    audio.playbackRate = 1.5
    // 用户拖动进度条越过循环区间 -> 自动退出且保留用户调好的 1.5x
    t = 8
    audio.dispatchEvent(new Event('seeking'))
    expect(audio.playbackRate).toBe(1.5)
    t = 9
    audio.dispatchEvent(new Event('timeupdate'))
    expect(t).toBe(9)
    loop.stop()
  })
})
