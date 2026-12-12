// @vitest-environment-options { "url": "https://github.com/vuejs/core/issues" }
import fc from 'fast-check'
import { expect, it } from 'vitest'
import { createSSRApp, h } from 'vue'
import { VUE_MOUNTED_EVENT } from '../../../src/core/framework-ownership'
import { createTranslator } from '../../../src/core/translator'
import { installTurboBridge } from '../../../src/core/turbo-bridge'
import { createDomEngine } from '../../../src/translation/dom'
import { canTranslateFixedFormAttributes } from '../../../src/translation/sites'
import { testMatcher } from './helpers'

const simplified = testMatcher()
const traditional = testMatcher({}, [['common', { static: { Settings: '設定', Issues: '議題', Close: '關閉' } }]])

it('observes the same GitHub hydration contract in the general fixed dictionary engine', async () => {
  document.body.innerHTML =
    '<react-partial data-ssr="true"><div data-target="react-partial.reactRoot"><button>Settings</button><input placeholder="Settings" value="mine"></div><button>Close</button></react-partial>'
  const host = document.body.firstElementChild!
  const field = host.querySelector('input')!
  const [inner, neighbor] = [...host.querySelectorAll('button')]
  const node = inner!.firstChild
  const entries: Record<string, string> = { Settings: '设置', Close: '关闭' }
  const engine = createDomEngine({
    targetLanguage: () => 'zh-CN',
    fixedEnabled: () => true,
    autoEnabled: () => false,
    translateFixed: (text) => entries[text],
    onAutoBatch: () => {
      throw new Error('Unexpected model request')
    },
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

it.each(['react-app', 'react-partial'])(
  'keeps %s SSR Text identity through mount, updates, locale changes and unmount',
  (hostTag) => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 0, max: 8 }), { minLength: 8, maxLength: 30 }), (operations) => {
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
          const pending =
            region.parentElement === host &&
            region.getAttribute('data-target') === marker &&
            host.getAttribute('data-ssr') === 'true' &&
            !host.classList.contains('loaded')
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
            if (op === 4)
              region.setAttribute(
                'data-target',
                region.getAttribute('data-target') === marker ? 'another.target' : marker,
              )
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
      }),
      { seed: 170121, numRuns: 20 },
    )
  },
)

it.each([
  { setting: null, expected: 'Settings' },
  { setting: 'inherit', expected: 'Settings' },
  { setting: 'yes', expected: '设置' },
  { setting: 'YES', expected: '设置' },
  { setting: '', expected: '设置' },
])('preserves ordinary content and respects explicit translate settings ($setting)', ({ setting, expected }) => {
  document.body.innerHTML = '<div translate="no"><button title="Settings">Settings</button></div><button>Close</button>'
  const root = document.body.firstElementChild!
  const target = root.firstElementChild!
  const original = target.firstChild!
  const translator = createTranslator({ host: window, matcher: simplified })
  try {
    translator.start()
    expect(target.textContent).toBe('Settings')
    expect(document.body.lastElementChild?.textContent).toBe('关闭')
    if (setting === null) root.removeAttribute('translate')
    else root.setAttribute('translate', setting)
    translator.flush()
    expect(target.textContent).toBe(expected)
    expect(target.getAttribute('title')).toBe(expected)
    expect(target.firstChild).toBe(original)
    const added = document.createElement('button')
    added.textContent = 'Close'
    root.appendChild(added)
    translator.flush()
    expect(added.textContent).toBe('关闭')
    expect(target.textContent).toBe(expected)
    translator.stop()
    expect(target.textContent).toBe('Settings')
    expect(target.getAttribute('title')).toBe('Settings')
    expect(added.textContent).toBe('Close')
  } finally {
    translator.stop()
    document.body.replaceChildren()
  }
})

it('resumes the hydrated Vue root on removing translate=no and leaves ordinary siblings intact', () => {
  document.body.innerHTML =
    '<main translate="no"><button title="Settings">Settings</button></main>' +
    '<aside translate="no" data-v-app><button>Close</button></aside>'
  const root = document.querySelector('main')!
  const other = document.querySelector('aside')!
  const text = root.firstElementChild!.firstChild!
  const query = (host: Element): boolean => !host.dispatchEvent(new Event(VUE_MOUNTED_EVENT, { cancelable: true }))
  const app = createSSRApp({ render: () => h('button', { title: 'Settings' }, 'Settings') })
  const firstBridge = installTurboBridge(window)
  const translator = createTranslator({ host: window, matcher: simplified })
  let currentBridge = firstBridge
  let mounted = false
  try {
    translator.start()
    expect(query(root)).toBe(false)
    expect(text.textContent).toBe('Settings')
    app.mount(root)
    mounted = true
    expect(query(root)).toBe(true)
    expect(query(other)).toBe(false)
    currentBridge = installTurboBridge(window)
    firstBridge()
    expect(query(root)).toBe(true)
    root.removeAttribute('translate')
    other.removeAttribute('translate')
    translator.flush()
    expect(root.firstElementChild!.firstChild).toBe(text)
    expect(text.textContent).toBe('设置')
    expect(root.firstElementChild!.getAttribute('title')).toBe('设置')
    expect(other.textContent).toBe('Close')
    translator.stop()
    expect(text.textContent).toBe('Settings')
    currentBridge()
    expect(query(root)).toBe(false)
    currentBridge = installTurboBridge(window)
    app.unmount()
    mounted = false
    expect(query(root)).toBe(false)
  } finally {
    translator.stop()
    currentBridge()
    if (mounted) app.unmount()
    document.body.replaceChildren()
  }
})

it('ignores stale, inherited or accessor-backed mount metadata without calling app methods or getters', () => {
  const root = document.createElement('div')
  root.setAttribute('data-v-app', '')
  document.body.appendChild(root)
  const query = () => !root.dispatchEvent(new Event(VUE_MOUNTED_EVENT, { cancelable: true }))
  const bridge = installTurboBridge(window)
  let calls = 0
  const unexpected = () => {
    calls++
  }
  const mounted = { _container: root, version: '3.5.22', mount: unexpected, unmount: unexpected }
  try {
    Object.defineProperty(root, '__vue_app__', { get: unexpected, configurable: true })
    expect(query()).toBe(false)
    const accessors = Object.create(null, {
      _container: { value: root },
      version: { get: unexpected },
      mount: { value: unexpected },
      unmount: { value: unexpected },
    })
    const revoked = Proxy.revocable({}, {})
    revoked.revoke()
    Object.defineProperty(root, '__vue_app__', { value: mounted, configurable: true })
    expect(query()).toBe(false)
    for (const candidate of [
      Object.create(mounted),
      accessors,
      revoked.proxy,
      { ...mounted, version: '2.7.0' },
      { ...mounted, _container: document.createElement('div') },
      { ...mounted, unmount: null },
    ]) {
      Object.defineProperty(root, '_vnode', {
        value: { __v_isVNode: true, appContext: { app: candidate } },
        configurable: true,
      })
      Object.defineProperty(root, '__vue_app__', { value: candidate, configurable: true })
      expect(query()).toBe(false)
    }
    expect(calls).toBe(0)
  } finally {
    bridge()
    root.remove()
  }
})

it('keeps an enclosing merge rule from writing across an uncommitted SSR root', () => {
  document.body.innerHTML =
    '<div class="hint">Press <react-app data-ssr="true"><span data-target="react-app.reactRoot">Settings</span></react-app></div>'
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
