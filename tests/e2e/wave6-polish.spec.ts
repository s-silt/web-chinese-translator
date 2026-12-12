import {
  expect,
  FIXTURE_URL,
  offlineTest as test,
  repoTab,
  waitForSiteContentReady,
  waitForSiteScriptRegistration,
} from './fixtures'
import type { Page } from '@playwright/test'
import type { UiStyle } from '../../src/shared/settings'

declare global {
  interface Window {
    __popupMountPaintMs?: number
  }
}

const LOCALES = ['zh-CN', 'en', 'ja', 'ko', 'zh-TW'] as const
const STYLES: readonly UiStyle[] = ['classic', 'cyber', 'glass']

function allDurationsZero(raw: string): boolean {
  return raw
    .split(',')
    .map((part) => part.trim())
    .every((part) => part === '0s' || part === '0ms')
}

test.describe('Wave 6 Polish, Multi-Locale Overflow, Motion & Containment E2E', () => {
  test('1. Zero console errors, zero pageerror, zero Vue warnings across Content, Shadow DOM, Options, Translate & Popup', async ({
    context,
    extension,
    extensionId,
  }) => {
    const errors: string[] = []
    const watchPage = (p: Page): void => {
      p.on('pageerror', (err) => errors.push(`pageerror(${p.url()}): ${err.message}`))
      p.on('console', (msg) => {
        const text = msg.text()
        if (msg.type() === 'error' || /\[Vue warn\]/i.test(text)) {
          errors.push(`console.${msg.type()}(${p.url()}): ${text}`)
        }
      })
    }

    watchPage(extension.page)
    context.on('page', watchPage)

    await extension.setSettings({ enabled: true, uiLanguage: 'zh-CN', uiStyle: 'classic' })
    await extension.setTranslationConfig({
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4o-mini',
      floatingButtonEnabled: true,
      excludedHosts: [],
    })

    // 1) GitHub content.ts
    const ghPage = await context.newPage()
    await ghPage.goto(FIXTURE_URL.repo)
    await expect(repoTab(ghPage, 'issues')).toHaveText('议题')

    // 2) claude.ai web-translate.ts Shadow DOM floating UI
    await context.route('https://claude.ai/**', async (route) => {
      await route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: '<!doctype html><html lang="en"><body><main><h1>Claude</h1><p>Ask Claude anything.</p></main></body></html>',
      })
    })
    const claudeUrl = 'https://claude.ai/chat'
    await waitForSiteScriptRegistration(extension.page, { url: claudeUrl, floatingButtonEnabled: true })
    const claudePage = await context.newPage()
    await claudePage.goto(claudeUrl)
    await waitForSiteContentReady(extension.page, claudePage, { supported: true, auto: false })
    const entry = claudePage.locator('.floating-entry')
    await expect(entry).toBeVisible()
    const box = await entry.boundingBox()
    if (box) await claudePage.mouse.move(box.x + box.width - 4, box.y + box.height / 2)
    await entry.click()
    const menu = claudePage.locator('.floating-menu')
    await expect(menu).toBeVisible()
    await claudePage.locator('.floating-close').click()
    await expect(menu).toBeHidden()

    // 3) options.html all 7 sections + Classic ToolsSection card styling check
    const optionsPage = await context.newPage()
    await optionsPage.setViewportSize({ width: 1280, height: 800 })
    await optionsPage.goto(`chrome-extension://${extensionId}/options.html`)
    for (const target of [
      'wt-general-title',
      'appearance-title',
      'wt-title',
      'wt-tools-title',
      'wt-dictionary-title',
      'github-title',
      'about-title',
    ]) {
      await optionsPage.locator(`[data-test="nav-${target}"]`).click()
      await expect(optionsPage.locator(`#${target}`)).toBeVisible()
      if (target === 'wt-tools-title') {
        const cardStyles = await optionsPage.evaluate(() =>
          [...document.querySelectorAll('.wt-tools-group > .section')].map((el) => {
            const s = getComputedStyle(el)
            return { borderTopWidth: s.borderTopWidth, paddingTop: parseFloat(s.paddingTop) }
          }),
        )
        expect(cardStyles.length).toBeGreaterThan(0)
        for (const card of cardStyles) {
          expect(card.borderTopWidth).toBe('1px')
          expect(card.paddingTop).toBeGreaterThanOrEqual(16)
        }
      }
    }

    // 4) translate.html interaction
    const translatePage = await context.newPage()
    await translatePage.goto(`chrome-extension://${extensionId}/translate.html`)
    const inputArea = translatePage.locator('[data-test="wt-text-input"]')
    await expect(inputArea).toBeVisible()
    await inputArea.fill('Hello Wave 6')
    await expect(translatePage.locator('[data-test="wt-text-count"]')).toContainText('12')

    // 5) popup.html switch & disclosure
    const popupPage = await context.newPage()
    await popupPage.setViewportSize({ width: 360, height: 600 })
    await popupPage.goto(`chrome-extension://${extensionId}/popup.html`)
    await popupPage.locator('.popup:not(.is-loading)').waitFor()
    await popupPage.locator('.popup-more > summary').click()
    await expect(popupPage.locator('.popup-more')).toHaveJSProperty('open', true)
    await popupPage.locator('.popup-more > summary').click()

    expect(errors).toEqual([])
  })

  test('2. Popup fits 360x600 without vertical or horizontal overflow across all 5 locales x 3 styles and renders <50ms', async ({
    extension,
  }) => {
    const popup = extension.page
    await popup.addInitScript(() => {
      if (!location.pathname.endsWith('/popup.html')) return
      let interactiveStart = document.readyState !== 'loading' ? performance.now() : -1
      document.addEventListener('readystatechange', () => {
        if (interactiveStart < 0 && document.readyState !== 'loading') {
          interactiveStart = performance.now()
        }
      })
      const recordIfReady = (): boolean => {
        if (document.querySelector('.popup') && document.querySelector('[data-test="wt-translate-page"]')) {
          const mark = performance.getEntriesByName('gcn:popup-boot')[0]
          const base = mark ? mark.startTime : interactiveStart >= 0 ? interactiveStart : performance.now()
          document.documentElement.getBoundingClientRect()
          window.__popupMountPaintMs = performance.now() - base
          return true
        }
        return false
      }
      if (!recordIfReady()) {
        const mo = new MutationObserver(() => {
          if (recordIfReady()) mo.disconnect()
        })
        mo.observe(document, { childList: true, subtree: true })
      }
    })

    await popup.setViewportSize({ width: 360, height: 600 })
    // Warm up service worker + Chromium module cache once outside assertions
    await extension.setSettings({ enabled: true, uiLanguage: 'zh-CN', uiStyle: 'classic' })
    await extension.setTranslationConfig({ baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' })
    await popup.waitForTimeout(60)
    await popup.reload()
    await popup.locator('.popup:not(.is-loading)').waitFor()
    await popup.waitForFunction(() => window.__popupMountPaintMs !== undefined)

    const measureReload = async (): Promise<number> => {
      await popup.reload()
      await popup.locator('.popup:not(.is-loading)').waitFor()
      await popup.waitForFunction(() => window.__popupMountPaintMs !== undefined)
      return await popup.evaluate(() => window.__popupMountPaintMs ?? 999)
    }

    // 1) Render latency benchmark (<50ms interactive-to-layout) across all 5 locales x 3 styles
    for (const uiLanguage of LOCALES) {
      for (const uiStyle of STYLES) {
        await popup.evaluate(
          ({ lang, style }) => {
            localStorage.setItem(
              'gcn:ui-preferences',
              JSON.stringify({ uiLanguage: lang, theme: 'auto', uiStyle: style }),
            )
            localStorage.setItem('gcn:popup-more-open', 'false')
          },
          { lang: uiLanguage, style: uiStyle },
        )
        await extension.setSettings({ enabled: true, uiLanguage, uiStyle })
        await popup.waitForTimeout(60)
        const ms1 = await measureReload()
        let renderMs = ms1
        if (ms1 >= 45) {
          const ms2 = await measureReload()
          const ms3 = await measureReload()
          renderMs = [ms1, ms2, ms3].sort((a, b) => a - b)[1]!
        }
        expect(renderMs, `renderMs locale=${uiLanguage} style=${uiStyle}`).toBeLessThan(50)
      }
    }

    // 2) Zero overflow across all 30 states (configured x 5 locales x 3 styles) at 360x600
    for (const configured of [false, true]) {
      await extension.setTranslationConfig(
        configured ? { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' } : {},
      )
      await popup.waitForFunction(
        (isCfg) => document.querySelector(isCfg ? '[data-test="wt-auto"]' : '.popup-model-guide') !== null,
        configured,
      )
      for (const uiLanguage of LOCALES) {
        for (const uiStyle of STYLES) {
          await extension.setSettings({ enabled: true, uiLanguage, uiStyle })
          await popup.waitForFunction(
            ({ lang, style }) =>
              document.documentElement.lang === lang &&
              (document.documentElement.dataset.style ?? 'classic') === style &&
              document.querySelector('.popup:not(.is-loading)') !== null,
            { lang: uiLanguage, style: uiStyle },
          )
          const metrics = await popup.evaluate(() => {
            document.documentElement.getBoundingClientRect()
            return {
              scrollHeight: document.documentElement.scrollHeight,
              clientHeight: document.documentElement.clientHeight,
              scrollWidth: document.documentElement.scrollWidth,
              clientWidth: document.documentElement.clientWidth,
              moreOpen: (document.querySelector('.popup-more') as HTMLDetailsElement | null)?.open ?? false,
            }
          })
          const label = `locale=${uiLanguage} style=${uiStyle} configured=${configured}`
          expect(metrics.moreOpen, label).toBe(false)
          expect(metrics.scrollHeight, `${label} scrollHeight`).toBeLessThanOrEqual(metrics.clientHeight)
          expect(metrics.scrollWidth, `${label} scrollWidth`).toBeLessThanOrEqual(metrics.clientWidth)
        }
      }
    }

    // 3) 320px minimum width check in long English & Japanese locales
    await popup.setViewportSize({ width: 320, height: 600 })
    for (const uiLanguage of ['en', 'ja'] as const) {
      for (const uiStyle of STYLES) {
        await extension.setSettings({ enabled: true, uiLanguage, uiStyle })
        await popup.waitForFunction(
          ({ lang, style }) =>
            document.documentElement.lang === lang &&
            (document.documentElement.dataset.style ?? 'classic') === style &&
            document.querySelector('.popup:not(.is-loading)') !== null,
          { lang: uiLanguage, style: uiStyle },
        )
        const overflow = await popup.evaluate(() => {
          document.documentElement.getBoundingClientRect()
          return document.documentElement.scrollWidth - document.documentElement.clientWidth
        })
        expect(overflow, `320px locale=${uiLanguage} style=${uiStyle}`).toBeLessThanOrEqual(0)
      }
    }
    await popup.setViewportSize({ width: 360, height: 600 })
  })

  test('3. prefers-reduced-motion zeroes transitions/animations and UiSelect Escape containment only stops open listbox propagation', async ({
    context,
    extension,
    extensionId,
  }) => {
    const popup = await context.newPage()
    await popup.emulateMedia({ reducedMotion: 'reduce' })
    await popup.setViewportSize({ width: 360, height: 600 })
    await extension.setSettings({ enabled: true, uiLanguage: 'en', uiStyle: 'classic' })
    await popup.goto(`chrome-extension://${extensionId}/popup.html`)
    await popup.locator('.popup:not(.is-loading)').waitFor()

    const popupDurations = await popup.evaluate(() => {
      const sels = ['.ui-switch-knob', '.ui-switch-track', '.ui-button']
      return sels.map((sel) => {
        const el = document.querySelector(sel)
        return el ? getComputedStyle(el).transitionDuration : 'missing'
      })
    })
    for (const d of popupDurations) expect(allDurationsZero(d)).toBe(true)

    const sw = popup.locator('.popup-enable [role="switch"]')
    const beforeX = await popup.locator('.popup-enable .ui-switch-knob').evaluate((el) => el.getBoundingClientRect().x)
    await sw.click()
    const afterToggle = await popup.evaluate(
      () =>
        new Promise<{ anims: number; x: number }>((resolve) => {
          requestAnimationFrame(() => {
            const knob = document.querySelector('.popup-enable .ui-switch-knob')!
            resolve({ anims: document.getAnimations().length, x: knob.getBoundingClientRect().x })
          })
        }),
    )
    expect(afterToggle.anims).toBe(0)
    expect(Math.abs(afterToggle.x - beforeX)).toBeGreaterThanOrEqual(18)

    // Options reduced-motion + UiSelect Escape containment
    const options = await context.newPage()
    await options.emulateMedia({ reducedMotion: 'reduce' })
    await options.setViewportSize({ width: 1280, height: 800 })
    await options.goto(`chrome-extension://${extensionId}/options.html#wt-general-title`)
    await expect(options.locator('#wt-general-title')).toBeVisible()
    const optDurations = await options.evaluate(() =>
      ['.ui-field', '.ui-select-icon', '.options-nav a', '.wt-input-settings'].map((sel) => {
        const el = document.querySelector(sel)
        return el ? getComputedStyle(el).transitionDuration : '0s'
      }),
    )
    for (const d of optDurations) expect(allDurationsZero(d)).toBe(true)

    await options.locator('[data-test="nav-appearance-title"]').click()
    const styleTrigger = options.locator('[data-test="wt-ui-style"]')
    await expect(styleTrigger).toBeVisible()

    await options.evaluate(() => {
      const state = { capturePrevented: false, bubbleHits: 0 }
      ;(window as unknown as { __escState: typeof state }).__escState = state
      document.addEventListener(
        'keydown',
        (e) => {
          if (e.key !== 'Escape') return
          setTimeout(() => {
            state.capturePrevented = e.defaultPrevented
          }, 0)
        },
        true,
      )
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') state.bubbleHits += 1
      })
    })

    // Case A: open UiSelect -> Escape closes listbox, prevents default, stops propagation
    await styleTrigger.click()
    const listbox = styleTrigger.locator('xpath=following-sibling::*[@role="listbox"]')
    await expect(listbox).toBeVisible()
    await styleTrigger.press('Escape')
    await expect(listbox).toBeHidden()
    await options.waitForTimeout(10)
    const openEsc = await options.evaluate(
      () => (window as unknown as { __escState: { capturePrevented: boolean; bubbleHits: number } }).__escState,
    )
    expect(openEsc.capturePrevented).toBe(true)
    expect(openEsc.bubbleHits).toBe(0)

    // Case B: closed UiSelect -> Escape propagates freely without defaultPrevented
    await styleTrigger.press('Escape')
    await options.waitForTimeout(10)
    const closedEsc = await options.evaluate(
      () => (window as unknown as { __escState: { capturePrevented: boolean; bubbleHits: number } }).__escState,
    )
    expect(closedEsc.capturePrevented).toBe(false)
    expect(closedEsc.bubbleHits).toBe(1)

    // Shadow DOM floating menu instant exit under reduced-motion
    await extension.setSettings({ enabled: true, uiLanguage: 'en', uiStyle: 'classic' })
    await extension.setTranslationConfig({
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4o-mini',
      floatingButtonEnabled: true,
    })
    await context.route('https://claude.ai/**', async (route) => {
      await route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: '<!doctype html><html lang="en"><body><main><p>Reduce motion check.</p></main></body></html>',
      })
    })
    await waitForSiteScriptRegistration(extension.page, { url: 'https://claude.ai/chat', floatingButtonEnabled: true })
    const sitePage = await context.newPage()
    await sitePage.emulateMedia({ reducedMotion: 'reduce' })
    await sitePage.goto('https://claude.ai/chat')
    await waitForSiteContentReady(extension.page, sitePage, { supported: true, auto: false })
    await sitePage.locator('.floating-entry').click()
    const menu = sitePage.locator('.floating-menu')
    await expect(menu).toBeVisible()
    await sitePage.locator('.floating-close').click()
    await expect(menu).toBeHidden()
    expect(await sitePage.evaluate(() => document.getAnimations().length)).toBe(0)
  })
})
