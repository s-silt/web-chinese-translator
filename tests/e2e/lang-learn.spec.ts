import { readFile } from 'node:fs/promises'
interface ChromeApi {
  storage: {
    local: {
      get(key: string): Promise<Record<string, { inputTargetLanguage?: string }>>
      set(items: Record<string, unknown>): Promise<void>
    }
  }
  tabs: { query(q: { url: string }): Promise<Array<{ id?: number }>> }
  scripting: {
    executeScript(o: {
      target: { tabId: number }
      world: string
      func: () => unknown
    }): Promise<Array<{ result: unknown }>>
  }
  runtime: { sendMessage(m: unknown): Promise<unknown> }
}
declare const chrome: ChromeApi

import { registerInstruction } from '../../src/translation/learning-prompts'
import { expect, test, waitForSiteContentReady, waitForSiteScriptRegistration } from './fixtures'

test.use({ headless: false })

const URL_A = 'https://app.devin.ai/lang-learn-a'
const URL_B = 'https://app.devin.ai/lang-learn-b'
const ENDPOINT = 'https://fixture-metrics.devin.ai/v1'

const PAGE_A = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Article A</title>
<main><p id="para">The committee reached a tentative consensus after a long and contentious debate about the budget.</p>
<label for="draft">Reply</label><textarea id="draft"></textarea></main></html>`
const PAGE_B = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Article B</title>
<main><article><p>日本語の投稿です。今日はとても良い天気ですね。皆さんはどう思いますか？</p>
<p id="word">We need a tentative plan before Friday.</p>
<label for="reply">Reply</label><textarea id="reply"></textarea></article></main></html>`

test('四层语言选择器、毛玻璃遮罩、混写点拨、生词跨页 CSS.highlights 与导出', async ({
  context,
  extension,
  extensionId,
}, testInfo) => {
  const prompts: string[] = []
  await context.route('https://**/*', async (route) => {
    const url = route.request().url()
    if (url === URL_A) return route.fulfill({ contentType: 'text/html; charset=utf-8', body: PAGE_A })
    if (url === URL_B) return route.fulfill({ contentType: 'text/html; charset=utf-8', body: PAGE_B })
    if (url !== `${ENDPOINT}/chat/completions`) return route.abort()
    const { messages } = route.request().postDataJSON() as { messages: { content: string }[] }
    const system = messages[0]!.content
    prompts.push(system)
    if (system.includes('writing tutor'))
      return route.fulfill({ json: { choices: [{ message: { content: '{"tip":"avoid → steer clear of"}' } }] } })
    const content = JSON.parse(messages[1]!.content) as string[] | { texts: string[] }
    const texts = Array.isArray(content) ? content : content.texts
    const out = texts.map((t) =>
      t.includes('规避') ? 'How do we steer clear of this memory leak before release?' : `译文：${t.slice(0, 12)}`,
    )
    return route.fulfill({ json: { choices: [{ message: { content: JSON.stringify(out) } }] } })
  })
  await extension.setSettings({ uiLanguage: 'zh-CN' })
  await extension.setTranslationConfig({
    baseUrl: ENDPOINT,
    model: 'fixture',
    inputTranslationEnabled: true,
    inputReplaceMode: 'auto',
    inputAutoReplaceDelayMs: 500,
    inputTriggerMode: 'manual',
    inputTriggerHotkey: 'Alt+Enter',
    inputTargetLanguage: 'en',
    targetLanguage: 'zh-CN',
    floatingButtonEnabled: false,
    displayMode: 'bilingual',
    autoOrigins: ['https://app.devin.ai'],
    disabledDictionaries: ['devin'],
  })

  // 1. 选择器：设置页按拼音首字母检索并键盘选择
  const options = await context.newPage()
  await options.goto(`chrome-extension://${extensionId}/options.html#wt-general-title`)
  const picker = options.locator('[data-test="wt-input-target-language"]')
  await picker.locator('[data-action="more"]').click()
  const search = picker.locator('[data-action="search"]')
  await expect(search).toBeFocused()
  await search.fill('xby')
  await expect(picker.getByRole('option').first()).toContainText('Español')
  await search.press('Enter')
  await expect(picker.locator('[data-lang="es"][aria-pressed="true"]')).toBeVisible()
  await expect
    .poll(() =>
      extension.page.evaluate(
        async () => (await chrome.storage.local.get('translationConfig')).translationConfig?.inputTargetLanguage,
      ),
    )
    .toBe('es')
  for (const query of ['ry', 'ri', 'ja', '日']) {
    await picker.locator('[data-action="more"]').click()
    await picker.locator('[data-action="search"]').fill(query)
    await expect(picker.getByRole('option').first()).toHaveAttribute('data-lang', 'ja')
    await options.keyboard.press('Escape')
  }
  // 360px 弹窗零溢出（RTL 语言在列表中）
  const popup = await context.newPage()
  await popup.setViewportSize({ width: 360, height: 640 })
  await popup.goto(`chrome-extension://${extensionId}/popup.html`)
  const reading = popup.locator('[data-test="wt-popup-reading-language"]')
  await reading.locator('[data-action="more"]').click()
  await reading.locator('[data-action="search"]').fill('ar')
  await expect(reading.getByRole('option').first()).toHaveAttribute('data-lang', 'ar')
  const overflow = await popup.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(overflow).toBeLessThanOrEqual(0)
  await popup.screenshot({ path: testInfo.outputPath('popup-picker-360.png') })
  await popup.close()
  await extension.setTranslationConfig({
    baseUrl: ENDPOINT,
    model: 'fixture',
    inputTranslationEnabled: true,
    inputReplaceMode: 'auto',
    inputAutoReplaceDelayMs: 500,
    inputTriggerMode: 'manual',
    inputTriggerHotkey: 'Alt+Enter',
    inputTargetLanguage: 'en',
    targetLanguage: 'zh-CN',
    floatingButtonEnabled: false,
    displayMode: 'bilingual',
    autoOrigins: ['https://app.devin.ai'],
    disabledDictionaries: ['devin'],
  })

  // 2. 学习开关
  await extension.page.evaluate(() =>
    chrome.storage.local.set({ learningSettings: { mask: true, gloss: 'off', coach: true, vaultHighlight: true } }),
  )
  await waitForSiteScriptRegistration(extension.page, { url: URL_A })
  const page = await context.newPage()
  await page.goto(URL_A)
  await waitForSiteContentReady(extension.page, page, { supported: true })

  // 毛玻璃：默认模糊，悬停显影
  const line = page.locator('.wt-bilingual-line').first()
  await expect(line).toBeVisible()
  await expect(line).toHaveAttribute('dir', 'auto')
  await expect.poll(() => line.evaluate((el) => getComputedStyle(el).filter)).toContain('blur(5px)')
  await line.hover()
  await expect.poll(() => line.evaluate((el) => getComputedStyle(el).filter)).toBe('none')
  await page.mouse.move(0, 0)
  await expect.poll(() => line.evaluate((el) => getComputedStyle(el).filter)).toContain('blur')
  await line.click()
  await page.mouse.move(0, 0)
  await expect(line).toHaveAttribute('data-wt-mask-reveal', '1')
  await expect.poll(() => line.evaluate((el) => getComputedStyle(el).filter)).toBe('none')

  // 3. 混写救场 + 写作点拨
  const draft = page.getByRole('textbox', { name: 'Reply' })
  await draft.fill('How to 规避这个内存泄漏 before release?')
  await draft.press('Alt+Enter')
  await expect(draft).toHaveValue('How do we steer clear of this memory leak before release?')
  const tip = page.locator('[data-wt-root]').locator('[data-action="coach-tip"]')
  await expect(tip).toContainText('steer clear of')
  expect(prompts.some((p) => p.includes(registerInstruction('input')))).toBe(true)
  await page.screenshot({ path: testInfo.outputPath('coach-tip.png') })

  // 4. 生词收藏：经内容脚本发消息（与划词面板「收藏生词」同一路径）
  const saved = await extension.page.evaluate(async (target) => {
    const [tab] = await chrome.tabs.query({ url: target })
    const results = await chrome.scripting.executeScript({
      target: { tabId: tab!.id! },
      world: 'ISOLATED',
      func: () =>
        chrome.runtime.sendMessage({
          type: 'wt:learn-vault-add',
          entry: {
            term: 'tentative',
            gloss: '暂定的',
            context: 'The committee reached a tentative consensus',
            title: document.title,
            url: location.href,
          },
        }),
    })
    return results[0]?.result as { ok: boolean } | undefined
  }, URL_A)
  expect(saved?.ok).toBe(true)

  // 另一页面：CSS.highlights 点亮，宿主 DOM 零变更
  await context.addInitScript(() => {
    const records: unknown[] = []
    ;(window as unknown as { __mutations: unknown[] }).__mutations = records
    const observer = new MutationObserver((list) => {
      for (const r of list) {
        const target = r.target as Element
        if (target.closest?.('[data-wt-root]')) continue
        if (
          r.type === 'childList' &&
          [...r.addedNodes, ...r.removedNodes].every((n) => (n as Element).hasAttribute?.('data-wt-root'))
        )
          continue
        records.push({ type: r.type, name: target.nodeName })
      }
    })
    // 从解析完成后开始记录：之前是页面自身的解析
    document.addEventListener('DOMContentLoaded', () =>
      observer.observe(document, { subtree: true, childList: true, attributes: true, characterData: true }),
    )
  })
  await extension.page.evaluate(() =>
    chrome.storage.local.set({ learningSettings: { mask: false, gloss: 'off', coach: true, vaultHighlight: true } }),
  )
  await extension.setTranslationConfig({
    baseUrl: ENDPOINT,
    model: 'fixture',
    inputTranslationEnabled: true,
    inputTriggerMode: 'manual',
    inputTargetLanguage: 'en',
    floatingButtonEnabled: false,
    autoOrigins: [],
    inputReplaceMode: 'auto',
    disabledDictionaries: ['devin'],
  })
  const other = await context.newPage()
  await other.goto(URL_B)
  await waitForSiteContentReady(extension.page, other, { supported: true })
  await expect
    .poll(() =>
      other.evaluate(() => (CSS.highlights.has('wt-vocab') ? [...CSS.highlights.get('wt-vocab')!].length : 0)),
    )
    .toBe(1)
  const html = await other.evaluate(() => document.querySelector('main')!.outerHTML)
  expect(html).not.toContain('<mark')
  expect(html).toContain('<p id="word">We need a tentative plan before Friday.</p>')
  expect(await other.evaluate(() => (window as unknown as { __mutations: unknown[] }).__mutations)).toEqual([])
  const box = await other.evaluate(() => {
    const node = document.getElementById('word')!.firstChild!
    const r = document.createRange()
    r.setStart(node, 10)
    r.setEnd(node, 19)
    const rect = r.getBoundingClientRect()
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
  })
  await other.mouse.move(box.x, box.y)
  await expect(other.locator('[data-wt-root]').locator('[data-action="vault-card"]')).toContainText('Article A')

  // 楼层语境跟随：周围是日语帖子，输入目标为英语时提示切换
  const reply = other.getByRole('textbox', { name: 'Reply' })
  await reply.fill('这个方案我同意')
  await reply.press('Alt+Enter')
  await expect(reply).not.toHaveValue('这个方案我同意')
  await expect(other.locator('[data-wt-root]').locator('[data-action="context-language"]')).toHaveAttribute(
    'data-lang',
    'ja',
  )

  // 5. 设置页导出
  await options.goto(`chrome-extension://${extensionId}/options.html#wt-learning-title`)
  await expect(options.locator('[data-test="wt-vault-list"]')).toContainText('tentative')
  const [download] = await Promise.all([
    options.waitForEvent('download'),
    options.locator('[data-test="wt-vault-export-anki"]').click(),
  ])
  const tsv = await readFile((await download.path())!, 'utf8')
  expect(tsv).toContain('#separator:tab')
  expect(tsv).toMatch(
    /tentative\t暂定的<br><i>The committee reached a tentative consensus<\/i>\t<a href="https:\/\/app\.devin\.ai\/lang-learn-a">Article A<\/a>/,
  )
  const [md] = await Promise.all([
    options.waitForEvent('download'),
    options.locator('[data-test="wt-vault-export-md"]').click(),
  ])
  expect(await readFile((await md.path())!, 'utf8')).toContain('## tentative')
})
