// @vitest-environment-options { "url": "https://github.com/vuejs/core/issues" }
import fc from 'fast-check'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ControllerHost } from '../../src/core/controller'
import { createController } from '../../src/core/controller'
import { sentenceKey, splitTemplate } from '../../src/core/inline-key'
import { createMatcher } from '../../src/core/matcher'
import { detectPages } from '../../src/core/page'
import { createTranslator } from '../../src/core/translator'
import {
  installTurboBridge,
  TURBO_RESET_EVENT,
  TURBO_REVISIT_EVENT,
  TURBO_TRANSLATING_EVENT,
  type BridgeWindow,
} from '../../src/core/turbo-bridge'
import { inlineUnitFor, parseInlineResult } from '../../src/translation/inline-units'
import { defineFakeRelativeTime, settleTime } from '../unit/core/time-element'
import {
  algTreeArb,
  collectNodeIdentities,
  enumerateBoundedTrees,
  FORMAL_TEST_BUNDLE,
  materializeAlgNode,
  snapshotNode,
  type AlgElement,
} from './algebraic-dom'

const FULL_RUNS = process.env.CI || process.env.FC_FULL ? 10_000 : 1_000
const DOM_RUNS = process.env.CI || process.env.FC_FULL ? 2_000 : 1_000

const IGNORED_SUBTREE_SELECTOR = [
  'code',
  'pre',
  'textarea',
  '[translate="no"]',
  '.notranslate',
  '[contenteditable=""]',
  '[contenteditable="true"]',
  '[data-gcn-ignore]',
  '.user-ignored',
  '.issue-user-content',
  '.blob-code',
  '.blob-code-inner',
  '.blob-wrapper',
].join(', ')

const BOUNDED_TREES = enumerateBoundedTrees()

function mountTree(tree: AlgElement): Element {
  document.body.innerHTML = ''
  const root = materializeAlgNode(document, tree) as Element
  document.body.appendChild(root)
  return root
}

function makeHost(): ControllerHost {
  return {
    document,
    location: window.location,
    MutationObserver,
    performance: { now: () => performance.now() },
    addEventListener: window.addEventListener.bind(window),
    removeEventListener: window.removeEventListener.bind(window),
  }
}

describe('Formal Invariants I1–I6 (Bounded Model Checking + fast-check)', () => {
  beforeAll(defineFakeRelativeTime)

  afterEach(() => {
    vi.useRealTimers()
    document.body.innerHTML = ''
    document.title = ''
    history.replaceState(null, '', '/vuejs/core/issues')
  })

  it(
    `I1 (Round-Trip Identity): Restore(Translate(D)) === D on bounded trees and ${DOM_RUNS} random DOM trees`,
    { timeout: 60_000 },
    async () => {
      const matcher = createMatcher(FORMAL_TEST_BUNDLE)

      const verifyTree = async (tree: AlgElement): Promise<void> => {
        const root = mountTree(tree)
        const hasTime = root.querySelector('relative-time') !== null
        const initialSnap = snapshotNode(root)
        const translator = createTranslator({ matcher, host: makeHost() })
        try {
          translator.start()
          if (hasTime) await settleTime()
        } finally {
          translator.stop()
        }
        if (hasTime) await settleTime()
        expect(snapshotNode(root)).toEqual(initialSnap)
      }

      for (const tree of BOUNDED_TREES) await verifyTree(tree)

      await fc.assert(
        fc.asyncProperty(algTreeArb, async (tree) => {
          await verifyTree(tree)
        }),
        { numRuns: DOM_RUNS },
      )
    },
  )

  it('I2 (Translation Idempotency): Translate(Translate(D)) === Translate(D)', { timeout: 60_000 }, () => {
    const matcher = createMatcher(FORMAL_TEST_BUNDLE)

    const verifyIdempotent = (tree: AlgElement): void => {
      const root = mountTree(tree)
      const translator = createTranslator({ matcher, host: makeHost() })
      try {
        translator.start()
        const afterFirst = snapshotNode(root)
        translator.setMatcher(matcher)
        const afterSecond = snapshotNode(root)
        translator.flush()
        const afterFlush = snapshotNode(root)
        expect(afterSecond).toEqual(afterFirst)
        expect(afterFlush).toEqual(afterFirst)
      } finally {
        translator.stop()
      }
    }

    for (const tree of BOUNDED_TREES) verifyIdempotent(tree)

    fc.assert(
      fc.property(algTreeArb, (tree) => {
        verifyIdempotent(tree)
      }),
      { numRuns: DOM_RUNS },
    )
  })

  it(
    'I3 (Host Reference & Event Conservation): Zero DOM node replacements/destructions and event listeners stay bound',
    { timeout: 60_000 },
    () => {
      const matcher = createMatcher(FORMAL_TEST_BUNDLE)

      const assertSameRefs = (root: Element, expected: readonly Node[]): void => {
        expect(document.body.firstElementChild).toBe(root)
        const liveIds = collectNodeIdentities(root)
        expect(liveIds).toHaveLength(expected.length)
        for (let i = 0; i < expected.length; i++) {
          expect(liveIds[i]).toBe(expected[i])
        }
      }

      const verifyConservation = (tree: AlgElement): void => {
        const root = mountTree(tree)
        const beforeIds = collectNodeIdentities(root)
        const clickCounts = new Map<Element, number>()
        for (const node of beforeIds) {
          if (node.nodeType === 1) {
            const el = node as Element
            el.addEventListener('click', () => clickCounts.set(el, (clickCounts.get(el) ?? 0) + 1))
          }
        }
        const translator = createTranslator({ matcher, host: makeHost() })
        try {
          translator.start()
          assertSameRefs(root, beforeIds)
          translator.setMatcher(matcher)
          assertSameRefs(root, beforeIds)
        } finally {
          translator.stop()
        }
        assertSameRefs(root, beforeIds)

        const liveIds = collectNodeIdentities(root)
        for (const node of liveIds) {
          if (node.nodeType === 1) {
            const el = node as Element
            el.dispatchEvent(new Event('click'))
            expect(clickCounts.get(el)).toBe(1)
          }
        }
      }

      for (const tree of BOUNDED_TREES) verifyConservation(tree)

      fc.assert(
        fc.property(algTreeArb, (tree) => {
          verifyConservation(tree)
        }),
        { numRuns: DOM_RUNS },
      )
    },
  )

  it(
    'I4 (Ignore-Zone Monotonicity): Ignored subtrees never mutate (text or attributes) except valid PR re-entry outside .blob-wrapper',
    { timeout: 60_000 },
    () => {
      const matcher = createMatcher(FORMAL_TEST_BUNDLE)

      const verifyIgnore = (tree: AlgElement): void => {
        const root = mountTree(tree)
        const initialTexts = new Map<Text, string>()
        const initialAttrs = new Map<Element, readonly (readonly [string, string])[]>()
        const recordElement = (el: Element): void => {
          const strictDescendant =
            el.parentElement !== null && el.parentElement.closest(IGNORED_SUBTREE_SELECTOR) !== null
          const explicitExit = el.matches(
            '[translate="no"], .notranslate, [contenteditable=""], [contenteditable="true"], [data-gcn-ignore], .user-ignored, .issue-user-content, .blob-wrapper',
          )
          if (strictDescendant || explicitExit) {
            initialAttrs.set(
              el,
              [...el.attributes].map((a) => [a.name, a.value]),
            )
          }
        }
        recordElement(root)
        const walk = document.createTreeWalker(root, 0x1 | 0x4)
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          if (n.nodeType === 3) {
            const parent = n.parentElement
            if (parent && parent.closest(IGNORED_SUBTREE_SELECTOR) !== null) {
              initialTexts.set(n as Text, (n as Text).data)
            }
          } else if (n.nodeType === 1) {
            recordElement(n as Element)
          }
        }

        const translator = createTranslator({ matcher, host: makeHost() })
        try {
          translator.start()
          expect(document.body.firstElementChild).toBe(root)

          for (const [node, original] of initialTexts) {
            expect(node.data).toBe(original)
          }
          for (const [el, originalAttrs] of initialAttrs) {
            expect([...el.attributes].map((a) => [a.name, a.value])).toEqual(originalAttrs)
          }
          // Verify PR suggestion re-entry translates header while protecting .blob-wrapper
          for (const header of root.querySelectorAll('.js-suggested-changes-blob > .blob-header')) {
            expect(header.textContent).toBe('建议更改')
          }
          for (const codeCell of root.querySelectorAll('.js-suggested-changes-blob > .blob-wrapper')) {
            expect(codeCell.textContent).toBe('Open')
          }
        } finally {
          translator.stop()
        }
      }

      for (const tree of BOUNDED_TREES) verifyIgnore(tree)

      // Dynamic translate-then-ignore via [translate="no"] restores both text and attributes
      document.body.innerHTML = '<div id="dyn"><button aria-label="Open menu">Open</button></div>'
      const dynTranslator = createTranslator({ matcher, host: makeHost() })
      try {
        dynTranslator.start()
        const dynBtn = document.querySelector('#dyn button')!
        expect(dynBtn.textContent).toBe('未解决')
        expect(dynBtn.getAttribute('aria-label')).toBe('打开 menu')
        dynBtn.parentElement!.setAttribute('translate', 'no')
        dynTranslator.flush()
        expect(dynBtn.textContent).toBe('Open')
        expect(dynBtn.getAttribute('aria-label')).toBe('Open menu')
      } finally {
        dynTranslator.stop()
      }

      fc.assert(
        fc.property(algTreeArb, (tree) => {
          verifyIgnore(tree)
        }),
        { numRuns: DOM_RUNS },
      )
    },
  )

  it(
    'I5 (Inline Placeholder Bijection): Core & LLM inline serializers strictly conserve element slots and reject permutations',
    { timeout: 60_000 },
    () => {
      const matcher = createMatcher(FORMAL_TEST_BUNDLE)

      // Deterministic inline slot bijection oracle: requires real core match & exact element conservation
      document.body.innerHTML = '<p id="fixed-inline">View <a href="#1">Open</a> or <a href="#2">Close</a></p>'
      const fixedHost = document.getElementById('fixed-inline')!
      const fixedEls = [...fixedHost.children]
      const fixedTranslator = createTranslator({ matcher, host: makeHost() })
      try {
        fixedTranslator.start()
        expect(fixedHost.children).toHaveLength(2)
        expect(fixedHost.children[0]).toBe(fixedEls[0])
        expect(fixedHost.children[1]).toBe(fixedEls[1])
        expect(fixedHost.firstChild?.nodeValue).toBe('查看 ')
        expect(fixedEls[0]!.nextSibling?.nodeValue).toBe(' 或 ')
      } finally {
        fixedTranslator.stop()
      }
      expect(fixedHost.children[0]).toBe(fixedEls[0])
      expect(fixedHost.children[1]).toBe(fixedEls[1])
      expect(fixedHost.textContent).toBe('View Open or Close')

      // Part A: Core inline sentence slot bijection
      fc.assert(
        fc.property(
          fc.array(
            fc.record({
              before: fc.constantFrom('View ', ' ', 'Fixed '),
              tag: fc.constantFrom<'a' | 'span' | 'strong'>('a', 'span', 'strong'),
              slotText: fc.constantFrom('Open', 'Close', '42', '1,234'),
            }),
            { minLength: 1, maxLength: 4 },
          ),
          fc.constantFrom(' or ', ' and ', ' via '),
          (slots, tail) => {
            document.body.innerHTML = ''
            const host = document.createElement('p')
            const originalEls: Element[] = []
            const texts: string[] = []
            const marks: string[] = []
            for (let i = 0; i < slots.length; i++) {
              const s = slots[i]!
              const prefix = i === 0 ? s.before : tail
              host.appendChild(document.createTextNode(prefix))
              texts.push(prefix)
              const el = document.createElement(s.tag)
              el.textContent = s.slotText
              host.appendChild(el)
              originalEls.push(el)
              marks.push(/^\d[\d,]*$/.test(s.slotText) ? '\ue001' : '\ue000')
            }
            host.appendChild(document.createTextNode(''))
            texts.push('')
            document.body.appendChild(host)

            const translator = createTranslator({ matcher, host: makeHost() })
            try {
              translator.start()

              // Child Element sequence must be strictly reference-identical (bijection)
              expect(host.children).toHaveLength(originalEls.length)
              originalEls.forEach((el, idx) => expect(host.children[idx]).toBe(el))
              const key = sentenceKey(texts, marks)
              const tmpl = matcher.translateInline(key, ['common'])
              if (tmpl !== undefined) {
                const parts = splitTemplate(tmpl, slots.length)
                expect(parts).toBeDefined()
              }
            } finally {
              translator.stop()
            }
            expect(host.children).toHaveLength(originalEls.length)
            originalEls.forEach((el, idx) => expect(host.children[idx]).toBe(el))
          },
        ),
        { numRuns: DOM_RUNS },
      )

      // Part B: Translation LLM inline-units tag bijection & permutation rejection
      fc.assert(
        fc.property(
          fc.record({
            seg0: fc.constantFrom('Click ', 'Open '),
            seg1: fc.constantFrom('here', 'link'),
            seg2: fc.constantFrom(' and ', ' to '),
            seg3: fc.constantFrom('save', 'continue'),
            mutation: fc.constantFrom<'valid' | 'drop' | 'dup' | 'swap' | 'extra'>(
              'valid',
              'drop',
              'dup',
              'swap',
              'extra',
            ),
          }),
          ({ seg0, seg1, seg2, seg3, mutation }) => {
            document.body.innerHTML = `<p>${seg0}<a href="#">${seg1}</a>${seg2}<strong>${seg3}</strong></p>`
            const firstText = document.querySelector('p')!.firstChild as Text
            const unit = inlineUnitFor(firstText, { isExcluded: () => false })!
            expect(unit).toBeDefined()
            if (mutation === 'valid') {
              const out = parseInlineResult('点击 <1>这里</1> 然后 <2>保存</2>', unit)
              expect(out).toEqual(['点击 ', '这里', ' 然后 ', '保存'])
            } else if (mutation === 'drop') {
              expect(parseInlineResult('点击 <1>这里</1> 然后 保存', unit)).toBeUndefined()
            } else if (mutation === 'dup') {
              expect(parseInlineResult('点击 <1>这里</1> <1>再</1> <2>保存</2>', unit)).toBeUndefined()
            } else if (mutation === 'swap') {
              expect(parseInlineResult('点击 <2>保存</2> 然后 <1>这里</1>', unit)).toBeUndefined()
            } else {
              expect(parseInlineResult('点击 <1>这里</1> <3>多</3> <2>保存</2>', unit)).toBeUndefined()
            }
          },
        ),
        { numRuns: FULL_RUNS },
      )
    },
  )

  describe('I6 (Navigation Epoch Linearizability): Turbo/Controller transition traces remain consistent', () => {
    const routes = ['/vuejs/core/issues', '/vuejs/core/pulls', '/settings/profile']
    type Op =
      | 'nav_issues'
      | 'nav_pulls'
      | 'nav_excluded'
      | 'visit_start'
      | 'visit_load'
      | 'visit_abort'
      | 'visit_stale_load'
      | 'clone_render'
      | 'reset'
      | 'disable'
      | 'enable'
    const ops: readonly Op[] = [
      'nav_issues',
      'nav_pulls',
      'nav_excluded',
      'visit_start',
      'visit_load',
      'visit_abort',
      'visit_stale_load',
      'clone_render',
      'reset',
      'disable',
      'enable',
    ]

    const runTrace = (trace: readonly Op[]): void => {
      document.body.innerHTML = '<button>Open</button>'
      history.replaceState(null, '', '/vuejs/core/issues')
      let settings = {
        enabled: true,
        translateTime: true,
        translateTitle: true,
        excludedPaths: ['/settings'],
        language: 'auto' as const,
        uiLanguage: 'auto' as const,
        theme: 'auto' as const,
        uiStyle: 'classic' as const,
      }
      let resetEvents = 0
      let revisitCount = 0
      let visitSeq = 0
      let visiting = false
      let pendingServerRefresh = false
      let cloneActiveWithoutRefresh = false
      let cloneOriginPages: readonly ReturnType<typeof detectPages>[number][] | undefined
      let sawIdleCloneDisable = false
      let sawResetOnTranslatedClone = false
      let activeVisit: { epoch: number; url: string } | undefined
      const abandonedVisits: { epoch: number; url: string }[] = []

      const finishVisit = (): void => {
        if (pendingServerRefresh) {
          const fresh = document.createElement('body')
          fresh.innerHTML = '<button>Open</button>'
          document.body.replaceWith(fresh)
          pendingServerRefresh = false
          cloneActiveWithoutRefresh = false
          cloneOriginPages = undefined
          controller.translator.flush()
        }
        const loadedUrl = activeVisit?.url ?? location.href
        activeVisit = undefined
        visiting = false
        document.dispatchEvent(new CustomEvent('turbo:load', { detail: { url: loadedUrl } }))
      }

      const bridgeWin = window as unknown as BridgeWindow & {
        Turbo?: {
          cache: { clear(): void; exemptPageFromCache(): void }
          visit(url: string, opts?: { action?: 'advance' | 'replace' | 'restore' }): void
        }
      }
      const hadPrevTurbo = 'Turbo' in bridgeWin
      const prevTurbo = bridgeWin.Turbo
      bridgeWin.Turbo = {
        cache: { clear() {}, exemptPageFromCache() {} },
        visit(url, opts) {
          revisitCount += 1
          visiting = true
          pendingServerRefresh = true
          activeVisit = { epoch: ++visitSeq, url }
          document.dispatchEvent(new CustomEvent('turbo:visit', { detail: { url, action: opts?.action ?? 'replace' } }))
        },
      }
      const uninstall = installTurboBridge(bridgeWin)
      const onTranslating = (e: Event) => {
        if (controller.translator.active) e.preventDefault()
      }
      window.addEventListener(TURBO_TRANSLATING_EVENT, onTranslating)
      const controller = createController({
        bundle: FORMAL_TEST_BUNDLE,
        settings,
        customEntries: {},
        isPathExcluded: (p, patterns) => patterns.some((pat) => p.startsWith(pat)),
        onReset: () => {
          resetEvents += 1
          window.dispatchEvent(new Event(TURBO_RESET_EVENT))
        },
        host: makeHost(),
      })

      try {
        for (const op of trace) {
          if (op === 'nav_issues') {
            history.replaceState(null, '', routes[0])
            controller.checkLocation()
          } else if (op === 'nav_pulls') {
            history.replaceState(null, '', routes[1])
            controller.checkLocation()
          } else if (op === 'nav_excluded') {
            const wasActive = controller.translator.active
            history.replaceState(null, '', routes[2])
            controller.checkLocation()
            if (cloneActiveWithoutRefresh && wasActive) sawResetOnTranslatedClone = true
          } else if (op === 'visit_start') {
            visiting = true
            pendingServerRefresh = true
            activeVisit = { epoch: ++visitSeq, url: location.href }
            document.dispatchEvent(
              new CustomEvent('turbo:visit', { detail: { url: location.href, action: 'advance' } }),
            )
          } else if (op === 'visit_load') {
            sawResetOnTranslatedClone = false
            finishVisit()
          } else if (op === 'visit_abort') {
            // Abort previous pending visit (leaving stale completion queued) and start a replacement visit on pulls
            if (activeVisit) abandonedVisits.push(activeVisit)
            history.replaceState(null, '', routes[1])
            controller.checkLocation()
            visiting = true
            pendingServerRefresh = true
            activeVisit = { epoch: ++visitSeq, url: location.href }
            document.dispatchEvent(
              new CustomEvent('turbo:visit', { detail: { url: location.href, action: 'advance' } }),
            )
          } else if (op === 'visit_stale_load') {
            const stale = abandonedVisits.shift()
            if (stale) {
              const livePagesBefore = controller.translator.pages
              document.dispatchEvent(new CustomEvent('turbo:load', { detail: { url: stale.url } }))
              expect(controller.translator.pages).toEqual(livePagesBefore)
            }
          } else if (op === 'clone_render') {
            const wasClone = cloneActiveWithoutRefresh
            const clone = document.body.cloneNode(true) as HTMLElement
            document.dispatchEvent(new CustomEvent('turbo:before-render', { detail: { newBody: clone } }))
            document.body.replaceWith(clone)
            cloneActiveWithoutRefresh = controller.translator.active
            if (!wasClone) cloneOriginPages = cloneActiveWithoutRefresh ? controller.translator.pages : undefined
            else if (!cloneActiveWithoutRefresh) cloneOriginPages = undefined
            sawResetOnTranslatedClone = false
            visiting = false
            document.dispatchEvent(new CustomEvent('turbo:load', { detail: { url: location.href } }))
          } else if (op === 'reset') {
            window.dispatchEvent(new Event(TURBO_REVISIT_EVENT))
          } else if (op === 'disable') {
            const wasActive = controller.translator.active
            const idleClone = cloneActiveWithoutRefresh && !visiting && wasActive
            settings = { ...settings, enabled: false }
            controller.updateSettings(settings)
            if (idleClone) sawIdleCloneDisable = true
            if (cloneActiveWithoutRefresh && wasActive) sawResetOnTranslatedClone = true
          } else {
            settings = { ...settings, enabled: true }
            controller.updateSettings(settings)
          }
        }

        vi.advanceTimersByTime(1)
        if (sawIdleCloneDisable) {
          expect(resetEvents).toBeGreaterThanOrEqual(1)
          if (!visiting && cloneActiveWithoutRefresh) expect(revisitCount).toBeGreaterThanOrEqual(1)
        }

        const isExcluded = location.pathname.startsWith('/settings')
        const expectedActive = settings.enabled && !isExcluded
        if (!expectedActive && cloneActiveWithoutRefresh && sawResetOnTranslatedClone) {
          expect(pendingServerRefresh).toBe(true)
        }

        // Settle any pending Turbo revisit / navigation to verify post-navigation convergence
        if (visiting || pendingServerRefresh) {
          finishVisit()
          controller.checkLocation()
        }

        expect(controller.translator.active).toBe(expectedActive)
        const pages = detectPages(window.location)
        expect(controller.translator.pages).toEqual(pages)
        controller.translator.flush()
        const btnText = document.querySelector('button')!.textContent
        if (!expectedActive) {
          expect(cloneActiveWithoutRefresh).toBe(false)
          expect(btnText).toBe('Open')
        } else if (!cloneActiveWithoutRefresh) {
          expect(btnText).toBe(pages.includes('issues') ? '未解决' : '打开')
        } else {
          expect(btnText).toBe(cloneOriginPages?.includes('issues') ? '未解决' : '打开')
        }
        // Live route probe verifies controller translates new mutations according to current pages even after clone renders
        const routeProbe = document.createElement('span')
        routeProbe.id = 'route-probe'
        routeProbe.textContent = 'Open'
        document.body.appendChild(routeProbe)
        controller.translator.flush()
        expect(routeProbe.textContent).toBe(!expectedActive ? 'Open' : pages.includes('issues') ? '未解决' : '打开')
        routeProbe.remove()
      } finally {
        controller.dispose()
        window.removeEventListener(TURBO_TRANSLATING_EVENT, onTranslating)
        uninstall()
        if (hadPrevTurbo) bridgeWin.Turbo = prevTurbo
        else delete bridgeWin.Turbo
      }
    }

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    })

    it('covers all bounded traces and known navigation sequences', { timeout: 60_000 }, () => {
      // Exhaustive bounded trace check: all length-3 sequences over representative subset
      const coreOps: readonly Op[] = [
        'nav_issues',
        'nav_excluded',
        'visit_start',
        'visit_load',
        'visit_abort',
        'clone_render',
        'disable',
      ]
      for (const a of coreOps) {
        for (const b of coreOps) {
          for (const c of coreOps) {
            runTrace([a, b, c])
          }
        }
      }

      runTrace(['visit_start', 'clone_render', 'nav_pulls', 'disable', 'visit_load', 'nav_issues'])
      runTrace(['clone_render', 'nav_pulls', 'disable', 'visit_start', 'visit_load'])
    })

    // Keep the full CI sample count within the per-test timeout under coverage.
    const batchSize = 1_000
    const batches = Array.from({ length: Math.ceil(FULL_RUNS / batchSize) }, (_, i) => ({
      first: i * batchSize + 1,
      last: Math.min((i + 1) * batchSize, FULL_RUNS),
    }))
    it.each(batches)('checks random traces $first–$last', { timeout: 60_000 }, ({ first, last }) => {
      fc.assert(
        fc.property(fc.array(fc.constantFrom(...ops), { minLength: 1, maxLength: 12 }), (trace) => {
          runTrace(trace)
        }),
        { numRuns: last - first + 1 },
      )
    })
  })
})
