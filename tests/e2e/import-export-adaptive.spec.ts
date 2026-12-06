import { readFile } from 'node:fs/promises'
import {
  expect,
  FIXTURE_URL,
  offlineTest as test,
  repoTab,
  waitForSiteContentReady,
  waitForSiteScriptRegistration,
} from './fixtures'

interface StoredCustomDictionary {
  readonly id: string
  readonly label: string
  readonly hosts: readonly string[]
  readonly entries: Readonly<Record<string, string>>
  readonly enabled: boolean
}

test.describe('自适应格式容错、新手引导与导入/导出真机闭环', () => {
  test('1. 自定义词典 JSON 容错导入（BOM/注释/尾逗号/弯引号/AI 数组/单 URL/缺省名称）、滚入视口、网页生效、导出重导闭环与坏文件防污染', async ({
    context,
    extension,
    extensionId,
  }) => {
    await extension.setSettings({ enabled: true, uiLanguage: 'zh-CN', uiStyle: 'classic' })

    await context.route('https://studio.devin.ai/**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: [
          '<!doctype html><html lang="en"><body>',
          '<nav><button id="btn-orderbook">UniqueOrderBook</button><button id="btn-candles">UniqueCandles</button></nav>',
          '<pre><code id="code-literal">UniqueOrderBook</code></pre>',
          '</body></html>',
        ].join(''),
      })
    })

    const options = await context.newPage()
    await options.setViewportSize({ width: 1280, height: 720 })
    await options.goto(`chrome-extension://${extensionId}/options.html#wt-dictionary-title`)
    await expect(options.locator('#wt-dictionary-title')).toBeVisible()
    await options.evaluate(() => window.scrollTo(0, 0))

    const messyAiJson = [
      '\uFEFF```json',
      '// AI 导出的交易界面词条（含注释、尾逗号、弯引号与完整 URL）',
      '{',
      '  “url”: "https://studio.devin.ai/chart/?symbol=BTC#spot", // 字符串内 https:// 绝不误删',
      '  “entries”: [',
      '    { "source": "UniqueOrderBook", "target": "自适应订单簿", },',
      '    { “en”: “UniqueCandles”, “zh”: “自适应K线” },',
      '  ],',
      '}',
      '```',
    ].join('\n')

    const importBtn = options.locator('[data-test="wt-dict-import"]')
    await importBtn.scrollIntoViewIfNeeded()
    const [chooser] = await Promise.all([
      options.waitForEvent('filechooser'),
      importBtn.click(),
    ])
    await chooser.setFiles({
      name: 'ai-studio-dict.json',
      mimeType: 'application/json',
      buffer: Buffer.from(messyAiJson, 'utf8'),
    })

    const form = options.locator('[data-test="wt-dict-form"]')
    await expect(form).toBeVisible()
    await expect(form).toBeInViewport()
    await expect(options.locator('[data-test="wt-dict-import-save-hint"]')).toBeVisible()
    await expect(options.locator('[data-test="wt-dict-name"]')).toHaveValue('ai-studio-dict')
    await expect(options.locator('[data-test="wt-dict-hosts"]')).toHaveValue('studio.devin.ai')
    await expect(options.locator('[data-test="wt-dict-entries"]')).toHaveValue(
      'UniqueOrderBook = 自适应订单簿\nUniqueCandles = 自适应K线',
    )

    await options.locator('[data-test="wt-dict-save"]').click()
    await expect(form).toBeHidden()
    const dictRow = options.locator('[data-test^="wt-custom-dict-"]', { hasText: 'ai-studio-dict' })
    await expect(dictRow).toBeVisible()
    await expect(dictRow).toContainText('studio.devin.ai')

    await waitForSiteScriptRegistration(extension.page, { url: 'https://studio.devin.ai/trading' })
    const sitePage = await context.newPage()
    await sitePage.goto('https://studio.devin.ai/trading')
    await waitForSiteContentReady(extension.page, sitePage, { supported: true, fixed: true })
    await expect(sitePage.locator('#btn-orderbook')).toHaveText('自适应订单簿')
    await expect(sitePage.locator('#btn-candles')).toHaveText('自适应K线')
    await expect(sitePage.locator('#code-literal')).toHaveText('UniqueOrderBook')

    // 导出 -> 删除 -> 再次重导闭环验证
    const [download] = await Promise.all([
      options.waitForEvent('download'),
      dictRow.locator('[data-test="wt-dict-export"]').click(),
    ])
    const exportedPath = await download.path()
    expect(exportedPath).not.toBeNull()
    const exportedJsonText = await readFile(exportedPath!, 'utf8')
    expect(JSON.parse(exportedJsonText)).toMatchObject({
      label: 'ai-studio-dict',
      hosts: ['studio.devin.ai'],
      enabled: true,
      entries: {
        UniqueOrderBook: '自适应订单簿',
        UniqueCandles: '自适应K线',
      },
    })

    await dictRow.locator('[data-test^="wt-dict-remove-"]').click()
    await expect(dictRow).toHaveCount(0)
    await expect(sitePage.locator('#btn-orderbook')).toHaveText('UniqueOrderBook')

    const [reimportChooser] = await Promise.all([
      options.waitForEvent('filechooser'),
      importBtn.click(),
    ])
    await reimportChooser.setFiles({
      name: 'reimported-backup.json',
      mimeType: 'application/json',
      buffer: Buffer.from(exportedJsonText, 'utf8'),
    })
    await expect(options.locator('[data-test="wt-dict-name"]')).toHaveValue('ai-studio-dict')
    await expect(options.locator('[data-test="wt-dict-hosts"]')).toHaveValue('studio.devin.ai')
    await options.locator('[data-test="wt-dict-save"]').click()
    await expect(options.locator('[data-test="wt-dict-form"]')).toBeHidden()
    await expect(sitePage.locator('#btn-orderbook')).toHaveText('自适应订单簿')

    // 导入损坏文件提示格式错误且不污染已保存词典数据
    const readStoredDicts = (): Promise<StoredCustomDictionary[]> =>
      options.evaluate(async () => {
        const { chrome } = globalThis as unknown as {
          chrome: { storage: { local: { get(key: string): Promise<{ customDictionaries?: StoredCustomDictionary[] }> } } }
        }
        return (await chrome.storage.local.get('customDictionaries')).customDictionaries ?? []
      })
    const beforeCorrupt = await readStoredDicts()
    expect(beforeCorrupt).toHaveLength(1)

    const [corruptChooser] = await Promise.all([
      options.waitForEvent('filechooser'),
      importBtn.click(),
    ])
    await corruptChooser.setFiles({
      name: 'corrupted.json',
      mimeType: 'application/json',
      buffer: Buffer.from('{ broken_json: [1, 2', 'utf8'),
    })
    await expect(options.locator('.toast-host')).toContainText('格式错误')
    await expect(options.locator('[data-test="wt-dict-form"]')).toBeHidden()
    expect(await readStoredDicts()).toEqual(beforeCorrupt)
    await expect(sitePage.locator('#btn-orderbook')).toHaveText('自适应订单簿')
  })

  test('2. 词典表单多格式词条（A=B/全角/箭头/TSV/Markdown 表格）、完整 URL 域名归一化、无效行定位与一键剔除保存', async ({
    context,
    extension,
    extensionId,
  }) => {
    await extension.setSettings({ enabled: true, uiLanguage: 'zh-CN', uiStyle: 'classic' })

    await context.route('https://app.cursor.com/**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: [
          '<!doctype html><html lang="en"><body>',
          '<nav>',
          '<button id="k-eq">NoSpaceBtn</button>',
          '<button id="k-fw">FullWidthBtn</button>',
          '<button id="k-arrow">ArrowBtn</button>',
          '<button id="k-tsv">TsvBtn</button>',
          '<button id="k-md">MdTableBtn</button>',
          '</nav>',
          '</body></html>',
        ].join(''),
      })
    })

    const options = await context.newPage()
    await options.goto(`chrome-extension://${extensionId}/options.html#wt-dictionary-title`)
    await options.locator('[data-test="wt-dict-new"]').click()

    await options.locator('[data-test="wt-dict-fill-example"]').click()
    await expect(options.locator('[data-test="wt-dict-entries"]')).toHaveValue(/Settings = 设置/)

    await options.locator('[data-test="wt-dict-name"]').fill('多格式容错词典')
    const hostsInput = options.locator('[data-test="wt-dict-hosts"]')
    await hostsInput.fill('https://app.cursor.com/dashboard?tab=agents#top，https://WWW.Cursor.com/pricing；cursor.com')
    await hostsInput.blur()
    await expect(hostsInput).toHaveValue('app.cursor.com, www.cursor.com, cursor.com')

    const mixedLines = [
      'NoSpaceBtn=无空格按钮',
      'FullWidthBtn＝全角按钮',
      'ArrowBtn -> 箭头按钮',
      'TsvBtn\t制表符按钮',
      '| MdTableBtn | 表格按钮 |',
      '| :--- | ---: |',
      'broken line without delimiter',
      '= empty key line',
    ].join('\n')
    await options.locator('[data-test="wt-dict-entries"]').fill(mixedLines)

    const invalidBox = options.locator('[data-test="wt-dict-invalid-lines"]')
    await expect(invalidBox).toBeVisible()
    await expect(invalidBox).toContainText('第 7 行：broken line without delimiter')
    await expect(invalidBox).toContainText('第 8 行：= empty key line')

    // 未剔除无效行前保存拦截
    await options.locator('[data-test="wt-dict-save"]').click()
    await expect(options.locator('.toast-host')).toContainText('2 行格式无效')
    await expect(options.locator('[data-test="wt-dict-form"]')).toBeVisible()

    // 一键剔除无效行后成功保存并生效
    await options.locator('[data-test="wt-dict-strip-invalid"]').click()
    await expect(invalidBox).toHaveCount(0)
    await options.locator('[data-test="wt-dict-save"]').click()
    await expect(options.locator('[data-test="wt-dict-form"]')).toBeHidden()

    await waitForSiteScriptRegistration(extension.page, { url: 'https://app.cursor.com/dashboard' })
    const page = await context.newPage()
    await page.goto('https://app.cursor.com/dashboard')
    await waitForSiteContentReady(extension.page, page, { supported: true, fixed: true })
    await expect(page.locator('#k-eq')).toHaveText('无空格按钮')
    await expect(page.locator('#k-fw')).toHaveText('全角按钮')
    await expect(page.locator('#k-arrow')).toHaveText('箭头按钮')
    await expect(page.locator('#k-tsv')).toHaveText('制表符按钮')
    await expect(page.locator('#k-md')).toHaveText('表格按钮')
  })

  test('3. 免 Key 新手引导展示、Base URL 端点尾巴与引号自动剥离提示、以及模型术语表多格式批量导入', async ({
    context,
    extension,
    extensionId,
  }) => {
    await extension.setSettings({ enabled: true, uiLanguage: 'zh-CN', uiStyle: 'classic' })

    const options = await context.newPage()
    await options.goto(`chrome-extension://${extensionId}/options.html#wt-title`)
    await expect(options.locator('[data-test="wt-model-view"]')).toBeVisible()

    const guide = options.locator('[data-test="wt-zero-key-guide"]')
    await expect(guide).toBeVisible()
    await expect(guide).toContainText('GitHub 界面汉化')
    await expect(guide).toContainText('101 个内置专业网站词典')
    await expect(guide).toContainText('浏览器本地免费翻译')

    const baseInput = options.locator('input[aria-labelledby="wt-base-url-label"]')
    await baseInput.fill('  "https://api.openai.com/v1/chat/completions"  ')
    await baseInput.blur()
    await expect(baseInput).toHaveValue('https://api.openai.com/v1')
    const autofixHint = options.locator('[data-test="wt-baseurl-autofix-hint"]')
    await expect(autofixHint).toBeVisible()
    await expect(autofixHint).toContainText('/chat/completions')
    await expect(options.locator('[data-test="wt-endpoint-preview"]')).toContainText(
      'https://api.openai.com/v1/chat/completions',
    )

    // 切换到词库与术语表分区测试模型术语表批量导入（TSV / A=B / 全角 / Markdown 表格）
    await options.locator('[data-test="nav-wt-dictionary-title"]').click()
    await options.locator('[data-test="wt-glossary-bulk-toggle"]').click()
    const bulkInput = options.locator('[data-test="wt-glossary-bulk-input"]')
    await bulkInput.fill(
      [
        '| Worktree | 工作树 |',
        '| --- | --- |',
        'Hydration=水合',
        'Backpressure\t背压',
        'Idempotent＝幂等',
      ].join('\n'),
    )
    await options.locator('[data-test="wt-glossary-bulk-import"]').click()
    await expect(bulkInput).toBeHidden()

    const glossaryList = options.locator('[data-test="wt-glossary-list"]')
    await expect(glossaryList).toContainText('Worktree')
    await expect(glossaryList).toContainText('工作树')
    await expect(glossaryList).toContainText('Hydration')
    await expect(glossaryList).toContainText('水合')
    await expect(glossaryList).toContainText('Backpressure')
    await expect(glossaryList).toContainText('背压')
    await expect(glossaryList).toContainText('Idempotent')
    await expect(glossaryList).toContainText('幂等')

    await options.reload()
    await expect(glossaryList.locator('li')).toHaveCount(4)
  })

  test('4. GitHub 自定义词条导入按钮可见、可点击且零遮挡（boundingBox + elementFromPoint + filechooser 真机闭环）', async ({
    context,
    extension,
    extensionId,
  }) => {
    await extension.setSettings({ enabled: true, uiLanguage: 'zh-CN', uiStyle: 'classic' })

    const options = await context.newPage()
    await options.setViewportSize({ width: 1280, height: 800 })
    await options.goto(`chrome-extension://${extensionId}/options.html#github-title`)

    const importBtn = options.locator('[data-test="import-entries"]')
    await importBtn.scrollIntoViewIfNeeded()
    await expect(importBtn).toBeVisible()
    await expect(importBtn).toBeEnabled()

    const box = await importBtn.boundingBox()
    expect(box).not.toBeNull()
    expect(box!.width).toBeGreaterThanOrEqual(32)
    expect(box!.height).toBeGreaterThanOrEqual(24)
    expect(box!.x).toBeGreaterThanOrEqual(0)
    expect(box!.y).toBeGreaterThanOrEqual(0)

    const unoccluded = await importBtn.evaluate((btn) => {
      const rect = btn.getBoundingClientRect()
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
      return hit === btn || (hit !== null && btn.contains(hit))
    })
    expect(unoccluded).toBe(true)

    const [chooser] = await Promise.all([
      options.waitForEvent('filechooser'),
      importBtn.click(),
    ])
    await chooser.setFiles({
      name: 'github-custom-entries.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ 'Pull requests': '自适应合并请求' }), 'utf8'),
    })

    await expect(options.locator('[data-test="import-preview"]')).toBeVisible()
    await options.locator('[data-test="import-confirm"]').click()
    await expect(options.locator('[data-test="import-preview"]')).toBeHidden()

    const ghPage = await context.newPage()
    await ghPage.goto(FIXTURE_URL.repo)
    await expect(repoTab(ghPage, 'pull-requests')).toHaveText('自适应合并请求')
  })
})
