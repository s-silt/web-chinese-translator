import { expect, FIXTURE_URL, offlineTest, readFixture, repoTab, test } from './fixtures'

test('released streaming labels can be collected and a controlled title stops fighting the host', async ({
  context,
}) => {
  const url = 'https://huggingface.co/settings/controlled-label-fixture'
  await context.route(url, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<button id="ready">Cancel</button>' }),
  )
  const page = await context.newPage()
  await page.goto(url)
  await expect(page.locator('#ready')).toHaveText('取消')
  const reverts = await page.evaluate(async () => {
    const host = document.createElement('button')
    host.textContent = 'Cancel'
    host.title = 'Cancel'
    let count = 0
    const observer = new MutationObserver(() => {
      // Stop even a broken implementation so it cannot starve the browser's event loop.
      if (host.title === '取消' && ++count < 40) host.title = 'Cancel'
    })
    observer.observe(host, { attributes: true, attributeFilter: ['title'] })
    document.body.append(host)
    await new Promise<void>((done) => setTimeout(done, 350))
    observer.disconnect()
    host.title = 'Close'
    host.id = 'controlled'
    return count
  })
  expect(reverts).toBeGreaterThan(0)
  expect(reverts).toBeLessThanOrEqual(9)
  await expect(page.locator('#controlled')).toHaveAttribute('title', '关闭')
  await page.evaluate(() => {
    const refs: WeakRef<Text>[] = []
    Reflect.set(window, 'streamRefs', refs)
    for (let i = 0; i < 24; i++) {
      const button = document.createElement('button')
      const label = document.createTextNode('Cancel')
      refs.push(new WeakRef(label))
      button.className = 'streaming'
      button.append(label)
      document.body.append(button)
    }
  })
  await expect(page.locator('.streaming', { hasText: '取消' })).toHaveCount(24)
  await page.evaluate(() => {
    for (const node of document.querySelectorAll('.streaming')) (node.firstChild as Text).appendData(' now')
  })
  await page.evaluate(() => {
    for (const node of document.querySelectorAll('.streaming')) node.remove()
  })
  const cdp = await context.newCDPSession(page)
  try {
    await expect
      .poll(
        async () => {
          await cdp.send('HeapProfiler.collectGarbage')
          return page.evaluate(() => {
            const refs: WeakRef<Text>[] = Reflect.get(window, 'streamRefs')
            return refs.filter((ref) => ref.deref()).length
          })
        },
        { timeout: 10_000 },
      )
      .toBe(0)
  } finally {
    await cdp.detach()
  }
})

offlineTest(
  'protects the server tab until the simulated GitHub component commits its existing DOM',
  async ({ context }) => {
    const page = await context.newPage()
    const source = await readFixture('github-sim.js')
    await page.route('**/__fixtures__/github-sim.js', (route) =>
      route.fulfill({
        contentType: 'application/javascript',
        body: 'window.commitFixture = function() {\n' + source + '\n}',
      }),
    )
    await page.goto(FIXTURE_URL.repo)
    const tab = repoTab(page, 'pull-requests')
    const original = await tab.evaluateHandle((el) => el.firstChild)
    await page.evaluate(() => {
      const active = document.createElement('button')
      active.id = 'outside-hydration'
      active.textContent = 'Cancel'
      document.body.append(active)
    })
    await expect(page.locator('#outside-hydration')).toHaveText('取消')
    await expect(tab).toHaveText('Pull requests')
    await page.evaluate(() => {
      const commit: unknown = Reflect.get(window, 'commitFixture')
      if (typeof commit !== 'function') throw new Error('GitHub fixture bootstrap is missing')
      commit()
    })
    await expect(tab).toHaveText('拉取请求')
    expect(await tab.evaluate((el, node) => el.firstChild === node, original)).toBe(true)
    await original.dispose()
  },
)

for (const url of [
  'https://github.com/octo-org/modal-fixture/issues',
  'https://huggingface.co/settings/modal-fixture',
]) {
  test('first frame of a mounted dialog and keyboard palette on ' + new URL(url).hostname, async ({ context }) => {
    const html =
      '<!doctype html><button id="ready">Cancel</button><button id="launcher">Fixture launcher</button><main></main>'
    await context.route(url, (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: html }))
    const page = await context.newPage()
    await page.goto(url)
    await expect(page.locator('#ready')).toHaveText('取消')
    await page.evaluate(() => {
      function open(native: boolean) {
        const main = document.querySelector('main')!
        const list = document.createElement('section')
        list.className = 'background'
        for (let i = 0; i < 160; i++) {
          const button = document.createElement('button')
          button.textContent = 'Cancel'
          list.append(button)
        }
        const panel = document.createElement(native ? 'dialog' : 'div')
        panel.id = 'transient-panel'
        if (!native) {
          panel.setAttribute('role', 'dialog')
          panel.setAttribute('cmdk-root', '')
        }
        const cancel = document.createElement('button')
        const originalNode = document.createTextNode('Cancel')
        cancel.append(originalNode)
        const sample = document.createElement('code')
        sample.textContent = 'Cancel'
        panel.append(cancel, sample)
        main.replaceChildren(list, panel)
        if (panel instanceof HTMLDialogElement) panel.showModal()
        requestAnimationFrame(() => {
          panel.dataset.firstFrame = originalNode.data
          panel.dataset.identity = String(cancel.firstChild === originalNode)
        })
      }
      document.querySelector('#launcher')!.addEventListener('click', () => open(true))
      document.addEventListener('keydown', (event) => {
        if (event.ctrlKey && event.key.toLowerCase() === 'k') {
          event.preventDefault()
          open(false)
        }
      })
    })
    for (const native of [true, false]) {
      if (native) await page.locator('#launcher').click()
      else await page.keyboard.press('Control+k')
      const panel = page.locator(native ? 'dialog#transient-panel[open]' : '#transient-panel[cmdk-root]')
      await expect(panel).toHaveAttribute('data-first-frame', '取消')
      await expect(panel).toHaveAttribute('data-identity', 'true')
      await expect(panel.locator('code')).toHaveText('Cancel')
      await expect(page.locator('.background button', { hasText: '取消' })).toHaveCount(160)
      const late = await panel.evaluate(async (element) => {
        const button = document.createElement('button')
        const label = document.createTextNode('Fixture skeleton')
        button.append(label)
        element.append(button)
        await new Promise<void>((done) => requestAnimationFrame(() => done()))
        label.data = 'Close'
        await new Promise<void>((done) => requestAnimationFrame(() => done()))
        return { text: label.data, sameNode: button.firstChild === label }
      })
      expect(late).toEqual({ text: '关闭', sameNode: true })
      if (native) {
        await page.keyboard.press('Escape')
        await expect(page.locator('dialog')).not.toHaveAttribute('open', '')
      }
    }
  })
}

test('a native shadow popover is translated by the next frame and discarded portal hosts are collected', async ({
  context,
}) => {
  const url = 'https://huggingface.co/settings/shadow-popover-fixture'
  await context.route(url, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<button id="outside">Cancel</button>' }),
  )
  const page = await context.newPage()
  await page.goto(url)
  await expect(page.locator('#outside')).toHaveText('取消')
  await page.evaluate(() => {
    const state = window as unknown as { portalRefs: WeakRef<Element>[] }
    state.portalRefs = []
    const group = document.createElement('section')
    group.id = 'portals'
    for (let i = 0; i < 48; i++) {
      const host = document.createElement('x-owned-portal')
      const shadow = host.attachShadow({ mode: 'open' })
      shadow.innerHTML =
        '<button class="sentinel">Cancel</button><div popover><button>Close</button><code>Close</code></div>'
      state.portalRefs.push(new WeakRef(host))
      group.append(host)
    }
    document.body.append(group)
  })
  await expect(page.locator('#portals .sentinel', { hasText: '取消' })).toHaveCount(48)
  const visible = await page.evaluate(async () => {
    const overlay = document.querySelector('x-owned-portal')!.shadowRoot!.querySelector<HTMLElement>('[popover]')!
    overlay.showPopover()
    await new Promise<void>((done) => requestAnimationFrame(() => done()))
    return {
      open: overlay.matches(':popover-open'),
      button: overlay.querySelector('button')!.textContent,
      code: overlay.querySelector('code')!.textContent,
    }
  })
  expect(visible).toEqual({ open: true, button: '关闭', code: 'Close' })
  await page.evaluate(() => {
    document.querySelector('#portals')!.remove()
    const next = document.createElement('button')
    next.id = 'after-removal'
    next.textContent = 'Cancel'
    document.body.append(next)
  })
  await expect(page.locator('#after-removal')).toHaveText('取消')
  const cdp = await context.newCDPSession(page)
  try {
    await expect
      .poll(
        async () => {
          await cdp.send('HeapProfiler.collectGarbage')
          return page.evaluate(
            () =>
              (window as unknown as { portalRefs: WeakRef<Element>[] }).portalRefs.filter((ref) => ref.deref()).length,
          )
        },
        { timeout: 20_000 },
      )
      .toBe(0)
  } finally {
    await cdp.detach()
  }
})
