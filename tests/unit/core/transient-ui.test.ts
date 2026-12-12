// @vitest-environment-options { "url": "https://github.com/vuejs/core/issues" }
import { afterEach, expect, it, vi } from 'vitest'
import { createTranslator } from '../../../src/core/translator'
import { createMatcher } from '../../../src/core/matcher'
import { collectTransientUi } from '../../../src/core/transient-ui'
import * as transientUi from '../../../src/core/transient-ui'
import { testMatcher } from './helpers'

afterEach(() => {
  document.body.replaceChildren()
})

it('discovers overlays only on newly mounted branches, once for nested mutation records', () => {
  document.body.innerHTML = '<section translate="no"><button>Issues</button></section><dialog>Issues</dialog>'
  const section = document.querySelector('section')!
  const discover = vi.spyOn(transientUi, 'collectTransientUi')
  const translator = createTranslator({ matcher: testMatcher(), host: window })
  try {
    translator.start()
    section.setAttribute('translate', 'yes')
    translator.flush()
    expect(section.textContent).toBe('议题')
    expect(discover).not.toHaveBeenCalled()
    const portal = document.body.appendChild(document.createElement('div'))
    const dialog = portal.appendChild(document.createElement('dialog'))
    dialog.appendChild(document.createTextNode('Issues'))
    translator.flush()
    expect(discover).toHaveBeenCalledTimes(1)
    expect(discover.mock.calls[0]?.[0]).toBe(portal)
    expect(dialog.textContent).toBe('议题')
  } finally {
    discover.mockRestore()
    translator.stop()
  }
})

it('avoids a JS walk of broad ordinary additions and still finds a later nested command', () => {
  const background = document.createElement('div')
  for (let i = 0; i < 80; i++) background.appendChild(document.createElement('button'))
  const overlays = new Set<Element>()
  const walker = vi.spyOn(document, 'createTreeWalker')
  try {
    collectTransientUi(background, overlays, () => false)
    expect(overlays.size).toBe(0)
    expect(walker).not.toHaveBeenCalled()
    const nested = background.lastElementChild!.appendChild(document.createElement('span'))
    nested.setAttribute('cmdk-root', '')
    collectTransientUi(background, overlays, () => false)
    expect([...overlays]).toEqual([nested])
  } finally {
    walker.mockRestore()
  }
})

it('never inspects the descendants of an excluded editor to discover nested menus', () => {
  document.body.innerHTML =
    '<div class="cm-editor"><section id="protected"><dialog></dialog></section></div>' +
    '<section id="public"><div><dialog id="menu"><div role="tooltip"></div></dialog></div></section>'
  const visited = new Set<Element>()
  const menus = new Set<Element>()
  collectTransientUi(document.body, menus, (el) => {
    visited.add(el)
    return el.classList.contains('cm-editor')
  })
  expect(visited.has(document.getElementById('protected')!)).toBe(false)
  expect(visited.has(document.getElementById('public')!)).toBe(true)
  expect([...menus]).toEqual([document.getElementById('menu')])
})

it('prioritizes every transient UI shape across portal wrappers and keeps all ordinary roots and Text identities', () => {
  const names = ['dialog', 'popover', 'cmdk-root', 'alertdialog', 'menu', 'listbox', 'tooltip', 'alert', 'sonner']
  const translator = createTranslator({ matcher: testMatcher(), host: window })
  const writes = new MutationObserver(() => {})
  writes.observe(document.body, { subtree: true, characterData: true })
  translator.start()
  try {
    for (const [index, name] of names.entries()) {
      const wrapper = document.createElement('div')
      const background = document.createElement('section')
      const ordinary = Array.from({ length: 24 }, () => {
        const el = document.createElement('button')
        const node = document.createTextNode('Issues')
        background.append(el)
        el.append(node)
        return node
      })
      const panel = document.createElement(name === 'dialog' ? 'dialog' : 'div')
      if (name === 'popover' || name === 'cmdk-root') panel.setAttribute(name, '')
      else if (name === 'sonner') panel.setAttribute('data-sonner-toast', '')
      else panel.setAttribute('role', name)
      const ui = document.createElement('button')
      const text = document.createTextNode('Issues')
      ui.append(text)
      panel.append(ui)
      const code = document.createElement('pre')
      code.innerHTML = '<div role="menu"><button>Issues</button></div>'
      wrapper.append(background, code, panel)
      writes.takeRecords()
      if (index % 2) document.body.append(background, wrapper)
      else document.body.append(wrapper)
      translator.flush()
      expect(writes.takeRecords().map((r) => r.target)[0], name).toBe(text)
      expect(ordinary.map((node) => node.data)).toEqual(Array(24).fill('议题'))
      expect(ui.firstChild).toBe(text)
      expect(text.data).toBe('议题')
      expect(code.textContent).toBe('Issues')
      translator.setLocale(createMatcher([['common', { static: { Issues: '議題' } }]]), 'zh-TW')
      expect(text.data).toBe('議題')
      document.body.replaceChildren()
      translator.flush()
      expect(text.data).toBe('Issues')
      expect(ordinary.every((node) => node.data === 'Issues')).toBe(true)
      translator.setLocale(testMatcher(), 'zh-CN')
    }
  } finally {
    writes.disconnect()
    translator.stop()
  }
})
