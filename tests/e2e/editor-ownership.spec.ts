import type { Page } from '@playwright/test'
import { writeFile } from 'node:fs/promises'
import { expect, test } from './fixtures'

const sites = [
  { site: 'GitHub', url: 'https://github.com/octo-org/hello-world/issues' },
  { site: 'Colab', url: 'https://colab.research.google.com/notebooks/editor-test.ipynb' },
]

async function compose(page: Page, duringComposition?: () => Promise<void>) {
  const editor = page.locator('#editor')
  await editor.focus()
  await page.keyboard.press('End')
  await editor.evaluate((el) => {
    const events: [type: string, data: string, trusted: boolean][] = []
    for (const name of ['compositionstart', 'compositionupdate', 'compositionend', 'beforeinput', 'input']) {
      el.addEventListener(name, (event) => {
        events.push([event.type, (event as InputEvent).data ?? '', event.isTrusted])
        el.setAttribute('data-ime-events', JSON.stringify(events))
      })
    }
  })
  const client = await page.context().newCDPSession(page)
  try {
    await client.send('Input.imeSetComposition', { text: '候補', selectionStart: 2, selectionEnd: 2 })
    await expect(editor).toHaveText('seed draft候補')
    await duringComposition?.()
    await expect(editor).toHaveText('seed draft候補')
    await client.send('Input.insertText', { text: '確定' })
    await expect(editor).toHaveText('seed draft確定')
    await expect(editor).toHaveAttribute('data-ime-events', /compositionend/)
    return JSON.parse((await editor.getAttribute('data-ime-events'))!) as [string, string, boolean][]
  } finally {
    await client.detach()
  }
}

for (const { site, url } of sites) {
  test(`${site} preserves native editing, clipboard, selection and composition during translation`, async ({
    context,
  }) => {
    const origin = new URL(url).origin
    const html = `<!doctype html><meta charset="utf-8"><button id="toolbar">Settings</button>
      <div id="editor" class="ProseMirror" contenteditable="true">seed</div>
      <input id="source" value="Settings" placeholder="Search"><textarea id="paste">Cancel</textarea>
      <input id="submit" type="submit" value="Submit"><input id="disabled" disabled value="Cancel">
      <div class="ace_editor"><iframe id="same" srcdoc="<button>Settings</button>"></iframe>
      <iframe id="other" src="https://editor-frame.example.test/document"></iframe></div>`
    await context.route(url, (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: html }))
    await context.route('https://editor-frame.example.test/document', (route) =>
      route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: '<button>Settings</button>',
      }),
    )
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin })
    const control = await context.newPage()
    await control.setContent('<div id="editor" contenteditable>seed draft</div>')
    const controlIme = await compose(control)
    await control.close()
    const page = await context.newPage()
    await page.goto(url)
    await expect(page.locator('#toolbar')).toHaveText('设置')
    await expect(page.locator('#source')).toHaveAttribute('placeholder', '搜索')
    await expect(page.frameLocator('#same').locator('button')).toHaveText('Settings')
    await expect(page.frameLocator('#other').locator('button')).toHaveText('Settings')
    await page.evaluate(() => {
      const host = document.createElement('x-command-shell')
      host.id = 'slotted-command'
      host.setAttribute('role', 'button')
      host.append(document.createTextNode('Settings'))
      const outer = host.attachShadow({ mode: 'open' })
      const inner = outer.appendChild(document.createElement('x-command-inner'))
      inner.append(document.createElement('slot'))
      inner.attachShadow({ mode: 'open' }).innerHTML = '<section><slot></slot></section>'
      document.body.append(host)
    })
    const slotted = page.locator('#slotted-command')
    await expect(slotted).toHaveText('设置')
    await slotted.evaluate((el) => {
      const node = el.firstChild!
      document.getSelection()!.setBaseAndExtent(node, 2, node, 1)
    })
    await slotted.locator('section').evaluate((el) => el.classList.add('CodeMirror'))
    await expect(slotted).toHaveText('Settings')
    expect(
      await slotted.evaluate((el) => {
        const selection = document.getSelection()!
        return [selection.anchorNode === el.firstChild, selection.anchorOffset, selection.focusOffset]
      }),
    ).toEqual([true, 2, 1])
    await slotted.evaluate((el) => {
      const text = el.firstChild as Text
      for (let i = 0; i < 800; i++) text.data = i % 2 ? 'Search' : 'Settings'
    })
    await expect(slotted).toHaveText('Search')
    await slotted.locator('section').evaluate((el) => el.classList.remove('CodeMirror'))
    await expect(slotted).toHaveText('搜索')
    const editor = page.locator('#editor')
    await editor.focus()
    await page.keyboard.press('End')
    await page.keyboard.type(' draft')
    await expect(editor).toHaveText('seed draft')
    // Drive the browser's editing history with trusted input and leave its range active during a page update.
    await page.keyboard.press('Shift+ArrowLeft')
    await page.keyboard.press('Shift+ArrowLeft')
    const range = () =>
      editor.evaluate((el) => {
        const selected = el.ownerDocument.getSelection()!
        return [
          selected.anchorNode === el.firstChild,
          selected.focusNode === el.firstChild,
          selected.anchorOffset,
          selected.focusOffset,
          selected.toString(),
        ]
      })
    const before = await range()
    expect(before).toEqual([true, true, 10, 8, 'ft'])
    await page.locator('#toolbar').evaluate((el) => {
      el.textContent = 'Search'
    })
    await expect(page.locator('#toolbar')).toHaveText('搜索')
    expect(await range()).toEqual(before)
    await page.keyboard.press('Control+z')
    await expect(editor).toHaveText('seed')
    await page.keyboard.press('Control+Shift+z')
    await expect(editor).toHaveText('seed draft')

    const activeIme = await compose(page, async () => {
      await page.locator('#toolbar').evaluate((el) => {
        el.textContent = 'Settings'
      })
      await expect(page.locator('#toolbar')).toHaveText('设置')
    })
    // CDP's committed compositionend trust bit varies by Chromium platform. Compare the
    // complete native trace to an about:blank editing surface in the very same browser.
    expect(activeIme).toEqual(controlIme)
    expect(activeIme).toContainEqual(['compositionstart', '', true])
    expect(activeIme).toContainEqual(['input', '確定', true])

    const source = page.locator('#source')
    await source.fill('clipboard draft')
    await source.focus()
    await page.keyboard.press('Control+a')
    await page.keyboard.press('Control+c')
    const paste = page.locator('#paste')
    await paste.evaluate((el) =>
      el.addEventListener(
        'paste',
        (event) => {
          if (event.isTrusted)
            el.setAttribute('data-pasted', (event as ClipboardEvent).clipboardData?.getData('text/plain') ?? '')
        },
        { once: true },
      ),
    )
    await paste.focus()
    await page.keyboard.press('Control+a')
    await page.keyboard.press('Control+v')
    await expect(paste).toHaveValue('clipboard draft')
    await expect(paste).toHaveAttribute('data-pasted', 'clipboard draft')
    const nativeState = await page.locator('input,textarea').evaluateAll((elements) =>
      elements.map((el) => {
        const field = el as HTMLInputElement | HTMLTextAreaElement
        return [field.id, field.value, field.defaultValue, field.getAttribute('value'), field.textContent]
      }),
    )
    expect(nativeState).toEqual([
      ['source', 'clipboard draft', 'Settings', 'Settings', ''],
      ['paste', 'clipboard draft', 'Cancel', null, 'Cancel'],
      ['submit', 'Submit', 'Submit', 'Submit', ''],
      ['disabled', 'Cancel', 'Cancel', 'Cancel', ''],
    ])
    const detached = await page.evaluateHandle(() => {
      const nodes: WeakRef<Node>[] = []
      for (let i = 0; i < 256; i++) {
        const host = document.createElement('x-draft-cell')
        host.className = 'tiptap'
        const text = host.appendChild(document.createTextNode('Settings'))
        host.attachShadow({ mode: 'open' }).append(document.createElement('slot'))
        document.body.append(host)
        text.data = 'draft ' + i
        nodes.push(new WeakRef(host), new WeakRef(text))
        host.remove()
      }
      return nodes
    })
    try {
      await expect
        .poll(async () => {
          await page.requestGC()
          return detached.evaluate((nodes) => [nodes.length, nodes.filter((ref) => ref.deref()).length])
        })
        .toEqual([512, 0])
    } finally {
      await detached.dispose()
    }
    await writeFile(
      test.info().outputPath('native-editing.json'),
      JSON.stringify(
        {
          site,
          browser: await page.evaluate(() => navigator.userAgent),
          rangeBeforeAndAfterScan: before,
          controlIme,
          activeIme,
          nativeState,
          collectedDetachedNodes: 512,
        },
        null,
        2,
      ),
    )
  })
}
