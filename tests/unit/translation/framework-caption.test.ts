import { afterEach, expect, it } from 'vitest'
import { needsNonstructuralCaption } from '../../../src/translation/framework-caption'

afterEach(() => document.body.replaceChildren())

it('keeps native popover captions styled until the page declares framework ownership', () => {
  const panel = document.body.appendChild(document.createElement('div'))
  panel.setAttribute('popover', 'manual')
  panel.setAttribute('role', 'dialog')
  const caption = panel.appendChild(document.createElement('p'))
  expect(needsNonstructuralCaption(caption)).toBe(false)
  panel.setAttribute('data-headlessui-portal', '')
  expect(needsNonstructuralCaption(caption)).toBe(true)
})

it('keeps styled captions in ordinary open roots and protects projected and custom-component DOM', () => {
  const host = document.body.appendChild(document.createElement('div'))
  const outer = host.attachShadow({ mode: 'open' })
  const inner = outer.appendChild(document.createElement('div')).attachShadow({ mode: 'open' })
  const caption = inner.appendChild(document.createElement('p'))
  expect(needsNonstructuralCaption(caption)).toBe(false)
  const slot = outer.appendChild(document.createElement('slot'))
  expect(needsNonstructuralCaption(caption)).toBe(true)
  slot.remove()
  expect(needsNonstructuralCaption(caption)).toBe(false)
  const widget = document.body.appendChild(document.createElement('example-dropdown'))
  widget.attachShadow({ mode: 'open' }).append(host)
  expect(needsNonstructuralCaption(caption)).toBe(true)
})
