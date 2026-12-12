import { afterEach, expect, it } from 'vitest'
import { tryReplaceText } from '../../../src/translation/layout'

const source = 'Toggle theme'
const japanese = 'テーマを切り替え'

afterEach(() => document.body.replaceChildren())

it.each(['clipped-inset', 'clipped-rect', 'outer-overflow', 'visible', 'ordinary-tooltip'] as const)(
  'checks the visible layout independently of Radix assistive text (%s)',
  (mode) => {
    document.body.innerHTML =
      '<div data-radix-popper-content-wrapper><div><p>Toggle theme</p><span role="tooltip"><p>Toggle theme</p></span></div></div>'
    const wrapper = document.body.firstElementChild as HTMLElement
    const label = wrapper.querySelector('span')!
    const paragraph = label.firstElementChild as HTMLElement
    const text = paragraph.firstChild as Text
    label.style.cssText = 'position:absolute;width:1px;height:1px;overflow:hidden;white-space:nowrap'
    if (mode === 'clipped-rect') label.style.clip = 'rect(0px, 0px, 0px, 0px)'
    else if (mode !== 'visible') label.style.clipPath = 'inset(50%)'
    if (mode === 'ordinary-tooltip') wrapper.removeAttribute('data-radix-popper-content-wrapper')
    paragraph.style.whiteSpace = 'nowrap'
    Object.defineProperty(paragraph, 'clientWidth', { get: () => 1 })
    Object.defineProperty(paragraph, 'scrollWidth', { get: () => (text.data === source ? 78 : 96) })
    // happy-dom does not expand the shorthand into Chromium's computed horizontal overflow.
    wrapper.style.overflowX = 'hidden'
    expect(getComputedStyle(wrapper).overflowX).toBe('hidden')
    Object.defineProperty(wrapper, 'clientWidth', { get: () => 80 })
    Object.defineProperty(wrapper, 'scrollWidth', {
      get: () => (mode === 'outer-overflow' && text.data === japanese ? 96 : 80),
    })
    const applied = mode === 'clipped-inset' || mode === 'clipped-rect'
    expect(tryReplaceText(text, source, japanese)).toBe(applied)
    expect(text.data).toBe(applied ? japanese : source)
    expect(paragraph.firstChild).toBe(text)
    expect(wrapper.querySelector('p')!.textContent).toBe(source)
  },
)
