import tokens from '../components/ui-tokens.css?inline'
import { bindMaskWindow } from './learning-mask'
import type { MediaResult } from './live-media'

type PipWindow = Window & Pick<typeof globalThis, 'CSSStyleSheet'>
interface DocumentPip {
  requestWindow(options: { width: number; height: number }): Promise<PipWindow>
}

function copySheet(sheet: CSSStyleSheet, win: PipWindow, baseURL: string) {
  const copy = new win.CSSStyleSheet({ baseURL, media: sheet.media.mediaText, disabled: sheet.disabled })
  copy.replaceSync(Array.from(sheet.cssRules, (rule) => rule.cssText).join('\n'))
  return copy
}

export function createMediaPip(
  host: HTMLElement,
  root: ShadowRoot,
  home: () => Element,
  moved: (opened: boolean) => void,
) {
  const source = host.ownerDocument
  const opener = source.defaultView
  const api = (opener as (Window & { documentPictureInPicture?: DocumentPip }) | null)?.documentPictureInPicture
  const supported = !!opener && opener.top === opener && typeof api?.requestWindow === 'function'
  let disposed = false
  let pending: Promise<MediaResult> | undefined
  let session: { win: PipWindow; restore: () => void } | undefined

  function active() {
    return !!session && !session.win.closed && host.ownerDocument === session.win.document
  }

  function mount(win: PipWindow) {
    const doc = win.document
    const html = doc.documentElement
    const pageSheet = new win.CSSStyleSheet()
    pageSheet.replaceSync(
      tokens +
        `
      html, body { unicode-bidi: plaintext; }
      body { margin: 0; color: var(--gcn-fg); background: var(--gcn-page-bg); font-family: var(--gcn-font); }
    `,
    )
    doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, pageSheet]
    function syncTheme() {
      for (const name of ['data-style', 'data-theme']) {
        const value = host.getAttribute(name)
        if (value !== null) html.setAttribute(name, value)
        else html.removeAttribute(name)
      }
      html.lang = host.lang || source.documentElement.lang
      html.dir = host.dir || host.style.direction || source.documentElement.dir
      html.style.colorScheme = host.style.colorScheme
    }
    syncTheme()

    // Adoption can clear the root's sheet list. Retain the objects themselves for the trip home.
    const original = [...root.adoptedStyleSheets]
    const copies = original.map((sheet) => copySheet(sheet, win, source.baseURI))
    const theme = new MutationObserver(syncTheme)
    const unbindMask = bindMaskWindow(win)
    let announced = false
    function restore() {
      if (session?.win !== win) return
      session = undefined
      unbindMask()
      win.removeEventListener('pagehide', restore)
      theme.disconnect()
      if (host.ownerDocument === doc) {
        try {
          const parent = home()
          if (parent.ownerDocument === source && parent.isConnected) parent.append(host)
        } catch {
          // A fullscreen container may already have gone away during pagehide.
        }
        if (host.ownerDocument === doc) source.documentElement.append(host)
      }
      if (host.ownerDocument === source) root.adoptedStyleSheets = original
      if (announced) {
        moved(false)
        opener?.setTimeout(() => source.dispatchEvent(new Event('wt:media-visibility')), 0)
      }
    }

    session = { win, restore }
    win.addEventListener('pagehide', restore, { once: true })
    doc.body.append(host)
    if (disposed || session?.win !== win) return
    root.adoptedStyleSheets = copies
    theme.observe(host, { attributes: true, attributeFilter: ['data-style', 'data-theme', 'lang', 'dir', 'style'] })
    announced = true
    moved(true)
    source.dispatchEvent(new Event('wt:media-visibility'))
  }

  async function request(controller: DocumentPip): Promise<MediaResult> {
    let win: PipWindow
    try {
      // requestWindow consumes transient activation. It must precede the first asynchronous hop.
      win = await controller.requestWindow({ width: 480, height: 240 })
    } catch (error) {
      if (
        !disposed &&
        typeof error === 'object' &&
        error !== null &&
        'name' in error &&
        error.name === 'NotAllowedError'
      ) {
        return { ok: true, gestureRequired: true }
      }
      return { ok: false }
    }
    if (disposed || win.closed) {
      if (!win.closed) win.close()
      return { ok: false }
    }
    try {
      mount(win)
      return { ok: active() }
    } catch {
      try {
        if (session?.win === win) session.restore()
      } finally {
        win.close()
      }
      return { ok: false }
    }
  }

  function closeSession() {
    const current = session
    if (!current) return
    try {
      current.restore()
    } finally {
      if (!current.win.closed) current.win.close()
    }
  }

  async function open(): Promise<MediaResult> {
    if (disposed || !supported || !api) return { ok: false }
    if (active()) return { ok: true }
    if (pending) return pending
    closeSession()
    if (disposed) return { ok: false }
    if (pending) return pending
    if (opener?.navigator.userActivation?.isActive === false) return { ok: true, gestureRequired: true }
    pending = request(api)
    try {
      return await pending
    } finally {
      pending = undefined
    }
  }

  function dispose() {
    disposed = true
    closeSession()
  }

  return { supported, active, open, dispose }
}
