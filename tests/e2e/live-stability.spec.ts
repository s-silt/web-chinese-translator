import { expect, test, acceptOwnedPermission, waitForSiteContentReady, waitForSiteScriptRegistration } from './fixtures'
import type { ExtensionControl } from './fixtures'
import { inspectClosedShadowPage } from './closed-shadow'

// The fixture grants the optional host through the installed browser's native permission dialog.
if (process.platform === 'win32' || process.platform === 'linux') test.use({ headless: false })

const endpoint = 'https://fixture-metrics.devin.ai/v1'
type PipOwner = Window & { documentPictureInPicture?: { window: Window | null } }
async function grantSite(extension: ExtensionControl, url: string) {
  const origin = new URL(url).origin,
    pattern = origin + '/*'
  await extension.setSettings({ uiLanguage: 'zh-CN' })
  await extension.setTranslationConfig({
    baseUrl: endpoint,
    model: 'fixture',
    autoOrigins: [origin],
    videoSubtitleEnabled: true,
    floatingButtonEnabled: false,
    targetLanguage: 'zh-CN',
  })
  await extension.page.bringToFront()
  await extension.page.evaluate((origin) => {
    const { chrome } = globalThis as unknown as {
      chrome: { permissions: { request(arg: { origins: string[] }): Promise<boolean> } }
    }
    const button = document.createElement('button')
    button.textContent = 'Grant fixture meeting origin'
    button.onclick = () => {
      void chrome.permissions.request({ origins: [origin] }).then((ok) => {
        button.dataset.granted = String(ok)
      })
    }
    document.body.prepend(button)
  }, pattern)
  const grant = extension.page.getByRole('button', { name: 'Grant fixture meeting origin' })
  await grant.click()
  await acceptOwnedPermission(extension.page, [pattern])
  await expect(grant).toHaveAttribute('data-granted', 'true')
  await waitForSiteScriptRegistration(extension.page, { url, autoOrigin: origin })
}

test('installed extension moves the same Spaces capsule to desktop PiP, updates it and restores it on close', async ({
  context,
  extension,
}) => {
  const url = 'https://x.com/i/spaces/testroom2026'
  const source = 'We will review the schedule.'
  const translation = '我们会核对日程。'
  await context.route('https://**/*', async (route) => {
    if (route.request().url() === url)
      return route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: '<!doctype html><html><body><main><section data-testid="SpaceCaptions"><div data-testid="captionRow"><b data-testid="captionSpeaker"></b><span data-testid="captionText"></span></div></section><div data-testid="audioSpacePlayer"><button id="controls">Mute</button></div></main></body></html>',
      })
    if (route.request().url() !== endpoint + '/chat/completions') return route.abort()
    const messages = route.request().postDataJSON().messages as { content: string }[]
    const input = JSON.parse(messages[1]!.content) as string[] | { texts: string[] }
    return route.fulfill({
      json: {
        choices: [
          {
            message: {
              content: JSON.stringify(
                (Array.isArray(input) ? input : input.texts).map((line) => (line === source ? translation : line)),
              ),
            },
          },
        ],
      },
    })
  })
  await grantSite(extension, url)
  const page = await context.newPage()
  await page.goto(url)
  await waitForSiteContentReady(extension.page, page, { auto: true })
  await inspectClosedShadowPage(page)
  const capsule = page.locator('.live-surface[data-scene="meeting"]')
  await expect(capsule).toBeVisible()
  const originalSurface = await capsule.evaluateHandle((element) => element)
  const originalHost = await capsule.evaluateHandle((element) => (element.getRootNode() as ShadowRoot).host)
  try {
    await capsule.locator('.live-face').hover()
    await capsule.locator('[data-action="pip"]').click()
    await expect
      .poll(() =>
        originalHost.evaluate((host) => {
          const pip = (window as PipOwner).documentPictureInPicture?.window
          return Boolean(pip && pip.document === host.ownerDocument && host.isConnected)
        }),
      )
      .toBe(true)
    await page.evaluate((text) => {
      document.querySelector('[data-testid="captionSpeaker"]')!.textContent = 'Ada'
      document.querySelector('[data-testid="captionText"]')!.textContent = text
    }, source)
    await expect.poll(() => originalSurface.evaluate((element) => element.textContent)).toContain(translation)
    await page.evaluate(() => (window as PipOwner).documentPictureInPicture!.window!.close())
    await expect
      .poll(() => originalHost.evaluate((host) => host.ownerDocument === document && host.isConnected))
      .toBe(true)
    await expect(capsule).toContainText('Ada')
    await expect(capsule).toContainText(translation)
    await expect(page.locator('[data-testid="captionText"]')).toHaveText(source)
    await expect(page.locator('#controls')).toHaveText('Mute')
  } finally {
    await page.evaluate(() => (window as PipOwner).documentPictureInPicture?.window?.close())
    await originalHost.dispose()
    await originalSurface.dispose()
  }
})

test('installed Chrome extension attributes meeting captions with no video and leaves chat and native captions intact', async ({
  context,
  extension,
}) => {
  const origin = 'https://meet.google.com',
    url = origin + '/abc-defg-hij'
  const calls: string[] = []
  const input = ['The first meeting statement.', 'The second meeting statement.', 'Please resume the meeting captions.']
  const translated = ['第一句会议字幕。', '第二句会议字幕。', '请恢复会议字幕。']
  await context.route('https://**/*', async (route) => {
    if (route.request().url() === url)
      return route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: '<!doctype html><html><body><div jsname="dsyhDe"><div class="nMcdL"><b class="NWpY1d"></b><span class="ygicle"></span></div></div><div role="toolbar"><button>Toolbar sentinel</button><div contenteditable>Chat sentinel</div></div></body></html>',
      })
    if (route.request().url() !== endpoint + '/chat/completions') return route.abort()
    const msgs = route.request().postDataJSON().messages as { content: string }[]
    const packet = JSON.parse(msgs[1]!.content) as string[] | { texts: string[] }
    const texts = Array.isArray(packet) ? packet : packet.texts
    calls.push(...texts)
    return route.fulfill({
      json: {
        choices: [
          { message: { content: JSON.stringify(texts.map((t) => translated[input.indexOf(t)] ?? '外部文本')) } },
        ],
      },
    })
  })
  await grantSite(extension, url)
  const page = await context.newPage()
  await page.goto(url)
  await waitForSiteContentReady(extension.page, page, { auto: true })
  await inspectClosedShadowPage(page)
  await expect(page.getByRole('button', { name: '关闭实时字幕' })).toBeVisible()
  const probe = await page.evaluateHandle(() => {
    const region = document.querySelector('[jsname="dsyhDe"]')!,
      control = document.querySelector('[role="toolbar"]')!
    let nativeWrites = 0,
      controls = 0
    const n = new MutationObserver((rs) => {
      nativeWrites += rs.length
    })
    const c = new MutationObserver((rs) => {
      controls += rs.length
    })
    const opts = { subtree: true, attributes: true, childList: true, characterData: true }
    n.observe(region, opts)
    c.observe(control, opts)
    control.addEventListener('click', () => ++controls)
    return {
      set(who: string, text: string) {
        nativeWrites += n.takeRecords().length
        region.querySelector('b')!.textContent = who
        region.querySelector('span')!.textContent = text
        n.takeRecords()
      },
      append(who: string, text: string) {
        nativeWrites += n.takeRecords().length
        const row = region.firstElementChild!.cloneNode(true) as Element
        row.querySelector('b')!.textContent = who
        row.querySelector('span')!.textContent = text
        region.append(row)
        n.takeRecords()
      },
      read: () => ({ nativeWrites, controls, text: control.textContent }),
    }
  })
  for (const [i, who] of ['Ada', 'Ben'].entries()) {
    await probe.evaluate((p, [s, t]) => p.set(s!, t!), [who, input[i]!])
    const line = page.locator('[data-wt-root] li').filter({ hasText: translated[i]! })
    await expect(line).toHaveText(new RegExp(who))
    await expect(page.locator('.ygicle')).toHaveText(input[i]!)
  }
  await page.getByRole('button', { name: '关闭实时字幕' }).click()
  await expect(page.getByRole('button', { name: '开启实时字幕' })).toBeVisible()
  await extension.setSettings({ uiLanguage: 'en' })
  const resume = page.getByRole('button', { name: 'Start live captions' })
  await expect(resume).toBeVisible()
  await probe.evaluate((p, t) => p.append('Ben', t), input[2]!)
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  expect(calls).toEqual(input.slice(0, 2))
  await resume.click()
  await expect(page.locator('[data-wt-root] li').filter({ hasText: translated[2]! })).toContainText('Ben')
  expect(calls).toEqual(input)
  await page.locator('[data-wt-root] .live-face').press('Enter')
  const minutes = page.locator('[data-wt-root] .minutes li[data-index]')
  await expect(minutes).toHaveCount(3)
  await expect(minutes.first()).toContainText('Ada')
  await expect(minutes.first()).toContainText(translated[0]!)
  expect(await probe.evaluate((p) => p.read())).toEqual({
    nativeWrites: 0,
    controls: 0,
    text: 'Toolbar sentinelChat sentinel',
  })
  await probe.dispose()
})

test('Teams hash meeting keeps authors, captions and calling controls out of page translation', async ({
  context,
  extension,
}) => {
  const doc = 'https://teams.microsoft.com/_',
    url = doc + '#/meet'
  const paragraph = 'Public agenda for the quarterly meeting.'
  const caption = 'Please publish the quarterly report.'
  const author = 'Private Conference Guest'
  const calls: string[] = []
  await context.route('https://**/*', async (route) => {
    if (route.request().url() === doc)
      return route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body:
          '<!doctype html><main><p id="agenda">' +
          paragraph +
          '</p></main>' +
          '<div data-tid="closed-captions-renderer"><p id="native">Native caption panel sentinel</p>' +
          '<div data-tid="closed-caption-item" data-utterance-id="17"><span data-tid="closed-caption-text">' +
          '<b data-tid="author">' +
          author +
          '</b> [' +
          author +
          '] ' +
          caption +
          '</span></div></div>' +
          '<div data-tid="calling-bar"><p>Native toolbar sentinel</p></div>' +
          '<div data-tid="chat-pane"><p>Private chat sentinel</p></div>',
      })
    if (route.request().url() !== endpoint + '/chat/completions') return route.abort()
    const msgs = route.request().postDataJSON().messages as { content: string }[]
    const packet = JSON.parse(msgs[1]!.content) as string[] | { texts: string[] }
    const texts = Array.isArray(packet) ? packet : packet.texts
    calls.push(...texts)
    return route.fulfill({
      json: {
        choices: [
          {
            message: {
              content: JSON.stringify(
                texts.map((t) =>
                  t === paragraph ? '会议公开议程。' : t === caption ? '请发布季度报告。' : '越界文本',
                ),
              ),
            },
          },
        ],
      },
    })
  })
  await grantSite(extension, url)
  const page = await context.newPage()
  await page.goto(url)
  await waitForSiteContentReady(extension.page, page, { auto: true })
  await inspectClosedShadowPage(page)
  await expect(page.locator('#agenda')).toContainText('会议公开议程。')
  await expect(page.locator('[data-wt-root] li').filter({ hasText: '请发布季度报告。' })).toContainText(author)
  expect(calls.slice().sort()).toEqual([caption, paragraph].sort())
  await expect(page.locator('#native')).toHaveText('Native caption panel sentinel')
  await expect(page.locator('[data-tid=author]')).toHaveText(author)
  await expect(page.locator('[data-tid=calling-bar]')).toHaveText('Native toolbar sentinel')
  await expect(page.locator('[data-tid=chat-pane]')).toHaveText('Private chat sentinel')
})
