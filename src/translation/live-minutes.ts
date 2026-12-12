import { virtualItems, virtualRange } from '../components/virtual-window'
import { MASK_TARGET_ATTR } from './learning-mask'
import type { LiveLabels, LiveLine } from './live-surface'

export const MINUTES_CSS = `
  .minutes { border-block-start: 1px solid var(--gcn-border-muted); margin-block-start: var(--gcn-gap-8); }
  .minutes[hidden] { display: none; }
  .minutes header { display: flex; align-items: center; gap: var(--gcn-gap-8); padding-block: 6px; }
  .minutes h2 { flex: 1; font: inherit; font-weight: 650; margin: 0; }
  .minutes button { min-height: var(--gcn-control-sm); border: 1px solid var(--gcn-btn-border);
    border-radius: var(--gcn-radius); color: var(--gcn-btn-fg); background: var(--gcn-btn-bg); cursor: pointer; }
  .minutes button:hover { background: var(--gcn-btn-hover-bg); }
  .minutes-viewport { max-height: min(42vh, 22rem); overflow: auto; overscroll-behavior: contain;
    scrollbar-color: var(--gcn-scrollbar) transparent; }
  .minutes ol { margin: 0; padding: 0; list-style: none; }
  .minutes [dir="auto"] { unicode-bidi: plaintext; }
  .minutes li[data-index] { box-sizing: border-box; height: 6em; overflow: auto; padding: 5px 6px;
    border-block-end: 1px solid var(--gcn-border-muted); white-space: pre-line; overflow-wrap: anywhere;
    contain: content; content-visibility: auto; contain-intrinsic-size: auto 6em; }
  .minutes b { display: block; color: var(--gcn-fg-muted); }
  .minutes li:focus-visible { outline-offset: -2px; }
  .minutes textarea { display: block; box-sizing: border-box; width: 100%; font: inherit;
    color: var(--gcn-fg); background: var(--gcn-bg); border: 1px solid var(--gcn-border); }
`

function markdownText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/([*`_<>[\]#|~])/g, '\\$1')
    .replace(/\r\n?|\n/g, '  \n  ')
}

export function createLiveMinutes(doc: Document, labels: LiveLabels, close: () => void) {
  const rows: LiveLine[] = []
  const indexes = new Map<number, number>()
  const drawer = doc.createElement('section')
  drawer.className = 'minutes'
  drawer.hidden = true
  let title = labels.minutes ?? 'Minutes'
  drawer.dir = 'auto'
  drawer.setAttribute('aria-label', title)
  const toolbar = doc.createElement('header')
  const heading = doc.createElement('h2')
  heading.textContent = title
  const copy = doc.createElement('button')
  copy.type = 'button'
  copy.textContent = labels.copy ?? 'Copy Markdown'
  const dismiss = doc.createElement('button')
  dismiss.type = 'button'
  dismiss.textContent = labels.collapse
  toolbar.append(heading, copy, dismiss)
  const viewport = doc.createElement('div'),
    list = doc.createElement('ol')
  viewport.className = 'minutes-viewport'
  viewport.append(list)
  drawer.append(toolbar, viewport)
  const visible = new Map<number | symbol, { el: HTMLLIElement; line?: LiveLine }>()
  let resize: ResizeObserver | undefined, measured: Element | undefined
  let frame = 0,
    frameWindow: Window | null = null,
    rowHeight = 84
  let copyField: HTMLTextAreaElement | undefined

  // Each feed is a mutable window. Keep one snapshot per utterance for this session.
  function update(feed: readonly LiveLine[], changedLines: readonly LiveLine[] = feed) {
    if (!feed.length) {
      indexes.clear()
      rows.length = 0
      schedule()
      return
    }
    let changed = false
    for (const line of changedLines) {
      if (!line.committed) continue
      const index = indexes.get(line.id)
      if (index === undefined) {
        indexes.set(line.id, rows.length)
        rows.push({ ...line })
      } else {
        const old = rows[index]!
        if (
          old.speaker === line.speaker &&
          old.translation === line.translation &&
          old.text === line.text &&
          old.committed === line.committed
        )
          continue
        rows[index] = { ...line }
      }
      changed = true
    }
    if (changed) schedule()
  }

  function markdown(): string {
    const entries = rows.map((line) => {
      const speaker = line.speaker ? `**${markdownText(line.speaker)}** ` : ''
      const text = [line.text, line.translation].filter(Boolean).map(markdownText).join('  \n  ')
      return `- ${speaker}${text}`
    })
    return [`# ${markdownText(title)}`, ...entries].join('\n\n')
  }

  async function copyFromDrawer(event: MouseEvent) {
    if (!event.isTrusted || drawer.hidden) return
    const owner = drawer.ownerDocument
    const text = markdown()
    const clipboard = owner.defaultView?.navigator.clipboard
    if (clipboard) {
      try {
        await clipboard.writeText(text)
        return
      } catch {
        /* The selected Markdown below also works when clipboard access is denied. */
      }
    }
    if (drawer.hidden || drawer.ownerDocument !== owner) return
    copyField ??= owner.createElement('textarea')
    copyField.readOnly = true
    copyField.setAttribute('aria-label', copy.textContent ?? title)
    copyField.value = text
    toolbar.after(copyField)
    copyField.focus()
    copyField.select()
  }
  function dismissDrawer(event: MouseEvent) {
    if (event.isTrusted) close()
  }
  copy.addEventListener('click', copyFromDrawer)
  dismiss.addEventListener('click', dismissDrawer)

  function draw() {
    frame = 0
    if (drawer.hidden) return
    const height = viewport.clientHeight || drawer.ownerDocument.defaultView!.innerHeight
    const root = drawer.getRootNode() as ShadowRoot
    const focused = root.activeElement?.closest<HTMLElement>('[data-index]')
    const pin = focused && list.contains(focused) ? Number(focused.dataset.index) : undefined
    const items = virtualItems(rows, virtualRange(rows.length, viewport.scrollTop, height, rowHeight), rowHeight, pin)
    const keep = new Set<number | symbol>()
    const nodes: HTMLLIElement[] = []
    for (const item of items) {
      const key = item.kind === 'gap' ? item.key : item.data.id
      keep.add(key)
      let entry = visible.get(key)
      if (!entry) {
        entry = { el: drawer.ownerDocument.createElement('li') }
        visible.set(key, entry)
      }
      const el = entry.el
      if (item.kind === 'gap') {
        el.setAttribute('aria-hidden', 'true')
        el.style.height = item.height + 'px'
      } else {
        const line = item.data
        el.dir = 'auto'
        el.tabIndex = 0
        el.dataset.index = String(item.index)
        el.dataset.id = el.dataset.recordId = String(line.id)
        el.dataset.phase = 'commit'
        el.setAttribute('aria-posinset', String(item.index + 1))
        el.setAttribute('aria-setsize', String(rows.length))
        if (entry.line !== line) {
          const name = doc.createElement('b'),
            source = doc.createElement('bdi'),
            translated = doc.createElement('bdi')
          name.dir = source.dir = translated.dir = 'auto'
          name.textContent = line.speaker
          source.textContent = line.text
          translated.textContent = line.translation
          if (line.translation) {
            translated.setAttribute(MASK_TARGET_ATTR, '1')
            translated.tabIndex = 0
          }
          el.replaceChildren(name, source, '\n', translated)
          entry.line = line
        }
      }
      nodes.push(el)
    }
    for (const [key, entry] of visible)
      if (!keep.has(key)) {
        entry.el.remove()
        visible.delete(key)
      }
    nodes.forEach((node, i) => {
      const before = list.children.item(i)
      if (before !== node) list.insertBefore(node, before)
    })
    const row = list.querySelector('[data-index]')
    if (row !== measured) {
      if (measured) resize?.unobserve(measured)
      measured = row ?? undefined
      if (measured) resize?.observe(measured)
    }
  }
  function schedule() {
    if (drawer.hidden || frame) return
    frameWindow = drawer.ownerDocument.defaultView!
    frame = frameWindow.requestAnimationFrame(draw)
  }
  function setOpen(open: boolean) {
    drawer.hidden = !open
    if (!open) {
      resize?.disconnect()
      resize = undefined
      measured = undefined
      frameWindow?.cancelAnimationFrame(frame)
      frame = 0
      visible.clear()
      list.replaceChildren()
      copyField?.remove()
      copyField = undefined
      return
    }
    if (resize) return
    resize = new drawer.ownerDocument.defaultView!.ResizeObserver((entries) => {
      for (const entry of entries)
        if (entry.target === measured) {
          const size = entry.borderBoxSize[0]?.blockSize
          if (size && Math.abs(size - rowHeight) >= 0.5) rowHeight = size
        }
      schedule()
    })
    resize.observe(viewport)
    draw()
    dismiss.focus({ preventScroll: true })
  }
  viewport.addEventListener('scroll', schedule, { passive: true })
  viewport.addEventListener('focusin', schedule)
  viewport.addEventListener('focusout', schedule)

  return {
    element: drawer,
    setOpen,
    update,
    markdown,
    refreshLabels() {
      title = labels.minutes ?? 'Minutes'
      heading.textContent = title
      drawer.setAttribute('aria-label', title)
      copy.textContent = labels.copy ?? 'Copy Markdown'
      dismiss.textContent = labels.collapse
    },
    dispose() {
      setOpen(false)
      copy.removeEventListener('click', copyFromDrawer)
      dismiss.removeEventListener('click', dismissDrawer)
      viewport.removeEventListener('scroll', schedule)
      viewport.removeEventListener('focusin', schedule)
      viewport.removeEventListener('focusout', schedule)
      indexes.clear()
      rows.length = 0
      drawer.remove()
    },
  }
}
