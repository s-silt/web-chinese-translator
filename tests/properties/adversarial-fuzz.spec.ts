// @vitest-environment-options { "url": "https://github.com/vuejs/core/pulls" }
import v8 from 'node:v8'
import vm from 'node:vm'
import fc from 'fast-check'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { createMatcher } from '../../src/core/matcher'
import { createTranslator, type TranslatorHost } from '../../src/core/translator'
import type { LocaleBundle } from '../../src/core/types'
import { defineFakeRelativeTime, settleTime } from '../unit/core/time-element'

const STRESS_BUNDLE: LocaleBundle = [
  [
    'common',
    {
      static: {
        Open: '打开',
        Close: '关闭',
        Copy: '复制',
        Issues: '议题',
        Comments: '评论',
        'Suggested change': '建议更改',
        'Updated 3 days ago': '3 天前更新',
      },
      regexp: [
        [/^(\d+) comments?$/, '$1 条评论'],
        [/^(\d+) seconds? ago$/, '$1 秒前'],
      ],
      inline: [
        ['View {} or {}', '查看 {} 或 {}'],
        ['Count {#} items', '共 {#} 项'],
      ],
      ignore: ['.user-ignored'],
      attributeRules: [['[data-attr-target]', 'aria-label', /^Open (.*)$/, '打开 $1']],
    },
  ],
  ['pulls', { scoped: { Open: '开启中' } }],
]

function makeHost(): TranslatorHost {
  return {
    document,
    location: window.location,
    MutationObserver,
    performance: { now: () => performance.now() },
  }
}

function quantile(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) return 0
  const idx = Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * q))
  return sorted[idx]!
}

const COV_SCALE =
  Number(process.env.PERF_SCALE) ||
  (process.env.NODE_V8_COVERAGE ||
  process.env.VITEST_V8_COVERAGE ||
  process.env.npm_lifecycle_event === 'coverage' ||
  process.argv.some((a) => a.includes('coverage'))
    ? 3
    : 1)

describe('Hostile Real-World DOM Stress & Adversarial Fuzzing Suite', () => {
  beforeAll(defineFakeRelativeTime)
  let activeTranslator: ReturnType<typeof createTranslator> | undefined

  afterEach(() => {
    activeTranslator?.stop()
    activeTranslator = undefined
    document.body.innerHTML = ''
    history.replaceState(null, '', '/vuejs/core/pulls')
  })

  it('Stress 1: Streaming LLM token storm (120 rapid slices) stays <4ms p95 without dropping tokens or touching active editors', () => {
    document.body.innerHTML = `
      <main>
        <p id="assistant-stream"></p>
        <textarea id="prompt-box">Keep typing prompt Open</textarea>
        <div id="rich-ed" contenteditable="true">Draft Open Close</div>
      </main>
    `
    const ta = document.getElementById('prompt-box') as HTMLTextAreaElement
    ta.setSelectionRange(5, 11)
    const rich = document.getElementById('rich-ed')!
    const stream = document.getElementById('assistant-stream')!

    const translator = (activeTranslator = createTranslator({
      matcher: createMatcher(STRESS_BUNDLE),
      host: makeHost(),
    }))
    try {
      translator.start()

      const textNode = document.createTextNode('T0 ')
      let expectedTextData = 'T0 '
      const expectedCodes: { el: Element; text: string }[] = []
      let buttonCount = 0
      stream.appendChild(textNode)
      translator.flush()

      const sliceTimes: number[] = []
      for (let i = 1; i <= 120; i++) {
        const t0 = performance.now()
        if (i % 20 === 0) {
          const btn = document.createElement('button')
          btn.textContent = 'Close'
          stream.appendChild(btn)
          buttonCount += 1
        } else if (i % 15 === 0) {
          const code = document.createElement('code')
          const tok = `tok_${i} `
          code.textContent = tok
          stream.appendChild(code)
          expectedCodes.push({ el: code, text: tok })
        } else {
          const tok = `tok_${i} `
          textNode.data += tok
          expectedTextData += tok
        }
        translator.flush()
        sliceTimes.push(performance.now() - t0)
      }

      sliceTimes.sort((a, b) => a - b)
      const medianMs = quantile(sliceTimes, 0.5)
      const p95Ms = quantile(sliceTimes, 0.95)
      expect(medianMs).toBeLessThan(2 * COV_SCALE)
      expect(p95Ms).toBeLessThan(4 * COV_SCALE)

      // Verify exact streamed text, untouched code nodes, translated buttons, and untouched editors
      expect(textNode.data).toBe(expectedTextData)
      for (const { el, text } of expectedCodes) {
        expect(el.parentElement).toBe(stream)
        expect(el.textContent).toBe(text)
      }
      expect(stream.querySelectorAll('button')).toHaveLength(buttonCount)
      expect(ta.value).toBe('Keep typing prompt Open')
      expect(ta.selectionStart).toBe(5)
      expect(ta.selectionEnd).toBe(11)
      expect(rich.textContent).toBe('Draft Open Close')
    } finally {
      translator.stop()
    }
  })

  it('Stress 2: 20,000+ node GitHub PR diff translates in <50ms (0 Long Tasks) while keeping code untouched', () => {
    const matcher = createMatcher(STRESS_BUNDLE)
    const rowHtml =
      '<tr>' +
      '<td class="blob-num" data-line-number="1"></td>' +
      '<td class="blob-code blob-code-inner"><code><span>Open</span> <span>Close</span> <span>const x = 1;</span></code></td>' +
      '<td class="blob-num" data-line-number="2"></td>' +
      '<td class="blob-code blob-code-inner"><code><span>Issues</span> <span>Copy</span></code></td>' +
      '</tr>'
    // Warm up JIT on a 50-row diff before timing the 20,000+ node PR diff
    document.body.innerHTML = `<main><button>Open</button><table><tbody>${rowHtml.repeat(50)}</tbody></table></main>`
    const warmup = createTranslator({ matcher, host: makeHost() })
    try {
      warmup.start()
    } finally {
      warmup.stop()
    }

    const headerBar =
      '<div class="file-header"><button id="pr-open-btn">Open</button><span id="pr-comments">3 comments</span></div>'
    const html = `<main>${headerBar}<table><tbody>${rowHtml.repeat(1200)}</tbody></table></main>`
    document.body.innerHTML = html

    let nodeCount = 0
    const walker = document.createTreeWalker(document.body, 0x1 | 0x4)
    while (walker.nextNode()) nodeCount++
    expect(nodeCount).toBeGreaterThanOrEqual(20_000)

    const timings: number[] = []
    let finalTranslator: ReturnType<typeof createTranslator> | undefined
    try {
      for (let run = 0; run < 6; run++) {
        if (run > 0) document.body.innerHTML = html
        const translator = (activeTranslator = finalTranslator = createTranslator({ matcher, host: makeHost() }))
        const t0 = performance.now()
        translator.start()
        timings.push(performance.now() - t0)
        if (run < 5) translator.stop()
      }
      const elapsedMs = Math.min(...timings)

      expect(elapsedMs).toBeLessThan(50 * COV_SCALE)
      expect(document.getElementById('pr-open-btn')!.textContent).toBe('开启中')
      expect(document.getElementById('pr-comments')!.textContent).toBe('3 条评论')
      expect(document.querySelector('td.blob-code code span')!.textContent).toBe('Open')
    } finally {
      finalTranslator?.stop()
    }
    expect(document.getElementById('pr-open-btn')!.textContent).toBe('Open')
    expect(document.getElementById('pr-comments')!.textContent).toBe('3 comments')
  })

  it('Stress 3: React/Turbo sibling mutations, Primer ShadowRoot <relative-time>, and attribute-rules round-trip cleanly', async () => {
    document.body.innerHTML =
      '<div id="hyd">View <a id="a1" href="#">Open</a> or <span id="s1">42</span></div>' +
      '<button id="attr-btn" data-attr-target="1" aria-label="Open menu">Close</button>' +
      '<span id="plain-title" title="Open">Close</span>' +
      '<relative-time id="rt1" datetime="2026-10-26T02:03:00Z" title="2026年10月26日 [GMT+8] 10:03">Oct 26, 2026</relative-time>'

    const hyd = document.getElementById('hyd')!
    const a1 = document.getElementById('a1')!
    const s1 = document.getElementById('s1')!
    const attrBtn = document.getElementById('attr-btn')!
    const plainTitle = document.getElementById('plain-title')!
    const beforePlainTitle = plainTitle.getAttribute('title')
    const rt1 = document.getElementById('rt1')!
    const expectStripped = -new Date(Date.parse('2026-10-26T02:03:00Z')).getTimezoneOffset() === 480

    const translator = (activeTranslator = createTranslator({
      matcher: createMatcher(STRESS_BUNDLE),
      host: makeHost(),
    }))
    try {
      translator.start()
      await settleTime()

      expect(attrBtn.getAttribute('aria-label')).toBe('打开 menu')
      expect(attrBtn.textContent).toBe('关闭')
      expect(plainTitle.getAttribute('title')).toBe('开启中')
      expect(rt1.getAttribute('lang')).toBe('zh-CN')
      expect(rt1.getAttribute('title')).toBe(
        expectStripped ? '2026 年 10 月 26 日 10:03' : '2026 年 10 月 26 日 [GMT+8] 10:03',
      )
      expect(document.getElementById('a1')).toBe(a1)
      expect(document.getElementById('s1')).toBe(s1)

      // Simulate React framework insertBefore / removeChild around translated inline siblings without NotFoundError
      const marker = document.createElement('i')
      marker.textContent = 'Close'
      expect(() => hyd.insertBefore(marker, a1)).not.toThrow()
      translator.flush()
      expect(marker.textContent).toBe('关闭')
      expect(() => hyd.removeChild(marker)).not.toThrow()
      expect(() => hyd.removeChild(s1)).not.toThrow()
      translator.flush()
      expect(() => hyd.appendChild(s1)).not.toThrow()
      translator.flush()
    } finally {
      translator.stop()
    }
    // Exact restoration on static attributes is checked synchronously before autonomous web-component writes
    expect(attrBtn.getAttribute('aria-label')).toBe('Open menu')
    expect(attrBtn.textContent).toBe('Close')
    expect(plainTitle.getAttribute('title')).toBe(beforePlainTitle)
    expect(rt1.hasAttribute('lang')).toBe(false)
    expect(a1.textContent).toBe('Open')
    expect(s1.textContent).toBe('42')
    await settleTime()
    expect(rt1.getAttribute('title')).toBe('Oct 26, 2026, 10:03 AM GMT+8')
  })

  it('Stress 4: 100 consecutive SPA route transitions without stop() retain 0 disconnected subtrees', async () => {
    const detachedRefs: WeakRef<Element>[] = []
    async function runTransitions(): Promise<void> {
      const translator = createTranslator({ matcher: createMatcher(STRESS_BUNDLE), host: makeHost() })
      try {
        translator.start()

        for (let i = 0; i < 100; i++) {
          history.replaceState(null, '', `/vuejs/core/pulls?page=${i}`)
          const prev = document.querySelector('main')
          if (prev) detachedRefs.push(new WeakRef(prev))

          const main = document.createElement('main')
          const btn = document.createElement('button')
          btn.setAttribute('data-attr-target', '1')
          btn.setAttribute('aria-label', 'Open diff')
          btn.textContent = 'Open'
          const rt = document.createElement('relative-time')
          rt.setAttribute('datetime', '2026-10-26T02:03:00Z')
          rt.setAttribute('title', '2026年10月26日 GMT+8 10:03')
          rt.textContent = 'Oct 26'
          main.append(btn, rt)

          if (prev) prev.replaceWith(main)
          else document.body.appendChild(main)
          translator.flush()
        }
      } finally {
        translator.stop()
      }
    }
    await runTransitions()

    expect(detachedRefs).toHaveLength(99)

    const bunGc = (globalThis as { Bun?: { gc?: (sync?: boolean) => void } }).Bun?.gc
    let nodeGc = (globalThis as { gc?: (opts?: { type?: 'major' | 'minor'; execution?: 'sync' | 'async' }) => void }).gc
    if (!bunGc && !nodeGc) {
      v8.setFlagsFromString('--expose_gc')
      nodeGc = vm.runInNewContext('gc') as typeof nodeGc
    }
    const fullGc = bunGc ? () => bunGc(true) : nodeGc ? () => nodeGc({ type: 'major', execution: 'sync' }) : undefined
    expect(fullGc).toBeDefined()

    for (let round = 0; round < 3; round++) {
      fullGc!()
      await new Promise((r) => setTimeout(r, 0))
    }
    fullGc!()
    const alive = detachedRefs.map((ref, idx) => (ref.deref() !== undefined ? idx : -1)).filter((idx) => idx >= 0)
    expect(alive).toEqual([])
  })

  it('Stress 5: Adversarial Unicode, lone surrogates, regex near-misses, 100KB prose, and 2,500-deep inline nesting never throw or overflow', () => {
    const matcher = createMatcher(STRESS_BUNDLE)
    const hostileStrings = [
      '\u200BOpen',
      '\uFEFFOpen\uFEFF',
      '👨‍👩‍👧‍👦',
      '\u202EOpen\u202C',
      'Open\uD800',
      '\uDC00Close',
      '\uDC00\uD800Open',
      '03 seconds ago',
      '1 seconds ago',
      '3 second ago',
      '999999999999 comments!',
    ]

    fc.assert(
      fc.property(fc.array(fc.constantFrom(...hostileStrings), { minLength: 1, maxLength: 6 }), (parts) => {
        const joined = parts.join(' ')
        expect(() => matcher.translate(joined, ['common', 'pulls'])).not.toThrow()
        expect(() => matcher.translateRaw(joined, ['common', 'pulls'])).not.toThrow()

        document.body.innerHTML = ''
        const p = document.createElement('p')
        for (const part of parts) {
          const span = document.createElement('span')
          span.textContent = part
          p.appendChild(span)
        }
        document.body.appendChild(p)
        const tr = createTranslator({ matcher, host: makeHost() })
        try {
          tr.start()
          tr.flush()
        } finally {
          tr.stop()
        }
        expect(p.textContent).toBe(parts.join(''))
      }),
      { numRuns: process.env.FC_FULL ? 1_000 : 250 },
    )

    // 100 KB single text node fast-path
    const huge = 'word '.repeat(20_500)
    expect(huge.length).toBeGreaterThan(100_000)
    expect(matcher.translate(huge, ['common', 'pulls'])).toBeUndefined()
    document.body.innerHTML = `<p id="huge">${huge}</p>`
    const hugeTranslator = createTranslator({ matcher, host: makeHost() })
    try {
      const tHuge0 = performance.now()
      hugeTranslator.start()
      const hugeMs = performance.now() - tHuge0
      expect(hugeMs).toBeLessThan(20 * COV_SCALE)
    } finally {
      hugeTranslator.stop()
    }
    expect(document.getElementById('huge')!.textContent).toBe(huge)

    // 2,500-deep nested inline DOM chain: iterative walkers prevent stack overflow & O(D^2) blowup
    document.body.innerHTML = ''
    const hostP = document.createElement('p')
    let cur: Element = hostP
    const tags = ['a', 'span', 'strong'] as const
    for (let d = 0; d < 2_500; d++) {
      const next = document.createElement(tags[d % 3]!)
      cur.appendChild(next)
      cur = next
    }
    cur.appendChild(document.createTextNode('Open'))
    document.body.appendChild(hostP)

    const deepTranslator = createTranslator({ matcher, host: makeHost() })
    try {
      const tDeep0 = performance.now()
      deepTranslator.start()
      const deepMs = performance.now() - tDeep0
      expect(deepMs).toBeLessThan(100 * COV_SCALE)
      expect(cur.textContent).toBe('开启中')
    } finally {
      deepTranslator.stop()
    }
    expect(cur.textContent).toBe('Open')
  })
})
