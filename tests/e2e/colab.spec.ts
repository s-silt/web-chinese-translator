import { expect, test } from './fixtures'

test('Colab 的菜单、自定义控件与还原走扩展入口，笔记本内容和流式输出保持原文', async ({ context, extensionId }) => {
  const origin = 'https://colab.research.google.com'
  const mock = `<!doctype html><meta charset=utf-8>
    <div id="runtime-menu-button" role="button"><span aria-hidden="true">Runtime</span></div>
    <div class="goog-menuitem" role="menuitem"><div class="goog-menuitem-content"><!--lit-->Change runtime type<!--lit--><span class="goog-menuitem-accel">Run</span></div></div>
    <colab-toolbar-button id="tools" aria-label="Resources"><span aria-hidden="true">Resources</span></colab-toolbar-button>
    <div class="cell text notebook-cell"><div class="markdown"><button id="prose">Runtime</button></div></div>
    <div class="notebook-cell"><div class="editor"><button id="source">Runtime</button></div></div>
    <div class="output"><div class="output-header"><button id="clear">Clear all outputs</button></div>
    <div class="output-iframe-container"><colab-static-output-renderer id="output"></colab-static-output-renderer></div></div>
    <div class="variable-name"><button id="variable">Resources</button></div>
    <iframe srcdoc="<button>Run all</button>"></iframe>`
  await context.route(origin + '/**', (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: mock }))
  const options = await context.newPage()
  await options.goto(`chrome-extension://${extensionId}/options.html`)
  const page = await context.newPage()
  await page.goto(origin + '/notebooks/intro.ipynb')
  await page.evaluate(() => {
    const slotted = document.createElement('colab-toolbar-button')
    slotted.id = 'slotted'
    slotted.textContent = 'Runtime'
    slotted.attachShadow({ mode: 'open' }).innerHTML =
      '<span><slot id="visible"></slot></span>' +
      '<colab-static-output-renderer><slot id="log-slot" name="output"></slot></colab-static-output-renderer>'
    document.body.append(slotted)
    const variableHost = document.createElement('colab-variables')
    const variables = variableHost.attachShadow({ mode: 'open' })
    variables.innerHTML =
      '<table><thead><tr><th id="variable-header">Resources</th></tr></thead><tbody>' +
      '<tr class="row"><td class="cell name"><button id="variable-data">Runtime</button></td></tr></tbody></table>'
    document.body.append(variableHost)
    const host = document.querySelector('#output')!
    const output = host.attachShadow({ mode: 'open' })
    const log = document.createElement('button')
    log.id = 'log'
    const text = document.createTextNode('initial')
    log.append(text)
    output.append(log)
    for (let i = 0; i < 800; i++) text.data = i % 2 ? 'Runtime' : 'Resources'
    document.querySelector('#tools')!.insertAdjacentHTML('afterend', '<button id="new">Manage sessions</button>')
  })
  await expect(page.locator('#runtime-menu-button span')).toHaveText('运行时')
  await expect(page.locator('.goog-menuitem-content')).toHaveText('更改运行时类型Run')
  await expect(page.locator('#tools span')).toHaveText('资源')
  await expect(page.locator('#tools')).toHaveAttribute('aria-label', '资源')
  await expect(page.locator('#clear')).toHaveText('清除所有输出')
  await expect(page.locator('#new')).toHaveText('管理会话')
  for (const selector of ['#prose', '#source', '#log']) await expect(page.locator(selector)).toHaveText('Runtime')
  await expect(page.locator('#slotted')).toHaveText('运行时')
  await page.locator('#slotted').evaluate((el) => {
    el.shadowRoot!.querySelector('slot#visible')!.setAttribute('name', 'controls')
    el.shadowRoot!.querySelector('slot#log-slot')!.removeAttribute('name')
  })
  await expect(page.locator('#slotted')).toHaveText('Runtime')
  await page.locator('#slotted').evaluate((el) => {
    const text = el.firstChild as Text
    for (let i = 0; i < 800; i++) text.data = i % 2 ? 'Resources' : 'Runtime'
    el.insertAdjacentHTML('afterend', '<button id="after-slot">Files</button>')
  })
  await expect(page.locator('#after-slot')).toHaveText('文件')
  await expect(page.locator('#slotted')).toHaveText('Resources')
  await expect(page.locator('#variable')).toHaveText('Resources')
  await expect(page.locator('#variable-header')).toHaveText('资源')
  await expect(page.locator('#variable-data')).toHaveText('Runtime')
  await expect(page.frameLocator('iframe').locator('button')).toHaveText('Run all')
  const outputRefs = await page.evaluateHandle(() => {
    const output = document.querySelector('#output')!.shadowRoot!
    const detached: WeakRef<Node>[] = []
    for (let i = 0; i < 256; i++) {
      const line = document.createElement('span')
      const text = document.createTextNode('Run')
      output.appendChild(line).appendChild(text)
      text.data = `epoch ${i}`
      detached.push(new WeakRef(line), new WeakRef(text))
      line.remove()
    }
    return { detached, live: new WeakRef(document.querySelector('#clear')!) }
  })
  try {
    await expect
      .poll(async () => {
        await page.requestGC()
        return outputRefs.evaluate(({ detached, live }) => ({
          total: detached.length,
          retained: detached.filter((ref) => ref.deref()).length,
          liveControl: live.deref()?.textContent,
        }))
      })
      .toEqual({ total: 512, retained: 0, liveControl: '清除所有输出' })
  } finally {
    await outputRefs.dispose()
  }
  const disabled = await options.evaluate(async () => {
    const { chrome } = globalThis as unknown as { chrome: typeof import('wxt/browser').browser }
    return chrome.runtime.sendMessage({ type: 'wt:save-config', patch: { disabledDictionaries: ['colab'] } })
  })
  expect(disabled).toMatchObject({ ok: true })
  await expect(page.locator('.goog-menuitem-content')).toHaveText('Change runtime typeRun')
  await expect(page.locator('#tools span')).toHaveText('Resources')
  await expect(page.locator('#tools')).toHaveAttribute('aria-label', 'Resources')
  await expect(page.locator('#runtime-menu-button span')).toHaveText('Runtime')
})
