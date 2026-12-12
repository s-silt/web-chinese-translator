import { MASK_TARGET_ATTR } from './learning-mask'
import type { LiveLine } from './live-surface'
import { layoutCaptionLines } from './video-caption-lines'

const COMMIT_HOLD_MS = 1800

const rowKeys = new WeakMap<HTMLLIElement, string>()
function writeLine(row: HTMLLIElement, line: LiveLine, bilingual: boolean, language: string) {
  const doc = row.ownerDocument
  const key = JSON.stringify([
    line.id,
    line.speaker,
    line.text,
    line.translation,
    line.committed,
    line.confirmed,
    bilingual,
    language,
  ])
  if (rowKeys.get(row) === key) return
  rowKeys.set(row, key)
  if (!row.firstChild) {
    const name = doc.createElement('b'),
      body = doc.createElement('span')
    row.dir = name.dir = body.dir = 'auto'
    row.append(name, body)
  }
  row.dataset.id = row.dataset.recordId = String(line.id)
  row.dataset.phase = line.committed && line.confirmed !== false ? 'commit' : 'draft'
  const speaker = row.firstElementChild!
  const content = row.lastElementChild!
  if (speaker.textContent !== line.speaker) speaker.textContent = line.speaker
  const translatedText = layoutCaptionLines(line.translation, language).lines.join('\n')
  const entries: Array<{ text: string; masked: boolean }> = []
  if (bilingual && line.text) entries.push({ text: line.text, masked: false })
  if (translatedText) entries.push({ text: translatedText, masked: true })
  content.replaceChildren()
  for (const [i, entry] of entries.entries()) {
    const run = doc.createElement('bdi')
    run.dir = 'auto'
    run.textContent = entry.text
    if (entry.masked) {
      run.setAttribute(MASK_TARGET_ATTR, '1')
      run.tabIndex = 0
    }
    if (i) content.append('\n')
    content.append(run)
  }
}

export function createLiveCaptionView(
  doc: Document,
  scene: 'meeting' | 'live',
  changed: () => void,
  language: () => string,
) {
  const list = doc.createElement('ol')
  list.className = 'live-lines'
  list.setAttribute('aria-live', 'polite')
  const commitRow = doc.createElement('li')
  const draftRow = doc.createElement('li')
  commitRow.dataset.slot = 'commit'
  draftRow.dataset.slot = 'draft'

  let shown: LiveLine | undefined
  let pending: LiveLine | undefined
  let draft: LiveLine | undefined
  let bilingual = false
  let deadline = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let paintFrame = 0,
    paintWindow: Window | null = null

  function cancelTimer() {
    clearTimeout(timer)
    timer = undefined
  }
  function cancelPaint() {
    if (paintFrame) paintWindow?.cancelAnimationFrame(paintFrame)
    paintFrame = 0
  }
  function startHold() {
    cancelPaint()
    cancelTimer()
    if (!shown) return
    const viewport = list.ownerDocument.defaultView!
    deadline = performance.now() + COMMIT_HOLD_MS
    if (viewport.document.hidden) {
      if (pending) promote()
      return
    }
    // A long frame can postpone the first visible glyph. Start the dwell clock after its first paint.
    paintWindow = viewport
    paintFrame = viewport.requestAnimationFrame(() => {
      paintFrame = viewport.requestAnimationFrame(() => {
        paintFrame = 0
        deadline = performance.now() + COMMIT_HOLD_MS
        if (pending) promote()
      })
    })
  }

  function promote() {
    timer = undefined
    if (!pending || paintFrame) return
    const now = performance.now()
    if (now < deadline) {
      timer = setTimeout(promote, Math.ceil(deadline - now))
      return
    }
    shown = pending
    pending = undefined
    writeLine(commitRow, shown, bilingual, language())
    if (!commitRow.parentNode) list.prepend(commitRow)
    startHold()
    changed()
  }

  function clear() {
    cancelTimer()
    cancelPaint()
    pending = shown = draft = undefined
    deadline = 0
    list.replaceChildren()
  }

  function render(feed: readonly LiveLine[], showSource: boolean) {
    bilingual = showSource
    if (!feed.length) {
      clear()
      return
    }
    if (scene === 'meeting') {
      const visible: LiveLine[] = []
      for (let i = feed.length - 1; i >= 0 && visible.length < 2; i--) {
        const line = feed[i]!
        if (line.translation) visible.unshift(line)
      }
      // Bilingual captions can show the speaker immediately while the first translation is pending.
      if (!visible.length && bilingual) visible.push(...feed.slice(-2))
      for (const row of Array.from(list.children)) {
        if (!visible.some((line) => String(line.id) === (row as HTMLElement).dataset.id)) row.remove()
      }
      visible.forEach((line, index) => {
        const row = list.querySelector<HTMLLIElement>(`li[data-id="${line.id}"]`) ?? doc.createElement('li')
        writeLine(row, line, bilingual, language())
        const at = list.children.item(index)
        if (at !== row) list.insertBefore(row, at)
      })
      shown = visible.at(-1)
      return
    }

    let confirmed: LiveLine | undefined
    draft = undefined
    for (let i = feed.length - 1; i >= 0; i--) {
      const line = feed[i]!
      if (!confirmed && line.committed && line.confirmed !== false && line.translation) confirmed = line
      if (
        i === feed.length - 1 &&
        (!line.committed || line.confirmed === false) &&
        (line.translation || (bilingual && line.text))
      )
        draft = line
      if (confirmed) break
    }
    if (draft) {
      writeLine(draftRow, draft, bilingual, language())
      if (!draftRow.parentNode) list.append(draftRow)
    } else draftRow.remove()
    if (shown) writeLine(commitRow, shown, bilingual, language())
    if (!confirmed) return
    if (
      shown &&
      confirmed.id === shown.id &&
      confirmed.translation === shown.translation &&
      confirmed.speaker === shown.speaker &&
      confirmed.text === shown.text
    ) {
      pending = undefined
      cancelTimer()
      return
    }
    // Snapshot mutable feed objects. At most one newer commit waits behind the visible one.
    pending = { ...confirmed }
    if (timer === undefined) promote()
  }

  return {
    element: list,
    render,
    current: () => shown ?? draft,
    clockMoved: () => {
      if (scene === 'live') startHold()
    },
    dispose: clear,
  }
}
