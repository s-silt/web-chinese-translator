// @vitest-environment-options { "url": "https://github.com/vuejs/core/issues" }
import fc from 'fast-check'
import { expect, it } from 'vitest'
import { createTranslator } from '../../../src/core/translator'
import { createDomEngine } from '../../../src/translation/dom'
import { canTranslateFixedFormAttributes } from '../../../src/translation/sites'
import { testMatcher } from './helpers'

const simplified = testMatcher()
const traditional = testMatcher({}, [['common', { static: { Settings: '設定', Issues: '議題', Close: '關閉' } }]])

it('observes the same GitHub hydration contract in the general fixed dictionary engine', async () => {
  document.body.innerHTML = '<react-partial data-ssr="true"><div data-target="react-partial.reactRoot"><button>Settings</button><input placeholder="Settings" value="mine"></div><button>Close</button></react-partial>'
  const host = document.body.firstElementChild!
  const field = host.querySelector('input')!
  const [inner, neighbor] = [...host.querySelectorAll('button')]
  const node = inner!.firstChild
  const entries: Record<string, string> = { Settings: '设置', Close: '关闭' }
  const engine = createDomEngine({
    targetLanguage: () => 'zh-CN', fixedEnabled: () => true, autoEnabled: () => false,
    translateFixed: text => entries[text],
    onAutoBatch: () => { throw new Error('Unexpected model request') },
  })
  try {
    engine.start()
    await expect.poll(() => neighbor!.textContent).toBe('关闭')
    expect(inner!.textContent).toBe('Settings')
    expect(canTranslateFixedFormAttributes(field)).toBe(false)
    expect(field.placeholder).toBe('Settings')
    host.classList.add('loaded')
    await expect.poll(() => inner!.textContent).toBe('设置')
    await expect.poll(() => field.placeholder).toBe('设置')
    expect(inner!.firstChild).toBe(node)
    host.classList.remove('loaded')
    await expect.poll(() => inner!.textContent).toBe('Settings')
    await expect.poll(() => field.placeholder).toBe('Settings')
    expect(field.value).toBe('mine')
    expect(inner!.firstChild).toBe(node)
  } finally {
    engine.dispose()
    document.body.replaceChildren()
  }
})

it.each(['react-app', 'react-partial'])('keeps %s SSR Text identity through mount, updates, locale changes and unmount', hostTag => {
  fc.assert(fc.property(fc.array(fc.integer({ min: 0, max: 8 }), { minLength: 8, maxLength: 30 }), operations => {
    document.body.replaceChildren()
    const host = document.createElement(hostTag)
    host.setAttribute('data-ssr', 'true')
    const region = document.createElement('div')
    const marker = hostTag + '.reactRoot'
    region.setAttribute('data-target', marker)
    const target = document.createElement('button')
    let source = 'Settings'
    const text = document.createTextNode(source)
    target.title = source
    target.append(text)
    region.append(target)
    const other = document.createElement('button')
    other.textContent = 'Close'
    host.append(region, other)
    document.body.append(host)
    let active = true
    let matcher = simplified
    const translator = createTranslator({ host: window, matcher })
    function assertView() {
      translator.flush()
      const pending = region.parentElement === host && region.getAttribute('data-target') === marker &&
        host.getAttribute('data-ssr') === 'true' && !host.classList.contains('loaded')
      const expected = active && !pending ? matcher.translate(source, translator.pages) : source
      expect(target.firstChild).toBe(text)
      expect(target.childNodes.length).toBe(1)
      expect(text.data).toBe(expected)
      expect(target.title).toBe(expected)
      expect(other.textContent).toBe(active ? matcher.translate('Close', translator.pages) : 'Close')
    }
    try {
      translator.start()
      assertView()
      for (const op of operations) {
        if (op === 0) host.classList.toggle('loaded')
        if (op === 1) {
          source = source === 'Settings' ? 'Issues' : 'Settings'
          target.title = source
          text.data = source
        }
        if (op === 2) {
          active = !active
          if (active) translator.start()
          else translator.stop()
        }
        if (op === 3) {
          matcher = matcher === simplified ? traditional : simplified
          translator.setLocale(matcher, matcher === simplified ? 'zh-CN' : 'zh-TW')
        }
        if (op === 4) region.setAttribute('data-target', region.getAttribute('data-target') === marker ? 'another.target' : marker)
        if (op === 5) host.setAttribute('data-ssr', host.getAttribute('data-ssr') === 'true' ? 'false' : 'true')
        if (op === 6) (region.parentElement === host ? document.body : host).append(region)
        if (op === 7) {
          const probe = document.createElement('i')
          probe.textContent = 'Close'
          region.append(probe)
          probe.remove()
        }
        if (op === 8) host.classList.toggle('unrelated')
        assertView()
      }
    } finally {
      translator.stop()
      document.body.replaceChildren()
    }
  }), { seed: 170121, numRuns: 20 })
})

it('resumes the already mounted Vue SSR subtree when its author removes translate=no', () => {
  document.body.innerHTML = '<div translate="no"><button title="Settings">Settings</button></div><button>Close</button>'
  const root = document.body.firstElementChild!
  const target = root.firstElementChild!
  const original = target.firstChild!
  const translator = createTranslator({ host: window, matcher: simplified })
  try {
    translator.start()
    expect(target.textContent).toBe('Settings')
    expect(document.body.lastElementChild?.textContent).toBe('关闭')
    root.removeAttribute('translate')
    translator.flush()
    expect(target.textContent).toBe('设置')
    expect(target.getAttribute('title')).toBe('设置')
    expect(target.firstChild).toBe(original)
    translator.stop()
    expect(target.textContent).toBe('Settings')
  } finally {
    translator.stop()
    document.body.replaceChildren()
  }
})

it('keeps an enclosing merge rule from writing across an uncommitted SSR root', () => {
  document.body.innerHTML = '<div class="hint">Press <react-app data-ssr="true"><span data-target="react-app.reactRoot">Settings</span></react-app></div>'
  const box = document.body.firstElementChild!
  const host = box.firstElementChild!
  const target = host.firstElementChild!
  const text = target.firstChild!
  const matcher = testMatcher({}, [['common', { static: { 'Press Settings': '按设置' }, mergeText: ['.hint'] }]])
  const translator = createTranslator({ matcher, host: window })
  try {
    translator.start()
    expect(box.textContent).toBe('Press Settings')
    expect(target.firstChild).toBe(text)
    host.classList.add('loaded')
    translator.flush()
    expect(box.textContent).toBe('按设置')
    translator.stop()
    expect(box.textContent).toBe('Press Settings')
    expect(target.firstChild).toBe(text)
  } finally {
    translator.stop()
    document.body.replaceChildren()
  }
})
