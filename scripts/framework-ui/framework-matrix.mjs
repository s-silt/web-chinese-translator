/** bun scripts/framework-ui/framework-matrix.mjs <built assets> <report.json> [rounds] [workers]
 * Route only our fixture URLs. Frameworks execute in the page world and the unmodified
 * translator runs in an actual Chromium isolated world. All pre-hydration rows are reported.
 */
import { chromium } from '@playwright/test'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { join, dirname, resolve } from 'node:path'

const [assetsArg, outputArg, roundsArg = '32', workersArg = '2'] = process.argv.slice(2)
if (!assetsArg || !outputArg) throw new Error('Expected asset directory and output file')
const assets = resolve(assetsArg),
  output = resolve(outputArg)
const rounds = Number(roundsArg),
  workers = Number(workersArg)
if (!Number.isSafeInteger(rounds) || rounds < 8 || !Number.isSafeInteger(workers) || workers < 1 || workers > 4) {
  throw new Error('Use at least eight rounds and one to four workers')
}
const engine = await readFile(join(assets, 'engine.js'), 'utf8')
const versions = JSON.parse(await readFile(join(assets, 'versions.json'), 'utf8'))
const initial = { ids: [1, 2, 3], toggle: false, label: 'Settings', portal: false }
const cases = []
for (const family of ['react18', 'react19']) {
  for (const scenario of ['hydrated', 'github', 'github-suspense', 'bilingual', 'unmarked', 'unmarked-suspense'])
    cases.push({ family, scenario })
}
for (const scenario of ['hydrated', 'translate-fence', 'unmarked']) cases.push({ family: 'vue', scenario })
cases.push({ family: 'turbo', scenario: 'frame' }, { family: 'shadow', scenario: 'slot' })

function frameHtml(s) {
  return (
    '<turbo-frame id="frame"><button id="variable" title="' +
    s.label +
    '">' +
    s.label +
    '</button><div id="list">' +
    s.ids.map((k) => '<button data-key="' + k + '">' + (k % 2 ? 'Issues' : 'Settings') + '</button>').join('') +
    '</div>' +
    (s.portal ? '<button id="portal-label">Settings</button>' : '') +
    (s.toggle ? '<b>Settings</b>' : '<i>Issues</i>') +
    '</turbo-frame>'
  )
}
function prng(seed) {
  let n = seed >>> 0
  return (max) => {
    n = (Math.imul(n, 1664525) + 1013904223) >>> 0
    return Math.floor((n * max) / 4294967296)
  }
}
const browser = await chromium.launch()
const rows = []
const start = performance.now()
async function exercise({ family, scenario }, index) {
  const row = {
    family,
    scenario,
    seed: 0xa821 + index,
    rounds: 0,
    checks: 0,
    modes: {},
    recoverable: [],
    consoleErrors: [],
    hydrationWarnings: [],
    pageErrors: [],
    invariants: [],
    memory: null,
  }
  const random = prng(row.seed)
  const context = await browser.newContext()
  const page = await context.newPage()
  const web = family === 'shadow',
    turbo = family === 'turbo',
    react = family.startsWith('react')
  const url = (web ? 'https://colab.research.google.com' : 'https://github.com') + '/framework-fixture?case=' + scenario
  const ts = performance.now()
  page.on('pageerror', (e) => row.pageErrors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') row.consoleErrors.push(m.text())
    if (m.type() === 'warning' && /hydrati|mismatch|server.render/i.test(m.text())) row.hydrationWarnings.push(m.text())
  })
  async function check(ok, message) {
    row.checks++
    if (!ok && row.invariants.length < 60) row.invariants.push(message)
  }
  try {
    let rootHtml = ''
    if (react || family === 'vue')
      rootHtml = await readFile(
        join(assets, family + (scenario.includes('suspense') ? '-suspense' : '') + '.html'),
        'utf8',
      )
    let root = '<div id="root">' + rootHtml + '</div>'
    if (scenario.startsWith('github') || scenario === 'bilingual')
      root =
        '<react-app app-name="repo" data-ssr="true"><div id="root" data-target="react-app.reactRoot">' +
        rootHtml +
        '</div></react-app>'
    if (scenario === 'translate-fence') root = '<div id="root" translate="no">' + rootHtml + '</div>'
    if (turbo) root = '<button id="keeper" title="Settings">Settings</button>' + frameHtml(initial)
    const html =
      '<!doctype html><html><head><meta charset="utf-8"></head><body>' + root + '<div id="portal"></div></body></html>'
    await page.route('**/*', (route) => {
      const req = new URL(route.request().url())
      if (req.origin !== new URL(url).origin) return route.abort()
      if (req.pathname === '/framework-fixture') return route.fulfill({ contentType: 'text/html', body: html })
      if (req.pathname === '/framework-next')
        return route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><html><head></head><body><main id="visited">Settings</main></body></html>',
        })
      if (req.pathname === '/fixture-frame')
        return route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><body>' + frameHtml(JSON.parse(req.searchParams.get('s'))) + '</body>',
        })
      return route.fulfill({ status: 204, body: '' })
    })
    // The shipping GitHub entrypoint installs this bridge at document_start, including non-Turbo pages.
    if (!web) await context.addInitScript({ path: join(assets, 'bridge.js') })
    await page.goto(url)
    const cdp = await context.newCDPSession(page)
    const { frameTree } = await cdp.send('Page.getFrameTree')
    const { executionContextId } = await cdp.send('Page.createIsolatedWorld', {
      frameId: frameTree.frame.id,
      worldName: 'translator-verification',
    })
    async function isolated(expression) {
      const r = await cdp.send('Runtime.evaluate', {
        contextId: executionContextId,
        expression,
        returnByValue: true,
        awaitPromise: true,
      })
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
      return r.result.value
    }
    await isolated(engine + '\n;globalThis.engine = FrameworkVerification.install(' + web + ')')
    if (turbo) {
      await page.evaluate(() => {
        window.turboEvents = { load: 0, frame: 0 }
        document.addEventListener('turbo:load', () => window.turboEvents.load++)
        document.addEventListener('turbo:frame-render', () => window.turboEvents.frame++)
      })
    }
    // Keep a reference to the server node only through the hydration identity comparison.
    await page.evaluate(() => {
      window.serverKeeper = document.querySelector('#keeper')
      window.serverText = window.serverKeeper?.firstChild
      if (window.serverKeeper && location.search.includes('unmarked')) {
        const ref = new WeakRef(window.serverKeeper)
        const observer = new MutationObserver(() => {
          const el = ref.deref()
          if (!el?.isConnected || el.textContent === 'Settings' || el.textContent !== el.title) return
          window.firstRealTranslation = { text: el.textContent, at: performance.now() }
          observer.disconnect()
        })
        observer.observe(window.serverKeeper, {
          subtree: true,
          characterData: true,
          childList: true,
          attributes: true,
          attributeFilter: ['title'],
        })
      }
    })
    await page.addScriptTag({ path: join(assets, family + '.js') })
    const early = scenario.startsWith('github') || scenario.startsWith('unmarked') || scenario === 'translate-fence'
    if (early) await isolated('globalThis.scanBegan = performance.now(); engine.set("zh-CN")')
    row.preHydrationText = await page
      .locator('#keeper')
      .first()
      .textContent({ timeout: 1000 })
      .catch(() => null)
    if (scenario.startsWith('unmarked')) {
      row.preHydrationTitle = await page.locator('#keeper').getAttribute('title')
      await check(
        row.preHydrationText === 'Settings' && row.preHydrationTitle === 'Settings',
        'Initial scan changed server text or title before hydration',
      )
    }
    const atMount = await page.evaluate(async () => {
      const el = document.querySelector('#keeper')
      const source = el && {
        text: el.textContent,
        title: el.title,
        elementIdentity: el === window.serverKeeper,
        textIdentity: el.firstChild === window.serverText,
      }
      window.fixture = await window.mountFixture()
      return source
    })
    if (scenario.startsWith('unmarked')) {
      row.atMount = atMount
      await check(
        atMount?.text === 'Settings' && atMount.title === 'Settings' && atMount.elementIdentity && atMount.textIdentity,
        'Server source changed at entry to the genuine framework mount',
      )
    }
    const hydration = await page.evaluate(() => {
      const same = !window.serverKeeper || window.serverKeeper === document.querySelector('#keeper')
      const textSame = !window.serverText || window.serverText === document.querySelector('#keeper')?.firstChild
      delete window.serverKeeper
      delete window.serverText
      return { same, textSame, errors: window.hydrationErrors ?? [] }
    })
    row.recoverable = hydration.errors
    row.serverNodePreserved = hydration.same
    row.serverTextPreserved = hydration.textSame
    await check(hydration.same, 'Hydration replaced the original server node')
    await check(hydration.textSame, 'Hydration replaced the original server Text')
    if (scenario === 'bilingual') {
      await page.locator('react-app.loaded').waitFor({ state: 'attached' })
      await page.evaluate(() => {
        window.prose = document.querySelector('#description')
        window.proseText = window.prose.firstChild
        window.proseParent = window.prose.parentElement
        window.oldChildren = Array.from(window.proseParent.childNodes)
      })
      await isolated('globalThis.bi=FrameworkVerification.bilingualProbe()')
      await isolated(
        '(async()=>{const until=Date.now()+5000; while(!bi.matched() && Date.now()<until) await new Promise(r=>setTimeout(r,30))})()',
      )
      await page.waitForTimeout(200)
      const shape = () => {
        const translation = '框架拥有这个段落及其原始文本节点。'
        let rendered = null
        const onScreen = (rect) =>
          rect.width > 0 &&
          rect.height > 0 &&
          rect.right > 0 &&
          rect.bottom > 0 &&
          rect.left < innerWidth &&
          rect.top < innerHeight
        const look = (root) => {
          for (const el of root.querySelectorAll('*')) {
            if (el.shadowRoot) look(el.shadowRoot)
            if (
              !el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) ||
              !onScreen(el.getBoundingClientRect())
            )
              continue
            for (const node of el.childNodes) {
              if (node.nodeType !== Node.TEXT_NODE || !node.data.includes(translation)) continue
              const range = document.createRange()
              range.selectNodeContents(node)
              if (onScreen(range.getBoundingClientRect())) rendered = 'visible text'
            }
            for (const pseudo of ['::before', '::after']) {
              const css = getComputedStyle(el, pseudo)
              if (
                css.content.includes(translation) &&
                css.display !== 'none' &&
                css.visibility !== 'hidden' &&
                css.opacity !== '0'
              )
                rendered = pseudo
            }
          }
        }
        look(document.body)
        return {
          rendered,
          source: window.proseText.data,
          originalNode: window.prose.firstChild === window.proseText && window.proseText.parentElement === window.prose,
          originalChildren:
            window.prose.childNodes.length === 1 &&
            window.proseParent.childNodes.length === window.oldChildren.length &&
            window.oldChildren.every((c, i) => c === window.proseParent.childNodes[i]),
          inserted: Array.from(
            document.querySelectorAll('[data-wt-bilingual]'),
            (el) => el.parentElement?.id || el.parentElement?.tagName,
          ),
        }
      }
      row.bilingual = { matched: await isolated('bi.matched()'), after: await page.evaluate(shape) }
      await page.evaluate(async (s) => {
        await window.fixture.render({ ...s, ids: [3, 1, 2] })
      }, initial)
      row.bilingual.rerendered = await page.evaluate(() => document.querySelector('#description') === window.prose)
      await isolated('bi.dispose()')
      row.bilingual.restored = await page.evaluate(shape)
      await check(row.bilingual.matched, 'Bilingual fixture did not exercise its model callback')
      const source = 'This framework owns the paragraph and its original text node.'
      await check(
        row.bilingual.after.source === source && row.bilingual.after.rendered !== null,
        'Bilingual source or visible translation missing',
      )
      await check(
        row.bilingual.after.originalNode && row.bilingual.after.originalChildren,
        'Bilingual display changed the framework-owned children',
      )
      await check(
        row.bilingual.restored.originalNode && row.bilingual.restored.originalChildren,
        'Bilingual restore changed the framework-owned children',
      )
      await check(
        row.bilingual.restored.source === source && row.bilingual.restored.rendered === null,
        'Bilingual restore did not return verbatim original',
      )
      await page.evaluate(() => {
        delete window.prose
        delete window.proseText
        delete window.proseParent
        delete window.oldChildren
      })
    }
    if (!early) await isolated('engine.set("zh-CN")')
    // This page-world instrumentation only holds WeakRefs for removed elements and their Text children.
    await page.evaluate(() => {
      window.detachedRefs = []
      window.liveRoot = () => document.querySelector('framework-toolbar')?.shadowRoot ?? document
      window.keeper = window.liveRoot().querySelector('#keeper')
      window.keeperText = window.keeper.firstChild
      window.lookup = () => Array.from(document.querySelectorAll('[data-key]'))
      window.beforeRender = () => {
        window.previousKeys = new Map(window.lookup().map((el) => [el.dataset.key, el]))
      }
      window.afterRender = (turbo) => {
        const now = new Map(window.lookup().map((el) => [el.dataset.key, el]))
        const reused = Array.from(window.previousKeys).every(([id, el]) => turbo || !now.has(id) || now.get(id) === el)
        for (const el of window.previousKeys.values())
          if (!el.isConnected) window.detachedRefs.push(new WeakRef(el), new WeakRef(el.firstChild))
        window.previousKeys.clear()
        return reused
      }
    })
    for (let i = 0; i < rounds; i++) {
      const modes = ['zh-CN', 'zh-TW', 'off']
      const mode = modes[i < 3 ? i : random(3)]
      row.modes[mode] = (row.modes[mode] ?? 0) + 1
      const ids = [1, 2, 3, 4, 5, 6].filter(() => random(4) !== 0)
      if (random(2)) ids.reverse()
      const state = {
        ids,
        toggle: Boolean(random(2)),
        label: ['Settings', 'Save', 'Cancel', 'Close'][random(4)],
        portal: i < 3 ? Boolean(i % 2) : Boolean(random(2)),
      }
      // Alternate lifecycle ordering; never synthesize an editor/framework-owned write on its behalf.
      if (i % 2 === 0) await isolated('engine.set(' + JSON.stringify(mode) + ')')
      await page.evaluate(async (s) => {
        window.beforeRender()
        await window.fixture.render(s)
      }, state)
      await check(await page.evaluate((t) => window.afterRender(t), turbo), 'Keyed node identity changed at ' + i)
      if (i % 2) await isolated('engine.set(' + JSON.stringify(mode) + ')')
      const expected = await isolated(
        'Object.fromEntries(["Settings","Issues","Save","Cancel","Close"].map(s=>[s,engine.expected(s)]))',
      )
      if (mode !== 'off') await check(expected.Settings !== 'Settings', 'Missing dictionary guard ' + mode)
      const observed = await page.evaluate(
        async ({ expected, state, web }) => {
          function sample() {
            const r = window.liveRoot(),
              keeper = r.querySelector('#keeper'),
              variable = r.querySelector('#variable')
            const list = window.lookup(),
              portal = document.querySelector('#portal-label')
            const identity =
              keeper === window.keeper && keeper.firstChild === window.keeperText && keeper.childNodes.length === 1
            const structure =
              list.map((el) => Number(el.dataset.key)).join() === state.ids.join() &&
              (web ? Array.from(r.querySelector('slot').assignedElements()).every((el, n) => el === list[n]) : true)
            const value =
              keeper.textContent === expected.Settings &&
              variable.textContent === expected[state.label] &&
              (portal?.textContent ?? null) === (state.portal ? expected.Settings : null) &&
              list.every((el) => el.textContent === expected[Number(el.dataset.key) % 2 ? 'Issues' : 'Settings'])
            return {
              identity,
              structure,
              value,
              keeper: keeper.textContent,
              variable: variable.textContent,
              portal: portal?.textContent ?? null,
              first: list[0]?.textContent,
            }
          }
          let seen = sample()
          const end = performance.now() + 700
          while (!seen.value && performance.now() < end) {
            await new Promise((resolve) => setTimeout(resolve, 12))
            seen = sample()
          }
          return seen
        },
        { expected, state, web },
      )
      await check(observed.identity, 'Keeper/text replaced at ' + i)
      await check(observed.structure, 'Reordered list/assigned slot changed shape at ' + i)
      await check(observed.value, 'Rendered text at ' + i + ' ' + JSON.stringify({ mode, state, expected, observed }))
      if (i === 0 && scenario.startsWith('unmarked')) {
        const witness = await page.evaluate(() => window.firstRealTranslation)
        const started = await isolated('scanBegan')
        row.firstTranslation = {
          source: row.preHydrationText,
          text: observed.keeper,
          expected: expected.Settings,
          correct: observed.value && observed.identity,
          firstObservedMs: witness?.text === expected.Settings ? Math.round((witness.at - started) * 100) / 100 : null,
          elapsedMs: Math.round((await isolated('performance.now() - scanBegan')) * 100) / 100,
        }
      }
      row.rounds++
    }
    await page.evaluate(async () => {
      await window.fixture.unmount()
      delete window.fixture
      delete window.keeperText
      delete window.keeper
      await new Promise((r) => setTimeout(r, 75))
    })
    // DevTools otherwise holds DOM nodes printed by Vue's development hydration warnings.
    await cdp.send('Runtime.discardConsoleEntries')
    for (let i = 0; i < 4; i++) {
      await cdp.send('HeapProfiler.collectGarbage')
      await page.waitForTimeout(25)
    }
    row.memory = await page.evaluate(() => ({
      sampled: window.detachedRefs.length,
      retained: window.detachedRefs.filter((ref) => ref.deref()).length,
    }))
    await check(
      row.memory.sampled > 0 && row.memory.retained === 0,
      'Detached elements/text retained ' + JSON.stringify(row.memory),
    )
    if (turbo) {
      await page.evaluate(() => window.Turbo.visit('/framework-next'))
      await page.locator('#visited').waitFor()
      await page.waitForFunction(() => window.turboEvents.load > 0)
      row.turboEvents = await page.evaluate(() => window.turboEvents)
      await check(
        row.turboEvents.frame === rounds && row.turboEvents.load > 0,
        'Turbo did not perform real frame navigation and document load',
      )
    }
  } catch (error) {
    row.invariants.push(String(error.stack ?? error))
  } finally {
    await context.close()
  }
  row.seconds = Math.round((performance.now() - ts) / 10) / 100
  row.clean = ![row.invariants, row.recoverable, row.consoleErrors, row.hydrationWarnings, row.pageErrors].some(
    (a) => a.length,
  )
  return row
}
try {
  let next = 0
  await Promise.all(
    Array.from({ length: workers }, async () => {
      while (next < cases.length) {
        const index = next++
        rows[index] = await exercise(cases[index], index)
      }
    }),
  )
  const report = {
    versions,
    browser: browser.version(),
    rounds,
    workers,
    seconds: Math.round((performance.now() - start) / 10) / 100,
    rows,
    allClean: rows.every((r) => r.clean),
    supportedClean: rows.filter((r) => !r.scenario.startsWith('unmarked')).every((r) => r.clean),
  }
  await mkdir(dirname(output), { recursive: true })
  await writeFile(output, JSON.stringify(report, null, 2) + '\n')
  for (const row of rows)
    process.stdout.write([row.family, row.scenario, row.rounds, row.clean, JSON.stringify(row.memory)].join(' ') + '\n')
  if (!report.allClean) process.exitCode = 1
} finally {
  await browser.close()
}
