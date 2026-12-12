import { acceptOwnedPermission, expect, test } from './fixtures'
import { readFile } from 'node:fs/promises'

test.use({ headless: false })

test('跨来源档案在模型页打开独立草稿，放弃后保留原连接', async ({ page, extensionId, extension }) => {
  const profile = {
    id: 'second',
    name: 'Second',
    baseUrl: 'https://second.example/v1',
    model: 'target-model',
    apiType: 'responses',
    temperature: 0.4,
  }
  await extension.setTranslationConfig({
    baseUrl: 'https://first.example/v1',
    model: 'original-model',
    modelProfiles: [profile],
  })
  await page.goto(`chrome-extension://${extensionId}/options.html#wt-tools-title`)
  await page.locator('[data-test="wt-profile-apply-second"]').click()
  await expect(page).toHaveURL(/options\.html#wt-title$/)
  const model = page.locator('[data-test="wt-model-input"]')
  await expect(model).toHaveValue('target-model')
  await expect(page.locator('input[aria-labelledby="wt-api-key-label"]')).toHaveValue('')
  await page.locator('[data-test="wt-discard-draft"]').click()
  await expect(model).toHaveValue('original-model')
})

test('翻译工具保存双语模式、风格与术语，并从实际导出的备份恢复', async ({ page, extensionId, extension }) => {
  await extension.setSettings({ uiLanguage: 'en' })
  await page.setViewportSize({ width: 360, height: 800 })
  await page.goto(`chrome-extension://${extensionId}/options.html#wt-tools-title`)
  await page.locator('#wt-display-mode').click()
  await page.getByRole('option', { name: 'Bilingual parallel' }).click()
  const bilingualStyle = page.locator('#wt-bilingual-style')
  const highlight = page.getByRole('option', { name: 'Tinted highlight block' })
  await bilingualStyle.click()
  await highlight.click()
  await page.locator('#wt-style-select').click()
  await page.getByRole('option', { name: /Technical docs/ }).click()
  await page.locator('[data-test="wt-glossary-source"]').fill('window handle')
  await page.locator('[data-test="wt-glossary-target"]').fill('窗口句柄')
  await page.locator('[data-test="wt-glossary-add"]').click()
  const entries = page.locator('[data-test="wt-glossary-list"]')
  await expect(entries).toContainText('窗口句柄')
  await page.reload()
  await expect(entries).toContainText('window handle')
  await bilingualStyle.click()
  await expect(highlight).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Escape')
  const downloadEvent = page.waitForEvent('download')
  await page.locator('[data-test="wt-backup-export"]').click()
  const download = await downloadEvent
  const buffer = await readFile((await download.path())!)
  expect(JSON.parse(buffer.toString()).config).toMatchObject({
    displayMode: 'bilingual',
    bilingualStyle: 'highlight',
    translationStyle: 'technical',
    promptGlossary: [{ source: 'window handle', target: '窗口句柄' }],
  })
  await bilingualStyle.click()
  await page.getByRole('option', { name: 'Dashed underline' }).click()
  await bilingualStyle.click()
  await expect(page.getByRole('option', { name: 'Dashed underline' })).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Escape')
  await entries.getByRole('button').click()
  await expect(entries).toHaveCount(0)
  await page
    .locator('[data-test="wt-backup-file"]')
    .setInputFiles({ name: 'settings.json', mimeType: 'application/json', buffer })
  await expect(entries).toHaveCount(0)
  await page.getByRole('button', { name: 'Restore backup', exact: true }).click()
  await expect(entries).toContainText('窗口句柄')
  await bilingualStyle.click()
  await expect(highlight).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Escape')
  // 全新来源的实际主机授权只在用户确认时申请。先跳过，并验证连接未被修改。
  const backup = JSON.parse(buffer.toString())
  const endpoint = 'https://backup-model.fixture.test'
  Object.assign(backup.config, {
    baseUrl: endpoint,
    model: 'backup-model',
    promptGlossary: [{ source: 'fixture', target: '夹具' }],
  })
  const file = { name: 'new-install.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) }
  const selectBackup = () => page.locator('[data-test="wt-backup-file"]').setInputFiles(file)
  const storedModel = () =>
    page.evaluate(async () => {
      const { chrome } = globalThis as unknown as {
        chrome: { storage: { local: { get(key: string): Promise<{ translationConfig: { model: string } }> } } }
      }
      return (await chrome.storage.local.get('translationConfig')).translationConfig.model
    })
  await selectBackup()
  const preview = page.locator('[data-test="wt-backup-preview"]')
  await expect(preview).toContainText('backup-model.fixture.test')
  await expect(entries).not.toContainText('夹具')
  await page.locator('[data-test="wt-backup-skip"]').click()
  await expect(entries).toContainText('夹具')
  await expect(page.locator('[data-test="wt-backup-partial"]')).toContainText('backup-model.fixture.test')
  await expect.poll(storedModel).toBe('')
  if (['win32', 'linux'].includes(process.platform)) {
    await selectBackup()
    // fixture 的控制页另占一个标签；原生权限提示只在前台设置页上可见。
    await page.bringToFront()
    await page.locator('[data-test="wt-backup-confirm"]').click()
    await acceptOwnedPermission(page, [endpoint + '/*'])
    await expect(preview).toHaveCount(0)
    await expect.poll(storedModel).toBe('backup-model')
    await expect(entries).toContainText('夹具')
  }
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
  ).toBeLessThanOrEqual(1)
})

test('术语表从设置页复制后可无损导回，混有无效行时保留草稿', async ({ page, extensionId, extension }) => {
  const terms = [
    { source: '#include', target: '包含' },
    { source: 'a=b', target: 'A -> B' },
  ]
  await extension.setSettings({ uiLanguage: 'en' })
  await extension.setTranslationConfig({ promptGlossary: terms })
  await page.goto(`chrome-extension://${extensionId}/options.html#wt-tools-title`)
  const sourceInput = page.locator('[data-test="wt-glossary-source"]')
  const targetInput = page.locator('[data-test="wt-glossary-target"]')
  const longTerm = 'x'.repeat(121)
  await sourceInput.fill('existing term')
  await targetInput.focus()
  await page.keyboard.insertText(longTerm)
  await page.locator('[data-test="wt-glossary-add"]').click()
  await expect(
    page.getByText('The source and translation can each contain up to 120 characters.', { exact: true }),
  ).toBeVisible()
  await expect(targetInput).toHaveValue(longTerm)
  await expect(sourceInput).toHaveValue('existing term')
  await expect(page.locator('[data-test="wt-glossary-list"] li')).toHaveCount(terms.length)
  // 使用页面内的剪贴板保留实际用户的系统剪贴板内容。
  await page.evaluate(() => {
    let value = ''
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (text: string) => {
          value = text
        },
        readText: async () => value,
      },
    })
  })
  await page.locator('[data-test="wt-glossary-copy"]').click()
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText())
  await expect.poll(clipboard).not.toBe('')
  const copied = await clipboard()
  const rows = page.locator('[data-test="wt-glossary-list"] li')
  for (let remaining = terms.length; remaining > 0; remaining--) {
    await rows.first().getByRole('button').click()
    await expect(rows).toHaveCount(remaining - 1)
  }
  await page.locator('[data-test="wt-glossary-bulk-toggle"]').click()
  const draft = page.locator('[data-test="wt-glossary-bulk-input"]')
  const submit = page.locator('[data-test="wt-glossary-bulk-import"]')
  const malformed = 'valid = 有效\ninvalid syntax'
  await draft.fill(malformed)
  await submit.click()
  await expect(draft).toHaveValue(malformed)
  await expect(rows).toHaveCount(0)
  await draft.fill(copied)
  await submit.click()
  await expect(draft).toBeHidden()
  await page.reload()
  await expect(rows).toHaveCount(terms.length)
  for (const { source, target } of terms) {
    const row = rows.filter({ has: page.getByText(source, { exact: true }) })
    await expect(row.locator('strong')).toHaveText(target)
  }
})

test('模型设置在各外观与宽窄视口下正常布局，保存按钮可滚动并点击', async ({ page, extensionId, extension }) => {
  test.setTimeout(180_000)
  const appearances = [
    ['classic', 'light'],
    ['classic', 'dark'],
    ['cyber', 'dark'],
    ['glass', 'light'],
    ['glass', 'dark'],
  ] as const
  for (const [uiStyle, theme] of appearances) {
    await extension.setSettings({ uiLanguage: 'zh-CN', uiStyle, theme })
    for (const width of [1280, 640, 320]) {
      await page.setViewportSize({ width, height: 800 })
      await page.goto(`chrome-extension://${extensionId}/options.html#wt-title`)
      await expect(page.locator('[data-test="wt-model-view"]')).toBeVisible()
      await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).display)).toBe('block')
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth))
        .toBeLessThanOrEqual(1)
      if (width >= 900) {
        const side = await page.locator('.options-side').boundingBox()
        const main = await page.locator('.options-main').boundingBox()
        expect(side).not.toBeNull()
        expect(main).not.toBeNull()
        expect(main!.x).toBeGreaterThanOrEqual(side!.x + side!.width)
        expect(main!.width).toBeGreaterThan(500)
      }
      await page.locator('input[aria-labelledby="wt-base-url-label"]').fill('https://api.example.com/v1')
      await page.locator('input[aria-labelledby="wt-api-key-label"]').fill('sk-e2e-fake')
      await page.locator('[data-test="wt-model-input"]').fill('mock-model')
      const save = page.locator('[data-test="wt-save"]')
      await expect(save).toBeEnabled()
      await save.scrollIntoViewIfNeeded()
      await save.click({ trial: true })
      await page.screenshot({ path: test.info().outputPath(`options-layout-${uiStyle}-${theme}-${width}.png`) })
    }
  }
})

test('英文长文案、200% 缩放与窄窗明暗主题下区分未填模型、接口未授权与保存失败草稿保留', async ({
  page,
  extensionId,
  extension,
}) => {
  test.setTimeout(120_000)
  const secret = 'sk-never-expose-in-ui-or-toast-991122'
  await page.goto(`chrome-extension://${extensionId}/options.html#wt-title`)
  await expect(page.locator('[data-test="wt-model-view"]')).toBeVisible()
  for (const theme of ['light', 'dark'] as const) {
    await extension.setSettings({ uiLanguage: 'en', uiStyle: 'classic', theme })

    // 1) 已存 Base URL 但未填模型 -> 显示 Model not set 及下一步说明
    await page.evaluate(async () => {
      const { chrome } = globalThis as unknown as {
        chrome: { storage: { local: { set(items: Record<string, unknown>): Promise<void> } } }
      }
      await chrome.storage.local.set({
        translationConfig: { baseUrl: 'https://api.example.com/v1', model: '', targetLanguage: 'zh-CN' },
      })
    })
    for (const [width, zoom] of [
      [360, '1'],
      [640, '1'],
      [1280, '2'],
    ] as const) {
      await page.setViewportSize({ width, height: 800 })
      await page.reload()
      await expect(page.locator('[data-test="wt-model-view"]')).toBeVisible()
      if (zoom !== '1') {
        await page.evaluate((z) => {
          document.documentElement.style.zoom = z
        }, zoom)
      }
      await expect(page.locator('[data-test="wt-connection"]')).toHaveText('Model not set')
      await expect(page.locator('.connection-status')).toContainText(
        'Enter a model name or click Fetch models, then save.',
      )
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      )
      expect(overflow).toBeLessThanOrEqual(1)
    }

    // 2) 已存 Base URL 与模型，但尚未授予该接口主机权限 -> 显示 Endpoint not authorized 与显式授权按钮
    await page.evaluate(async () => {
      document.documentElement.style.zoom = '1'
      const { chrome } = globalThis as unknown as {
        chrome: { storage: { local: { set(items: Record<string, unknown>): Promise<void> } } }
      }
      await chrome.storage.local.set({
        translationConfig: {
          baseUrl: 'https://ungranted-api.fixture.test/v1',
          model: 'gpt-4o-mini',
          targetLanguage: 'zh-CN',
        },
      })
    })
    await page.setViewportSize({ width: 360, height: 800 })
    await page.reload()
    await expect(page.locator('[data-test="wt-connection"]')).toHaveText('Endpoint not authorized')
    const grantBtn = page.locator('[data-test="wt-grant-endpoint"]')
    await expect(grantBtn).toBeVisible()
    await expect(grantBtn).toHaveText('Authorize endpoint')
    await page.keyboard.press('Tab')
    await grantBtn.focus()
    const focusVisible = await grantBtn.evaluate((el) => {
      const style = getComputedStyle(el)
      return (style.outlineStyle !== 'none' && style.outlineWidth !== '0px') || style.boxShadow !== 'none'
    })
    expect(focusVisible).toBe(true)
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
    ).toBeLessThanOrEqual(1)
    await page.screenshot({ path: test.info().outputPath(`options-unauthorized-en-${theme}-360.png`) })

    // 3) 保存校验失败保留全部草稿，不以纯颜色报错，且不暴露 API Key
    await page.locator('input[aria-labelledby="wt-base-url-label"]').fill('http://insecure-non-loopback.example/v1')
    await page.locator('input[aria-labelledby="wt-api-key-label"]').fill(secret)
    await page.locator('[data-test="wt-model-input"]').fill('draft-model-keep')
    const save = page.locator('[data-test="wt-save"]')
    await save.scrollIntoViewIfNeeded()
    await save.click()
    await expect(
      page
        .locator('[role="alert"], [role="status"]')
        .filter({ hasText: /invalid|value|Enter/i })
        .first(),
    ).toBeVisible()
    await expect(page.locator('input[aria-labelledby="wt-base-url-label"]')).toHaveValue(
      'http://insecure-non-loopback.example/v1',
    )
    await expect(page.locator('input[aria-labelledby="wt-api-key-label"]')).toHaveValue(secret)
    await expect(page.locator('[data-test="wt-model-input"]')).toHaveValue('draft-model-keep')
    expect(await page.locator('body').innerText()).not.toContain(secret)

    const discard = page.locator('[data-test="wt-discard-draft"]')
    const badge = page.locator('[data-test="wt-draft-badge"]')
    await discard.click()
    await expect(page.locator('[data-test="wt-model-input"]')).toHaveValue('gpt-4o-mini')
    await expect(page.locator('input[aria-labelledby="wt-api-key-label"]')).toHaveValue('')
    await expect(page.locator('.wt-status-error')).toHaveCount(0)
    await expect(badge).toHaveCount(0)

    // 原生数字输入单独键入负号时，界面仍有未完成输入，value 却与已保存的空值相同。
    await page.locator('[data-test="wt-advanced"] summary').click()
    const temperature = page.locator('[data-test="wt-temperature"]')
    await temperature.pressSequentially('-')
    expect(await temperature.evaluate((el: HTMLInputElement) => el.validity.badInput)).toBe(true)
    await expect(badge).toBeVisible()
    await save.click()
    await expect(temperature).toHaveAttribute('aria-invalid', 'true')
    await discard.click()
    expect(await temperature.evaluate((el: HTMLInputElement) => el.validity.badInput)).toBe(false)
    await expect(temperature).toHaveValue('')
    await expect(badge).toHaveCount(0)
    await expect(page.locator('.wt-status-error')).toHaveCount(0)
  }
})
