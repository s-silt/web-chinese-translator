// @vitest-environment-options { "url": "https://github.com/vuejs/core/issues" }
import { afterEach, expect, it } from 'vitest'
import { createTranslator } from '../../../src/core/translator'
import { createMatcher } from '../../../src/core/matcher'
import { collectTransientUi } from '../../../src/core/transient-ui'
import { testMatcher } from './helpers'

afterEach(() => { document.body.replaceChildren() })

it('never inspects the descendants of an excluded editor to discover nested menus', () => {
  document.body.innerHTML = '<div class="cm-editor"><section id="protected"><dialog></dialog></section></div>' +
    '<section id="public"><div><dialog id="menu"><div role="tooltip"></div></dialog></div></section>'
  const visited = new Set<Element>()
  const menus = new Set<Element>()
  collectTransientUi(document.body, menus, el => {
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
      expect(writes.takeRecords().map(r => r.target)[0], name).toBe(text)
      expect(ordinary.map(node => node.data)).toEqual(Array(24).fill('议题'))
      expect(ui.firstChild).toBe(text)
      expect(text.data).toBe('议题')
      expect(code.textContent).toBe('Issues')
      translator.setLocale(createMatcher([['common', { static: { Issues: '議題' } }]]), 'zh-TW')
      expect(text.data).toBe('議題')
      document.body.replaceChildren()
      translator.flush()
      expect(text.data).toBe('Issues')
      expect(ordinary.every(node => node.data === 'Issues')).toBe(true)
      translator.setLocale(testMatcher(), 'zh-CN')
    }
  } finally {
    writes.disconnect()
    translator.stop()
  }
})
