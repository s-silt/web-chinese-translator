import { afterEach, expect, it, vi } from 'vitest'
import { tryReplaceText } from '../../../src/translation/layout'

const source = 'Add text cell'
const translated = '添加文本单元格'

function toolbarLabel(hostname: string, command = 'add-text', clipped = true, inToolbar = true) {
  vi.spyOn(document, 'location', 'get').mockReturnValue(
    new URL(`https://${hostname}/notebooks/test`) as unknown as Location,
  )
  const toolbar = document.createElement(inToolbar ? 'colab-notebook-toolbar' : 'div')
  const host = document.createElement('colab-toolbar-button')
  host.id = 'toolbar-add-text'
  host.setAttribute('command', command)
  document.body.append(toolbar)
  toolbar.append(host)
  const shadow = host.attachShadow({ mode: 'open' })
  shadow.innerHTML = '<md-text-button id="button"><span class="screenreader-only"></span></md-text-button>'
  const span = shadow.querySelector('span')!
  span.style.cssText = 'width:1px;height:1px;position:absolute;overflow:hidden;white-space:nowrap'
  if (clipped) span.style.clipPath = 'inset(50%)'
  const text = document.createTextNode(source)
  span.append(text)
  Object.defineProperty(span, 'clientWidth', { get: () => 1 })
  Object.defineProperty(span, 'scrollWidth', { get: () => (text.data === source ? 50 : 90) })
  return { text, host }
}

afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

it('keeps the clipped Colab accessibility label while preserving outer layout constraints', () => {
  const { text, host } = toolbarLabel('colab.research.google.com')
  expect(tryReplaceText(text, source, translated)).toBe(true)
  text.data = source
  host.style.whiteSpace = 'nowrap'
  Object.defineProperty(host, 'clientWidth', { get: () => 60 })
  Object.defineProperty(host, 'scrollWidth', { get: () => (text.data === source ? 60 : 100) })
  expect(tryReplaceText(text, source, translated)).toBe(false)
  expect(text.data).toBe(source)
})

it.each([
  ['example.com', 'add-text', true, true],
  ['colab.research.google.com', 'other-command', true, true],
  ['colab.research.google.com', 'add-text', false, true],
  ['colab.research.google.com', 'add-text', true, false],
] as const)('protects overflow for %s, %s, clipped=%s, inToolbar=%s', (hostname, command, clipped, inToolbar) => {
  const { text } = toolbarLabel(hostname, command, clipped, inToolbar)
  expect(tryReplaceText(text, source, translated)).toBe(false)
  expect(text.data).toBe(source)
})
