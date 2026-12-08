import { chromium, test as baseTest, type BrowserContext, type Page } from '@playwright/test'
import { closePersistentContext } from './persistent-context'
import { EXTENSION_PATH, NATIVE_ACCESSIBILITY_ARGS, expect } from './fixtures'
import { startMock } from './mock-server'

type ExtensionChrome = typeof import('wxt/browser').browser

const ENDPOINT = 'https://fixture-metrics.devin.ai/v1'

const TRANSLATIONS: Readonly<Record<string, string>> = {
  'Shared workspace navigation': '共享工作区导航',
  'Overview of distributed consensus protocols in modern systems.': '现代系统中分布式共识协议概述。',
  'Detailed guide to asynchronous replication and fault recovery.': '异步复制与故障恢复详细指南。',
  'Third route appendix that should remain untranslated after restore.': '恢复原文后不应被自动翻译的第三路由附录。',
  'First multipage chapter on deterministic state machines.': '确定性状态机多页第一章。',
  'Second multipage chapter continuing manual session across documents.': '跨文档延续手动翻译会话的第二章。',
  'External domain article that must stay in original English.': '外域文章应保持英文原文。',
}

baseTest.describe.configure({ timeout: 90_000 })

baseTest.describe('手动整页翻译跨页续接、BFCache 保活与敏感页边界', () => {
  let externalServer: Awaited<ReturnType<typeof startMock>>
  const externalOriginUrl = (): string => externalServer.url.replace('127.0.0.1', 'reader.fixture.test')

  baseTest.beforeEach(async () => {
    externalServer = await startMock()
  })

  baseTest.afterEach(async () => {
    await externalServer.close()
  })

  async function launchWithBfcache(): Promise<{
    context: BrowserContext
    extensionId: string
    control: Page
    requestedTexts: string[]
  }> {
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      headless: false,
      ignoreDefaultArgs: ['--disable-back-forward-cache'],
      viewport: { width: 1280, height: 800 },
      args: [
        ...NATIVE_ACCESSIBILITY_ARGS,
        `--disable-extensions-except=${EXTENSION_PATH}`,
        `--load-extension=${EXTENSION_PATH}`,
        '--lang=zh-CN',
        '--host-resolver-rules=MAP reader.fixture.test 127.0.0.1',
        '--no-proxy-server',
      ],
    })
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
    const extensionId = new URL(worker.url()).host
    const requestedTexts: string[] = []

    await context.route(`${ENDPOINT}/**`, async (route) => {
      if (route.request().url() !== `${ENDPOINT}/chat/completions`) {
        await route.abort()
        return
      }
      const payload = route.request().postDataJSON() as { messages?: Array<{ content?: string }> }
      const userContent = payload.messages?.[1]?.content ?? '[]'
      const parsed = JSON.parse(userContent) as string[] | { texts?: string[] }
      const texts = Array.isArray(parsed) ? parsed : (parsed.texts ?? [])
      requestedTexts.push(...texts)
      const out = texts.map((item) => TRANSLATIONS[item.trim()] ?? `译文：${item.trim()}`)
      await route.fulfill({
        status: 200,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify({ choices: [{ message: { content: JSON.stringify(out) } }] }),
      })
    })

    const control = await context.newPage()
    await control.goto(`chrome-extension://${extensionId}/popup.html`)
    await control.evaluate(async (endpoint) => {
      const { chrome } = globalThis as unknown as { chrome: ExtensionChrome }
      await chrome.storage.sync.set({
        settings: {
          enabled: true,
          translateTime: true,
          translateTitle: true,
          excludedPaths: [],
          language: 'auto',
          uiLanguage: 'zh-CN',
          theme: 'auto',
          uiStyle: 'classic',
        },
      })
      await chrome.storage.local.set({
        translationConfig: {
          baseUrl: endpoint,
          model: 'fixture-model',
          targetLanguage: 'zh-CN',
          sourceLanguage: 'auto',
          displayMode: 'replace',
          bilingualStyle: 'subtle',
          autoOrigins: [],
          excludedHosts: [],
          disabledDictionaries: ['devin'],
          floatingButtonEnabled: false,
          selectionPopupEnabled: false,
          proactiveAssistEnabled: false,
          inputTranslationEnabled: false,
          videoSubtitleEnabled: false,
          hoverTranslateEnabled: false,
        },
      })
    }, ENDPOINT)

    return { context, extensionId, control, requestedTexts }
  }

  async function findTabId(control: Page, url: string): Promise<number> {
    let tabId: number | undefined
    await expect
      .poll(async () => {
        tabId = await control.evaluate(async (targetUrl) => {
          const { chrome } = globalThis as unknown as { chrome: ExtensionChrome }
          const tabs = await chrome.tabs.query({})
          return tabs.find((item) => item.url === targetUrl)?.id
        }, url)
        return tabId
      })
      .toEqual(expect.any(Number))
    return tabId!
  }

  async function translateTab(control: Page, tabId: number, url: string): Promise<void> {
    const reply = await control.evaluate(
      async ({ id, targetUrl }) => {
        const { chrome } = globalThis as unknown as { chrome: ExtensionChrome }
        return chrome.runtime.sendMessage({ type: 'wt:translate-page', tabId: id, url: targetUrl })
      },
      { id: tabId, targetUrl: url },
    )
    expect(reply).toMatchObject({ ok: true })
  }

  async function restoreTab(control: Page, tabId: number, url: string): Promise<void> {
    const reply = await control.evaluate(
      async ({ id, targetUrl }) => {
        const { chrome } = globalThis as unknown as { chrome: ExtensionChrome }
        return chrome.runtime.sendMessage({ type: 'wt:page-action', action: 'restore', tabId: id, url: targetUrl })
      },
      { id: tabId, targetUrl: url },
    )
    expect(reply).toMatchObject({ ok: true })
  }

  baseTest('SPA 路由切换自动接续手动整页翻译、共享顶栏零闪回英文，恢复原文后退出会话', async () => {
    const { context, control, requestedTexts } = await launchWithBfcache()
    const spaHtml = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>SPA Docs</title></head><body>
      <header><nav><span id="shared-header">Shared workspace navigation</span>
        <a id="to-route-2" href="/docs/replication">Replication</a>
        <a id="to-route-3" href="/docs/appendix">Appendix</a>
      </nav></header>
      <main id="view"><p id="article-body">Overview of distributed consensus protocols in modern systems.</p></main>
      <script>
        window.__headerHistory = [];
        const headerEl = document.getElementById('shared-header');
        new MutationObserver(() => {
          window.__headerHistory.push(headerEl.textContent);
        }).observe(headerEl, { childList: true, subtree: true, characterData: true });
        document.getElementById('to-route-2').addEventListener('click', (e) => {
          e.preventDefault();
          window.__headerHistory.length = 0;
          history.pushState({}, '', '/docs/replication');
          window.dispatchEvent(new PopStateEvent('popstate'));
          setTimeout(() => {
            document.getElementById('view').innerHTML =
              '<p id="article-body">Detailed guide to asynchronous replication and fault recovery.</p>';
          }, 30);
        });
        document.getElementById('to-route-3').addEventListener('click', (e) => {
          e.preventDefault();
          history.pushState({}, '', '/docs/appendix');
          window.dispatchEvent(new PopStateEvent('popstate'));
          setTimeout(() => {
            document.getElementById('view').innerHTML =
              '<p id="article-body">Third route appendix that should remain untranslated after restore.</p>';
          }, 30);
        });
      </script>
    </body></html>`

    try {
      await context.route('https://app.devin.ai/docs/**', (route) =>
        route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: spaHtml }),
      )
      const page = await context.newPage()
      await page.goto('https://app.devin.ai/docs/overview')
      await page.bringToFront()
      const tabId = await findTabId(control, 'https://app.devin.ai/docs/overview')

      // 未开启本站自动翻译，初始保持英文
      await expect(page.locator('#article-body')).toHaveText(
        'Overview of distributed consensus protocols in modern systems.',
      )

      // 手动触发「翻译本页」
      await translateTab(control, tabId, 'https://app.devin.ai/docs/overview')
      await expect(page.locator('#shared-header')).toHaveText('共享工作区导航')
      await expect(page.locator('#article-body')).toHaveText('现代系统中分布式共识协议概述。')

      // 点击 SPA 路由链接切换到新路径：新内容自动译出，共享顶栏全程不闪回英文
      await page.locator('#to-route-2').click()
      await expect(page).toHaveURL('https://app.devin.ai/docs/replication')
      await expect(page.locator('#article-body')).toHaveText('异步复制与故障恢复详细指南。')
      await expect(page.locator('#shared-header')).toHaveText('共享工作区导航')
      const headerSnapshots = await page.evaluate(
        () => (window as Window & { __headerHistory?: string[] }).__headerHistory ?? [],
      )
      expect(headerSnapshots).not.toContain('Shared workspace navigation')

      // 点击「恢复原文」退出手动翻译会话，再切到第三路由不再自动翻译
      await restoreTab(control, tabId, 'https://app.devin.ai/docs/replication')
      await expect(page.locator('#shared-header')).toHaveText('Shared workspace navigation')
      await expect(page.locator('#article-body')).toHaveText(
        'Detailed guide to asynchronous replication and fault recovery.',
      )

      await page.locator('#to-route-3').click()
      await expect(page).toHaveURL('https://app.devin.ai/docs/appendix')
      await expect(page.locator('#article-body')).toHaveText(
        'Third route appendix that should remain untranslated after restore.',
      )
      await page.waitForTimeout(500)
      expect(requestedTexts).not.toContain('Third route appendix that should remain untranslated after restore.')
    } finally {
      await closePersistentContext(context)
    }
  })

  baseTest('同源 MPA 跨文档跳转自动补注入延续，外链跳转后浏览器后退命中 BFCache 保留已译中文', async () => {
    const testInfo = baseTest.info()
    const { context, control, requestedTexts } = await launchWithBfcache()
    const mpaPage1 = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Chapter 1</title></head><body>
      <main>
        <p id="chapter-text">First multipage chapter on deterministic state machines.</p>
        <a id="next-chapter" href="/chapters/two">Next chapter</a>
      </main>
    </body></html>`
    const mpaPage2 = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Chapter 2</title></head><body>
      <main>
        <p id="chapter-text">Second multipage chapter continuing manual session across documents.</p>
      </main>
      <script>
        window.addEventListener('pageshow', (event) => {
          window.__bfcachePersisted = event.persisted;
        });
      </script>
    </body></html>`

    try {
      await context.route('https://app.devin.ai/chapters/**', (route) => {
        const pathname = new URL(route.request().url()).pathname
        const body = pathname === '/chapters/two' ? mpaPage2 : mpaPage1
        return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body })
      })

      const page = await context.newPage()
      await page.goto('https://app.devin.ai/chapters/one')
      await page.bringToFront()
      const tabId = await findTabId(control, 'https://app.devin.ai/chapters/one')

      await translateTab(control, tabId, 'https://app.devin.ai/chapters/one')
      await expect(page.locator('#chapter-text')).toHaveText('确定性状态机多页第一章。')

      // 点击普通 <a href> 跨文档同源跳转（无预注册脚本）：后台自动补注入并接续整页翻译
      await page.locator('#next-chapter').click()
      await expect(page).toHaveURL('https://app.devin.ai/chapters/two')
      await expect(page.locator('#chapter-text')).toHaveText('跨文档延续手动翻译会话的第二章。')

      // 跳往外域再按浏览器「后退」：外域不继承整页翻译，后退命中 BFCache 时已译中文不被抹回英文
      await page.goto(`${externalOriginUrl()}/page`)
      await page.goBack({ waitUntil: 'commit' })
      await expect(page).toHaveURL('https://app.devin.ai/chapters/two')
      await expect(page.locator('#chapter-text')).toHaveText('跨文档延续手动翻译会话的第二章。')
      await page.waitForTimeout(600)
      await expect(page.locator('#chapter-text')).toHaveText('跨文档延续手动翻译会话的第二章。')

      const persisted = await page.evaluate(
        () => (window as Window & { __bfcachePersisted?: boolean }).__bfcachePersisted,
      )
      testInfo.annotations.push({ type: 'BFCache', description: String(persisted) })
      expect(persisted).toBe(true)
      expect(requestedTexts).not.toContain('External domain article that must stay in original English.')
    } finally {
      await closePersistentContext(context)
    }
  })

  baseTest('安全红线：手动整页翻译后切入 /settings/tokens 立即停止整页模型请求且不外发敏感文本', async () => {
    const { context, control, requestedTexts } = await launchWithBfcache()
    const normalAndSensitiveHtml = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Workspace</title></head><body>
      <header><span id="shared-header">Shared workspace navigation</span>
        <a id="to-tokens-spa" href="/settings/tokens">API Tokens</a>
      </header>
      <main id="view"><p id="body-text">Overview of distributed consensus protocols in modern systems.</p></main>
      <script>
        document.getElementById('to-tokens-spa').addEventListener('click', (e) => {
          e.preventDefault();
          history.pushState({}, '', '/settings/tokens');
          window.dispatchEvent(new PopStateEvent('popstate'));
          document.getElementById('view').innerHTML =
            '<p id="token-secret">SENSITIVE_TOKEN_SECRET_MARKER personal access token value.</p>';
        });
      </script>
    </body></html>`
    const mpaTokensHtml = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Tokens</title></head><body>
      <main><p id="mpa-token-secret">SENSITIVE_MPA_TOKEN_MARKER personal access token page.</p></main>
    </body></html>`

    try {
      await context.route('https://app.devin.ai/**', (route) => {
        const pathname = new URL(route.request().url()).pathname
        const body = pathname === '/settings/tokens' ? mpaTokensHtml : normalAndSensitiveHtml
        return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body })
      })

      const page = await context.newPage()
      await page.goto('https://app.devin.ai/workspace/home')
      await page.bringToFront()
      const tabId = await findTabId(control, 'https://app.devin.ai/workspace/home')

      await translateTab(control, tabId, 'https://app.devin.ai/workspace/home')
      await expect(page.locator('#shared-header')).toHaveText('共享工作区导航')
      await expect(page.locator('#body-text')).toHaveText('现代系统中分布式共识协议概述。')
      const countBeforeSensitive = requestedTexts.length

      // 1) SPA 切入 /settings/tokens：共享已译节点同步还原，敏感内容零外发
      await page.locator('#to-tokens-spa').click()
      await expect(page).toHaveURL('https://app.devin.ai/settings/tokens')
      await expect(page.locator('#shared-header')).toHaveText('Shared workspace navigation')
      await page.waitForTimeout(600)
      await expect(page.locator('#token-secret')).toHaveText(
        'SENSITIVE_TOKEN_SECRET_MARKER personal access token value.',
      )
      expect(requestedTexts).toHaveLength(countBeforeSensitive)

      // 2) 整页 MPA 导航进入 /settings/tokens：同样零外发
      await page.goto('https://app.devin.ai/settings/tokens')
      await page.waitForTimeout(600)
      await expect(page.locator('#mpa-token-secret')).toHaveText(
        'SENSITIVE_MPA_TOKEN_MARKER personal access token page.',
      )
      expect(requestedTexts.join('\n')).not.toContain('SENSITIVE_TOKEN_SECRET_MARKER')
      expect(requestedTexts.join('\n')).not.toContain('SENSITIVE_MPA_TOKEN_MARKER')
    } finally {
      await closePersistentContext(context)
    }
  })
})
