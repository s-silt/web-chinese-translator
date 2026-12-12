// @vitest-environment-options { "url": "https://github.com/vuejs/core/issues" }
import { afterEach, expect, it, vi } from 'vitest'
import { createTranslator } from '../../../src/core/translator'
import { smallOverlayNodes } from '../../../src/core/opening-overlay'
import { createDomEngine } from '../../../src/translation/dom'
import { openedTextsFit, tryReplaceTexts, tryReplaceTextUnit } from '../../../src/translation/layout'
import { fixedUiContext, isFixedExcludedElement } from '../../../src/translation/sites'
import { testMatcher } from '../core/helpers'

afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

function opening(trusted = true, state = 'open'): Event {
  return Object.assign(new Event('beforetoggle', { cancelable: true }), { isTrusted: trusted, newState: state })
}

it('shares ancestor reads in one visible snapshot and remeasures on write and after rollback', () => {
  const panel = document.body.appendChild(document.createElement('section'))
  panel.style.display = 'flex'
  const buttons = Array.from({ length: 4 }, (_, i) => {
    const button = panel.appendChild(document.createElement('button'))
    button.textContent = String(i)
    vi.spyOn(button, 'getBoundingClientRect').mockReturnValue(new DOMRect(i * 24, 0, 20, 20))
    return button
  })
  const changes = buttons.map((button, i) => ({
    node: button.firstChild as Text,
    source: String(i),
    translated: 'long',
  }))
  const width = vi.fn(() => (changes.some((change) => change.node.data === 'long') ? 140 : 100))
  Object.defineProperties(panel, { clientWidth: { value: 100 }, scrollWidth: { get: width } })
  const bounds = vi.spyOn(panel, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 20))
  vi.spyOn(Range.prototype, 'getBoundingClientRect').mockImplementation(function (this: Range) {
    return new DOMRect(buttons.indexOf(this.startContainer as HTMLButtonElement) * 24 + 2, 2, 10, 10)
  })
  const style = vi.spyOn(globalThis, 'getComputedStyle')
  expect(openedTextsFit(changes)).toBe(true)
  expect(style.mock.calls.filter((call) => call[0] === panel)).toHaveLength(1)
  expect(style.mock.calls.some((call) => buttons.includes(call[0] as HTMLButtonElement))).toBe(false)
  expect(width).toHaveBeenCalledTimes(1)
  expect(bounds).toHaveBeenCalledTimes(1)
  expect(tryReplaceTextUnit(changes)).toBe(false)
  expect(changes.map((change) => change.node.data)).toEqual(['0', '1', '2', '3'])
  expect(width.mock.results.some((result) => result.value === 140)).toBe(true)
  width.mockClear()
  expect(openedTextsFit(changes)).toBe(true)
  expect(width).toHaveBeenCalledTimes(1)
  const direct = vi.spyOn(buttons[0]!, 'matches')
  expect(fixedUiContext(buttons[0]!)).toBe(true)
  expect(direct).not.toHaveBeenCalled()
  panel.className = 'markdown-body'
  expect(isFixedExcludedElement(buttons[0]!)).toBe(true)
})

it.each(['fit', 'clip', 'cancel', 'edited'] as const)(
  'defers geometry of a closed native dialog and respects its visible outcome (%s)',
  async (outcome) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    vi.spyOn(document, 'readyState', 'get').mockReturnValue('complete')
    const engine = createDomEngine({
      fixedEnabled: () => true,
      autoEnabled: () => false,
      targetLanguage: () => 'zh-CN',
      translateFixed: (text) => (text === 'Cancel' ? '取消' : undefined),
      onAutoBatch() {},
    })
    engine.start()
    try {
      const wrapper = document.body.appendChild(document.createElement('section'))
      const panel = wrapper.appendChild(document.createElement('dialog'))
      panel.style.display = 'none'
      const button = panel.appendChild(document.createElement('button'))
      const node = button.appendChild(document.createTextNode('Cancel'))
      const width = vi.fn(() => (panel.open && outcome === 'clip' && node.data === '取消' ? 120 : 40))
      Object.defineProperties(button, { clientWidth: { value: 40 }, scrollWidth: { get: width } })
      if (outcome === 'cancel') {
        // Installed by a later capture listener, after the translator registered its at-target work.
        wrapper.addEventListener(
          'beforetoggle',
          () => {
            panel.addEventListener('beforetoggle', (event) => event.preventDefault(), { once: true })
          },
          { capture: true, once: true },
        )
      }
      expect(panel.dispatchEvent(opening())).toBe(outcome !== 'cancel')
      expect(node.data).toBe('取消')
      expect(width).not.toHaveBeenCalled()
      if (outcome !== 'cancel') {
        panel.open = true
        panel.style.display = 'block'
      }
      if (outcome === 'edited') node.data = 'New source'
      await Promise.resolve()
      expect(node.data).toBe(outcome === 'fit' ? '取消' : outcome === 'edited' ? 'New source' : 'Cancel')
      if (outcome === 'fit' || outcome === 'clip') expect(width).toHaveBeenCalled()
    } finally {
      engine.dispose()
    }
  },
)

it('keeps normal geometry for mixed roots and visible panels, deduplicates nodes and preserves stale sources', () => {
  const panel = document.body.appendChild(document.createElement('dialog'))
  panel.style.display = 'none'
  const button = panel.appendChild(document.createElement('button'))
  const inside = button.appendChild(document.createTextNode('A'))
  const outside = document.body.appendChild(document.createElement('button')).appendChild(document.createTextNode('B'))
  const width = vi.fn(() => 0)
  Object.defineProperty(button, 'scrollWidth', { get: width })
  const scope = { root: panel, nodes: new Set<Node>([inside, outside]), active: () => true }
  const first = { node: inside, source: 'A', translated: '甲' }
  const second = { node: outside, source: 'B', translated: '乙' }
  expect(tryReplaceTexts([first, first, { ...second, source: 'stale' }], scope)).toEqual([true, false, false])
  expect(width).not.toHaveBeenCalled()
  expect(outside.data).toBe('B')
  inside.data = 'A'
  expect(tryReplaceTexts([first, second], scope)).toEqual([true, true])
  expect(width).toHaveBeenCalled()
  width.mockClear()
  panel.style.display = 'block'
  inside.data = 'A'
  expect(tryReplaceTexts([first], scope)).toEqual([true])
  expect(width).toHaveBeenCalled()
})

it('undoes only its own writes if the opening lifetime ends during a text setter', () => {
  const root = document.body.appendChild(document.createElement('dialog'))
  root.style.display = 'none'
  const a = root.appendChild(document.createTextNode('A'))
  const b = root.appendChild(document.createTextNode('B'))
  let current = 'A'
  let active = true
  Object.defineProperty(a, 'data', {
    get: () => current,
    set(value: string) {
      current = value
      if (value === '甲') {
        b.data = 'author'
        active = false
      }
    },
  })
  const scope = { root, nodes: new Set<Node>([a, b]), active: () => active }
  expect(
    tryReplaceTexts(
      [
        { node: a, source: 'A', translated: '甲' },
        { node: b, source: 'B', translated: '乙' },
      ],
      scope,
    ),
  ).toEqual([false, false])
  expect(a.data).toBe('A')
  expect(b.data).toBe('author')
})

it('bounds the inspection itself and never reads protected text or computes its style', () => {
  const root = document.createElement('dialog')
  root.innerHTML = '<button>Cancel</button><code>protected</code>'
  document.body.append(root)
  const code = root.lastElementChild!
  const raw = code.firstChild!
  Object.defineProperty(raw, 'length', {
    get() {
      throw new Error('read protected code')
    },
  })
  const computed = vi.spyOn(window, 'getComputedStyle')
  expect(smallOverlayNodes(root, (el) => el === code, true)).toEqual([
    root,
    root.firstElementChild,
    root.firstElementChild!.firstChild,
  ])
  expect(computed.mock.calls.some((call) => call[0] === code)).toBe(false)
  code.innerHTML = '<span>source</span>'
  expect(smallOverlayNodes(root, (el) => el === code, true)).toBeUndefined()
})

for (const engine of ['site', 'fixed'] as const) {
  it(
    engine + ' handles a trusted small opening at target, respects cancellation and leaves all background work queued',
    async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
      vi.spyOn(document, 'readyState', 'get').mockReturnValue('complete')
      const translator =
        engine === 'site'
          ? createTranslator({ matcher: testMatcher(), host: window })
          : createDomEngine({
              fixedEnabled: () => true,
              autoEnabled: () => false,
              targetLanguage: () => 'zh-CN',
              translateFixed: (text) => (text === 'Cancel' ? '取消' : undefined),
              onAutoBatch() {},
            })
      translator.start()
      const controls = (count = 1): HTMLDialogElement => {
        const dialog = document.createElement('dialog')
        dialog.innerHTML = '<button>Cancel</button>'.repeat(count)
        document.body.append(dialog)
        return dialog
      }
      try {
        const panel = controls()
        const node = panel.firstElementChild!.firstChild!
        const background = controls(40)
        background.dispatchEvent(opening())
        expect(background.firstElementChild!.textContent).toBe('Cancel')
        panel.dispatchEvent(opening(false))
        panel.dispatchEvent(opening(true, 'closed'))
        expect(node.nodeValue).toBe('Cancel')
        panel.addEventListener('beforetoggle', (event) => event.preventDefault(), { once: true })
        expect(panel.dispatchEvent(opening())).toBe(false)
        expect(node.nodeValue).toBe('Cancel')
        const ancestors = vi.spyOn(panel.firstElementChild!, 'closest')
        panel.dispatchEvent(opening())
        expect(node.nodeValue).toBe('取消')
        if (engine === 'site') {
          expect(ancestors.mock.calls.some(([selector]) => selector.includes('data-lexical-editor'))).toBe(false)
        }
        ancestors.mockRestore()
        panel.open = true // Happy DOM event fixture; native showModal() sets this after dispatch.
        expect(panel.firstElementChild!.firstChild).toBe(node)
        expect(background.firstElementChild!.textContent).toBe('Cancel')
        if ('flush' in translator) translator.flush()
        await vi.runAllTimersAsync()
        expect([...background.children].every((child) => child.textContent === '取消')).toBe(true)
        translator.stop()
        expect(node.nodeValue).toBe('Cancel')
        const stopped = controls()
        stopped.dispatchEvent(opening())
        expect(stopped.textContent).toBe('Cancel')
      } finally {
        if ('dispose' in translator) translator.dispose()
        else translator.stop()
      }
    },
  )

  it(
    engine + ' defers CSS-hidden, inert, disconnected and protected controls instead of writing on the opening stack',
    () => {
      vi.spyOn(document, 'readyState', 'get').mockReturnValue('complete')
      const translator =
        engine === 'site'
          ? createTranslator({ matcher: testMatcher(), host: window })
          : createDomEngine({
              fixedEnabled: () => true,
              autoEnabled: () => false,
              targetLanguage: () => 'zh-CN',
              translateFixed: (text) => (text === 'Cancel' ? '取消' : undefined),
              onAutoBatch() {},
            })
      translator.start()
      try {
        for (const attrs of [
          'hidden',
          'inert',
          'aria-hidden="true"',
          'style="display:none"',
          'contenteditable="true"',
          'class="cm-editor"',
        ]) {
          const panel = document.createElement('dialog')
          panel.innerHTML = '<button ' + attrs + '>Cancel</button>'
          document.body.append(panel)
          panel.dispatchEvent(opening())
          expect(panel.textContent, attrs).toBe('Cancel')
          panel.remove()
          panel.dispatchEvent(opening())
          expect(panel.textContent).toBe('Cancel')
        }
      } finally {
        if ('dispose' in translator) translator.dispose()
        else translator.stop()
      }
    },
  )

  it(engine + ' keeps author content when a page beforetoggle handler moves the control into an editor', async () => {
    vi.spyOn(document, 'readyState', 'get').mockReturnValue('complete')
    const translator =
      engine === 'site'
        ? createTranslator({ matcher: testMatcher(), host: window })
        : createDomEngine({
            fixedEnabled: () => true,
            autoEnabled: () => false,
            targetLanguage: () => 'zh-CN',
            translateFixed: (text) => (text === 'Cancel' ? '取消' : undefined),
            onAutoBatch() {},
          })
    translator.start()
    try {
      const panel = document.body.appendChild(document.createElement('dialog'))
      panel.innerHTML = '<button>Cancel</button>'
      const button = panel.firstElementChild!
      const node = button.firstChild!
      panel.addEventListener(
        'beforetoggle',
        () => {
          const editor = panel.appendChild(document.createElement('div'))
          editor.setAttribute('contenteditable', 'true')
          editor.append(button)
        },
        { once: true },
      )
      panel.dispatchEvent(opening())
      expect(node.nodeValue).toBe('Cancel')
      panel.open = true
      await Promise.resolve()
      expect(button.parentElement!.getAttribute('contenteditable')).toBe('true')
      expect(button.firstChild).toBe(node)
      expect(node.nodeValue).toBe('Cancel')
    } finally {
      if ('dispose' in translator) translator.dispose()
      else translator.stop()
    }
  })
}
