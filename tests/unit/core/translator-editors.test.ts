// @vitest-environment-options { "url": "https://github.com/vuejs/core/issues" }
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createTranslator, type Translator } from '../../../src/core/translator'
import { inEditor, isEditorMarker } from '../../../src/shared/editor-surface'
import { settle, testMatcher } from './helpers'

import { editorMarkers, exposeTextSlot } from '../shared/editor-markers'

let translator: Translator | undefined
afterEach(() => {
  translator?.stop()
  document.body.replaceChildren()
})
function start(): Translator {
  translator = createTranslator({ host: window, matcher: testMatcher() })
  translator.start()
  return translator
}

describe('passive editing boundaries', () => {
  it('recognizes only whole editor class tokens and preserves composed ownership across batches', () => {
    const host = document.body.appendChild(document.createElement('x-test-editor'))
    const slot = host.attachShadow({ mode: 'open' }).appendChild(document.createElement('slot'))
    const wrapper = host.appendChild(document.createElement('span'))
    if (!('assignedSlot' in wrapper))
      Object.defineProperty(wrapper, 'assignedSlot', {
        configurable: true,
        get: () => (slot.assignedElements().includes(wrapper) ? slot : null),
      })
    const nested = wrapper.appendChild(document.createElement('i'))
    for (const name of [
      'monaco-editor',
      'CodeMirror',
      'cm-editor',
      'ProseMirror',
      'tiptap',
      'ql-editor',
      'ace_editor',
      'xterm',
    ]) {
      for (const space of [' ', '\t', '\r', '\n', '\f']) {
        const classes = 'widget' + space + name + space + 'active'
        expect(isEditorMarker('class', classes)).toBe(true)
        expect(isEditorMarker('class', classes.replace(name, name + '-preview'))).toBe(false)
      }
      expect(isEditorMarker('class', name)).toBe(true)
      expect(isEditorMarker('class', 'widget\u00a0' + name)).toBe(false)
    }
    expect(isEditorMarker('class', 'codemirror')).toBe(false)
    expect(isEditorMarker('role', 'TeXtBoX')).toBe(true)
    expect(isEditorMarker('contenteditable', 'false')).toBe(false)
    for (const owner of [host, slot]) {
      owner.setAttribute('data-slate-editor', '')
      const round = new WeakMap<Element, boolean>()
      expect([inEditor(nested), inEditor(nested, round), inEditor(wrapper, round)]).toEqual([true, true, true])
      owner.removeAttribute('data-slate-editor')
      expect(inEditor(nested, new WeakMap())).toBe(false)
    }
  })

  it('classifies ordinary descendants in their forward walk and prunes editor branches', () => {
    const region = document.body.appendChild(document.createElement('section'))
    const ordinary = Array.from({ length: 40 }, () => {
      const button = region.appendChild(document.createElement('button'))
      button.className = 'control'
      button.textContent = 'Settings'
      return button
    })
    const editor = region.appendChild(document.createElement('div'))
    editor.className = 'one cm-editor two'
    editor.innerHTML = '<section><button title="Copy">Settings</button></section>'
    const draft = editor.querySelector('button')!
    const observed = ordinary.map((el) => vi.spyOn(el, 'getAttribute'))
    const protectedRead = vi.spyOn(editor.firstElementChild!, 'attributes', 'get')
    try {
      start()
      expect(ordinary.map((el) => el.textContent)).toEqual(ordinary.map(() => '设置'))
      expect(editor.textContent).toBe('Settings')
      expect(draft.title).toBe('Copy')
      expect(protectedRead).not.toHaveBeenCalled()
      for (const read of observed) {
        expect(
          read.mock.calls.filter(([name]) => name === 'data-slate-editor' || name === 'data-lexical-editor'),
        ).toEqual([])
      }
    } finally {
      vi.restoreAllMocks()
    }
  })

  it('restores each editor and translates new page content only after the marker disappears', async () => {
    const regions = editorMarkers.map(() => {
      const section = document.createElement('section')
      section.innerHTML = '<button title="Copy">Settings</button>'
      document.body.append(section)
      return section
    })
    const sibling = document.body.appendChild(document.createElement('button'))
    sibling.textContent = 'Search'
    const running = start()
    expect(regions.map((region) => region.textContent)).toEqual(regions.map(() => '设置'))
    editorMarkers.forEach(([name, value], i) => regions[i]!.setAttribute(name, value))
    await settle()
    for (const region of regions) {
      expect(region.textContent).toBe('Settings')
      expect(region.firstElementChild?.getAttribute('title')).toBe('Copy')
    }
    const observed = running.batches
    for (let i = 0; i < 800; i++) (regions[0]!.firstElementChild!.firstChild as Text).data = i % 2 ? 'Settings' : 'Copy'
    await settle()
    expect(running.batches - observed).toBeLessThan(4)
    expect(regions[0]!.textContent).toBe('Settings')
    expect(sibling.textContent).toBe('搜索')
    editorMarkers.forEach(([name], i) => regions[i]!.removeAttribute(name))
    await settle()
    for (const region of regions) {
      expect(region.textContent).toBe('Settings')
      expect(region.firstElementChild?.getAttribute('title')).toBe('Copy')
      region.appendChild(document.createElement('button')).textContent = 'Search'
    }
    await settle()
    for (const region of regions) {
      expect(region.firstElementChild?.textContent).toBe('Settings')
      expect(region.lastElementChild?.textContent).toBe('搜索')
      region.firstElementChild!.firstChild!.nodeValue = 'Search'
      region.firstElementChild!.setAttribute('title', 'Edit')
    }
    await settle()
    for (const region of regions) {
      expect(region.firstElementChild?.textContent).toBe('搜索')
      expect(region.firstElementChild?.getAttribute('title')).toBe('编辑')
    }
    running.stop()
    expect(sibling.textContent).toBe('Search')
  })

  it('preserves pristine and dirty native values during type changes, refresh and stop', async () => {
    document.body.innerHTML =
      '<input type="text" value="Submit" title="Copy" aria-label="Edit" placeholder="Search" data-confirm="Close">' +
      '<textarea title="Copy" aria-label="Edit" placeholder="Search" data-confirm="Close">Submit</textarea>' +
      '<input type="button" value="Submit"><input disabled value="Cancel">'
    const fields = [...document.querySelectorAll('input,textarea')] as (HTMLInputElement | HTMLTextAreaElement)[]
    fields[0]!.value = 'draft'
    fields[1]!.value = 'notes'
    fields[0]!.setSelectionRange(1, 3, 'backward')
    fields[1]!.setSelectionRange(0, 2, 'forward')
    const state = () => fields.map((el) => [el.value, el.defaultValue, el.getAttribute('value'), el.textContent])
    const initial = state()
    const running = start()
    expect(state()).toEqual(initial)
    for (const field of fields.slice(0, 2)) {
      expect([field.title, field.getAttribute('aria-label'), field.placeholder, field.dataset.confirm]).toEqual([
        '复制',
        '编辑',
        '搜索',
        'Close',
      ])
    }
    expect([fields[0]!.selectionStart, fields[0]!.selectionEnd, fields[0]!.selectionDirection]).toEqual([
      1,
      3,
      'backward',
    ])
    const button = fields[2] as HTMLInputElement
    button.type = 'text'
    button.value = 'edited after transition'
    await settle()
    running.stop()
    expect(button.value).toBe('edited after transition')
    expect(button.defaultValue).toBe('Submit')
    expect(fields[1]!.selectionEnd).toBe(2)
    expect(fields[1]!.textContent).toBe('Submit')
    expect(fields[1]!.value).toBe('notes')
  })

  it('follows a directly slotted Text into and out of a shadow editor, then disconnects', async () => {
    const host = document.createElement('x-editor-shell')
    const label = document.createTextNode('Settings')
    host.append(label)
    const shadow = host.attachShadow({ mode: 'open' })
    shadow.innerHTML = '<div><slot></slot></div>'
    exposeTextSlot(label, shadow.querySelector('slot')!)
    const phrase = document.createElement('span')
    const punctuation = document.createElement('span')
    punctuation.textContent = '.'
    phrase.append(host, punctuation)
    document.body.append(phrase)
    const running = start()
    expect(label.data).toBe('设置')
    expect(punctuation.textContent).toBe('。')
    shadow.firstElementChild!.className = 'cm-editor'
    await settle()
    expect(label.data).toBe('Settings')
    expect(punctuation.textContent).toBe('.')
    label.data = 'Search'
    await settle()
    expect(label.data).toBe('Search')
    shadow.firstElementChild!.removeAttribute('class')
    await settle()
    expect(label.data).toBe('搜索')
    expect(punctuation.textContent).toBe('。')
    running.stop()
    shadow.firstElementChild!.className = 'cm-editor'
    await settle()
    expect(label.data).toBe('Search')
  })

  it('keeps adjacent projected draft fragments out of a text run beside a translatable toolbar', () => {
    const host = document.body.appendChild(document.createElement('x-editor-toolbar'))
    const shadow = host.attachShadow({ mode: 'open' })
    shadow.innerHTML = '<section class="cm-editor"><slot></slot></section><slot name="tools"></slot>'
    const slot = shadow.querySelector('slot')!
    const first = host.appendChild(document.createTextNode('Sea'))
    const second = host.appendChild(document.createTextNode('rch'))
    exposeTextSlot(first, slot)
    exposeTextSlot(second, slot)
    const tool = host.appendChild(document.createElement('button'))
    tool.slot = 'tools'
    tool.textContent = 'Settings'
    const running = start()
    expect([first.data, second.data, tool.textContent]).toEqual(['Sea', 'rch', '设置'])
    running.stop()
    expect([first.data, second.data, tool.textContent]).toEqual(['Sea', 'rch', 'Settings'])
    expect(host.firstChild).toBe(first)
    expect(first.nextSibling).toBe(second)
  })
})
