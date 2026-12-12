import type { Locator, Page } from '@playwright/test'
import { MESSAGES } from '../../src/i18n'
import { TARGET_LANGUAGES, TARGET_LANGUAGE_NATIVE_LABEL } from '../../src/translation/target-language'
import {
  acceptOwnedPermission,
  expect,
  inspectClosedShadowPage,
  test,
  waitForSiteScriptRegistration,
  type ExtensionControl,
} from './fixtures'

type ExtensionApi = typeof import('wxt/browser').browser
const locales = ['zh-CN', 'zh-TW', 'en', 'ja', 'ko'] as const
const targets = [
  'zh-CN',
  'zh-TW',
  'en',
  'ja',
  'ko',
  'es',
  'fr',
  'de',
  'pt',
  'ru',
  'ar',
  'fa',
  'he',
  'vi',
  'th',
  'id',
  'it',
  'tr',
  'pl',
  'hi',
] as const
const scenes = [
  { scene: 'github', url: 'https://github.com/octo-org/hello-world', body: '<main><h1>hello-world</h1></main>' },
  {
    scene: 'article',
    url: 'https://news.fixture.test/science',
    body: '<article><h1>How a tide gauge works</h1><p>A float records changes in sea level.</p></article>',
  },
  {
    scene: 'vod',
    url: 'https://www.youtube.com/watch?v=fixture2026',
    body: '<div id="movie_player"><video width="640" height="360" controls muted></video></div>',
  },
  {
    scene: 'live',
    url: 'https://www.twitch.tv/caption_fixture',
    body: '<main><video width="640" height="360" controls muted></video><div data-a-target="player-captions"></div></main>',
  },
  {
    scene: 'meeting',
    url: 'https://x.com/i/spaces/testspace2026',
    body: '<main><div data-testid="audioSpacePlayer"><audio controls></audio></div><div data-testid="SpaceCaptions"></div></main>',
  },
] as const

const actions = ['toggle', 'pip', 'transcript', 'export'] as const
const sceneTitles = {
  github: 'popupSceneGithub',
  article: 'popupSceneArticle',
  vod: 'popupSceneVod',
  live: 'popupSceneLive',
  meeting: 'popupSceneMeeting',
} as const
const quickControls =
  '[data-media-action],select[data-media-language],[data-media-language="target"] .ui-lang-chip,[data-test="wt-video-captions"] [role="switch"]'

// Opening popup.html in a browser tab would change which document the extension controls.
// Chromium exposes a toolbar popup as an "other" target. Use the same attachment mode
// as the native popup cases in translation.spec.ts and restore it for subsequent files.
test.use({ headless: false })
const previousAttachMode = process.env.PW_CHROMIUM_ATTACH_TO_OTHER
test.beforeAll(() => {
  process.env.PW_CHROMIUM_ATTACH_TO_OTHER = '1'
})
test.afterAll(() => {
  if (previousAttachMode === undefined) delete process.env.PW_CHROMIUM_ATTACH_TO_OTHER
  else process.env.PW_CHROMIUM_ATTACH_TO_OTHER = previousAttachMode
})

async function grantSceneOrigins(options: Page) {
  const origins = [...scenes.map(({ url }) => new URL(url).origin + '/*'), 'https://model.fixture.test/*']
  await options.evaluate((patterns) => {
    const { chrome } = globalThis as unknown as { chrome: ExtensionApi }
    document.addEventListener(
      'click',
      () => {
        void chrome.permissions.request({ origins: patterns })
      },
      {
        once: true,
        capture: true,
      },
    )
  }, origins)
  await options.mouse.click(2, 2)
  await acceptOwnedPermission(options, origins)
  expect(
    await options.evaluate(async (patterns) => {
      const { chrome } = globalThis as unknown as { chrome: ExtensionApi }
      return chrome.permissions.contains({ origins: patterns })
    }, origins),
  ).toBe(true)
}

async function openToolbarPopup(tab: Page, extension: ExtensionControl) {
  await tab.bringToFront()
  const [popup, tabId] = await Promise.all([
    tab.context().waitForEvent('page'),
    extension.serviceWorker().evaluate(async (url) => {
      const { chrome } = globalThis as unknown as { chrome: ExtensionApi }
      const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true })
      if (active?.id === undefined || active.url !== url) throw Error('Scene fixture is not the active tab')
      await chrome.action.openPopup({ windowId: active.windowId })
      return active.id
    }, tab.url()),
  ])
  await expect(popup).toHaveURL(new URL('/popup.html', extension.page.url()).href)
  expect(
    await popup.evaluate(async () => {
      const { chrome } = globalThis as unknown as { chrome: ExtensionApi }
      const [active] = await chrome.tabs.query({ active: true, currentWindow: true })
      const contexts = await chrome.runtime.getContexts({ contextTypes: [chrome.runtime.ContextType.POPUP] })
      return {
        activeId: active?.id,
        ownTab: (await chrome.tabs.getCurrent())?.id ?? null,
        isToolbar: contexts.some((context) => context.documentUrl === location.href),
      }
    }),
  ).toEqual({ activeId: tabId, ownTab: null, isToolbar: true })
  // A native extension toolbar chooses its viewport from the shipped popup CSS.
  // The "other" CDP target does not implement device-metrics emulation.
  await expect.poll(() => popup.evaluate(() => innerWidth)).toBe(360)
  return popup
}

async function savedLanguage(page: Page, field: 'sourceLanguage' | 'targetLanguage') {
  return page.evaluate(async (key) => {
    const { chrome } = globalThis as unknown as { chrome: ExtensionApi }
    const { translationConfig } = (await chrome.storage.local.get('translationConfig')) as {
      translationConfig?: Record<string, string>
    }
    return translationConfig?.[key]
  }, field)
}

async function optionValues(select: Locator) {
  return select
    .locator('option')
    .evaluateAll((options) => options.map((option) => (option as HTMLOptionElement).value).sort())
}

async function expectLayout(popup: Page, primary: string) {
  const layout = await popup.evaluate((selector) => {
    const root = document.documentElement
    // selectOption and keyboard navigation can scroll the document. Measure the initial fold.
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' })
    document.querySelector('.popup')?.scrollTo({ top: 0, left: 0, behavior: 'instant' })
    const visible = Array.from(document.querySelectorAll('button, select, input, a, summary, [role="switch"]')).filter(
      (element) => element.getClientRects().length > 0,
    )
    const describe = (el: Element) =>
      el.getAttribute('data-test') || el.getAttribute('data-media-action') || el.outerHTML.slice(0, 100)
    const clipped = visible
      .filter((element) => {
        const { left, right } = element.getBoundingClientRect()
        return left < -1 || right > root.clientWidth + 1
      })
      .map(describe)
    const belowFold = Array.from(document.querySelectorAll(selector))
      .filter((element) => {
        const { top, bottom, width, height } = element.getBoundingClientRect()
        return width <= 0 || height <= 0 || top < -1 || bottom > innerHeight + 1
      })
      .map(describe)
    return { width: innerWidth, height: innerHeight, overflow: root.scrollWidth - root.clientWidth, clipped, belowFold }
  }, primary)
  expect(layout).toMatchObject({ width: 360, clipped: [], belowFold: [] })
  expect(layout.height).toBeGreaterThan(0)
  expect(layout.height).toBeLessThanOrEqual(600)
  expect(layout.overflow).toBeLessThanOrEqual(1)
  return layout
}

for (const locale of locales) {
  test(`360px toolbar on five active pages with every translation target (${locale})`, async ({
    page,
    extension,
    extensionId,
  }, info) => {
    test.setTimeout(240_000)
    const options = extension.page
    await options.goto(`chrome-extension://${extensionId}/options.html#wt-general-title`)
    await options.setViewportSize({ width: 360, height: 640 })
    await extension.setSettings({ uiLanguage: locale })
    await extension.setTranslationConfig({
      videoSubtitleEnabled: true,
      baseUrl: 'https://model.fixture.test/v1',
      model: 'fixture',
      sourceLanguage: 'auto',
      targetLanguage: 'en',
    })
    await options.bringToFront()
    await grantSceneOrigins(options)
    for (const fixture of scenes) {
      await test.step(fixture.scene, async () => {
        const samples: object[] = []
        const media = fixture.scene !== 'github' && fixture.scene !== 'article'
        if (media) await waitForSiteScriptRegistration(options, { url: fixture.url })
        await page.route(fixture.url, (route) =>
          route.fulfill({
            contentType: 'text/html; charset=utf-8',
            body: `<!doctype html><html lang="en"><title>Offline scene</title><body>${fixture.body}</body></html>`,
          }),
        )
        await page.goto(fixture.url)
        const popup = await openToolbarPopup(page, extension)
        try {
          await expect(popup.locator('html')).toHaveAttribute('lang', locale)
          const card = popup.locator(`[data-scene="${fixture.scene}"]`)
          await expect(card).toBeVisible()
          await expect(
            card.getByRole('heading', { name: MESSAGES[locale][sceneTitles[fixture.scene]], exact: true }),
          ).toBeVisible()
          const primary = media ? quickControls : '[data-test="wt-translate-page"]'
          const more = popup.locator('details[data-popup-more]')
          await expect(more).toHaveJSProperty('open', false)
          const source = popup.locator('select[data-media-language="source"]')
          const target = popup.locator('[data-media-language="target"]')
          if (media) {
            const captions = popup.locator('[data-test="wt-video-captions"] [role="switch"]')
            await expect(captions).toBeVisible()
            await expect(captions).toHaveAccessibleName(/\S/)
            for (const action of actions) {
              const button = card.locator(`[data-media-action="${action}"]`)
              await expect(button).toBeVisible()
              await expect(button).toHaveAccessibleName(/\S/)
            }
            await expect(target).toHaveAccessibleName(/\S/)
            await expect(source).toHaveAccessibleName(/\S/)
            if (locale === 'en' && fixture.scene === 'vod') {
              await target.locator('[data-action="more"]').click()
              const dialogCodes = await target
                .locator('[role="option"]')
                .evaluateAll((els) => [...new Set(els.map((el) => el.getAttribute('data-lang') ?? ''))].sort())
              expect(dialogCodes).toEqual([...TARGET_LANGUAGES].sort())
              await popup.keyboard.press('Escape')
            }
            expect(await optionValues(source)).toEqual(['auto', ...TARGET_LANGUAGES].sort())
            await source.selectOption('ja')
            await expect.poll(() => savedLanguage(options, 'sourceLanguage')).toBe('ja')
            await source.selectOption('auto')
            await expect.poll(() => savedLanguage(options, 'sourceLanguage')).toBe('auto')
          } else {
            await expect(popup.locator('[data-test="wt-translate-page"]')).toBeVisible()
            await expect(popup.locator('[data-media-action]')).toBeHidden()
            if (fixture.scene === 'github') await expect(popup.locator('[data-github-dictionary]')).toBeVisible()
          }

          for (const language of targets) {
            await test.step(language, async () => {
              if (media) {
                const directChip = target.locator(`.ui-lang-chip[data-lang="${language}"]`)
                if (await directChip.isVisible()) {
                  await directChip.click()
                } else {
                  await target.locator('[data-action="more"]').click()
                  await target.locator(`[role="option"][data-lang="${language}"]`).first().click()
                }
                await expect(
                  target.locator(`.ui-lang-chip[data-lang="${language}"][aria-pressed="true"]`),
                ).toBeVisible()
              } else {
                const readingPicker = popup.locator('[data-test="wt-popup-reading-language"]')
                const directChip = readingPicker.locator(`.ui-lang-chip[data-lang="${language}"]`)
                if (await directChip.isVisible()) {
                  await directChip.click()
                } else {
                  await readingPicker.locator('[data-action="more"]').click()
                  await readingPicker.locator(`[role="option"][data-lang="${language}"]`).first().click()
                }
                await expect(
                  readingPicker.locator(`.ui-lang-chip[data-lang="${language}"][aria-pressed="true"]`),
                ).toBeVisible()
              }
              await expect.poll(() => savedLanguage(options, 'targetLanguage')).toBe(language)
              const selected = options.locator('[data-test="wt-target-language"] .ui-lang-chip[aria-pressed="true"]')
              await expect(selected).toBeVisible()
              await expect(selected).toHaveText(TARGET_LANGUAGE_NATIVE_LABEL[language])
              await expect(card).toBeVisible()
              const popupBounds = await expectLayout(popup, primary)
              const optionsBounds = await options.evaluate(() => ({
                width: innerWidth,
                overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
              }))
              expect(optionsBounds.width).toBe(360)
              expect(optionsBounds.overflow).toBeLessThanOrEqual(1)
              samples.push({
                locale,
                scene: fixture.scene,
                target: language,
                popup: popupBounds,
                options: optionsBounds,
              })
            })
          }
          if (media && locale === 'en') {
            await inspectClosedShadowPage(page)
            const pageToggle = page.locator('.media-hud [data-action="toggle"]')
            const toggle = card.locator('[data-media-action="toggle"]')
            await expect(toggle).toBeEnabled()
            await expect(pageToggle).toHaveAttribute('aria-pressed', /^(true|false)$/)
            const initiallyEnabled = (await pageToggle.getAttribute('aria-pressed')) === 'true'
            await expect(toggle).toHaveAttribute('aria-pressed', String(initiallyEnabled))
            const toggleAndCheck = async (enabled: boolean) => {
              await toggle.click()
              await expect(toggle).toHaveAttribute('aria-pressed', String(enabled))
              await expect(pageToggle).toHaveAttribute('aria-pressed', String(enabled))
              const { state, documentId } = await popup.evaluate(async () => {
                const { chrome } = globalThis as unknown as { chrome: ExtensionApi }
                const state = await chrome.runtime.sendMessage({ type: 'wt:media-scene' })
                const [active] = await chrome.tabs.query({ active: true, currentWindow: true })
                if (active?.id === undefined) throw Error('Expected an active scene tab')
                const [top] = await chrome.scripting.executeScript({
                  target: { tabId: active.id, frameIds: [0] },
                  func: () => location.href,
                })
                return { state, documentId: top?.documentId }
              })
              expect(documentId).toMatch(/^[a-f\d-]+$/i)
              expect(state).toMatchObject({ ok: true, documentId, url: fixture.url, scene: fixture.scene, enabled })
            }
            if (!initiallyEnabled) await toggleAndCheck(true)
            if (fixture.scene === 'meeting') {
              const notes = card.locator('[data-media-action="transcript"]')
              await notes.click()
              await expect(page.locator('.minutes')).toBeVisible()
              await card.locator('[data-media-action="export"]').click()
              const feedback = card.locator('[data-media-feedback]')
              await expect(feedback).toBeVisible()
              expect([MESSAGES.en.popupMinutesCopied, MESSAGES.en.popupCopyInPage]).toContain(
                await feedback.innerText(),
              )
              await notes.click()
              await expect(page.locator('.minutes')).toBeHidden()
            }
            if (fixture.scene === 'live') {
              const surface = page.locator('.live-surface[data-scene="live"]')
              const originalSize = await surface.evaluate((element) =>
                Number.parseFloat(getComputedStyle(element).fontSize),
              )
              await card.locator('[data-media-action="font-increase"]').click()
              await expect(surface).toHaveCSS('font-size', `${originalSize + 2}px`)
              await card.locator('[data-media-action="font-decrease"]').click()
              await expect(surface).toHaveCSS('font-size', `${originalSize}px`)
            }
            await toggleAndCheck(false)
            if (initiallyEnabled) await toggleAndCheck(true)
          }
          const summary = more.locator(':scope > summary')
          await summary.focus()
          await summary.press('Enter')
          await expect(more).toHaveJSProperty('open', true)
          if (media) {
            const audio = popup.locator('[data-test="wt-video-audio-action"]')
            await expect(audio).toBeVisible()
            await expect(audio).toHaveAccessibleName(/\S/)
          }
          await expectLayout(popup, primary)
          await summary.press('Enter')
          await expect(more).toHaveJSProperty('open', false)
          await expect.poll(() => popup.evaluate(() => localStorage.getItem('gcn:popup-more-open'))).toBe('false')
        } finally {
          await info.attach('measured-layout', { body: JSON.stringify(samples), contentType: 'application/json' })
          if (!popup.isClosed()) await popup.close()
        }
      })
    }
  })
}

const flows = [
  ['appearance-title', 'optFlowAppearance', '[data-test="wt-ui-style"]'],
  ['wt-general-title', 'optFlowWeb', '[data-test="wt-input-translation-toggle"] [role="switch"]'],
  ['wt-video-title', 'optFlowVideo', '[data-test="wt-video-captions"] [role="switch"]'],
  ['wt-title', 'optFlowProfiles', '[data-test="wt-video-asr-base"]'],
  ['wt-dictionary-title', 'optFlowDictionary', '[data-test="wt-glossary-source"]'],
] as const

test('Options keyboard navigation reaches each task and legacy deep links land on their controls', async ({
  extension,
  extensionId,
}) => {
  const options = extension.page
  const url = `chrome-extension://${extensionId}/options.html`
  await options.setViewportSize({ width: 360, height: 600 })
  await options.goto(url)
  for (const locale of locales) {
    await extension.setSettings({ uiLanguage: locale })
    await expect(options.locator('html')).toHaveAttribute('lang', locale)
    for (const [id, key, control] of flows) {
      const link = options.getByRole('link', { name: MESSAGES[locale][key], exact: true })
      await expect(link).toHaveAttribute('href', '#' + id)
      await link.focus()
      await link.press('Enter')
      await expect(options).toHaveURL(url + '#' + id)
      await expect(link).toHaveAttribute('aria-current', 'page')
      await expect(options.locator('nav [aria-current="page"]')).toHaveCount(1)
      await expect(options.locator('#' + id)).toBeFocused()
      const field = options.locator(control)
      await expect(field).toBeVisible()
      // 即使另一面板不可见，同 ID 的选项也会抢走 label 的关联。
      if ((await field.getAttribute('role')) === 'switch') {
        expect(await field.evaluate((el) => !!el.id && document.getElementById(el.id) === el)).toBe(true)
      }
      await expect(field).toHaveAccessibleName(/\S/)
      expect(
        await options.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
      ).toBeLessThanOrEqual(1)
    }
  }
  for (const [hash, nav, selector] of [
    ['wt-site-settings-title', 'wt-dictionary-title', '#wt-site-settings-title'],
    ['wt-tools-title', 'wt-tools-title', '[data-test="wt-glossary-source"]:visible'],
  ] as const) {
    await options.goto(url + '#' + hash)
    await expect(options.locator(`[data-test="nav-${nav}"]`)).toHaveAttribute('aria-current', 'page')
    await expect(options.locator('#' + hash)).toBeFocused()
    await expect(options.locator(selector)).toBeVisible()
  }
})
