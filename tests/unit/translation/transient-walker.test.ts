import { afterEach, expect, it, vi } from 'vitest'
import { createDomScanner } from '../../../src/translation/dom-walker'

afterEach(() => {
  document.body.replaceChildren()
  vi.useRealTimers()
})

it('runs one bounded overlay slice before background timers, drains both queues, and cancels a pending microtask', async () => {
  vi.useFakeTimers()
  document.body.innerHTML =
    '<main><button>background</button></main><div role="menu"><button>Open</button><button>Close</button><code>code</code></div>'
  const menu = document.querySelector('[role="menu"]')!
  const visits: string[] = []
  const scanner = createDomScanner({
    visitText(node) {
      visits.push(node.data)
      return 1
    },
    writesPerTask: 1,
  })
  scanner.queue(document.querySelector('main')!)
  scanner.expedite(menu)
  scanner.expedite(menu)
  await Promise.resolve()
  expect(visits).toEqual(['Open'])
  await vi.runAllTimersAsync()
  expect(visits.sort()).toEqual(['Close', 'Open', 'background'])
  expect(scanner.busy).toBe(false)
  scanner.expedite(menu)
  scanner.cancel()
  await Promise.resolve()
  await vi.runAllTimersAsync()
  expect(visits).toHaveLength(3)
  scanner.expedite(menu)
  menu.remove()
  await Promise.resolve()
  expect(scanner.busy).toBe(false)
  expect(visits).toHaveLength(3)
})

it('retains ordinary and open-shadow jobs when a burst exceeds the root limit', async () => {
  vi.useFakeTimers()
  const root = document.createElement('main')
  document.body.append(root)
  const host = document.createElement('div')
  root.append(host)
  const shadow = host.attachShadow({ mode: 'open' })
  const panel = document.createElement('div')
  panel.textContent = 'shadow menu'
  shadow.append(panel)
  const visited = new Set<string>()
  const scanner = createDomScanner({
    visitText(node) {
      visited.add(node.data)
      return 0
    },
  })
  for (let i = 0; i < 500; i++) {
    const item = document.createElement('button')
    item.textContent = 'row-' + i
    root.append(item)
    scanner.queue(item)
  }
  scanner.queue(panel)
  await vi.runAllTimersAsync()
  expect(visited.size).toBe(501)
  expect(visited.has('shadow menu')).toBe(true)
  expect(scanner.busy).toBe(false)
})

it('runs only the opening job synchronously and preserves both earlier queues and its write budget', async () => {
  vi.useFakeTimers()
  document.body.innerHTML = '<main>back</main><aside>earlier</aside><dialog><b>Open</b><b>Close</b></dialog>'
  const writes: string[] = []
  const scanner = createDomScanner({
    visitText(text) {
      writes.push(text.data)
      return 1
    },
    writesPerTask: 1,
  })
  scanner.queue(document.querySelector('main')!)
  scanner.expedite(document.querySelector('aside')!)
  scanner.expedite(document.querySelector('dialog')!, true)
  expect(writes).toEqual(['Open'])
  await vi.runAllTimersAsync()
  expect(writes.sort()).toEqual(['Close', 'Open', 'back', 'earlier'])
  expect(scanner.busy).toBe(false)
})
