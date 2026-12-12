// @vitest-environment-options { "url": "https://github.com/vuejs/core/issues" }
import fc from 'fast-check'
import { afterEach, describe, expect, it } from 'vitest'
import { compileAttributeRules } from '../../src/core/attribute-rules'
import { createController, type ControllerHost } from '../../src/core/controller'
import { NUM_SLOT, patternKey, patternRegExp, sentenceKey, SLOT, splitTemplate } from '../../src/core/inline-key'
import { splitByKeys } from '../../src/core/inline'
import { createMatcher } from '../../src/core/matcher'
import { detectPages } from '../../src/core/page'
import { createPositionMemo } from '../../src/core/position-memo'
import { CONTESTED, createRecordStore, FIGHT_LIMIT, FIGHT_WINDOW_MS } from '../../src/core/records'
import { createRegExpLookup, headSet, literalPrefix } from '../../src/core/regexp-index'
import { compileIgnoreIndex, elementMatches } from '../../src/core/selectors'
import { addEntries, lookupTable, mergeTables, packTable, tableEntries } from '../../src/core/table'
import { FULL_PUNCT_END_RE, FULL_PUNCT_START_RE, normalizeText } from '../../src/core/text'
import { spaceDigits, stripLocalZone, zoneOffset } from '../../src/core/time-text'
import { translateTitleText } from '../../src/core/title'
import { createTranslator } from '../../src/core/translator'
import {
  installTurboBridge,
  TURBO_RESET_EVENT,
  TURBO_REVISIT_EVENT,
  TURBO_TRANSLATING_EVENT,
  type BridgeWindow,
} from '../../src/core/turbo-bridge'
import { PAGE_KEYS, type LocaleBundle, type PageKey, type RegExpRule } from '../../src/core/types'
import { isCollectable, isSensitivePath } from '../../src/core/untranslated'
import { parseCustomEntriesJson, previewImport } from '../../src/shared/custom-entries'
import { isPathExcluded, mergeSettings } from '../../src/shared/settings'
import { textOwnership } from '../../src/shared/text-ownership'
import {
  attachBilingualBlock,
  BILINGUAL_ATTR,
  ensureBilingualStyle,
  removeBilingualNode,
} from '../../src/translation/bilingual'
import { DEFAULT_TRANSLATION_CONFIG } from '../../src/translation/config'
import { exportConfigBackup, parseConfigBackup, planConfigBackupRestore } from '../../src/translation/config-backup'
import { normalizeDictionaryHost } from '../../src/translation/custom-dictionaries'
import { inlineUnitFor, parseInlineResult } from '../../src/translation/inline-units'
import { formatHotkey, normalizeHotkey, parseHotkey } from '../../src/translation/input-hotkey'
import { parseGlossaryBulkText } from '../../src/translation/preferences-extra'
import { unwrapFence } from '../../src/translation/transport'
import { TEST_BUNDLE } from '../unit/core/helpers'

const RUNS = process.env.CI || process.env.FC_FULL ? 1_000 : 250

function makeHost(nowFn = () => performance.now()): ControllerHost {
  return {
    document,
    location: window.location,
    MutationObserver,
    performance: { now: nowFn },
    addEventListener: window.addEventListener.bind(window),
    removeEventListener: window.removeEventListener.bind(window),
  }
}

describe('Historical Bug Property Suite (33 Cataloged Bug Classes)', { timeout: 30_000 }, () => {
  afterEach(() => {
    document.body.innerHTML = ''
    document.head.innerHTML = ''
    document.title = ''
    history.replaceState(null, '', '/vuejs/core/issues')
    delete (document as { readyState?: string }).readyState
  })

  it('CORE-MATCH-01: translateRaw preserves whitespace except adjacent full-width punct & collapses internal spaces', () => {
    const ws = fc.string({ unit: fc.constantFrom(' ', '\t', '\n', '\u00a0'), maxLength: 4 })
    fc.assert(
      fc.property(
        ws,
        ws,
        fc.constantFrom('译文', '（译文', '译文：', '——译文', '译文——', '「译文」'),
        (lead, trail, target) => {
          const matcher = createMatcher([['common', { static: { Source: target } }]])
          const actual = matcher.translateRaw(`${lead}Source${trail}`, ['common'])
          const expLead = FULL_PUNCT_START_RE.test(target) ? '' : lead
          const expTrail = FULL_PUNCT_END_RE.test(target) ? '' : trail
          expect(actual).toBe(`${expLead}${target}${expTrail}`)
          expect(normalizeText(`${lead}A  \u00a0\t  B${trail}`)).toBe('A B')
        },
      ),
      { numRuns: RUNS },
    )
  })

  it('CORE-MATCH-02: Prototype-chain lookups & throwing replacers never leak [native code]/[object Object] or crash', () => {
    const table: Record<string, string> = { valid: '有效' }
    fc.assert(
      fc.property(
        fc.constantFrom(
          'constructor',
          'toString',
          'valueOf',
          'hasOwnProperty',
          '__proto__',
          '[object Object]',
          'valid',
        ),
        fc.boolean(),
        (key, shouldThrow) => {
          const matcher = createMatcher([
            [
              'common',
              {
                regexp: [
                  [
                    /^Item (.+)$/,
                    (_, group) => {
                      if (shouldThrow) throw new Error('boom')
                      return String((table as Record<string, unknown>)[group!] ?? group)
                    },
                  ],
                  [/^Item (.+)$/, '备用 $1'],
                ],
              },
            ],
          ])
          const res = matcher.translate(`Item ${key}`, ['common'])
          if (!shouldThrow && (key === 'valid' || key === '[object Object]')) {
            expect(res).toBe(key === 'valid' ? '有效' : '[object Object]')
          } else {
            expect(res).toBe(`备用 ${key}`)
          }
          if (!key.includes('[object Object]')) {
            expect(res).not.toMatch(/\[native code\]|\[object Object\]/)
          }
        },
      ),
      { numRuns: RUNS },
    )
  })

  it('CORE-MATCH-03: Multi-sentence fallback handles double periods without breaking ellipses or exceeding MAX_SENTENCES', () => {
    const sentences = [
      { en: 'First.', zh: '第一句。', canDup: true },
      { en: 'Second!', zh: '第二句！', canDup: true },
      { en: 'Third?', zh: '第三句？', canDup: true },
      { en: 'Loading...', zh: '加载中...', canDup: false },
      { en: 'Next.', zh: 'Part B', canDup: true },
    ]
    const matcher = createMatcher([['common', { static: Object.fromEntries(sentences.map((s) => [s.en, s.zh])) }]])
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            idx: fc.integer({ min: 0, max: sentences.length - 1 }),
            dup: fc.boolean(),
          }),
          { minLength: 2, maxLength: 8 },
        ),
        fc.boolean(),
        (items, includeUnknown) => {
          const rawParts = items.map(({ idx, dup }) => {
            const s = sentences[idx]!
            return s.canDup && dup ? `${s.en}.` : s.en
          })
          if (includeUnknown) rawParts.splice(1, 0, 'Unknown sentence.')
          const joined = rawParts.join(' ')
          const out = matcher.translate(joined, ['common'])
          if (includeUnknown || rawParts.length > 6) {
            expect(out).toBeUndefined()
          } else {
            let expected = ''
            for (const { idx } of items) {
              const zh = sentences[idx]!.zh
              expected += expected && !FULL_PUNCT_END_RE.test(expected) ? ` ${zh}` : zh
            }
            expect(out).toBe(expected)
          }
        },
      ),
      { numRuns: RUNS },
    )
  })

  it('CORE-MATCH-04: Lookup priority (custom > scoped > static > regexp) and bounded cache equivalence', () => {
    fc.assert(
      fc.property(
        fc.record({
          customVal: fc.option(fc.constantFrom('自定义', '  '), { nil: undefined }),
          repoScoped: fc.option(fc.constantFrom('仓库域'), { nil: undefined }),
          issueScoped: fc.option(fc.constantFrom('议题域'), { nil: undefined }),
          staticFirst: fc.option(fc.constantFrom('全局一'), { nil: undefined }),
          staticSecond: fc.option(fc.constantFrom('全局二'), { nil: undefined }),
          maxCacheSize: fc.integer({ min: 1, max: 4 }),
        }),
        fc.array(fc.constantFrom('Alpha', 'Beta', 'Gamma', '12345', 'Count 9'), { minLength: 8, maxLength: 20 }),
        ({ customVal, repoScoped, issueScoped, staticFirst, staticSecond, maxCacheSize }, queries) => {
          const bundle: LocaleBundle = [
            ['common', { static: staticFirst ? { Alpha: staticFirst } : {}, regexp: [[/^Count (\d+)$/, '数量 $1']] }],
            [
              'repository',
              { static: staticSecond ? { Alpha: staticSecond } : {}, scoped: repoScoped ? { Alpha: repoScoped } : {} },
            ],
            ['issues', { scoped: issueScoped ? { Alpha: issueScoped } : {} }],
          ]
          const custom = customVal !== undefined ? { Alpha: customVal } : undefined
          const small = createMatcher(bundle, { custom, maxCacheSize })
          const large = createMatcher(bundle, { custom, maxCacheSize: 5000 })
          const scope: PageKey[] = ['common', 'repository', 'issues']
          for (const q of queries) {
            expect(small.translate(q, scope)).toBe(large.translate(q, scope))
          }
          const expectedAlpha =
            (customVal && customVal.trim() ? customVal : undefined) ??
            issueScoped ??
            repoScoped ??
            staticFirst ??
            staticSecond
          expect(small.translate('Alpha', scope)).toBe(expectedAlpha)
          expect(small.translate('12345', scope)).toBeUndefined()
        },
      ),
      { numRuns: RUNS },
    )
  })

  it('CORE-MATCH-05: Strict compartment isolation between translate() and translateLabel()', () => {
    fc.assert(
      fc.property(fc.constantFrom('bug', 'Bug', 'help wanted', 'CustomLabel'), (input) => {
        const matcher = createMatcher(
          [
            [
              'common',
              {
                static: { bug: '静态虫子', Bug: '静态大虫', CustomLabel: '静态自定义' },
                labels: { bug: '缺陷' },
                labelDescriptions: { 'help wanted': '寻求帮助' },
                listNames: { Bug: '列表虫' },
              },
            ],
          ],
          { custom: { bug: '自定义虫' } },
        )
        expect(matcher.translateLabel(input, 'name')).toBe(input === 'bug' ? '缺陷' : undefined)
        expect(matcher.translateLabel(input, 'description')).toBe(input === 'help wanted' ? '寻求帮助' : undefined)
        expect(matcher.translateLabel(input, 'list')).toBe(input === 'Bug' ? '列表虫' : undefined)
        expect(matcher.translate('help wanted', ['common'])).toBeUndefined()
      }),
      { numRuns: RUNS },
    )
  })

  it('CORE-TABLE-01: Packed/Plain/Merged tables maintain entry equivalence and __proto__ safety', () => {
    const keyArb = fc.oneof(
      fc.string({ minLength: 1, maxLength: 12 }),
      fc.constantFrom('__proto__', 'constructor', 'toString', 'a\u001fb', '0', '1'),
    )
    const valArb = fc.oneof(fc.string({ minLength: 1, maxLength: 12 }), fc.constant('x\u001fy'))
    fc.assert(
      fc.property(fc.array(fc.tuple(keyArb, valArb), { minLength: 1, maxLength: 8 }), (pairs1) => {
        const hasSep = pairs1.some(([k, v]) => k.includes('\u001f') || v.includes('\u001f'))
        const packed = packTable(pairs1)
        if (hasSep) {
          expect(packed).toBeUndefined()
          return
        }
        expect(typeof packed).toBe('string')
        const plain: Record<string, string> = {}
        for (const [k, v] of pairs1) {
          if (!Object.hasOwn(plain, k)) {
            if (k === '__proto__')
              Object.defineProperty(plain, k, { value: v, enumerable: true, writable: true, configurable: true })
            else plain[k] = v
          }
        }
        const mergedPlain = mergeTables([plain, { extra: '额外' }])
        const mergedPacked = mergeTables([packed as unknown as Record<string, string>, { extra: '额外' }])
        expect(tableEntries(mergedPacked)).toEqual(tableEntries(mergedPlain))
        const fn = lookupTable(packed as unknown as Record<string, string>)
        const map = new Map<string, string>()
        addEntries(map, packed as unknown as Record<string, string>)
        expect(fn('constructor')).toBe(map.get('constructor'))
        expect(fn('__proto__')).toBe(map.get('__proto__'))
      }),
      { numRuns: RUNS },
    )
  })

  it('CORE-REIDX-01: RegExpLookup guarantees 100% soundness, order preservation, named/missing groups, and relative-time fidelity', () => {
    const naiveMatch = (rules: readonly RegExpRule[], input: string): string | undefined => {
      for (const [re, rep] of rules) {
        const m = re.exec(input)
        if (!m) continue
        if (typeof rep === 'string') return input.replace(re, rep)
        return rep(m[0] ?? '', ...(m.slice(1) as string[]))
      }
      return undefined
    }
    const atomArb = fc.constantFrom(
      'a',
      'b',
      '1',
      '\\d',
      '[a-c]',
      '[)(]',
      '(?:a|b)',
      '(?<n>\\d+)',
      '(?:foo|bar)',
      'a{00}',
      'a{0b',
      'x?',
    )
    const patternArb = fc
      .tuple(
        fc.array(atomArb, { minLength: 1, maxLength: 4 }),
        fc.constantFrom('', 'i'),
        fc.constantFrom<'none' | 'grouped' | 'ungrouped'>('none', 'grouped', 'ungrouped'),
        fc.constantFrom<'lit' | 'c1' | 'c2' | 'fn'>('lit', 'c1', 'c2', 'fn'),
      )
      .map(([atoms, flags, altKind, repKind]): RegExpRule => {
        let g = 0
        const unique = atoms.map((a) => (a === '(?<n>\\d+)' ? `(?<n${++g}>\\d+)` : a)).join('')
        const raw =
          altKind === 'grouped' ? `^(?:${unique}|alt)$` : altKind === 'ungrouped' ? `^${unique}|alt$` : `^${unique}$`
        const re = new RegExp(raw, flags)
        const rep =
          repKind === 'lit'
            ? `R${atoms.length}`
            : repKind === 'c1'
              ? '$1-hit'
              : repKind === 'c2'
                ? '$1/$2'
                : (m: string) => `F:${m}`
        return [re, rep] as RegExpRule
      })
    const ungroupedRules: readonly RegExpRule[] = [[/^a|alt$/, 'ALT']]
    expect(createRegExpLookup(ungroupedRules).match('xalt')).toBe(naiveMatch(ungroupedRules, 'xalt'))
    expect(naiveMatch(ungroupedRules, 'xalt')).toBe('xALT')

    const specialRules: readonly RegExpRule[] = [
      [/^(\d+) seconds ago$/, '$1 秒前'],
      [/^1 second ago$/, '1 秒前'],
      [/^(\d+) day ago$/, '$1 天前'],
      [/^(?:ab|cd)(\d+)$/, '$1-$2'],
      [/^(?<num>\d+) items?$/, '$1 件'],
    ]
    const sampleInputs = [
      'a',
      'b',
      '1',
      'ab',
      'a1',
      'alt',
      'xalt',
      'b1',
      'x',
      '(',
      ')',
      'A',
      'a{0b',
      'zzz',
      '03 seconds ago',
      '3 second ago',
      '1 seconds ago',
      '1 second ago',
      '65 day ago',
      'ab42',
      'cd7',
      '12 items',
      '1 item',
    ]
    fc.assert(
      fc.property(
        fc.array(patternArb, { minLength: 1, maxLength: 10 }),
        fc.boolean(),
        fc.array(fc.constantFrom(...sampleInputs), { minLength: 4, maxLength: 10 }),
        (genRules, withSpecial, inputs) => {
          const rules: RegExpRule[] = withSpecial ? [...specialRules, ...genRules] : genRules
          const lookup = createRegExpLookup(rules)
          for (const input of inputs) {
            expect(lookup.match(input)).toBe(naiveMatch(rules, input))
          }
          for (const [p] of rules) {
            const hs = headSet(p)
            const lp = literalPrefix(p)
            for (const input of inputs) {
              if (p.test(input)) {
                if (hs) expect(hs.has(input.charAt(0))).toBe(true)
                expect(input.startsWith(lp)).toBe(true)
              }
            }
          }
        },
      ),
      { numRuns: RUNS },
    )
  })

  it('CORE-INLINE-01: PUA slots ignore literal {} / {#} and leaf numeric specificity holds', () => {
    const matcher = createMatcher([
      [
        'common',
        {
          inline: [
            ['Count {} items', '普通 {}'],
            ['Count {#} items', '数字 {}'],
            ['Use {} literal', '字面量命中 {}'],
          ],
        },
      ],
    ])
    fc.assert(
      fc.property(
        fc.constantFrom('1', '42', '1,234', 'abc'),
        fc.boolean(),
        fc.constantFrom('{}', '{#}'),
        (slotVal, isLeaf, literalToken) => {
          document.body.innerHTML = ''
          const host = document.createElement('p')
          const slotEl = document.createElement('span')
          if (isLeaf) slotEl.textContent = slotVal
          else {
            const b = document.createElement('b')
            b.textContent = slotVal
            slotEl.appendChild(b)
          }
          host.append(document.createTextNode('Count '), slotEl, document.createTextNode(' items'))

          const literalHost = document.createElement('p')
          literalHost.id = 'lit'
          literalHost.append(document.createTextNode(`Use ${literalToken} literal`))
          document.body.append(host, literalHost)

          const translator = createTranslator({ matcher, host: makeHost() })
          try {
            translator.start()
            expect(host.querySelector('span')).toBe(slotEl)
            const expectNumeric = isLeaf && /^\d[\d,]*$/.test(slotVal)
            expect(host.textContent).toBe(`${expectNumeric ? '数字' : '普通'} ${slotVal}`)
            expect(literalHost.textContent).toBe(`Use ${literalToken} literal`)
          } finally {
            translator.stop()
          }
          expect(host.textContent).toBe(`Count ${slotVal} items`)
          expect(patternKey('Use {} literal')).toBe(`Use${SLOT}literal`)
          expect(sentenceKey(['Count ', ' items'], [SLOT])).not.toContain(SLOT + SLOT)
          expect(sentenceKey(['Count ', ' items'], [NUM_SLOT])).toContain(NUM_SLOT)
          expect(patternRegExp(/^\{\} \d+$/)).toBeInstanceOf(RegExp)
          expect(splitTemplate('只有一段', 1)).toBeUndefined()
        },
      ),
      { numRuns: RUNS },
    )
  })

  it('CORE-INLINE-02 & CORE-INLINE-03: React node identity conservation & <kbd> word-boundary splitting', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('C', 'G', 'Ctrl', 'Shift', '?'),
        fc.constantFrom('Copilot', 'GitHub', 'Search'),
        (key, word) => {
          const translated = `用 ${word} 聊天请按 ${key}`
          const split = splitByKeys(translated, [key])
          expect(split).toEqual([`用 ${word} 聊天请按 `, ''])
          expect(`${split![0]}${key}${split![1]}`).toBe(translated)

          // Verify node identity conservation around kbd + comments
          document.body.innerHTML = `<p>Press <!--c--><kbd>${key}</kbd> to open ${word}</p>`
          const p = document.querySelector('p')!
          const childrenBefore = [...p.childNodes]
          const matcher = createMatcher([['common', { static: { [`Press ${key} to open ${word}`]: translated } }]])
          const translator = createTranslator({ matcher, host: makeHost() })
          try {
            translator.start()
            expect(document.querySelector('p')).toBe(p)
            expect(p.textContent).toBe(translated)
            expect(p.childNodes).toHaveLength(childrenBefore.length)
            for (let i = 0; i < childrenBefore.length; i++) {
              expect(p.childNodes[i]).toBe(childrenBefore[i])
            }
          } finally {
            translator.stop()
          }
          expect(document.querySelector('p')).toBe(p)
          expect(p.childNodes).toHaveLength(childrenBefore.length)
          for (let i = 0; i < childrenBefore.length; i++) {
            expect(p.childNodes[i]).toBe(childrenBefore[i])
          }
          expect(p.textContent).toBe(`Press ${key} to open ${word}`)
        },
      ),
      { numRuns: RUNS },
    )
  })

  it('CORE-INLINE-04 & CORE-FIT-01: Orphan punctuation avoids digits/user CJK and fit restores whitespace losslessly', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('10', 'User', 'Open'),
        fc.constantFrom(':', '.', ',', '!', '?'),
        fc.constantFrom('30', 'UserB', 'Close'),
        (leftText, punct, rightText) => {
          const prefix = leftText === 'Open' ? 'Contributed to ' : ''
          const html = `<p>${prefix}<a>${leftText}</a>${punct} <a>${rightText}</a></p>`
          document.body.innerHTML = html
          const matcher = createMatcher([
            ['common', { static: { 'Contributed to': '贡献于', Open: '打开', Close: '关闭' } }],
          ])
          const translator = createTranslator({ matcher, host: makeHost() })
          try {
            translator.start()
            const p = document.querySelector('p')!
            if (/^\d+$/.test(leftText) && /^\d+$/.test(rightText) && (punct === ':' || punct === '.')) {
              expect(p.textContent).not.toContain('：')
              expect(p.textContent).not.toContain('。')
            }
            if (leftText === 'Open' && rightText === 'Close' && punct === ',') {
              expect(p.textContent).toBe('贡献于 打开、关闭')
            }
            if (leftText === 'User') {
              expect(p.textContent).not.toMatch(/[：。，！？；、]/)
              if (rightText === 'UserB') expect(p.textContent).toBe(`${leftText}${punct} ${rightText}`)
            }
          } finally {
            translator.stop()
          }
          expect(document.querySelector('p')!.textContent).toBe(`${prefix}${leftText}${punct} ${rightText}`)
        },
      ),
      { numRuns: RUNS },
    )
  })

  it('CORE-REC-01: Revert-fight circuit breaker halts within FIGHT_LIMIT and resets after FIGHT_WINDOW_MS', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 15 }), fc.integer({ min: 0, max: 200 }), (steps, stepMs) => {
        let now = 0
        const store = createRecordStore(() => now)
        const text = document.createTextNode('Open')
        for (let i = 0; i < steps; i++) {
          const src = store.textSource(text)
          if (src === CONTESTED) break
          store.writeText(text, src, '打开')
          now += stepMs
          text.data = 'Open' // page reverts
        }
        // After FIGHT_LIMIT reverts inside window, next textSource returns CONTESTED
        if (steps > FIGHT_LIMIT && steps * stepMs <= FIGHT_WINDOW_MS) {
          expect(store.textSource(text)).toBe(CONTESTED)
        }
        now += FIGHT_WINDOW_MS + 10
        // Advance past window on the SAME store & node: CONTESTED recovers to 'Open'
        expect(store.textSource(text)).toBe('Open')
      }),
      { numRuns: RUNS },
    )
  })

  it('CORE-REC-02: Streaming HTML chunked append disambiguates identical-digit, prefix-trap, and tail appends', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(
          { c1: 'Edit', c2: ' file', translated1: '编辑' },
          { c1: '1', c2: '1', translated1: '一' },
          { c1: 'Webhooks', c2: ' (2)', translated1: 'Webhook' },
          { c1: 'Edit', c2: '…', translated1: '编辑' },
        ),
        ({ c1, c2, translated1 }) => {
          Object.defineProperty(document, 'readyState', { configurable: true, get: () => 'loading' })
          const store = createRecordStore(() => 0)
          const node = document.createTextNode(c1)
          store.writeText(node, c1, translated1)
          if (c1 === 'Webhooks') {
            // React/parser sets original + suffix; must NOT strip 'Webhook' prefix twice
            node.data = `${c1}${c2}`
            expect(store.textSource(node)).toBe(`${c1}${c2}`)
          } else {
            node.data = `${translated1}${c2}`
            const src = store.textSource(node)
            if (c2 === '…') {
              expect(src).toBe(CONTESTED)
              expect(store.peekText(node)).toBe(`${c1}${c2}`)
              store.restoreText(node)
              expect(node.data).toBe(`${c1}${c2}`)
            } else {
              expect(src).toBe(`${c1}${c2}`)
            }
          }
        },
      ),
      { numRuns: RUNS },
    )
  })

  it('CORE-REC-03: Cross-bundle TextOwnership mutual exclusion and scope invalidation', () => {
    const own = textOwnership()
    fc.assert(
      fc.property(fc.constantFrom('Hello world', 'Open'), (raw) => {
        const node = document.createTextNode(raw)
        document.body.appendChild(node)
        own.claim(node, 'web', '模型译文')
        node.data = '模型译文'
        const store = createRecordStore(() => 0)
        expect(store.textSource(node)).toBe(CONTESTED)
        store.writeText(node, raw, '词库译文')
        expect(node.data).toBe('模型译文')
        node.data = raw // page overwrite invalidates stale web claim
        expect(own.ownerOf(node)).toBeUndefined()
        expect(store.textSource(node)).toBe(raw)
        own.release(node, 'web')
        store.clear()
        node.remove()
      }),
      { numRuns: RUNS },
    )
  })

  it('CORE-TIME-01 & CORE-TIME-02: spaceDigits idempotency & DST-aware stripLocalZone', () => {
    fc.assert(
      fc.property(
        fc.string({ unit: fc.constantFrom('0', '1', '9', '年', '月', '天', ' ', 'a'), maxLength: 16 }),
        (s) => {
          const once = spaceDigits(s)
          const twice = spaceDigits(once)
          expect(twice).toBe(once)
          expect(once).not.toMatch(/\d[一-鿿]|[一-鿿]\d/)
        },
      ),
      { numRuns: RUNS },
    )
    const timeMs = Date.parse('2026-10-07T07:06:00Z')
    const winterMs = Date.parse('2026-01-15T12:00:00Z')
    const summerMs = Date.parse('2026-07-15T12:00:00Z')
    expect(zoneOffset('PDT')).toBe(-420)
    expect(zoneOffset('PST')).toBe(-480)
    for (const ms of [winterMs, summerMs]) {
      const offset = -new Date(ms).getTimezoneOffset()
      for (const z of ['PDT', 'PST', 'GMT+8', 'UTC']) {
        const raw = `2026年1月1日 ${z} 12:00`
        expect(stripLocalZone(raw, ms)).toBe(zoneOffset(z) === offset ? '2026年1月1日 12:00' : raw)
      }
    }
    fc.assert(
      fc.property(
        fc.constantFrom('GMT+8', 'GMT+10', 'GMT+1:30', 'GMT+5:30', 'PDT', 'UTC', 'GMT'),
        fc.boolean(),
        (zone, bracketed) => {
          const zToken = bracketed ? `[${zone}]` : zone
          const input = `2026年10月7日 ${zToken} 15:06`
          const out = stripLocalZone(input, timeMs)
          const localOffset = -new Date(timeMs).getTimezoneOffset()
          const isLocal = zoneOffset(zone) === localOffset
          if (isLocal) expect(out).toBe('2026年10月7日 15:06')
          else expect(out).toBe(input)
        },
      ),
      { numRuns: RUNS },
    )
  })

  it('CORE-TIME-03: Custom non-date CJK title is preserved across sync/reset/restore', () => {
    fc.assert(
      fc.property(fc.constantFrom('发布截止日期', '版本 2 发布', 'Close', 'Custom 123'), (customTitle) => {
        document.body.innerHTML = `<relative-time datetime="2026-10-26T02:03:00Z" title="${customTitle}">Jan 1</relative-time>`
        const translator = createTranslator({ matcher: createMatcher(TEST_BUNDLE), host: makeHost() })
        try {
          translator.start()
          expect(document.querySelector('relative-time')!.getAttribute('title')).toBe(customTitle)
        } finally {
          translator.stop()
        }
        expect(document.querySelector('relative-time')!.getAttribute('title')).toBe(customTitle)
      }),
      { numRuns: RUNS },
    )
  })

  it('CORE-SEL-01: compileIgnoreIndex + elementMatches matches native Element.matches & drops invalid selectors', () => {
    const validSelectors = ['.foo', '#bar', '[data-x="1"]', '[data-y^="pre"]', 'span.tag', 'div:not(.skip)']
    fc.assert(
      fc.property(
        fc.subarray(validSelectors, { minLength: 1 }),
        fc.boolean(),
        fc.constantFrom('foo', 'skip', 'other'),
        fc.constantFrom('1', '2'),
        (sels, includeInvalid, cls, dataX) => {
          const probe = document.createElement('div')
          const input = includeInvalid ? [...sels, '[[['] : sels
          const index = compileIgnoreIndex(input, probe)
          expect(index.invalid).toEqual(includeInvalid ? ['[[['] : [])
          const el = document.createElement('span')
          el.className = `${cls} tag`
          el.setAttribute('data-x', dataX)
          el.setAttribute('data-y', 'prefix-ok')
          expect(elementMatches(index, el)).toBe(el.matches(sels.join(', ')))
          const attrSet = compileAttributeRules(
            [
              ['.foo', 'aria-label', /^Open$/, '打开'],
              ['[[[', 'title', /^Close$/, '关闭'],
            ],
            document.createElement('div'),
          )
          expect(attrSet.get('aria-label')).toHaveLength(1)
          expect(attrSet.has('title')).toBe(false)
        },
      ),
      { numRuns: RUNS },
    )
  })

  it('CORE-IGNORE-01 & CORE-IGNORE-02: Re-entry respects hard-skips & dynamic translate-then-ignore converges', () => {
    fc.assert(
      fc.property(fc.constantFrom('true', 'false', ''), (editableVal) => {
        document.body.innerHTML = `<div class="comment-body"><div class="js-suggested-changes-blob"><div class="hdr">Open</div><div class="blob-wrapper">Open</div><div contenteditable="${editableVal}">Open</div></div></div>`
        const translator = createTranslator({ matcher: createMatcher(TEST_BUNDLE), host: makeHost() })
        try {
          translator.start()
          expect(document.querySelector('.hdr')!.textContent).toBe('未解决')
          expect(document.querySelector('.blob-wrapper')!.textContent).toBe('Open')
          const editable = document.querySelector('[contenteditable]')!
          expect(editable.textContent).toBe(editableVal === 'false' ? '未解决' : 'Open')
        } finally {
          translator.stop()
        }

        // Translate-then-ignore via :has()
        document.body.innerHTML = '<section><span>Open</span></section>'
        const t2 = createTranslator({
          matcher: createMatcher([['common', { static: { Open: '打开' }, ignore: ['section:has(.flag)'] }]]),
          host: makeHost(),
        })
        try {
          t2.start()
          expect(document.querySelector('span')!.textContent).toBe('打开')
          document.querySelector('section')!.insertAdjacentHTML('beforeend', '<i class="flag"></i>')
          t2.flush()
          expect(document.querySelector('span')!.textContent).toBe('Open')
        } finally {
          t2.stop()
        }
      }),
      { numRuns: RUNS },
    )
  })

  it('CORE-MEMO-01: PositionMemo reflects reparenting and class changes without invalidation', () => {
    fc.assert(
      fc.property(fc.boolean(), fc.boolean(), fc.boolean(), (inIgnore, toggled, reparentedIgnore) => {
        document.body.innerHTML = '<div id="box"><span></span></div><div id="other"></div>'
        const box = document.getElementById('box')!
        const other = document.getElementById('other')!
        const span = box.firstElementChild!
        if (inIgnore) box.className = 'ignore'
        if (reparentedIgnore) other.className = 'ignore'
        const memo = createPositionMemo((el) => el.closest('.ignore') !== null)
        expect(memo.get(span)).toBe(inIgnore)
        box.className = toggled ? 'ignore' : ''
        // PositionMemo detects class changes along the cached ancestor path automatically
        expect(memo.get(span)).toBe(toggled)
        // Actual DOM reparenting to another container must recompute without invalidate()
        other.appendChild(span)
        expect(memo.get(span)).toBe(reparentedIgnore)
        memo.invalidate()
        expect(memo.get(span)).toBe(reparentedIgnore)
      }),
      { numRuns: RUNS },
    )
  })

  it('CORE-PAGE-01: detectPages rejects prototype keys and handles /users/:user/rename', () => {
    const segArb = fc.oneof(
      fc.constantFrom(
        'constructor',
        '__proto__',
        'toString',
        'valueOf',
        'hasOwnProperty',
        'users',
        'orgs',
        'rename',
        'settings',
        'issues',
        'pulls',
      ),
      fc.string({ unit: fc.constantFrom('a', 'b', '-', '_'), minLength: 1, maxLength: 8 }),
    )
    const validSet = new Set<string>(PAGE_KEYS)
    fc.assert(
      fc.property(
        fc.constantFrom('github.com', 'gist.github.com', 'www.githubstatus.com'),
        fc.array(segArb, { maxLength: 4 }),
        (hostname, segs) => {
          const pages = detectPages({ hostname, pathname: `/${segs.join('/')}`, search: '' })
          expect(pages[0]).toBe('common')
          for (const p of pages) expect(validSet.has(p)).toBe(true)
        },
      ),
      { numRuns: RUNS },
    )
    expect(detectPages({ hostname: 'github.com', pathname: '/users/octocat/rename', search: '' })).toContain('settings')
  })

  it('CORE-TITLE-01: translateTitleText protects user segments even when matching dictionary words or embedded markers', () => {
    const dict: Record<string, string> = {
      Issues: '议题',
      Settings: '设置',
      today: '今天',
      GitHub: 'GitHub',
      Wiki: 'Wiki',
    }
    fc.assert(
      fc.property(fc.constantFrom('Issues', 'Settings', 'Bug · Issue #1 · Notes', 'Custom User Title'), (userTitle) => {
        const full = `${userTitle} · Issue #42 · octo-org/hello-world`
        const out = translateTitleText(full, (s) => dict[s], '/octo-org/hello-world/issues/42', 'github.com')
        expect(out.startsWith(`${userTitle} · `)).toBe(true)
        const profileOut = translateTitleText('Settings · GitHub', (s) => dict[s], '/settings', 'github.com')
        expect(profileOut).toBe('设置 · GitHub')
        const userProfileOut = translateTitleText('today · GitHub', (s) => dict[s], '/today', 'github.com')
        expect(userProfileOut).toBe('today · GitHub')
      }),
      { numRuns: RUNS },
    )
  })

  it('CORE-SENSITIVE-01: isSensitivePath fails closed on slashes/encodings/suffixes and isCollectable drops secrets', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(
          '/settings/tokens',
          '/settings/keys',
          '/settings/billing',
          '/orgs/acme/settings/billing',
          '/login',
        ),
        fc.constantFrom('', '/', '.json', '.html'),
        fc.boolean(),
        (base, suffix, encodeSlash) => {
          const mutated = (encodeSlash ? base.replace('/settings/', '/%73ettings%2F') : `/${base}/`) + suffix
          expect(isSensitivePath(mutated)).toBe(true)
        },
      ),
      { numRuns: RUNS },
    )
    expect(() => isSensitivePath('/settings/%E0%A4%A')).not.toThrow()
    fc.assert(
      fc.property(
        fc.constantFrom(
          'ghp_abc123def456ghi789',
          'github_pat_11ABCDEF0123456789',
          'SHA256:abcdef0123456789abcdef',
          'user@example.com',
          '•••• 4242',
          '192.168.1.1',
          'ab12c-34de5',
        ),
        (secret) => {
          expect(isCollectable(secret)).toBe(false)
        },
      ),
      { numRuns: RUNS },
    )
  })

  it('CORE-TURBO-01: installTurboBridge handles clone-render, visit/load, reset, and forced revisit without getting stuck', () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom('before-render', 'visit', 'load', 'reset'), { minLength: 1, maxLength: 6 }),
        (events) => {
          document.body.innerHTML = '<button>Open</button>'
          const win = window as unknown as BridgeWindow & {
            Turbo?: {
              cache: { clear(): void; exemptPageFromCache(): void }
              visit(u: string, opts?: { action?: 'advance' | 'replace' | 'restore' }): void
            }
          }
          const hadTurbo = 'Turbo' in win
          const prevTurbo = win.Turbo
          let visits = 0
          win.Turbo = {
            cache: { clear() {}, exemptPageFromCache() {} },
            visit(u, opts) {
              visits += 1
              document.dispatchEvent(
                new CustomEvent('turbo:visit', { detail: { url: u, action: opts?.action ?? 'advance' } }),
              )
            },
          }
          const uninstall = installTurboBridge(win)
          const ctrl = createController({
            bundle: TEST_BUNDLE,
            settings: { ...mergeSettings({}), enabled: true },
            customEntries: {},
            isPathExcluded: () => false,
            host: makeHost(),
          })
          const onTranslating = (e: Event) => {
            if (ctrl.translator.active) e.preventDefault()
          }
          window.addEventListener(TURBO_TRANSLATING_EVENT, onTranslating)
          try {
            for (const ev of events) {
              if (ev === 'before-render') {
                document.dispatchEvent(new CustomEvent('turbo:before-render', { detail: { newBody: document.body } }))
              } else if (ev === 'visit') {
                document.dispatchEvent(
                  new CustomEvent('turbo:visit', { detail: { url: location.href, action: 'advance' } }),
                )
              } else if (ev === 'load') {
                document.dispatchEvent(new CustomEvent('turbo:load', { detail: { url: location.href } }))
              } else {
                window.dispatchEvent(new Event(TURBO_RESET_EVENT))
              }
            }
            // Finish any pending visit, then simulate a Turbo cache clone render + reset + forced revisit
            document.dispatchEvent(new CustomEvent('turbo:load', { detail: { url: location.href } }))
            const clone = document.body.cloneNode(true) as HTMLElement
            document.dispatchEvent(new CustomEvent('turbo:before-render', { detail: { newBody: clone } }))
            document.body.replaceWith(clone)
            document.dispatchEvent(new CustomEvent('turbo:load', { detail: { url: location.href } }))
            const beforeReset = visits
            window.dispatchEvent(new Event(TURBO_RESET_EVENT))
            expect(visits).toBe(beforeReset + 1)
            document.dispatchEvent(new CustomEvent('turbo:load', { detail: { url: location.href } }))
            const beforeForced = visits
            window.dispatchEvent(new Event(TURBO_REVISIT_EVENT))
            expect(visits).toBe(beforeForced + 1)
            document.dispatchEvent(new CustomEvent('turbo:load', { detail: { url: location.href } }))
          } finally {
            window.removeEventListener(TURBO_TRANSLATING_EVENT, onTranslating)
            ctrl.dispose()
            uninstall()
            if (hadTurbo) win.Turbo = prevTurbo
            else delete win.Turbo
          }
        },
      ),
      { numRuns: Math.min(RUNS, 250) },
    )

    // Deterministic stale-route epoch check (#274): abandoned route A load cannot overwrite live route B DOM/state
    document.body.innerHTML = '<button>Open</button>'
    history.replaceState(null, '', '/vuejs/core/issues')
    const staleCtrl = createController({
      bundle: TEST_BUNDLE,
      settings: { ...mergeSettings({}), enabled: true },
      customEntries: {},
      isPathExcluded: () => false,
      host: makeHost(),
    })
    try {
      document.dispatchEvent(
        new CustomEvent('turbo:visit', { detail: { url: 'https://github.com/vuejs/core/issues', action: 'advance' } }),
      )
      history.replaceState(null, '', '/vuejs/core/pulls')
      staleCtrl.checkLocation()
      document.dispatchEvent(
        new CustomEvent('turbo:visit', { detail: { url: 'https://github.com/vuejs/core/pulls', action: 'advance' } }),
      )
      document.body.innerHTML = '<button>Open</button>'
      document.dispatchEvent(new CustomEvent('turbo:load', { detail: { url: 'https://github.com/vuejs/core/pulls' } }))
      staleCtrl.translator.flush()
      expect(document.querySelector('button')!.textContent).toBe('开启中')
      document.dispatchEvent(new CustomEvent('turbo:load', { detail: { url: 'https://github.com/vuejs/core/issues' } }))
      staleCtrl.translator.flush()
      expect(staleCtrl.translator.pages).toContain('pulls')
      expect(staleCtrl.translator.pages).not.toContain('issues')
      expect(document.querySelector('button')!.textContent).toBe('开启中')
    } finally {
      staleCtrl.dispose()
    }
  })

  it('SHARED-SETTINGS-01: Glob escaping, idempotent mergeSettings, and safe custom entries JSON import', () => {
    fc.assert(
      fc.property(fc.constantFrom('/org+1/(test)', '/a.b/[c]', '/foo/*/bar'), fc.boolean(), (pattern, sub) => {
        const literalSample = pattern.replace('*', 'seg') + (sub ? '/sub' : '')
        expect(isPathExcluded(literalSample, [pattern])).toBe(true)
        expect(isPathExcluded('/other/path', [pattern])).toBe(false)
      }),
      { numRuns: RUNS },
    )
    fc.assert(
      fc.property(fc.anything(), (raw) => {
        const once = mergeSettings(raw)
        expect(mergeSettings(once)).toEqual(once)
      }),
      { numRuns: RUNS },
    )
    expect(parseCustomEntriesJson('["not-object"]')).toBeUndefined()
    expect(parseCustomEntriesJson('{"a":"  "}')).toBeUndefined()
    expect(previewImport({ Open: '打开' }, { Open: '打开', Close: '关闭' })).toEqual({
      added: [['Close', '关闭']],
      changed: [],
      unchanged: 1,
    })
  })

  it('WEB-INLINE-01 & WEB-BILINGUAL-01: Inline unit bijection & bilingual style/cleanup invariants', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('subtle', 'highlight', 'underline') as fc.Arbitrary<'subtle' | 'highlight' | 'underline'>,
        (variant) => {
          document.body.innerHTML = '<p id="b">Hello <a href="#">world</a> and <strong>team</strong></p>'
          const p = document.getElementById('b')!
          const unit = inlineUnitFor(p.firstChild as Text, { isExcluded: () => false })!
          expect(parseInlineResult('你好 <1>世界</1> 和 <2>团队</2>', unit)).toEqual(['你好 ', '世界', ' 和 ', '团队'])
          expect(parseInlineResult('你好 <2>团队</2> 和 <1>世界</1>', unit)).toBeUndefined()
          expect(parseInlineResult('你好 <1>世界</1> 和 团队', unit)).toBeUndefined()
          expect(parseInlineResult('你好 <1>世界</1> <1>再</1> <2>团队</2>', unit)).toBeUndefined()
          expect(parseInlineResult('你好 <1>世界</1> <3>多</3> <2>团队</2>', unit)).toBeUndefined()
          expect(parseInlineResult('你好 <1>世界</2> 和 <2>团队</1>', unit)).toBeUndefined()
          ensureBilingualStyle(p)
          const line = attachBilingualBlock(p, '你好世界', variant)
          expect(line).toBeDefined()
          expect(document.querySelectorAll(`[${BILINGUAL_ATTR}="1"]`)).toHaveLength(1)
          removeBilingualNode(line)
          expect(document.querySelectorAll(`[${BILINGUAL_ATTR}="1"]`)).toHaveLength(0)
        },
      ),
      { numRuns: RUNS },
    )
  })

  it('WEB-FENCE-01 & WEB-DICT-01: Linear-time unwrapFence & public-suffix dictionary host rejection', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 500 }),
        fc.constantFrom('{"ok":true}', '["a"]', 'hello'),
        fc.boolean(),
        (n, payload, closed) => {
          const fence = '```json\n' + ' '.repeat(n) + payload + (closed ? '\n```' : '')
          const out = unwrapFence(fence)
          expect(out).toBe(closed ? payload : fence.trim())
        },
      ),
      { numRuns: RUNS },
    )
    const timeFence = (len: number): number => {
      const sample = '```json\n' + ' '.repeat(len) + '{"ok":true}'
      let best = Number.POSITIVE_INFINITY
      for (let i = 0; i < 3; i++) {
        const t0 = performance.now()
        expect(unwrapFence(sample)).toBe(sample.trim())
        best = Math.min(best, performance.now() - t0)
      }
      return best
    }
    const t5k = timeFence(5_000)
    const t50k = timeFence(50_000)
    expect(t50k).toBeLessThan(Math.max(t5k * 30, 25))
    fc.assert(
      fc.property(
        fc.constantFrom('com', 'co.uk', 'github.io', 'com.cn', 'vercel.app', 'app.github.io', 'docs.python.org'),
        (host) => {
          const normalized = normalizeDictionaryHost(host)
          if (['com', 'co.uk', 'github.io', 'com.cn', 'vercel.app'].includes(host)) {
            expect(normalized).toBe('')
          } else {
            expect(normalized).toBe(host)
          }
        },
      ),
      { numRuns: RUNS },
    )
  })

  it('WEB-HOTKEY-01 & WEB-BACKUP-01: Hotkey Plus-key round-trip, glossary TSV boundaries & partial backup safety', () => {
    fc.assert(
      fc.property(fc.constantFrom('Tab', 'Ctrl++', 'Ctrl+Shift+Space', 'Alt+T', 'F2'), (hk) => {
        const norm = normalizeHotkey(hk)
        expect(norm).toBeDefined()
        expect(parseHotkey(norm)).toBeDefined()
        expect(formatHotkey(norm!, false)).toBe(norm)
      }),
      { numRuns: RUNS },
    )
    fc.assert(
      fc.property(fc.constantFrom('release\t发行版', 'release =\t发行版'), (row) => {
        expect(parseGlossaryBulkText(row)).toEqual({
          ok: true,
          entries: [{ source: 'release', target: '发行版' }],
        })
      }),
      { numRuns: RUNS },
    )
    expect(parseGlossaryBulkText('release\t')).toEqual({ ok: false, reason: 'invalid', line: 1 })
    const exported = exportConfigBackup({
      ...DEFAULT_TRANSLATION_CONFIG,
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-chat',
    })
    const parsed = parseConfigBackup(exported)
    expect(parsed.ok).toBe(true)
    if (parsed.ok) {
      const plan = planConfigBackupRestore(parsed.config, DEFAULT_TRANSLATION_CONFIG, ['https://api.deepseek.com/*'])
      expect(plan.patch.baseUrl).toBeUndefined()
    }
  })
})
