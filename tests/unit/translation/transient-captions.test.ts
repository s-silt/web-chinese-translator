import { afterEach, expect, it } from 'vitest'
import { fixedTextContext } from '../../../src/translation/sites'

afterEach(() => document.body.replaceChildren())

it('matches complete Radix accessible and visual captions and Sonner titles on the observed provider structure', () => {
  document.body.innerHTML =
    '<div data-radix-popper-content-wrapper><div data-side="top"><p id="visual">Toggle theme</p>' +
    '<span role="tooltip"><p id="accessible">Toggle theme</p></span></div></div>' +
    '<ol><li data-sonner-toast><div data-content><div id="title" data-title>Event has been created</div>' +
    '<div id="body">Release</div></div></li></ol>'
  for (const id of ['visual', 'accessible', 'title']) {
    const element = document.getElementById(id)!
    expect(fixedTextContext(element, element.textContent!)).toBe(true)
    expect(fixedTextContext(element, element.textContent!.split(' ')[0]!)).toBe(false)
  }
  expect(fixedTextContext(document.getElementById('body')!, 'Release')).toBe(false)
  document.querySelector('[role="tooltip"]')!.remove()
  expect(fixedTextContext(document.getElementById('visual')!, 'Toggle theme')).toBe(false)
})

it('preserves short fragments in rich tooltip descriptions', () => {
  document.body.innerHTML =
    '<div role="tooltip">An error in <span id="word">Run</span> interrupted this operation.</div>'
  expect(fixedTextContext(document.getElementById('word')!, 'Run')).toBe(false)
})
