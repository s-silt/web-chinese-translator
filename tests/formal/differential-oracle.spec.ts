// @vitest-environment-options { "url": "https://github.com/vuejs/core/issues" }
import fc from 'fast-check'
import { afterEach, describe, expect, it } from 'vitest'
import { applyRule, createMatcher, hasLatin, normalizeText, withLeading, withTrailing } from '../../src/core/matcher'
import {
  generalizeKey,
  keyMatches,
  NUM_SLOT,
  patternKey,
  patternRegExp,
  sentenceKey,
  SLOT,
  splitTemplate,
} from '../../src/core/inline-key'
import { detectPages } from '../../src/core/page'
import { createTranslator, type TranslatorHost } from '../../src/core/translator'
import { addEntries, tableEntries } from '../../src/core/table'
import { hasFullPunctEnd } from '../../src/core/text'
import { EXIT_SELECTORS, MIRROR_ATTRIBUTES, MIRROR_SELECTOR, TRANSLATABLE_ATTRIBUTES } from '../../src/core/ignore'
import type { AttributeRule, InlineRule, LocaleBundle, PageKey, RegExpReplacer, RegExpRule } from '../../src/core/types'
import { snapshotNode } from './algebraic-dom'

const DIFF_RUNS = process.env.FC_FULL ? 5_000 : 2_500

const SENTENCE_BREAK_RE = /(?<=[.!?])\s+(?=[A-Z])/
const HAS_SENTENCE_BREAK_RE = /[.!?]\s+[A-Z]/
const EXTRA_PERIOD_RE = /[.!?]\.$/
const MAX_SENTENCES = 6
const PROTOTYPE_LEAK_RE = /\[native code\]|\[object Object\]/
const SKIP_TAG_SET = new Set([
  'script',
  'style',
  'noscript',
  'template',
  'input',
  'textarea',
  'code',
  'pre',
  'kbd',
  'samp',
  'var',
  'svg',
  'math',
  'canvas',
  'iframe',
  'object',
  'head',
])

function callOracleReplacer(source: string, fn: () => string): string | undefined {
  try {
    const out = fn()
    return out.includes('[') && PROTOTYPE_LEAK_RE.test(out) && !PROTOTYPE_LEAK_RE.test(source) ? undefined : out
  } catch {
    return undefined
  }
}

interface InlineItem {
  readonly key: string
  readonly numeric: number
  readonly translation: string | RegExpReplacer
}

/**
 * Simple, zero-optimization linear reference matcher (oracle):
 * - No Bloom filter, no length bounds, no 28-bit quad table, no head2/tail2 pruning, no missTail check, no LRU cache.
 */
function createReferenceMatcher(bundle: LocaleBundle, custom: Readonly<Record<string, string>> = {}) {
  const baseStatic = new Map<string, string>()
  const byPage = new Map<
    PageKey,
    {
      scoped: Map<string, string>
      regexp: RegExpRule[]
      ignore: string[]
      attributeRules: AttributeRule[]
      inlineStrings: InlineItem[]
      inlineRules: RegExpRule[]
      mergeText: string[]
    }
  >()

  for (const [pageKey, dict] of bundle) {
    if (dict.static) addEntries(baseStatic, dict.static)
    let page = byPage.get(pageKey)
    if (!page) {
      page = {
        scoped: new Map(),
        regexp: [],
        ignore: [],
        attributeRules: [],
        inlineStrings: [],
        inlineRules: [],
        mergeText: [],
      }
      byPage.set(pageKey, page)
    }
    if (dict.scoped) addEntries(page.scoped, dict.scoped)
    if (dict.regexp) page.regexp.push(...dict.regexp)
    if (dict.ignore) page.ignore.push(...dict.ignore)
    if (dict.attributeRules) page.attributeRules.push(...dict.attributeRules)
    if (dict.mergeText) page.mergeText.push(...dict.mergeText)
    for (const [pattern, translation] of dict.inline ?? []) {
      if (typeof pattern !== 'string') {
        page.inlineRules.push([patternRegExp(pattern), translation])
      } else {
        const key = patternKey(pattern)
        if (!page.inlineStrings.some((e) => e.key === key)) {
          const item: InlineItem = { key, numeric: key.split(NUM_SLOT).length - 1, translation }
          const idx = page.inlineStrings.findIndex((other) => other.numeric < item.numeric)
          if (idx < 0) page.inlineStrings.push(item)
          else page.inlineStrings.splice(idx, 0, item)
        }
      }
    }
  }

  const normalizedCustom = new Map<string, string>()
  for (const [k, v] of Object.entries(custom)) {
    const norm = normalizeText(k)
    if (norm && v.trim()) normalizedCustom.set(norm, v)
  }

  function singleLookup(text: string, scope: readonly PageKey[]): string | undefined {
    if (normalizedCustom.has(text)) return normalizedCustom.get(text)
    for (let i = scope.length - 1; i >= 0; i--) {
      const p = byPage.get(scope[i]!)
      if (p?.scoped.has(text)) return p.scoped.get(text)
    }
    if (baseStatic.has(text)) return baseStatic.get(text)
    for (let i = scope.length - 1; i >= 0; i--) {
      const p = byPage.get(scope[i]!)
      if (!p) continue
      for (const [re, rep] of p.regexp) {
        re.lastIndex = 0
        const m = re.exec(text)
        if (!m) continue
        if (typeof rep === 'string') {
          re.lastIndex = 0
          return text.replace(re, rep)
        }
        const out = callOracleReplacer(text, () => rep(m[0]!, ...m.slice(1).map((g) => g ?? '')))
        if (out !== undefined) return out
      }
    }
    return undefined
  }

  function translate(text: string, scope: readonly PageKey[]): string | undefined {
    if (!text || !hasLatin(text)) return undefined
    const direct = singleLookup(text, scope)
    if (direct !== undefined) return direct
    if (text.length < 4 || !HAS_SENTENCE_BREAK_RE.test(text)) return undefined
    const parts = text.split(SENTENCE_BREAK_RE, MAX_SENTENCES + 1)
    if (parts.length < 2 || parts.length > MAX_SENTENCES) return undefined
    let acc = ''
    for (const part of parts) {
      const tr =
        singleLookup(part, scope) ?? (EXTRA_PERIOD_RE.test(part) ? singleLookup(part.slice(0, -1), scope) : undefined)
      if (tr === undefined) return undefined
      acc += acc && !hasFullPunctEnd(acc) ? ` ${tr}` : tr
    }
    return acc
  }

  function translateRaw(raw: string, scope: readonly PageKey[]): string | undefined {
    const tr = translate(normalizeText(raw), scope)
    return tr === undefined ? undefined : withTrailing(raw, withLeading(raw, tr))
  }

  function translateInline(key: string, scope: readonly PageKey[]): string | undefined {
    if (!key || !hasLatin(key)) return undefined
    const gen = generalizeKey(key)
    for (let i = scope.length - 1; i >= 0; i--) {
      const p = byPage.get(scope[i]!)
      if (!p) continue
      for (const item of p.inlineStrings) {
        if (generalizeKey(item.key) !== gen || !keyMatches(item.key, key)) continue
        if (typeof item.translation === 'string') return item.translation
        const hit = callOracleReplacer(key, () => (item.translation as RegExpReplacer)(key))
        if (hit !== undefined) return hit
      }
    }
    for (let i = scope.length - 1; i >= 0; i--) {
      const p = byPage.get(scope[i]!)
      if (!p) continue
      for (const [re, rep] of p.inlineRules) {
        const hit = applyRule(key, [re, rep])
        if (hit !== undefined) return hit
      }
    }
    return undefined
  }

  const ignoreSelectors = (scope: readonly PageKey[]) => scope.flatMap((k) => byPage.get(k)?.ignore ?? [])
  const attributeRules = (scope: readonly PageKey[]) =>
    [...scope].reverse().flatMap((k) => byPage.get(k)?.attributeRules ?? [])
  const mergeSelectors = (scope: readonly PageKey[]) => scope.flatMap((k) => byPage.get(k)?.mergeText ?? [])

  return { translate, translateRaw, translateInline, ignoreSelectors, attributeRules, mergeSelectors }
}

const ORACLE_BUNDLE: LocaleBundle = [
  [
    'common',
    {
      static: {
        Open: '打开',
        Close: '关闭',
        Issues: '议题',
        Comments: '评论',
        'Pull requests': '拉取请求',
        Search: '搜索',
        Submit: '提交',
        Cancel: '取消',
        'View details': '查看详情',
      },
      regexp: [
        [/^(\d+) comments?$/, '$1 条评论'],
        [/^(\d+) seconds? ago$/, '$1 秒前'],
        [/^Updated (\d+) days? ago$/, '$1 天前更新'],
      ],
      inline: [
        ['View {} or {}', '查看 {} 或 {}'],
        ['Count {#} items', '共 {#} 项'],
      ],
      ignore: ['.user-ignored'],
      mergeText: ['.merge-box'],
      attributeRules: [
        ['[data-attr-target]', 'aria-label', /^Open (.*)$/, '打开 $1'],
        ['input[type="submit"]', 'value', /^Deploy (.*)$/, '部署 $1'],
      ],
    },
  ],
  ['issues', { scoped: { Open: '未解决' }, ignore: ['.issue-user-content'] }],
  ['pulls', { scoped: { Open: '开启中' } }],
]

const TRANSLATABLE_SET = new Set(TRANSLATABLE_ATTRIBUTES)
const IGNORE_GLOBAL = [...EXIT_SELECTORS].join(', ')

function naiveDomTranslate(
  sourceRoot: Element,
  oracle: ReturnType<typeof createReferenceMatcher>,
  pages: readonly PageKey[],
): Element {
  const root = sourceRoot.cloneNode(true) as Element
  const extraIgnore = oracle.ignoreSelectors(pages)
  const fullIgnore = [IGNORE_GLOBAL, ...extraIgnore].filter(Boolean).join(', ')
  const attrRules = oracle.attributeRules(pages)
  const mergeSels = oracle.mergeSelectors(pages).join(', ')

  const isIgnored = (el: Element): boolean => {
    try {
      return el.matches(fullIgnore)
    } catch {
      return el.matches(IGNORE_GLOBAL)
    }
  }

  const applyAttrRule = (el: Element, name: string, source: string): string | undefined => {
    if (name === 'value') return undefined
    const text = normalizeText(source)
    for (const [sel, attrName, pattern, rep] of attrRules) {
      if (attrName !== name) continue
      try {
        if (!el.matches(sel) || !pattern.test(text)) continue
      } catch {
        continue
      }
      const res = applyRule(text, [pattern, rep])
      if (res !== undefined) return res === text ? source : res
    }
    return undefined
  }

  const translateAttrs = (el: Element, onlyRules: boolean): void => {
    for (const attr of [...el.attributes]) {
      const name = attr.name
      if (
        (el.localName === 'input' || el.localName === 'textarea') &&
        !['title', 'aria-label', 'placeholder'].includes(name)
      )
        continue
      if (onlyRules) {
        const hit = applyAttrRule(el, name, attr.value)
        if (hit !== undefined && hit !== attr.value) el.setAttribute(name, hit)
        continue
      }
      if (TRANSLATABLE_SET.has(name)) {
        const hit = applyAttrRule(el, name, attr.value) ?? oracle.translateRaw(attr.value, pages)
        if (hit !== undefined && hit !== attr.value) el.setAttribute(name, hit)
      }
    }
  }

  const UNMERGEABLE = new Set([
    'a',
    'button',
    'input',
    'select',
    ...SKIP_TAG_SET,
    'relative-time',
    'time-ago',
    'local-time',
    'time-until',
  ])

  const mergeableTexts = (el: Element): Text[] | undefined => {
    if (isIgnored(el)) return undefined
    const texts: Text[] = []
    const w = el.ownerDocument.createTreeWalker(el, 0x1 | 0x4)
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      if (n.nodeType === 3) texts.push(n as Text)
      else {
        const childEl = n as Element
        if (UNMERGEABLE.has(childEl.localName) || isIgnored(childEl)) return undefined
      }
    }
    return texts
  }

  const walk = (el: Element, insideMerged = false): void => {
    if (
      el.matches(
        '[role="textbox" i],[contenteditable=""],[contenteditable="true" i],[contenteditable="plaintext-only" i],.monaco-editor,.CodeMirror,.cm-editor,.ProseMirror,.tiptap,.ql-editor,.ace_editor,.xterm,[data-lexical-editor],[data-slate-editor]',
      )
    )
      return
    if (isIgnored(el)) {
      // Ignored roots still apply explicit selector-scoped attributeRules (src/core/scanner.ts:293),
      // while skipping generic attributes and all descendant text/elements.
      translateAttrs(el, true)
      return
    }
    const origNorm = normalizeText(el.textContent ?? '')
    if (SKIP_TAG_SET.has(el.localName)) {
      translateAttrs(el, false)
      return
    }
    translateAttrs(el, false)

    let mergedNow = insideMerged
    if (!mergedNow && mergeSels && el.matches(mergeSels)) {
      const texts = mergeableTexts(el)
      const originals = texts?.map((t) => t.data)
      if (texts && originals && originals.filter((s) => /\S/.test(s)).length >= 2) {
        const hit = oracle.translateRaw(originals.join(''), pages)
        if (hit !== undefined) {
          texts.forEach((t, i) => {
            t.data = i === 0 ? hit : ''
          })
          mergedNow = true
        }
      }
    }
    if (mergedNow) {
      for (let child = el.firstElementChild; child; child = child.nextElementSibling) walk(child, true)
      return
    }

    // Try direct-children inline sentence if element has child elements and no <kbd>
    let usedInline = false
    if (el.firstElementChild !== null && el.childNodes.length <= 16) {
      let hasKbd = false
      for (let c: Element | null = el.firstElementChild; c; c = c.nextElementSibling) {
        if (c.localName === 'kbd') hasKbd = true
      }
      if (!hasKbd) {
        const groups: Text[][] = [[]]
        const marks: string[] = []
        for (let c = el.firstChild; c; c = c.nextSibling) {
          if (c.nodeType === 3) groups[groups.length - 1]!.push(c as Text)
          else if (c.nodeType === 1) {
            const slotEl = c as Element
            marks.push(
              slotEl.firstElementChild === null && /^\d[\d,]*$/.test(normalizeText(slotEl.textContent ?? ''))
                ? NUM_SLOT
                : SLOT,
            )
            groups.push([])
          }
        }
        const texts = groups.map((g) => g.map((t) => t.data).join(''))
        const key = sentenceKey(texts, marks)
        const tmpl = oracle.translateInline(key, pages)
        const segs = tmpl !== undefined ? splitTemplate(tmpl, marks.length) : undefined
        if (segs && segs.every((s, i) => groups[i]!.length > 0 || !/\S/.test(s))) {
          usedInline = true
          groups.forEach((g, i) => {
            if (!/\S/.test(texts[i]!) && !/\S/.test(segs[i]!)) return
            let val = segs[i]!
            if (i === 0) val = withLeading(texts[i]!, val.trimStart())
            if (i === groups.length - 1) val = withTrailing(texts[i]!, val.trimEnd())
            g.forEach((n, j) => {
              n.data = j === 0 ? val : ''
            })
          })
        }
      }
    }

    let directRun: Text[] = []
    const flushRun = (): void => {
      if (directRun.length === 0) return
      if (!usedInline) {
        if (directRun.length === 1) {
          const hit = oracle.translateRaw(directRun[0]!.data, pages)
          if (hit !== undefined) directRun[0]!.data = hit
        } else {
          const joined = directRun.map((t) => t.data)
          const nonSpaceCount = joined.filter((s) => /\S/.test(s)).length
          const whole = nonSpaceCount >= 2 ? oracle.translateRaw(joined.join(''), pages) : undefined
          if (whole !== undefined) {
            directRun.forEach((t, i) => {
              t.data = i === 0 ? whole : ''
            })
          } else {
            for (const t of directRun) {
              const hit = oracle.translateRaw(t.data, pages)
              if (hit !== undefined) t.data = hit
            }
          }
        }
      }
      directRun = []
    }

    for (let child = el.firstChild; child; child = child.nextSibling) {
      if (child.nodeType === 3) {
        directRun.push(child as Text)
      } else if (child.nodeType === 8) {
        continue
      } else if (child.nodeType === 1) {
        flushRun()
        walk(child as Element)
      }
    }
    flushRun()

    // Mirror attributes (data-content / data-text) reflect child text when matching
    if (el.matches(MIRROR_SELECTOR)) {
      const norm = normalizeText(el.textContent ?? '')
      for (const mName of MIRROR_ATTRIBUTES) {
        const mv = el.getAttribute(mName)
        if (mv !== null && mv !== norm) {
          // Only update when this element originally mirrored its untranslated text
          if (mv === origNorm || oracle.translate(normalizeText(mv), pages) === norm) {
            el.setAttribute(mName, norm)
          }
        }
      }
    }
  }

  walk(root)
  return root
}

function makeHost(): TranslatorHost {
  return {
    document,
    location: window.location,
    MutationObserver,
    performance: { now: () => performance.now() },
  }
}

describe(`Differential Oracle Property Suite (${DIFF_RUNS} runs per part vs naive zero-cache reference)`, () => {
  afterEach(() => {
    document.body.innerHTML = ''
    history.replaceState(null, '', '/vuejs/core/issues')
  })

  it(
    `Part 1 (${DIFF_RUNS} runs): Optimized Matcher & 28-bit RegExpLookup are 100% bit-identical to naive linear oracle`,
    { timeout: 60_000 },
    () => {
      const keyPool = [
        'Open',
        'Close',
        'Issues',
        'Comments',
        'View details',
        'Pull requests',
        'Settings',
        'Deploy now',
        'Custom X',
      ]
      const valPool = ['打开', '关闭', '议题', '评论', '查看详情', '拉取请求', '设置', '立即部署', '自定义 X']
      const rePool: readonly RegExpRule[] = [
        [/^(\d+) comments?$/, '$1 条评论'],
        [/^(\d+) seconds ago$/, '$1 秒前'],
        [/^1 second ago$/, '1 秒前'],
        [/^(\d+) day ago$/, '$1 天前'],
        [/^(?<num>\d+) items?$/, '$1/$2'],
        [/^(?:foo|bar) (\d+)$/, (_, n) => `项 ${n}`],
        [/^Open ([A-Za-z]+)$/, '开启 $1'],
      ]
      const inlinePool: readonly InlineRule[] = [
        ['View {} or {}', '查看 {} 或 {}'],
        ['Count {#} items', '共 {#} 项'],
        [/^Tag (\{\}) here$/, '标签 $1'],
      ]

      const kvArb = fc.dictionary(fc.constantFrom(...keyPool), fc.constantFrom(...valPool), { minKeys: 0, maxKeys: 5 })
      const bundleArb = fc
        .record({
          cStatic: kvArb,
          iStatic: kvArb,
          iScoped: kvArb,
          pScoped: kvArb,
          cRe: fc.subarray([...rePool]),
          iRe: fc.subarray([...rePool]),
          cInl: fc.subarray([...inlinePool]),
          custom: fc.dictionary(fc.constantFrom(...keyPool), fc.constantFrom(...valPool), { minKeys: 0, maxKeys: 3 }),
          scope: fc.constantFrom<readonly PageKey[]>(
            ['common'],
            ['common', 'issues'],
            ['common', 'pulls'],
            ['common', 'issues', 'pulls'],
          ),
        })
        .map(({ cStatic, iStatic, iScoped, pScoped, cRe, iRe, cInl, custom, scope }) => {
          const bundle: LocaleBundle = [
            ['common', { static: cStatic, regexp: cRe as RegExpRule[], inline: cInl as InlineRule[] }],
            ['issues', { static: iStatic, scoped: iScoped, regexp: iRe as RegExpRule[] }],
            ['pulls', { scoped: pScoped }],
          ]
          return { bundle, custom, scope }
        })

      const queryInputs = [
        'Open',
        '  Close  ',
        'Issues',
        '3 comments',
        '1 comment',
        '03 seconds ago',
        '1 second ago',
        '1 seconds ago',
        '3 second ago',
        '65 day ago',
        '12 items',
        'foo 42',
        'bar 7',
        'Open world',
        'Open. Close.',
        'Open.. View details.',
        'NoMatch 123',
        '123456',
        '',
      ]
      const inlineInputs = [
        `View ${SLOT} or ${SLOT}`,
        `View ${NUM_SLOT} or ${SLOT}`,
        `Count ${NUM_SLOT} items`,
        `Count ${SLOT} items`,
        `Tag ${SLOT} here`,
        `Unmatched ${SLOT}`,
      ]

      fc.assert(
        fc.property(bundleArb, (cfg) => {
          const prod = createMatcher(cfg.bundle, { custom: cfg.custom })
          const oracle = createReferenceMatcher(cfg.bundle, cfg.custom)
          for (const q of queryInputs) {
            expect(prod.translateRaw(q, cfg.scope)).toBe(oracle.translateRaw(q, cfg.scope))
            expect(prod.translate(normalizeText(q), cfg.scope)).toBe(oracle.translate(normalizeText(q), cfg.scope))
          }
          for (const k of inlineInputs) {
            expect(prod.translateInline(k, cfg.scope)).toBe(oracle.translateInline(k, cfg.scope))
          }
          expect(prod.ignoreSelectors(cfg.scope)).toEqual(oracle.ignoreSelectors(cfg.scope))
          expect(tableEntries(cfg.bundle[0]![1].static)).toEqual(Object.entries(cfg.bundle[0]![1].static ?? {}))
        }),
        { numRuns: DIFF_RUNS },
      )

      // Stateful regex lookup safety: global flag rules remain stateless across repeated identical lookups
      const globalReMatcher = createMatcher([['common', { regexp: [[/^Open$/g, () => '打开']] }]])
      expect(globalReMatcher.translate('Open', ['common'])).toBe('打开')
      expect(globalReMatcher.translate('Open', ['common'])).toBe('打开')
    },
  )

  it(
    `Part 2 (${DIFF_RUNS} runs): Incremental Translator + live mutations equal naive stateless DOM oracle`,
    { timeout: 60_000 },
    () => {
      const tagArb = fc.constantFrom('div', 'span', 'a', 'p', 'strong', 'button', 'code', 'pre')
      const attrPool: readonly Readonly<Record<string, string>>[] = [
        {},
        { title: 'Open' },
        { 'aria-label': 'Close' },
        { 'data-attr-target': '1', 'aria-label': 'Open menu' },
        { translate: 'no', title: 'Open' },
        { class: 'user-ignored' },
        { class: 'user-ignored', 'data-attr-target': '1', 'aria-label': 'Open menu' },
        { class: 'merge-box' },
        { 'data-content': 'Open' },
      ]
      const textPool = [
        'Open',
        ' Open ',
        'Close',
        'Issues',
        '3 comments',
        '03 seconds ago',
        'Updated 2 days ago',
        'View details',
        'Count ',
        ' items',
        'Unknown 99',
      ]

      interface SpecNode {
        kind: 'el' | 'txt' | 'comment'
        tag?: string
        attrs?: Readonly<Record<string, string>>
        val?: string
        children?: SpecNode[]
      }

      const specArb: fc.Arbitrary<SpecNode> = fc.letrec((tie) => ({
        node: fc.oneof(
          { weight: 4, arbitrary: fc.constantFrom(...textPool).map((val): SpecNode => ({ kind: 'txt', val })) },
          { weight: 1, arbitrary: fc.constant<SpecNode>({ kind: 'comment', val: 'gap' }) },
          {
            weight: 3,
            arbitrary: fc.record({
              kind: fc.constant<'el'>('el'),
              tag: tagArb,
              attrs: fc.constantFrom(...attrPool),
              children: fc.array(tie('node') as fc.Arbitrary<SpecNode>, { maxLength: 3 }),
            }),
          },
          {
            weight: 1,
            arbitrary: fc.constantFrom<SpecNode>(
              { kind: 'el', tag: 'input', attrs: { type: 'submit', value: 'Deploy prod' }, children: [] },
              { kind: 'el', tag: 'input', attrs: { type: 'text', placeholder: 'Search', value: 'Open' }, children: [] },
            ),
          },
        ),
        root: fc.record({
          kind: fc.constant<'el'>('el'),
          tag: fc.constant('div'),
          attrs: fc.constant({}),
          children: fc.array(tie('node') as fc.Arbitrary<SpecNode>, { minLength: 1, maxLength: 4 }),
        }),
      })).root as fc.Arbitrary<SpecNode>

      const buildNode = (doc: Document, spec: SpecNode): Node => {
        if (spec.kind === 'txt') return doc.createTextNode(spec.val!)
        if (spec.kind === 'comment') return doc.createComment(spec.val ?? '')
        const el = doc.createElement(spec.tag!)
        for (const [k, v] of Object.entries(spec.attrs ?? {})) el.setAttribute(k, v)
        for (const child of spec.children ?? []) el.appendChild(buildNode(doc, child))
        return el
      }

      const mutArb = fc.record({
        kind: fc.constantFrom<'text' | 'append' | 'remove' | 'attr' | 'ignoreAdd'>(
          'text',
          'append',
          'remove',
          'attr',
          'ignoreAdd',
        ),
        textVal: fc.constantFrom(...textPool),
        attrVal: fc.constantFrom('Open', 'Close', '3 comments', 'Custom'),
        idxHint: fc.integer({ min: 0, max: 10 }),
      })

      const matcher = createMatcher(ORACLE_BUNDLE)
      const oracleMatcher = createReferenceMatcher(ORACLE_BUNDLE)

      fc.assert(
        fc.property(specArb, fc.array(mutArb, { minLength: 1, maxLength: 5 }), (rootSpec, mutations) => {
          document.body.innerHTML = ''
          const liveRoot = buildNode(document, rootSpec) as Element
          const baseRoot = buildNode(document, rootSpec) as Element
          document.body.appendChild(liveRoot)

          const pages = detectPages(window.location)
          const translator = createTranslator({ matcher, host: makeHost() })
          try {
            translator.start()

            expect(snapshotNode(liveRoot)).toEqual(snapshotNode(naiveDomTranslate(baseRoot, oracleMatcher, pages)))

            for (const mut of mutations) {
              if (mut.kind === 'text') {
                const liveTexts: Text[] = []
                const baseTexts: Text[] = []
                const w1 = document.createTreeWalker(liveRoot, 0x4)
                const w2 = document.createTreeWalker(baseRoot, 0x4)
                for (let a = w1.nextNode(), b = w2.nextNode(); a && b; a = w1.nextNode(), b = w2.nextNode()) {
                  liveTexts.push(a as Text)
                  baseTexts.push(b as Text)
                }
                if (liveTexts.length > 0 && liveTexts.length === baseTexts.length) {
                  const i = mut.idxHint % liveTexts.length
                  liveTexts[i]!.data = mut.textVal
                  baseTexts[i]!.data = mut.textVal
                }
              } else if (mut.kind === 'append') {
                const liveEls = liveRoot.querySelectorAll('div, span, p')
                const baseEls = baseRoot.querySelectorAll('div, span, p')
                if (liveEls.length > 0 && liveEls.length === baseEls.length) {
                  const i = mut.idxHint % liveEls.length
                  const lEl = document.createElement('button')
                  lEl.textContent = mut.textVal
                  const bEl = document.createElement('button')
                  bEl.textContent = mut.textVal
                  liveEls[i]!.appendChild(lEl)
                  baseEls[i]!.appendChild(bEl)
                }
              } else if (mut.kind === 'remove') {
                if (liveRoot.childNodes.length > 1 && baseRoot.childNodes.length === liveRoot.childNodes.length) {
                  const i = mut.idxHint % liveRoot.childNodes.length
                  liveRoot.childNodes[i]!.remove()
                  baseRoot.childNodes[i]!.remove()
                }
              } else if (mut.kind === 'attr') {
                const liveEls = liveRoot.querySelectorAll('*')
                const baseEls = baseRoot.querySelectorAll('*')
                if (liveEls.length > 0 && liveEls.length === baseEls.length) {
                  const i = mut.idxHint % liveEls.length
                  liveEls[i]!.setAttribute('title', mut.attrVal)
                  baseEls[i]!.setAttribute('title', mut.attrVal)
                }
              } else {
                const targetL = liveRoot.firstElementChild
                const targetB = baseRoot.firstElementChild
                if (targetL && targetB) {
                  targetL.setAttribute('translate', 'no')
                  targetB.setAttribute('translate', 'no')
                }
              }

              translator.flush()
              expect(snapshotNode(liveRoot)).toEqual(snapshotNode(naiveDomTranslate(baseRoot, oracleMatcher, pages)))
            }
          } finally {
            translator.stop()
          }
          expect(snapshotNode(liveRoot)).toEqual(snapshotNode(baseRoot))

          // Stateful EXIT_ATTRIBUTE lifecycle contract: removing translate="no" does NOT retroactively translate,
          // while subsequent newly appended mutations inside that subtree translate normally and restore cleanly.
          const ignoredIdx = Array.from(baseRoot.querySelectorAll('*')).findIndex(
            (el) => el.getAttribute('translate') === 'no',
          )
          if (ignoredIdx >= 0) {
            const expectedAtStart = naiveDomTranslate(baseRoot, oracleMatcher, pages)
            try {
              translator.start()
              const igL = liveRoot.querySelectorAll('*')[ignoredIdx]
              const igB = baseRoot.querySelectorAll('*')[ignoredIdx]
              const expectedIg = expectedAtStart.querySelectorAll('*')[ignoredIdx]
              if (igL && igB && expectedIg) {
                igL.removeAttribute('translate')
                igB.removeAttribute('translate')
                expectedIg.removeAttribute('translate')
                translator.flush()
                expect(snapshotNode(igL)).toEqual(snapshotNode(expectedIg))

                const newL = document.createElement('button')
                newL.textContent = mutations[0]!.textVal
                const newB = document.createElement('button')
                newB.textContent = mutations[0]!.textVal
                igL.appendChild(newL)
                igB.appendChild(newB)
                translator.flush()
                const stillIgnored =
                  igB.closest(
                    `${[...EXIT_SELECTORS].join(', ')}, ${[...SKIP_TAG_SET].join(', ')}, .user-ignored, .issue-user-content`,
                  ) !== null
                if (!stillIgnored) {
                  expect(snapshotNode(newL)).toEqual(snapshotNode(naiveDomTranslate(newB, oracleMatcher, pages)))
                }
              }
            } finally {
              translator.stop()
            }
            expect(snapshotNode(liveRoot)).toEqual(snapshotNode(baseRoot))
          }
        }),
        { numRuns: DIFF_RUNS },
      )

      // Deterministic ignore-zone & ignore-removal verification (#257, #259, #338)
      document.body.innerHTML =
        '<div id="det"><button id="ig-btn" class="user-ignored" title="Open">Open</button>' +
        '<button id="ig-rule-btn" class="user-ignored" data-attr-target="1" aria-label="Open menu" title="Open">Open</button>' +
        '<section id="unig" translate="no"><span id="existing">Open</span></section></div>'
      const detTranslator = createTranslator({ matcher, host: makeHost() })
      try {
        detTranslator.start()
        const igBtn = document.getElementById('ig-btn')!
        expect(igBtn.textContent).toBe('Open')
        expect(igBtn.getAttribute('title')).toBe('Open')

        const igRuleBtn = document.getElementById('ig-rule-btn')!
        expect(igRuleBtn.textContent).toBe('Open')
        expect(igRuleBtn.getAttribute('title')).toBe('Open')
        expect(igRuleBtn.getAttribute('aria-label')).toBe('打开 menu')

        const unig = document.getElementById('unig')!
        unig.removeAttribute('translate')
        detTranslator.flush()
        expect(document.getElementById('existing')!.textContent).toBe('Open')

        const appended = document.createElement('button')
        appended.textContent = 'Open'
        unig.appendChild(appended)
        detTranslator.flush()
        expect(appended.textContent).toBe('未解决')
      } finally {
        detTranslator.stop()
      }
      expect(document.querySelector('#unig button')!.textContent).toBe('Open')
    },
  )
})
