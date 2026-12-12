/** Independent real-browser controls for startup liveness, a delayed network bootstrap and
 * a split React commit. Uses the same built extension code and framework versions as the matrix. */
import { chromium } from '@playwright/test'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'

const [assetDirectory, destination] = process.argv.slice(2)
if (!assetDirectory || !destination) throw new Error('Expected assets and output JSON')
const assets = resolve(assetDirectory)
const engine = await readFile(join(assets, 'engine.js'), 'utf8')
const browser = await chromium.launch()
const rows = []
try {
  const cases = [
    { family: 'article' },
    { family: 'ordinary-shell' },
    { family: 'vue' },
    { family: 'react18' },
    { family: 'react19' },
    { family: 'react18', delayMs: 250 },
    { family: 'react19', delayMs: 400 },
    { family: 'vue', delayMs: 300 },
  ]
  for (const { family, delayMs } of cases) {
    const context = await browser.newContext()
    const page = await context.newPage()
    const row = { family, delayMs, assertions: [], console: [], pageErrors: [] }
    rows.push(row)
    const assert = (ok, why) => {
      row.assertions.push({ ok, why })
    }
    page.on('console', (m) => {
      if (m.type() === 'error' || (m.type() === 'warning' && /hydrati|mismatch/i.test(m.text())))
        row.console.push(m.text())
    })
    page.on('pageerror', (e) => row.pageErrors.push(e.message))
    let openNetwork
    const network = new Promise((r) => {
      openNetwork = r
    })
    try {
      const react = family.startsWith('react')
      const vue = family === 'vue'
      const heldReact = react && delayMs === undefined
      const heldNetwork = vue && delayMs === undefined
      const code = react
        ? await readFile(join(assets, family + (heldReact ? '-suspense' : '') + '.html'), 'utf8')
        : vue
          ? await readFile(join(assets, 'vue.html'), 'utf8')
          : '<button id="keeper" title="Settings">Settings</button>'
      const body =
        (family === 'article' ? '<article>' + code + '</article>' : '<div id="root">' + code + '</div>') +
        '<div id="portal"></div><button id="outside">Close</button>' +
        (heldNetwork ? '<script async src="/delayed.js"></script>' : '<script>void 0</script>')
      await context.addInitScript({ path: join(assets, 'bridge.js') })
      await page.route('**/*', async (route) => {
        const path = new URL(route.request().url()).pathname
        if (path === '/delayed.js') {
          await network
          return route.fulfill({
            contentType: 'application/javascript',
            body: 'window.vueMounted = window.mountFixture()',
          })
        }
        if (path === '/probe')
          return route.fulfill({
            contentType: 'text/html',
            body: '<!doctype html><html><head></head><body>' + body + '</body></html>',
          })
        return route.fulfill({ status: 204, body: '' })
      })
      await page.goto('https://github.com/probe' + (heldReact ? '?case=held-suspense' : ''), {
        waitUntil: 'domcontentloaded',
      })
      if (react || vue) await page.addScriptTag({ path: join(assets, family + '.js') })
      await page.evaluate(() => {
        window.originalButton = document.querySelector('#keeper')
        window.originalText = window.originalButton.firstChild
      })
      const cdp = await context.newCDPSession(page)
      const { frameTree } = await cdp.send('Page.getFrameTree')
      const { executionContextId } = await cdp.send('Page.createIsolatedWorld', {
        frameId: frameTree.frame.id,
        worldName: 'translation',
      })
      const isolated = async (expression) => {
        const result = await cdp.send('Runtime.evaluate', {
          contextId: executionContextId,
          expression,
          awaitPromise: true,
          returnByValue: true,
        })
        if (result.exceptionDetails)
          throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text)
        return result.result.value
      }
      await isolated(engine + '\n;globalThis.engine = FrameworkVerification.install(false)')
      const before = performance.now()
      const first = await isolated(
        'globalThis.started=performance.now(); engine.set("zh-CN"); [document.querySelector("#keeper").textContent,document.querySelector("#outside").textContent]',
      )
      row.first = first
      row.setReturnedMs = Math.round((performance.now() - before) * 100) / 100
      assert(first[1] === '关闭', 'ordinary sibling translated at start')
      assert(
        first[0] === (family === 'article' ? '设置' : 'Settings'),
        'first static write respects the application container',
      )
      if (delayMs !== undefined) {
        // Schedule and sample in the page itself so a CDP round trip cannot stand in for the delay.
        row.lateMount = await page.evaluate(
          (ms) =>
            new Promise((resolve, reject) => {
              const scheduled = performance.now()
              setTimeout(async () => {
                try {
                  const node = document.querySelector('#keeper')
                  const snapshot = {
                    elapsedMs: performance.now() - scheduled,
                    text: node.textContent,
                    title: node.title,
                    elementIdentity: node === window.originalButton,
                    textIdentity: node.firstChild === window.originalText,
                  }
                  await window.mountFixture()
                  resolve(snapshot)
                } catch (error) {
                  reject(error)
                }
              }, ms)
            }),
          delayMs,
        )
        assert(
          row.lateMount.text === 'Settings' &&
            row.lateMount.title === 'Settings' &&
            row.lateMount.elementIdentity &&
            row.lateMount.textIdentity,
          'unregistered root and its source survive a delayed framework call',
        )
      }
      if (heldReact) {
        await page.evaluate(() => {
          window.mountCompletion = window.mountFixture()
        })
        await page.waitForFunction(() => typeof window.releaseBoundary === 'function')
      }
      if (heldReact || heldNetwork) {
        // Keep real network/React work pending past the unclaimed-shell maximum. Elapsed time
        // here challenges the guarantee, it is never a signal allowing hydration to proceed.
        await page.waitForTimeout(5500)
        row.beforeRelease = await page.evaluate(() => [window.originalText.data, window.originalButton.title])
        assert(
          row.beforeRelease.every((s) => s === 'Settings'),
          'pending server Text and title survive the fallback deadline',
        )
        const dialog = await page.evaluate(
          () =>
            new Promise((resolve) => {
              const el = document.createElement('div')
              el.setAttribute('role', 'dialog')
              el.innerHTML = '<button>Close</button>'
              document.body.append(el)
              requestAnimationFrame(() => {
                const seen = el.textContent
                el.remove()
                resolve(seen)
              })
            }),
        )
        assert(dialog === '关闭', 'dynamic dialog translated before its first paint')
        if (heldNetwork) {
          openNetwork()
          await page.waitForFunction(() => Boolean(window.vueMounted))
          await page.evaluate(() => window.vueMounted.then(() => undefined))
        } else {
          await page.evaluate(() => {
            window.releaseBoundary()
            return window.mountCompletion.then(() => undefined)
          })
        }
      }
      await page.waitForFunction(() => document.querySelector('#keeper')?.textContent === '设置', null, {
        timeout: 5000,
      })
      row.actualReadyMs = Math.round((performance.now() - before) * 100) / 100
      const shape = () => {
        const el = document.querySelector('#keeper')
        return [el === window.originalButton, el.firstChild === window.originalText, el.textContent, el.title]
      }
      row.translated = await page.evaluate(shape)
      assert(
        row.translated.every((v, i) => (i < 2 ? v === true : v === '设置')),
        'actual translation holds the original server element and Text',
      )
      await isolated('engine.set("off")')
      row.restored = await page.evaluate(shape)
      assert(
        row.restored.every((v, i) => (i < 2 ? v === true : v === 'Settings')),
        'actual restoration is verbatim on the original nodes',
      )
      row.recoverable = await page.evaluate(() => window.hydrationErrors ?? [])
      assert(!row.recoverable.length, 'framework reported no hydration recovery')
    } catch (error) {
      row.error = String(error.stack ?? error)
    } finally {
      openNetwork()
      await context.close()
    }
    row.clean = !row.error && !row.pageErrors.length && !row.console.length && row.assertions.every((r) => r.ok)
  }
  await writeFile(destination, JSON.stringify({ browser: browser.version(), rows }, null, 2))
  for (const row of rows) process.stdout.write(row.family + ' ' + row.clean + '\n')
  if (rows.some((row) => !row.clean)) process.exitCode = 1
} finally {
  await browser.close()
}
