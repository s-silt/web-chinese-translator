// Local deterministic reproduction for the architecture audit. Run from the repository root.
// bun --no-install audits/2026-12-12/probe.mjs
// --check checks observable behavior. Map retention is diagnostic if representation changes.
import { Window } from 'happy-dom'

const win = new Window({ url: 'https://github.com/example/proj' })
const globals = [
  'window',
  'document',
  'MutationObserver',
  'Node',
  'NodeFilter',
  'Element',
  'Text',
  'HTMLElement',
  'HTMLInputElement',
  'HTMLButtonElement',
  'HTMLTextAreaElement',
  'HTMLScriptElement',
  'HTMLSelectElement',
  'HTMLSlotElement',
  'ShadowRoot',
  'Event',
  'EventTarget',
  'CustomEvent',
  'AbortController',
  'AbortSignal',
  'location',
  'history',
  'getComputedStyle',
  'CSS',
  'Document',
  'HTMLDialogElement',
]
for (const name of globals)
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: win[name] })
Object.defineProperty(document, 'readyState', { get: () => 'complete' })
Object.defineProperty(document, 'hidden', { get: () => false })

const { createTranslator } = await import('../../src/core/translator.ts')
const { testMatcher } = await import('../../tests/unit/core/helpers.ts')
const { installTurboBridge } = await import('../../src/core/turbo-bridge.ts')
const { REACT_HYDRATING_EVENT } = await import('../../src/core/framework-ownership.ts')
const { createDomEngine } = await import('../../src/translation/dom.ts')
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function waitForTranslations(count) {
  const deadline = performance.now() + 3000
  while (true) {
    const translated = [...document.querySelectorAll('button')].filter((b) => b.textContent === '保存').length
    if (translated === count) return translated
    if (performance.now() >= deadline) throw new Error('unexpected initial translations ' + translated)
    await wait(10)
  }
}
const results = { runtime: globalThis.Bun.version, environment: 'happy-dom', observations: {}, failures: [] }

async function hydration() {
  // React Suspense fixture following tests/unit/core/hydration-start.test.ts.
  document.body.innerHTML =
    '<main id=app><!--$--><button title=Settings>Settings</button><!--/$--></main><p>Close</p><script>void 0</script>'
  const app = document.querySelector('main')
  const marker = app.firstChild
  const button = app.querySelector('button')
  const root = { containerInfo: app, current: {} }
  const fiber = { stateNode: root, return: null, memoizedState: { isDehydrated: false } }
  root.current = fiber
  Object.defineProperty(app, '__reactContainer$unit', { value: fiber })
  const suspense = { return: fiber, memoizedState: { dehydrated: marker } }
  Object.defineProperty(marker, '__reactFiber$unit', { value: suspense })
  const stopBridge = installTurboBridge(win)
  const tr = createTranslator({ host: win, matcher: testMatcher() })
  function snapshot() {
    return {
      pending: !marker.dispatchEvent(new Event(REACT_HYDRATING_EVENT, { cancelable: true })),
      text: button.textContent,
      title: button.title,
      other: document.querySelector('p').textContent,
    }
  }
  try {
    tr.start()
    await wait(140)
    const beforeHide = snapshot()
    tr.setHidden(true)
    tr.setHidden(false)
    const afterShow = snapshot()
    if (
      !beforeHide.pending ||
      !afterShow.pending ||
      beforeHide.text !== 'Settings' ||
      beforeHide.title !== 'Settings'
    ) {
      throw new Error('Failed to establish a pending Suspense boundary')
    }
    if (afterShow.text !== 'Settings' || afterShow.title !== 'Settings')
      results.failures.push('premature write on resume')
    suspense.memoizedState = null
    await wait(1150)
    const afterCommit = snapshot()
    if (afterCommit.pending || afterCommit.text !== '设置' || afterCommit.title !== '设置')
      results.failures.push('commit not translated')
    results.observations.hydration = { beforeHide, afterShow, afterCommit }
  } finally {
    tr.stop()
    stopBridge()
  }
}

function fixed(recordBudget) {
  return createDomEngine({
    fixedEnabled: () => true,
    autoEnabled: () => false,
    targetLanguage: () => 'zh-CN',
    translateFixed: (t) => (t === 'Save' ? '保存' : undefined),
    onAutoBatch() {
      throw new Error('unexpected online request')
    },
    recordBudget,
  })
}

async function restore() {
  const cases = {}
  for (const mode of ['normal', 'instant', 'route', 'detach', 'hostOverwrite']) {
    document.body.innerHTML = '<button>Save</button>'
    const tr = fixed()
    const button = document.querySelector('button')
    try {
      tr.start()
      await waitForTranslations(1)
      const before = button.textContent
      if (before !== '保存') throw new Error('fixed translation missing')
      button.firstChild.appendData(' now')
      if (mode !== 'instant') await wait(45)
      if (mode === 'route') {
        win.history.pushState(null, '', '/example/new')
        tr.syncPageIdentity()
      }
      if (mode === 'detach') {
        button.remove()
        await wait(45)
        document.body.append(button)
      }
      if (mode === 'hostOverwrite') button.firstChild.data = 'A new host value'
      tr.restore()
      const expected = mode === 'hostOverwrite' ? 'A new host value' : 'Save now'
      cases[mode] = { before, after: button.textContent, expected }
      if (button.textContent !== expected) results.failures.push('restore ' + mode)
    } finally {
      tr.dispose()
    }
  }
  results.observations.restore = cases
}

async function retention() {
  const NativeMap = Map
  let ref
  // Only maps constructed synchronously during createDomEngine are wrapped. No node references
  // escape this map through the probe. A representation change can make the table undetectable.
  globalThis.Map = class extends NativeMap {
    set(key, value) {
      if (
        key instanceof Text &&
        value?.applied === '保存' &&
        value?.original === 'Save' &&
        Object.keys(value).length === 2
      ) {
        ref = new WeakRef(this)
      }
      return super.set(key, value)
    }
  }
  let tr
  const recordBudget = 10
  try {
    tr = fixed(recordBudget)
  } finally {
    globalThis.Map = NativeMap
  }
  const rounds = []
  try {
    document.body.replaceChildren()
    tr.start()
    for (let round = 1; round <= 5; round++) {
      document.body.innerHTML = '<button>Save</button>'.repeat(8)
      const translated = await waitForTranslations(8)
      for (const button of document.querySelectorAll('button')) button.firstChild.appendData(' now')
      const readyBy = performance.now() + 3000
      while ([...(ref?.deref()?.keys() ?? [])].filter((node) => node.isConnected).length < translated) {
        if (performance.now() >= readyBy) throw new Error('did not observe all streaming tails')
        await wait(10)
      }
      document.body.replaceChildren()
      const removed = performance.now()
      await wait(100)
      const map = ref?.deref()
      const firstSample = map?.size ?? null
      while (map?.size && performance.now() - removed < 3000) await wait(10)
      const detached = map ? [...map.keys()].filter((node) => !node.isConnected).length : null
      rounds.push({
        round,
        translated,
        firstSample,
        elapsedMs: Math.round(performance.now() - removed),
        retained: map?.size ?? null,
        detached,
        capped: tr.isCapped(),
      })
    }
  } finally {
    tr.dispose()
  }
  if (rounds.some((row) => row.detached !== 0)) results.failures.push('retained or unobservable detached entries')
  results.observations.retention = {
    recordBudget,
    rounds,
    afterDispose: ref?.deref()?.size ?? null,
    note: 'Direct strong references of the observed Map. Null means unobservable, not zero. No browser heap measurements.',
  }
}

async function redraw() {
  document.body.innerHTML = '<button title=Save>Save</button>'
  const button = document.querySelector('button')
  const tr = fixed()
  let reverts = 0
  const stopAt = 80
  const observer = new MutationObserver(() => {
    if (button.title === '保存' && reverts < stopAt) {
      reverts++
      button.title = 'Save'
    }
  })
  observer.observe(button, { attributes: true, attributeFilter: ['title'] })
  try {
    tr.start()
    await wait(300)
    results.observations.redraw = { hostTitleReverts: reverts, stopAt, title: button.title }
    if (!reverts || reverts > 8) results.failures.push('unbounded or missing title translation')
  } finally {
    observer.disconnect()
    tr.dispose()
  }
}

try {
  await hydration()
  Element.prototype.getClientRects = () => [
    { x: 0, y: 0, width: 10, height: 10, top: 0, bottom: 10, left: 0, right: 10 },
  ]
  Element.prototype.getBoundingClientRect = () => ({
    x: 0,
    y: 0,
    width: 10,
    height: 10,
    top: 0,
    bottom: 10,
    left: 0,
    right: 10,
  })
  await restore()
  await retention()
  await redraw()
  process.stdout.write(JSON.stringify(results, null, 2))
  if (process.argv.includes('--check') && results.failures.length) process.exitCode = 1
} finally {
  await win.happyDOM.close()
}
