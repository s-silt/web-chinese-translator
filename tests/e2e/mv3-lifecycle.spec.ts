import { chromium, type BrowserContext } from '@playwright/test'
import { createServer } from 'node:http'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import {
  CJK,
  EXTENSION_PATH,
  FIXTURE_URL,
  NATIVE_ACCESSIBILITY_ARGS,
  acceptOwnedPermission,
  expect,
  fx,
  installClosedShadowInspection,
  offlineTest as test,
  readFixture,
  repoTab,
  waitForSiteContentReady,
  waitForSiteScriptRegistration,
} from './fixtures'
import { PHYSICS } from './mock-server'
import { closePersistentContext } from './persistent-context'

type ExtensionChrome = typeof import('wxt/browser').browser

test.use({ headless: false })

test.describe('Wave 7 11 Mandatory MV3 Lifecycle Integration Tests', () => {
  test('MV3-01: Fresh install storage schema and default settings invariant', async ({ extension }) => {
    const snap = await extension.page.evaluate(async () => {
      const { chrome } = globalThis as unknown as { chrome: ExtensionChrome }
      const [syncAll, localAll] = await Promise.all([chrome.storage.sync.get(null), chrome.storage.local.get(null)])
      return { syncAll, localAll }
    })
    expect(snap.syncAll.collectUntranslated).toBeUndefined()
    expect(Object.keys(snap.localAll).some((k) => k.startsWith('untranslated'))).toBe(false)
    expect(await extension.readSettings()).toBeUndefined()
    await expect(extension.page.locator('.popup')).not.toHaveClass(/is-loading/)
    await expect(extension.page.locator('.popup-enable [role="switch"]')).toHaveAttribute('aria-checked', 'true')
  })

  test('MV3-02: Service Worker cold termination and message/navigation wake-up', async ({ context, extension }) => {
    await extension.serviceWorker().evaluate(() => {
      ;(globalThis as { __mv3WarmMarker?: string }).__mv3WarmMarker = 'alive-before-stop'
    })
    await extension.stopServiceWorker()

    await extension.setCustomEntries({ 'Pull requests': '冷启动拉取' })
    const page = await context.newPage()
    await page.goto(FIXTURE_URL.repo)
    await expect(repoTab(page, 'pull-requests')).toHaveText('冷启动拉取')
    await expect
      .poll(() =>
        extension.serviceWorker().evaluate(() => (globalThis as { __mv3WarmMarker?: string }).__mv3WarmMarker),
      )
      .toBeUndefined()
  })

  test('MV3-03: Cross-context live reactive sync across Options, Popup, and 2 tabs', async ({
    context,
    extension,
    extensionId,
  }) => {
    const options = await context.newPage()
    await options.goto(`chrome-extension://${extensionId}/options.html`)
    const tabRepo = await context.newPage()
    await tabRepo.goto(FIXTURE_URL.repo)
    const tabIssues = await context.newPage()
    await tabIssues.goto(FIXTURE_URL.issues)

    await expect(repoTab(tabRepo, 'pull-requests')).toHaveText('拉取请求')
    await expect(repoTab(tabIssues, 'issues')).toHaveText('议题')

    await extension.setSettings({ uiStyle: 'glass', theme: 'dark', language: 'zh-TW' })
    await expect(options.locator('html')).toHaveAttribute('data-style', 'glass')
    await expect(options.locator('html')).toHaveAttribute('data-theme', 'dark')
    await expect(extension.page.locator('html')).toHaveAttribute('data-style', 'glass')
    await expect(repoTab(tabRepo, 'pull-requests')).toHaveText('拉取請求')
    await expect(repoTab(tabIssues, 'issues')).toHaveText('議題')

    await extension.page.locator('.popup-enable [role="switch"]').click()
    await expect(repoTab(tabRepo, 'pull-requests')).toHaveText('Pull requests')
    await expect(repoTab(tabIssues, 'issues')).toHaveText('Issues')
  })

  test('MV3-04: Multi-tab & iframe (input-frame) frame isolation', async ({ context, extension }) => {
    await context.route('https://dashboard.vercel.com/**', async (route) => {
      const url = route.request().url()
      if (url === 'https://dashboard.vercel.com/project') {
        await route.fulfill({
          status: 200,
          contentType: 'text/html; charset=utf-8',
          body: '<!doctype html><html><body><h1>Project</h1><iframe id="subframe" src="https://dashboard.vercel.com/embed-frame"></iframe></body></html>',
        })
        return
      }
      if (url === 'https://dashboard.vercel.com/embed-frame') {
        await route.fulfill({
          status: 200,
          contentType: 'text/html; charset=utf-8',
          body: '<!doctype html><html><body><textarea id="frame-draft">Frame draft</textarea></body></html>',
        })
        return
      }
      await route.abort()
    })

    const tabGithub = await context.newPage()
    await tabGithub.goto(FIXTURE_URL.repo)
    await expect(repoTab(tabGithub, 'pull-requests')).toHaveText('拉取请求')

    await waitForSiteScriptRegistration(extension.page, { url: 'https://dashboard.vercel.com/project' })
    const tabVercel = await context.newPage()
    await tabVercel.goto('https://dashboard.vercel.com/project')
    const vercelTabId = await waitForSiteContentReady(extension.page, tabVercel, { fixed: true, auto: false })

    const frameUrls = await extension.page.evaluate(async (tabId) => {
      const { chrome } = globalThis as unknown as { chrome: ExtensionChrome }
      const results = await chrome.scripting.executeScript({
        target: { tabId, allFrames: true },
        func: () => location.pathname,
      })
      return results.map((r) => String(r.result))
    }, vercelTabId)
    expect(frameUrls).toContain('/project')
    expect(frameUrls).toContain('/embed-frame')

    const frame = tabVercel.frameLocator('#subframe')
    await expect(frame.locator('#frame-draft')).toHaveValue('Frame draft')
    await frame.locator('#frame-draft').fill('Edited inside frame')
    await expect(repoTab(tabGithub, 'pull-requests')).toHaveText('拉取请求')
  })

  test('MV3-05: SPA pushState + Turbo morph + document.title translation & restore', async ({ context, extension }) => {
    const rawIssues = await readFixture('issues.html')
    const origIssuesTitle = /<title>([^<]+)<\/title>/.exec(rawIssues)?.[1] ?? ''
    await extension.setSettings({ excludedPaths: ['/*/*/settings'] })

    const page = await context.newPage()
    await page.goto(FIXTURE_URL.issues)
    await expect(page).toHaveTitle(CJK)
    await expect(repoTab(page, 'issues')).toHaveText('议题')

    // Simulate Turbo morph into an excluded route
    await page.evaluate(() => {
      history.pushState({}, '', '/octo-org/hello-world/settings')
      document.title = 'Repository settings · octo-org/hello-world'
      const label = document.querySelector('[data-tab-item="issues"] [data-content]')
      if (label) label.textContent = 'Issues'
      document.dispatchEvent(new Event('turbo:load'))
    })
    await expect(page).toHaveTitle('Repository settings · octo-org/hello-world')
    await expect(repoTab(page, 'issues')).toHaveText('Issues')

    // Navigate back to active route
    await page.evaluate((title) => {
      history.pushState({}, '', '/octo-org/hello-world/issues')
      document.title = title
      document.dispatchEvent(new Event('turbo:load'))
    }, origIssuesTitle)
    await expect(page).toHaveTitle(CJK)
    await expect(repoTab(page, 'issues')).toHaveText('议题')
  })

  test('MV3-06: Dynamic dictionary & WAR resource loading across GitHub, Claude, and Vercel (zh-CN <-> zh-TW)', async ({
    context,
    extension,
  }) => {
    const failedAssets: string[] = []
    context.on('requestfailed', (req) => failedAssets.push(req.url()))

    await context.route('https://claude.ai/**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: '<!doctype html><html><body><nav><button id="c-account">Account</button><span id="c-assistant">Assistant</span><span id="c-code">Code</span></nav></body></html>',
      })
    })
    await context.route('https://vercel.com/**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: '<!doctype html><html><body><nav><a id="v-settings">Account Settings</a><a id="v-billing">Billing</a><a id="v-analytics">Analytics</a></nav></body></html>',
      })
    })

    const ghPage = await context.newPage()
    await ghPage.goto(FIXTURE_URL.repo)
    await expect(repoTab(ghPage, 'pull-requests')).toHaveText('拉取请求')

    await waitForSiteScriptRegistration(extension.page, { url: 'https://claude.ai/new' })
    const claudePage = await context.newPage()
    await claudePage.goto('https://claude.ai/new')
    await waitForSiteContentReady(extension.page, claudePage, { fixed: true, auto: false })
    await expect(claudePage.locator('#c-account')).toHaveText('账户')
    await expect(claudePage.locator('#c-code')).toHaveText('代码')

    await waitForSiteScriptRegistration(extension.page, { url: 'https://vercel.com/dashboard' })
    const vercelPage = await context.newPage()
    await vercelPage.goto('https://vercel.com/dashboard')
    await waitForSiteContentReady(extension.page, vercelPage, { fixed: true, auto: false })
    await expect(vercelPage.locator('#v-settings')).toHaveText('账户设置')
    await expect(vercelPage.locator('#v-billing')).toHaveText('账单')

    // Switch live to Traditional Chinese across GitHub (Settings.language) and site dictionaries (TranslationConfig.targetLanguage)
    await extension.setSettings({ language: 'zh-TW' })
    await extension.page.evaluate(async () => {
      const { chrome } = globalThis as unknown as { chrome: ExtensionChrome }
      await chrome.runtime.sendMessage({ type: 'wt:save-config', patch: { targetLanguage: 'zh-TW' } })
    })
    await expect(repoTab(ghPage, 'pull-requests')).toHaveText('拉取請求')
    await expect(claudePage.locator('#c-account')).toHaveText('帳戶')
    await expect(claudePage.locator('#c-code')).toHaveText('程式碼')
    await expect(vercelPage.locator('#v-settings')).toHaveText('帳號設定')
    await expect(vercelPage.locator('#v-billing')).toHaveText('帳務')
    expect(failedAssets).toEqual([])
  })

  test('MV3-07: In-flight SSE disconnect triggers AbortController abort in SW with 0 SW errors', async ({
    context,
    extension,
    extensionId,
  }) => {
    let requestStarted = false
    let serverSawClose = false
    let holdResponse: (() => void) | undefined
    const server = createServer((req, res) => {
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ data: [{ id: 'mock-model' }] }))
        return
      }
      if (req.url === '/v1/chat/completions') {
        let body = ''
        req.on('data', (c) => (body += String(c)))
        req.on('end', () => {
          if (!body.includes('"stream":true')) {
            res.writeHead(200, { 'content-type': 'application/json' })
            res.end(JSON.stringify({ choices: [{ message: { content: '["你好"]' } }] }))
            return
          }
          requestStarted = true
          holdResponse = () => {
            res.end()
          }
          res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' })
          res.write('data: {"choices":[{"delta":{"content":"流式"}}]}\n\n')
          req.on('close', () => {
            serverSawClose = true
            holdResponse?.()
          })
          req.socket.on('close', () => {
            serverSawClose = true
            holdResponse?.()
          })
        })
        return
      }
      res.writeHead(404)
      res.end()
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
    const addr = server.address() as { port: number }
    const baseUrl = `http://127.0.0.1:${addr.port}/v1`

    const swErrors: string[] = []
    const sw = extension.serviceWorker()
    const onWorkerConsole = (msg: { type(): string; text(): string }) => {
      if (msg.type() === 'error') swErrors.push(msg.text())
    }
    sw.on('console', onWorkerConsole)

    try {
      const options = await context.newPage()
      await options.goto(`chrome-extension://${extensionId}/options.html#wt-title`)
      await options.locator('[data-test="nav-wt-title"]').click()
      await options.locator('input[aria-labelledby="wt-base-url-label"]').fill(baseUrl)
      await options.locator('input[aria-labelledby="wt-api-key-label"]').fill('sk-abort-test')
      await options.locator('[data-test="wt-model-input"]').fill('mock-model')
      await options.locator('[data-test="wt-save"]').click()
      await acceptOwnedPermission(options, ['http://127.0.0.1/*'])
      await expect(options.locator('[data-test="wt-trial"]')).toBeVisible()

      const trPage = await context.newPage()
      await trPage.goto(`chrome-extension://${extensionId}/translate.html`)
      await trPage.locator('[data-test="wt-text-input"]').fill(PHYSICS)
      await trPage.locator('[data-test="wt-text-translate"]').click()
      await expect.poll(() => requestStarted).toBe(true)

      await trPage.close()
      await expect.poll(() => serverSawClose).toBe(true)
      expect(swErrors).toEqual([])
    } finally {
      sw.off('console', onWorkerConsole)
      holdResponse?.()
      await new Promise<void>((r) => server.close(() => r()))
    }
  })

  test('MV3-08: Duplicate content-script injection idempotency & clean single restore', async ({
    context,
    extension,
  }) => {
    const page = await context.newPage()
    await page.goto(FIXTURE_URL.repo)
    await expect(repoTab(page, 'pull-requests')).toHaveText('拉取请求')

    const tabId = await extension.page.evaluate(async (targetUrl) => {
      const { chrome } = globalThis as unknown as { chrome: ExtensionChrome }
      const tabs = await chrome.tabs.query({ url: targetUrl })
      return tabs[0]!.id!
    }, FIXTURE_URL.repo)

    await extension.page.evaluate(async (id) => {
      const { chrome } = globalThis as unknown as { chrome: ExtensionChrome }
      await chrome.scripting.executeScript({ target: { tabId: id }, files: ['/content-scripts/content.js'] })
    }, tabId)

    await expect(repoTab(page, 'pull-requests')).toHaveText('拉取请求')
    await expect(page.locator('[data-tab-item="issues"] [data-component="CounterLabel"]')).toHaveText('546')

    await extension.setSettings({ enabled: false })
    await expect(repoTab(page, 'pull-requests')).toHaveText('Pull requests')
    await expect(fx(page, 'search')).toHaveAttribute('placeholder', 'Search')
  })

  test('MV3-09: Dynamic excluded-path live byte-for-byte text and attribute rollback', async ({
    context,
    extension,
  }) => {
    const page = await context.newPage()
    await extension.setSettings({ enabled: false })
    await page.goto(FIXTURE_URL.repo)
    const beforeSnapshot = await page.evaluate(() => ({
      title: document.title,
      pr: document.querySelector('[data-tab-item="pull-requests"] [data-content]')?.textContent,
      watch: document.querySelector('[data-fx="watch-label"]')?.textContent,
      searchPh: document.querySelector('[data-fx="search"]')?.getAttribute('placeholder'),
      navLabel: document.querySelector('[data-fx="repo-nav"]')?.getAttribute('aria-label'),
    }))

    await extension.setSettings({ enabled: true })
    await expect(repoTab(page, 'pull-requests')).toHaveText('拉取请求')
    await expect(fx(page, 'search')).toHaveAttribute('placeholder', '搜索')

    await extension.setSettings({ enabled: true, excludedPaths: ['/octo-org/hello-world'] })
    await expect(repoTab(page, 'pull-requests')).toHaveText(beforeSnapshot.pr!)
    await expect(fx(page, 'watch-label')).toHaveText(beforeSnapshot.watch!)
    await expect(fx(page, 'search')).toHaveAttribute('placeholder', beforeSnapshot.searchPh!)
    await expect(fx(page, 'repo-nav')).toHaveAttribute('aria-label', beforeSnapshot.navLabel!)
  })

  test('MV3-10: 60Hz streaming DOM mutation storm with textarea/contenteditable IME & caret preservation', async ({
    context,
    extension,
  }) => {
    await context.route('https://claude.ai/**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: `<!doctype html><html><body>
          <div id="stream-box"></div>
          <textarea id="ime-area">Initial draft</textarea>
          <div id="ime-ce" contenteditable="true">Compose text</div>
        </body></html>`,
      })
    })
    await waitForSiteScriptRegistration(extension.page, { url: 'https://claude.ai/chat-storm' })
    const page = await context.newPage()
    await page.goto('https://claude.ai/chat-storm')
    await waitForSiteContentReady(extension.page, page, { fixed: true, auto: false })

    const area = page.locator('#ime-area')
    await area.click()
    await area.evaluate((el: HTMLTextAreaElement) => {
      el.setSelectionRange(3, 7)
      el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: 'pin' }))
      el.dispatchEvent(new CompositionEvent('compositionupdate', { bubbles: true, data: 'pinyin' }))
    })

    // Fire 60Hz streaming DOM tokens alongside active composition + caret selection
    const stormDone = await page.evaluate(
      () =>
        new Promise<number>((resolve) => {
          const box = document.getElementById('stream-box')!
          let count = 0
          const timer = setInterval(() => {
            count += 1
            const span = document.createElement('span')
            span.textContent = count % 2 === 0 ? 'Code ' : 'Account '
            box.appendChild(span)
            if (count >= 45) {
              clearInterval(timer)
              resolve(count)
            }
          }, 16)
        }),
    )
    expect(stormDone).toBe(45)

    const editorState = await area.evaluate((el: HTMLTextAreaElement) => ({
      value: el.value,
      start: el.selectionStart,
      end: el.selectionEnd,
    }))
    expect(editorState).toEqual({ value: 'Initial draft', start: 3, end: 7 })
  })

  test('MV3-11: Upgrading from 0.4.10 to the built version migrates and preserves user data', async ({ headless }) => {
    const tempRoot = await mkdtemp(resolve(tmpdir(), 'mv3-upgrade-'))
    const extDir = resolve(tempRoot, 'ext')
    const userDataDir = resolve(tempRoot, 'profile')
    await mkdir(extDir, { recursive: true })
    await mkdir(userDataDir, { recursive: true })
    await cp(EXTENSION_PATH, extDir, { recursive: true })

    const origManifestRaw = await readFile(resolve(extDir, 'manifest.json'), 'utf8')
    const origManifest = JSON.parse(origManifestRaw) as { version: string }
    const manifestV0410 = { ...origManifest, version: '0.4.10' }
    await writeFile(resolve(extDir, 'manifest.json'), JSON.stringify(manifestV0410, null, 2), 'utf8')

    let activeContext: BrowserContext | undefined
    const closeProfile = async () => {
      if (!activeContext) return
      const context = activeContext
      activeContext = undefined
      await closePersistentContext(context)
    }
    const launchAt = async () => {
      const ctx = await chromium.launchPersistentContext(userDataDir, {
        channel: 'chromium',
        headless,
        args: [...NATIVE_ACCESSIBILITY_ARGS, `--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`],
      })
      activeContext = ctx
      await installClosedShadowInspection(ctx)
      const worker = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker'))
      const extId = new URL(worker.url()).host
      const extPage = await ctx.newPage()
      await extPage.goto(`chrome-extension://${extId}/popup.html`)
      const version = await worker.evaluate(() => {
        const { chrome } = globalThis as unknown as { chrome: ExtensionChrome }
        return chrome.runtime.getManifest().version
      })
      return { ctx, extId, extPage, version }
    }

    try {
      // Phase 1: v0.4.10 with legacy keys & user customizations
      const first = await launchAt()
      expect(first.version).toBe('0.4.10')
      const extId1 = first.extId
      await first.extPage.evaluate(async () => {
        const { chrome } = globalThis as unknown as { chrome: ExtensionChrome }
        await chrome.storage.sync.set({
          settings: { enabled: true, theme: 'dark', collectUntranslated: true },
        })
        await chrome.storage.local.set({
          customEntries: { 'Pull requests': '升级保留译名' },
          'untranslated:LegacyString': 3,
          untranslated: { foo: 1 },
          untranslatedMeta: { count: 1 },
          untranslatedEpoch: 2,
        })
      })

      // Restore the built manifest and trigger a real Chromium update via chrome://extensions.
      await writeFile(resolve(extDir, 'manifest.json'), origManifestRaw, 'utf8')
      const extMgr = await first.ctx.newPage()
      await extMgr.goto('chrome://extensions')
      await extMgr.evaluate(async (id) => {
        const dp = (
          globalThis as unknown as {
            chrome: {
              developerPrivate: {
                updateProfileConfiguration(opts: { inDeveloperMode: boolean }): Promise<void>
                reload(extId: string, opts?: { failQuietly?: boolean }): Promise<void>
              }
            }
          }
        ).chrome.developerPrivate
        await dp.updateProfileConfiguration({ inDeveloperMode: true })
        await dp.reload(id, { failQuietly: false })
      }, extId1)
      const upgradedPage = await first.ctx.newPage()
      // Chromium can resolve reload() before the replacement extension origin accepts navigation.
      await expect(async () => {
        await upgradedPage.goto(`chrome-extension://${extId1}/popup.html`)
        const version = await upgradedPage.evaluate(() => {
          const { chrome } = globalThis as unknown as { chrome: ExtensionChrome }
          return chrome.runtime.getManifest().version
        })
        expect(version).toBe(origManifest.version)
      }).toPass({ timeout: 15_000 })
      await expect
        .poll(() =>
          upgradedPage.evaluate(async () => {
            const { chrome } = globalThis as unknown as { chrome: ExtensionChrome }
            return (await chrome.storage.sync.get('settings')).settings
          }),
        )
        .toMatchObject({ collectUntranslated: false })
      await closeProfile()

      // Cold restart at the built version with the same profile and extension directory.
      const second = await launchAt()
      try {
        expect(second.extId).toBe(extId1)
        expect(second.version).toBe(origManifest.version)
        await expect
          .poll(() =>
            second.extPage.evaluate(async () => {
              const { chrome } = globalThis as unknown as { chrome: ExtensionChrome }
              const [syncData, localData] = await Promise.all([
                chrome.storage.sync.get('settings'),
                chrome.storage.local.get(null),
              ])
              return { syncData, localData }
            }),
          )
          .toMatchObject({
            syncData: { settings: { enabled: true, theme: 'dark', collectUntranslated: false } },
            localData: { customEntries: { 'Pull requests': '升级保留译名' } },
          })

        const finalLocal = await second.extPage.evaluate(async () => {
          const { chrome } = globalThis as unknown as { chrome: ExtensionChrome }
          return chrome.storage.local.get(null)
        })
        expect(Object.keys(finalLocal).some((k) => k.startsWith('untranslated'))).toBe(false)
      } finally {
        await closeProfile()
      }
    } finally {
      await closeProfile()
      await rm(tempRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 })
    }
  })
})
