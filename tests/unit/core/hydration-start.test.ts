// @vitest-environment-options { "url": "https://github.com/example/project" }
import { afterEach, expect, it, vi } from 'vitest'
import { createTranslator } from '../../../src/core/translator'
import { installTurboBridge } from '../../../src/core/turbo-bridge'
import { FRAMEWORK_COMMITTED_EVENT, REACT_HYDRATING_EVENT } from '../../../src/core/framework-ownership'
import { STARTUP_QUIET_MS } from '../../../src/core/hydration-start'
import { createDomEngine } from '../../../src/translation/dom'
import { testMatcher } from './helpers'

const cleanups: (() => void)[] = []
const cn = testMatcher()
const tw = testMatcher({}, [['common', { static: { Settings: '設定', Close: '關閉' } }]])

function browser(readyState: DocumentReadyState = 'complete') {
  vi.useFakeTimers()
  vi.spyOn(document, 'readyState', 'get').mockImplementation(() => readyState)
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  let id = 0
  const frames = new Map<number, FrameRequestCallback>()
  const idles = new Map<number, IdleRequestCallback>()
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    frames.set(++id, cb)
    return id
  })
  vi.stubGlobal('cancelAnimationFrame', (n: number) => frames.delete(n))
  vi.stubGlobal('requestIdleCallback', (cb: IdleRequestCallback) => {
    idles.set(++id, cb)
    return id
  })
  vi.stubGlobal('cancelIdleCallback', (n: number) => idles.delete(n))
  function paint() {
    const pending = Array.from(frames.values())
    frames.clear()
    for (const cb of pending) cb(performance.now())
  }
  return {
    renderIdle() {
      paint()
      paint()
      const pending = Array.from(idles.values())
      idles.clear()
      for (const cb of pending) cb({ didTimeout: false, timeRemaining: () => 50 })
    },
    load() {
      readyState = 'complete'
      window.dispatchEvent(new Event('load'))
    },
    parse() {
      readyState = 'interactive'
      document.dispatchEvent(new Event('DOMContentLoaded'))
    },
    frameCount: () => frames.size + idles.size,
  }
}

function core() {
  const tr = createTranslator({ host: window, matcher: cn })
  cleanups.push(() => tr.stop())
  tr.start()
  return tr
}

afterEach(() => {
  while (cleanups.length) cleanups.pop()!()
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it('translates a scripted article synchronously, including title, without waiting for idle', () => {
  const page = browser()
  document.body.innerHTML = '<article><button title="Settings">Settings</button></article><script>void 0</script>'
  const button = document.querySelector('button')!
  const original = button.firstChild!
  const tr = core()
  expect(page.frameCount()).toBe(0)
  expect(button.textContent).toBe('设置')
  expect(button.title).toBe('设置')
  tr.stop()
  expect(button.firstChild).toBe(original)
  expect(button.title).toBe('Settings')
})

it.each([false, true])('uses the ordinary document walk to translate a rootless article (script=%s)', (scripted) => {
  const page = browser()
  document.body.innerHTML =
    '<article><button title="Settings">Settings</button></article>' + (scripted ? '<script>void 0</script>' : '')
  const button = document.querySelector('button')!
  const original = button.firstChild!
  const scripts = vi.spyOn(document, 'scripts', 'get')
  const selects = vi.spyOn(document, 'querySelectorAll')
  const walkers = vi.spyOn(document, 'createTreeWalker')
  const tr = core()
  expect(button.textContent).toBe('设置')
  expect(button.title).toBe('设置')
  expect(scripts).not.toHaveBeenCalled()
  expect(selects.mock.calls.some(([selector]) => selector.includes('data-reactroot'))).toBe(false)
  expect(walkers.mock.calls.filter(([node]) => node === document || node === document.documentElement)).toHaveLength(1)
  expect(page.frameCount()).toBe(0)
  tr.stop()
  expect(button.firstChild).toBe(original)
  expect(button.textContent).toBe('Settings')
})

it.each(['application/json', 'module'])(
  'validates a merged descendant island before any source write (bottom script type=%s)',
  (type) => {
    const page = browser()
    document.body.innerHTML =
      '<div class="hint">Press <span id="payments" data-reactroot>Settings</span></div>' +
      '<button title="Settings">Settings</button><aside contenteditable><script type="' +
      type +
      '"></script></aside>'
    const hint = document.querySelector('.hint')!
    const island = document.querySelector('#payments')!
    const original = island.firstChild as Text
    const observer = new MutationObserver(() => {})
    observer.observe(island, { subtree: true, childList: true, characterData: true, attributes: true })
    cleanups.push(() => observer.disconnect())
    const matcher = testMatcher({}, [
      ['common', { static: { 'Press Settings': '按设置', Settings: '设置' }, mergeText: ['.hint'] }],
    ])
    const tr = createTranslator({ host: window, matcher })
    cleanups.push(() => tr.stop())
    tr.start()
    expect(document.querySelector('button')!.title).toBe('设置')
    if (type === 'module') {
      expect(observer.takeRecords()).toHaveLength(0)
      expect(original.data).toBe('Settings')
      expect(hint.textContent).toBe('Press Settings')
      page.renderIdle()
      vi.advanceTimersByTime(STARTUP_QUIET_MS + 200)
      page.renderIdle()
    } else {
      expect(page.frameCount()).toBe(0)
    }
    expect(hint.textContent).toBe('按设置')
    expect(island.firstChild).toBe(original)
    tr.stop()
    expect(hint.textContent).toBe('Press Settings')
    expect(island.firstChild).toBe(original)
  },
)

it('finds independently declared render roots with arbitrary IDs and leaves a nested editor alone', () => {
  const page = browser()
  document.body.innerHTML =
    '<article><p>Close</p><main id="payments" data-reactroot><button title="Settings">Settings</button></main>' +
    '<section id="profile" data-v-app><button title="Settings">Settings</button></section>' +
    '<div contenteditable><div data-reactroot><button>Settings</button></div></div></article><script>void 0</script>'
  const buttons = Array.from(document.querySelectorAll('button'))
  const original = buttons.map((el) => el.firstChild)
  const tr = core()
  expect(document.querySelector('p')!.textContent).toBe('关闭')
  expect(buttons.map((el) => el.textContent)).toEqual(['Settings', 'Settings', 'Settings'])
  page.renderIdle()
  vi.advanceTimersByTime(STARTUP_QUIET_MS + 200)
  page.renderIdle()
  expect(buttons.map((el) => el.title)).toEqual(['设置', '设置', ''])
  expect(buttons.map((el) => el.textContent)).toEqual(['设置', '设置', 'Settings'])
  tr.stop()
  expect(buttons.map((el) => el.firstChild)).toEqual(original)
  expect(buttons.map((el) => el.textContent)).toEqual(['Settings', 'Settings', 'Settings'])
})

it.each(['id', 'data-reactroot', 'data-v-app'])(
  'discovers a parser-time %s declaration without rescanning the document for log text',
  (name) => {
    const page = browser('loading')
    document.body.innerHTML = '<article><span>0</span><main><button title="x">x</button></main></article>'
    const tr = core()
    const queries = vi.spyOn(document, 'querySelectorAll')
    const log = document.querySelector('span')!.firstChild as Text
    for (let i = 1; i <= 8; i++) {
      log.data = String(i)
      tr.flush()
    }
    expect(queries.mock.calls.filter(([selector]) => selector.includes('data-reactroot'))).toHaveLength(0)
    const island = document.querySelector('main')!
    island.setAttribute(name, name === 'id' ? 'app' : '')
    tr.flush()
    const button = island.querySelector('button')!
    const original = button.firstChild as Text
    original.data = 'Settings'
    button.title = 'Settings'
    tr.flush()
    expect(original.data).toBe('Settings')
    expect(button.title).toBe('Settings')
    page.parse()
    expect(button.firstChild).toBe(original)
    expect(original.data).toBe('设置')
    expect(button.title).toBe('设置')
    tr.stop()
    expect(original.data).toBe('Settings')
  },
)

it('keeps source identities through startup, translates a new dialog in the mutation batch, and releases a quiet ordinary shell', () => {
  const page = browser()
  document.body.innerHTML =
    '<div id="root"><button title="Settings">Settings</button><div contenteditable>Settings</div></div>' +
    '<button id="sibling">Close</button><script>void 0</script>'
  const root = document.querySelector('#root')!
  const button = root.querySelector('button')!
  const source = button.firstChild!
  const tr = core()
  expect(button.textContent).toBe('Settings')
  expect(document.querySelector('#sibling')!.textContent).toBe('关闭')
  root.insertAdjacentHTML('beforeend', '<aside role="dialog"><button>Close</button></aside>')
  tr.flush()
  expect(root.querySelector('aside')!.textContent).toBe('关闭')
  tr.setLocale(tw, 'zh-TW')
  expect(root.querySelector('aside')!.textContent).toBe('關閉')
  expect(button.title).toBe('Settings')
  page.renderIdle()
  vi.advanceTimersByTime(STARTUP_QUIET_MS + 200)
  page.renderIdle()
  expect(button.firstChild).toBe(source)
  expect(source.textContent).toBe('設定')
  expect(button.title).toBe('設定')
  expect(root.querySelector('[contenteditable]')!.textContent).toBe('Settings')
  tr.stop()
  expect(source.textContent).toBe('Settings')
  expect(root.querySelector('aside')!.textContent).toBe('Close')
})

it('waits for a pending external async bootstrap and cancels deferred writes after stop', () => {
  const page = browser('interactive')
  document.body.innerHTML = '<div id="app"><button>Settings</button></div>'
  // innerHTML creates inert scripts. This unit test controls parser/load signals explicitly.
  document.body.insertAdjacentHTML('beforeend', '<script async src="/app-entry.js"></script>')
  const script = document.body.querySelector('script')!
  script.async = true
  const tr = core()
  vi.advanceTimersByTime(6000)
  expect(document.querySelector('button')!.textContent).toBe('Settings')
  tr.stop()
  page.load()
  page.renderIdle()
  vi.runOnlyPendingTimers()
  expect(document.querySelector('button')!.textContent).toBe('Settings')
})

it('translates a static control within five seconds despite continuous updates in its unclaimed app container', () => {
  const page = browser()
  document.body.innerHTML =
    '<main id="root"><button title="Settings">Settings</button><span>0</span></main><script>void 0</script>'
  const button = document.querySelector('button')!
  const original = button.firstChild!
  const log = document.querySelector('span')!.firstChild as Text
  const tr = core()
  page.renderIdle()
  // The root receives visible data every 100 ms, including during the last quiet window.
  for (let elapsed = 0; elapsed < 5000; elapsed += 100) {
    expect(button.textContent).toBe('Settings')
    log.data = String(elapsed + 1)
    tr.flush()
    vi.advanceTimersByTime(100)
    page.renderIdle()
  }
  expect(button.firstChild).toBe(original)
  expect(button.textContent).toBe('设置')
  expect(button.title).toBe('设置')
  tr.stop()
  expect(button.firstChild).toBe(original)
  expect(button.textContent).toBe('Settings')
})

it.each([true, false])(
  'preserves a streamed mount shell when its bottom-of-page bootstrap has not arrived (script=%s)',
  (withScript) => {
    const page = browser('loading')
    // The content script already observes the document. These are separate parser chunks and
    // separate observer deliveries; the first chunk contains no script at all.
    const tr = core()
    document.body.insertAdjacentHTML(
      'beforeend',
      '<p>Close</p><main id="root"><button title="Settings">Settings</button></main>',
    )
    const button = document.querySelector('button')!
    const original = button.firstChild!
    tr.flush()
    expect(document.querySelector('p')!.textContent).toBe('关闭')
    expect(button.textContent).toBe('Settings')
    expect(button.title).toBe('Settings')
    if (withScript) {
      document.body.insertAdjacentHTML('beforeend', '<script defer src="/entry.js"></script>')
      const script = document.body.querySelector('script')!
      script.async = false
    }
    tr.flush()
    expect(button.firstChild).toBe(original)
    expect(button.textContent).toBe('Settings')
    if (withScript) document.body.querySelector('script')!.dispatchEvent(new Event('load'))
    page.parse()
    if (withScript) {
      expect(button.textContent).toBe('Settings')
      page.renderIdle()
      vi.advanceTimersByTime(STARTUP_QUIET_MS + 200)
      page.renderIdle()
    } else {
      expect(page.frameCount()).toBe(0)
    }
    expect(button.textContent).toBe('设置')
    expect(button.title).toBe('设置')
    tr.stop()
    expect(button.firstChild).toBe(original)
    expect(button.textContent).toBe('Settings')
  },
)

it('preserves a positively pending renderer past the fallback and reads only the current fiber', () => {
  const page = browser()
  document.body.innerHTML =
    '<main id="app"><!--$--><button title="Settings">Settings</button><!--/$--></main><p>Close</p><script>void 0</script>'
  const app = document.querySelector('main')!
  const marker = app.firstChild!
  const button = app.querySelector('button')!
  const original = button.firstChild!
  const state = { isDehydrated: false }
  const root = { containerInfo: app, current: {} }
  const fiber = { stateNode: root, return: null, memoizedState: state }
  root.current = fiber
  Object.defineProperty(app, '__reactContainer$unit', { value: fiber })
  const stale = { return: { stateNode: root, return: null }, memoizedState: null }
  const suspense = {
    return: fiber,
    memoizedState: { dehydrated: marker } as { dehydrated: Node } | null,
    alternate: stale,
  }
  Object.defineProperty(marker, '__reactFiber$unit', { value: suspense })
  cleanups.push(installTurboBridge(window))
  const tr = core()
  expect(!app.dispatchEvent(new Event(FRAMEWORK_COMMITTED_EVENT, { cancelable: true }))).toBe(true)
  expect(!marker.dispatchEvent(new Event(REACT_HYDRATING_EVENT, { cancelable: true }))).toBe(true)
  page.renderIdle()
  vi.advanceTimersByTime(6000)
  expect(button.textContent).toBe('Settings')
  expect(document.querySelector('p')!.textContent).toBe('关闭')
  tr.setHidden(true)
  tr.setHidden(false)
  page.renderIdle()
  expect(button.textContent).toBe('Settings')
  expect(button.title).toBe('Settings')
  expect(document.querySelector('p')!.textContent).toBe('关闭')
  suspense.memoizedState = null
  vi.advanceTimersByTime(1100)
  expect(button.firstChild).toBe(original)
  expect(button.textContent).toBe('设置')
  expect(button.title).toBe('设置')
  tr.stop()
  expect(button.textContent).toBe('Settings')
  expect(button.title).toBe('Settings')
})

it('resumes a hidden startup with the current matcher without touching the uncommitted root', () => {
  const page = browser()
  document.body.innerHTML = '<main id="app"><button title="Settings">Settings</button></main><script>void 0</script>'
  const button = document.querySelector('button')!
  const tr = createTranslator({ host: window, matcher: cn })
  cleanups.push(() => tr.stop())
  tr.setHidden(true)
  tr.start()
  tr.setMatcher(tw)
  tr.setHidden(false)
  expect(button.title).toBe('Settings')
  expect(button.textContent).toBe('Settings')
  page.renderIdle()
  vi.advanceTimersByTime(STARTUP_QUIET_MS + 200)
  page.renderIdle()
  expect(button.title).toBe('設定')
  expect(button.textContent).toBe('設定')
  tr.stop()
  expect(button.textContent).toBe('Settings')
})

it('routes DOMContentLoaded-time writes through the same hydration boundary before structural restoration', () => {
  const page = browser('loading')
  document.body.innerHTML = '<main id="root"><button>Settings</button></main><script>void 0</script>'
  const app = document.querySelector('main')!
  const late = document.createElement('button')
  late.textContent = 'Close'
  document.addEventListener('DOMContentLoaded', () => app.appendChild(late), { once: true })
  const tr = core()
  page.parse()
  expect(late.textContent).toBe('Close')
  page.renderIdle()
  vi.advanceTimersByTime(STARTUP_QUIET_MS + 200)
  page.renderIdle()
  expect(late.textContent).toBe('关闭')
  tr.stop()
  expect(late.textContent).toBe('Close')
})

// The first ordinary generic walker is a timer. The mutation observer and overlay may run first.
it.each(['module', 'application/json'])(
  'remembers startup eligibility if a bottom script disappears before the generic scan (%s)',
  async (type) => {
    browser()
    document.body.innerHTML =
      '<main id="payments" data-reactroot><button title="Settings">Settings</button></main>' +
      '<script type="' +
      type +
      '"></script>'
    const root = document.querySelector('main')!
    const button = root.querySelector('button')!
    const original = button.firstChild
    const words: Record<string, string> = { Settings: '设置', Close: '关闭' }
    const engine = createDomEngine({
      targetLanguage: () => 'zh-CN',
      fixedEnabled: () => true,
      autoEnabled: () => false,
      translateFixed: (source) => words[source],
      onAutoBatch: () => {
        throw new Error('unexpected automatic translation')
      },
    })
    cleanups.push(() => engine.dispose())
    engine.start()
    document.querySelector('script')!.remove()
    button.title = 'Close'
    root.insertAdjacentHTML('beforeend', '<aside role="dialog"><button>Close</button></aside>')
    await vi.advanceTimersByTimeAsync(40)
    expect(root.querySelector('aside')!.textContent).toBe('关闭')
    expect(button.firstChild).toBe(original)
    expect(button.textContent).toBe(type === 'module' ? 'Settings' : '设置')
    expect(button.title).toBe(type === 'module' ? 'Close' : '关闭')
    engine.stop()
    expect(button.firstChild).toBe(original)
    expect(button.title).toBe('Close')
  },
)

it('holds generic observer rescans in the boot container while allowing a mounted modal', async () => {
  const page = browser()
  document.body.innerHTML = '<main id="root"><button title="Settings">Settings</button></main><script>void 0</script>'
  const root = document.querySelector('main')!
  const button = root.querySelector('button')!
  const text = button.firstChild!
  const fixed: Record<string, string> = { Settings: '设置', Close: '关闭' }
  const engine = createDomEngine({
    targetLanguage: () => 'zh-CN',
    fixedEnabled: () => true,
    autoEnabled: () => false,
    translateFixed: (value) => fixed[value],
    onAutoBatch: () => {
      throw new Error('unexpected automatic translation')
    },
  })
  cleanups.push(() => engine.dispose())
  engine.start()
  for (let i = 0; i < 210; i++) root.appendChild(document.createElement('span'))
  root.insertAdjacentHTML('beforeend', '<aside role="dialog"><button>Close</button></aside>')
  await vi.advanceTimersByTimeAsync(20)
  expect(root.querySelector('aside')!.textContent).toBe('关闭')
  expect(button.textContent).toBe('Settings')
  expect(button.title).toBe('Settings')
  page.renderIdle()
  await vi.advanceTimersByTimeAsync(STARTUP_QUIET_MS + 800)
  page.renderIdle()
  await vi.advanceTimersByTimeAsync(800)
  expect(button.firstChild).toBe(text)
  expect(button.textContent).toBe('设置')
  engine.stop()
  expect(button.textContent).toBe('Settings')
})

// Mirrors the unmarked server DOM in framework-views.mjs. Only the public bridge probe's
// renderer bookkeeping is simulated here; framework-matrix.mjs exercises the real packages.
it.each([
  { renderer: 'React 18.3.1', suspense: false, delay: 250 },
  { renderer: 'React 18.3.1', suspense: true, delay: 250 },
  { renderer: 'React 19.2.0', suspense: false, delay: 400 },
  { renderer: 'React 19.2.0', suspense: true, delay: 400 },
  { renderer: 'Vue 3.5.22', suspense: false, delay: 300 },
])(
  'preserves an unmarked $renderer server root across registration and commit (Suspense=$suspense)',
  ({ renderer, suspense, delay }) => {
    const page = browser()
    const vue = renderer.startsWith('Vue')
    const content =
      '<section>' +
      (vue ? '' : '<p id="description">This framework owns the paragraph and its original text node.</p>') +
      '<button id="keeper" title="Settings">Settings</button><button id="variable" title="Settings">Settings</button>' +
      '<div id="list"><button data-key="1">Issues</button><button data-key="2">Settings</button><button data-key="3">Issues</button></div>' +
      '<i>Issues</i>' +
      (vue ? '<!---->' : '') +
      '</section>'
    document.body.innerHTML =
      '<div id="root">' +
      (suspense ? '<!--$-->' + content + '<!--/$-->' : content) +
      '</div><div id="portal"></div><script>void 0</script>'
    const root = document.querySelector('#root')!
    const keeper = root.querySelector<HTMLButtonElement>('#keeper')!
    const text = keeper.firstChild as Text
    const responds = (target: Node, event: string): boolean =>
      !target.dispatchEvent(new Event(event, { cancelable: true }))
    const source = (): void => {
      expect(root.querySelector('#keeper')).toBe(keeper)
      expect(keeper.firstChild).toBe(text)
      expect([text.data, keeper.title]).toEqual(['Settings', 'Settings'])
    }
    cleanups.push(installTurboBridge(window))
    const tr = core()
    page.renderIdle()
    vi.advanceTimersByTime(delay)
    source()
    expect(responds(root, FRAMEWORK_COMMITTED_EVENT)).toBe(false)
    if (vue) {
      const app = { version: '3.5.22', _container: root, mount() {}, unmount() {} }
      Object.defineProperties(root, {
        __vue_app__: { value: app },
        _vnode: { value: { __v_isVNode: true, appContext: { app } } },
      })
    } else {
      // React 18 and 19 expose the same HostRoot ownership links. The committed fiber can
      // change while the DOM expando still refers to the previous one.
      const owner = { containerInfo: root, current: {} }
      const before = { stateNode: owner, return: null, memoizedState: { isDehydrated: true } }
      const committed = { stateNode: owner, return: null, memoizedState: { isDehydrated: false } }
      owner.current = before
      Object.defineProperty(root, '__reactContainer$test', { value: before })
      expect(responds(root, REACT_HYDRATING_EVENT)).toBe(true)
      vi.advanceTimersByTime(1100)
      source()
      const marker = root.firstChild!
      const child = { return: committed, memoizedState: { dehydrated: marker } as { dehydrated: Node } | null }
      if (suspense) {
        expect(marker.nodeType).toBe(8)
        Object.defineProperty(marker, '__reactFiber$test', {
          value: { return: before, memoizedState: null, alternate: child },
        })
      }
      owner.current = committed
      if (suspense) {
        expect(responds(marker, REACT_HYDRATING_EVENT)).toBe(true)
        vi.advanceTimersByTime(1100)
        source()
        child.memoizedState = null
        expect(responds(marker, REACT_HYDRATING_EVENT)).toBe(false)
      }
    }
    expect(responds(root, FRAMEWORK_COMMITTED_EVENT)).toBe(true)
    vi.advanceTimersByTime(1100)
    page.renderIdle()
    expect(root.querySelector('#keeper')).toBe(keeper)
    expect(keeper.firstChild).toBe(text)
    expect([text.data, keeper.title]).toEqual(['设置', '设置'])
    tr.stop()
    source()
  },
)
