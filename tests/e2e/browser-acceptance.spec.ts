import type { Page } from '@playwright/test'
import type { Settings, ThemePreference, UiStyle } from '../../src/shared/settings'
import {
  CJK,
  FIXTURE_URL,
  acceptOwnedPermission,
  expect,
  fx,
  offlineTest as test,
  repoTab,
  waitForSiteContentReady,
  waitForSiteScriptRegistration,
} from './fixtures'
import { PHYSICS, startMock } from './mock-server'

type ExtensionChrome = typeof import('wxt/browser').browser

const UI_LOCALES: readonly Settings['uiLanguage'][] = ['zh-CN', 'zh-TW', 'en', 'ja', 'ko']
const STYLE_THEMES: ReadonlyArray<readonly [UiStyle, ThemePreference]> = [
  ['classic', 'light'],
  ['classic', 'dark'],
  ['glass', 'dark'],
  ['cyber', 'dark'],
]

test.use({ headless: false })

async function collectPageDiagnostics(page: Page): Promise<() => void> {
  const errors: string[] = []
  const onConsole = (msg: { type(): string; text(): string }) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`)
  }
  const onPageError = (err: Error) => errors.push(`pageerror: ${err.message}`)
  const onReqFailed = (req: { url(): string; failure(): { errorText: string } | null }) =>
    errors.push(`requestfailed: ${req.url()} (${req.failure()?.errorText ?? 'unknown'})`)
  const onResp = (res: { url(): string; status(): number }) => {
    if (res.status() >= 400 && res.url().startsWith('chrome-extension://')) {
      errors.push(`http ${res.status()}: ${res.url()}`)
    }
  }
  page.on('console', onConsole)
  page.on('pageerror', onPageError)
  page.on('requestfailed', onReqFailed)
  page.on('response', onResp)
  return () => {
    page.off('console', onConsole)
    page.off('pageerror', onPageError)
    page.off('requestfailed', onReqFailed)
    page.off('response', onResp)
    expect(errors).toEqual([])
  }
}

test.describe('Wave 7 real Chromium browser acceptance', () => {
  test('MV3 扩展启动、三大界面零错误审计与 4 主题 × 5 语言视口无溢出', async ({ context, extension, extensionId }) => {
    expect(extensionId).toMatch(/^[a-p]{32}$/)
    expect(extension.serviceWorker().url()).toContain(extensionId)

    // 1. Audit popup.html
    const popupCheck = await collectPageDiagnostics(extension.page)
    await expect(extension.page.locator('.popup')).not.toHaveClass(/is-loading/)
    await expect(extension.page.locator('.popup-enable [role="switch"]')).toHaveAttribute('aria-checked', 'true')
    popupCheck()

    // 2. Audit options.html across all nav sections
    const options = await context.newPage()
    const optionsCheck = await collectPageDiagnostics(options)
    await options.goto(`chrome-extension://${extensionId}/options.html`)
    await expect(options.locator('[data-test="nav-appearance-title"]')).toBeVisible()
    for (const nav of [
      'wt-general-title',
      'appearance-title',
      'wt-title',
      'wt-tools-title',
      'wt-dictionary-title',
      'github-title',
      'about-title',
    ]) {
      await options.locator(`[data-test="nav-${nav}"]`).click()
      await expect(options.locator(`[data-test="nav-${nav}"]`)).toHaveAttribute('aria-current', 'page')
    }
    optionsCheck()
    await options.close()

    // 3. Audit translate.html
    const translatePage = await context.newPage()
    const translateCheck = await collectPageDiagnostics(translatePage)
    await translatePage.goto(`chrome-extension://${extensionId}/translate.html`)
    await expect(translatePage.locator('[data-test="wt-text-settings"]')).toBeVisible()
    translateCheck()
    await translatePage.close()

    // 4. 4 style/theme combos × 5 UI locales at 360x600 popup viewport
    await extension.page.setViewportSize({ width: 360, height: 600 })
    for (const [uiStyle, theme] of STYLE_THEMES) {
      for (const uiLanguage of UI_LOCALES) {
        await extension.setSettings({ uiStyle, theme, uiLanguage })
        await expect
          .poll(() =>
            extension.page.evaluate(() => ({
              style: document.documentElement.dataset.style,
              theme: document.documentElement.dataset.theme,
              overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
            })),
          )
          .toEqual({
            style: uiStyle === 'classic' ? undefined : uiStyle,
            theme,
            overflowX: false,
          })
      }
    }
  })

  test('GitHub 词典、Popup 开关实时切换、自定义词条增删改导入导出与排除路径回滚', async ({
    context,
    extension,
    extensionId,
  }) => {
    const repoPage = await context.newPage()
    await repoPage.goto(FIXTURE_URL.repo)
    await expect(repoTab(repoPage, 'pull-requests')).toHaveText('拉取请求')
    await expect(fx(repoPage, 'watch-label')).toHaveText('关注')
    await expect(fx(repoPage, 'search')).toHaveAttribute('placeholder', '搜索')

    // Popup switch toggles translation off -> restores English without reload, then back on
    const masterSwitch = extension.page.locator('.popup-enable [role="switch"]')
    await expect(extension.page.locator('.popup')).not.toHaveClass(/is-loading/)
    await expect(masterSwitch).toHaveAttribute('aria-checked', 'true')
    await masterSwitch.click()
    await expect(masterSwitch).toHaveAttribute('aria-checked', 'false')
    await expect(repoTab(repoPage, 'pull-requests')).toHaveText('Pull requests')
    await expect(fx(repoPage, 'search')).toHaveAttribute('placeholder', 'Search')

    await masterSwitch.click()
    await expect(masterSwitch).toHaveAttribute('aria-checked', 'true')
    await expect(repoTab(repoPage, 'pull-requests')).toHaveText('拉取请求')

    // Options Custom Entries CRUD + import + export state
    const options = await context.newPage()
    await options.goto(`chrome-extension://${extensionId}/options.html`)
    await options.locator('[data-test="nav-github-title"]').click()
    const entriesSection = options.locator('section[aria-labelledby="entries-title"]')
    await entriesSection.locator('.entry-form input').nth(0).fill('Pull requests')
    await entriesSection.locator('.entry-form input').nth(1).fill('合并请求验收')
    await entriesSection.locator('.entry-form button[type="submit"]').click()
    await expect(repoTab(repoPage, 'pull-requests')).toHaveText('合并请求验收')

    const exportBtn = entriesSection.locator('.section-tools button').nth(1)
    await expect(exportBtn).toBeEnabled()

    // Import JSON (triggers confirmation preview)
    await options.locator('[data-test="import-file"]').setInputFiles({
      name: 'custom-entries.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ 'Pull requests': '导入合并请求' })),
    })
    await options.locator('[data-test="import-confirm"]').click()
    await expect(repoTab(repoPage, 'pull-requests')).toHaveText('导入合并请求')

    // Inline edit row target and verify live update
    const targetInput = entriesSection.locator('tbody tr[data-index="0"] input').nth(1)
    await targetInput.fill('编辑合并请求')
    await targetInput.dispatchEvent('change')
    await expect(repoTab(repoPage, 'pull-requests')).toHaveText('编辑合并请求')

    // Delete custom entry -> restores built-in dictionary translation
    await entriesSection.locator('tbody tr[data-index="0"] .entry-action button').click()
    await expect(options.locator('[data-test="entries-empty"]')).toBeVisible()
    await expect(repoTab(repoPage, 'pull-requests')).toHaveText('拉取请求')

    // Excluded paths probe + live rollback & recovery
    const excludedSection = options.locator('section[aria-labelledby="excluded-title"]')
    await excludedSection.locator('textarea').fill('/*/*/issues')
    await options.locator('[data-test="excluded-probe"]').fill('https://github.com/octo-org/hello-world/issues')
    await expect(options.locator('[data-test="excluded-probe-result"]')).not.toHaveText('')
    await excludedSection.locator('.section-actions button').click()

    const issuesPage = await context.newPage()
    await issuesPage.goto(FIXTURE_URL.issues)
    await expect(repoTab(issuesPage, 'issues')).toHaveText('Issues')

    await excludedSection.locator('textarea').fill('')
    await excludedSection.locator('.section-actions button').click()
    await expect(repoTab(issuesPage, 'issues')).toHaveText(CJK)
  })

  test('Mock OpenAI/SSE 配置连线、翻译窗流式输出与网页 AI 翻译还原', async ({ context, extension, extensionId }) => {
    const api = await startMock()
    try {
      await context.route('https://prose.devin.ai/**', async (route) => {
        if (route.request().url() === 'https://prose.devin.ai/article') {
          await route.fulfill({
            status: 200,
            contentType: 'text/html; charset=utf-8',
            body: `<!doctype html><html lang="en"><head><title>Quantum Notes</title></head><body><main><article><p id="p1">${PHYSICS}</p></article></main></body></html>`,
          })
          return
        }
        await route.abort()
      })

      // Configure mock OpenAI endpoint via Options UI
      const options = await context.newPage()
      await options.goto(`chrome-extension://${extensionId}/options.html#wt-title`)
      await options.locator('[data-test="nav-wt-title"]').click()
      await options.locator('input[aria-labelledby="wt-base-url-label"]').fill(api.url)
      await options.locator('input[aria-labelledby="wt-api-key-label"]').fill('sk-wave7-accept')
      await options.locator('[data-test="wt-model-input"]').fill('mock-model')
      await options.locator('[data-test="wt-save"]').click()
      await acceptOwnedPermission(options, ['http://127.0.0.1/*'])
      await expect(options.locator('[data-test="wt-trial"]')).toBeVisible()

      // Streaming translation in translate.html
      const translatePage = await context.newPage()
      await translatePage.goto(`chrome-extension://${extensionId}/translate.html`)
      await translatePage.locator('[data-test="wt-text-input"]').fill(PHYSICS)
      await translatePage.locator('[data-test="wt-text-translate"]').click()
      await expect(translatePage.locator('[data-test="wt-text-complete"]')).toBeVisible()
      await expect(translatePage.locator('[data-test="wt-text-result"]')).toHaveValue(CJK)

      // Webpage AI translation & restore on host_permissions-covered https://prose.devin.ai/article (devin.ai has built-in dict)
      await waitForSiteScriptRegistration(extension.page, { url: 'https://prose.devin.ai/article' })
      const article = await context.newPage()
      await article.goto('https://prose.devin.ai/article')
      const tabId = await waitForSiteContentReady(extension.page, article, { fixed: true, auto: false })

      const reply = await options.evaluate(async (id) => {
        const { chrome } = globalThis as unknown as { chrome: ExtensionChrome }
        return chrome.runtime.sendMessage({
          type: 'wt:translate-page',
          tabId: id,
          url: 'https://prose.devin.ai/article',
        })
      }, tabId)
      expect((reply as { ok?: boolean }).ok).toBe(true)
      await expect(article.locator('#p1')).toHaveText(CJK)

      await options.evaluate(async (id) => {
        const { chrome } = globalThis as unknown as { chrome: ExtensionChrome }
        return chrome.runtime.sendMessage({
          type: 'wt:page-action',
          action: 'restore',
          tabId: id,
          url: 'https://prose.devin.ai/article',
        })
      }, tabId)
      await expect(article.locator('#p1')).toHaveText(PHYSICS)
    } finally {
      await api.close()
    }
  })
})
