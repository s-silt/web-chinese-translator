import {
  isMaskActive,
  MASK_HOST_ATTR,
  MASK_TARGET_ATTR,
  SHADOW_MASK_CSS,
  subscribeLearningMask,
  toggleMaskReveal,
} from './learning-mask'
import { createLiveCaptionView } from './live-caption-view'
import { createMediaHud, HUD_CSS } from './live-hud'
import type {
  HudAction,
  MediaHudLabels,
  MediaLanguageHooks,
  MediaResult,
  MediaStatus,
  SaveMediaVocab,
} from './live-media'
import { createLiveMinutes, MINUTES_CSS } from './live-minutes'
import { createMediaPip } from './live-pip'
import { extractCaptionVocab, readRootSelection } from './media-vocab'
import type { TargetLanguage } from './target-language'
import {
  applySurfacePreferences,
  DEFAULT_SURFACE_PREFERENCES,
  SURFACE_CSS,
  type SurfacePreferences,
} from './ui-surface'

export interface LiveLabels extends MediaHudLabels {
  collapse: string
  expand: string
  bilingual: string
  translatedOnly: string
}

export interface LiveLine {
  id: number
  speaker: string
  text: string
  translation: string
  committed: boolean
  confirmed?: boolean
}

const pipTracks = new WeakMap<HTMLVideoElement, TextTrack>()

const LIVE_CSS = `
  .live-surface { position: relative; box-sizing: border-box; width: min(24rem, 92vw);
    pointer-events: auto; color: var(--gcn-fg); font: 14px/1.45 var(--gcn-font); }
  .live-surface[data-scene="live"] { width: min(40rem, 92vw); }
  .live-card { box-sizing: border-box; contain: content; padding: var(--gcn-gap-8);
    background: var(--gcn-surface); border: 1px solid var(--gcn-surface-border);
    border-radius: var(--gcn-radius-overlay); box-shadow: var(--gcn-shadow-overlay); }
  .live-face { position: relative; }
  [data-scene="meeting"] .live-face { touch-action: none; cursor: grab; }
  [data-scene="meeting"] .live-face:active { cursor: grabbing; }
  .live-grip { display: block; width: 28px; height: 3px; border-radius: 3px; margin: 0 auto 4px;
    background: var(--gcn-border-emphasis); }
  .live-surface[data-scene="live"] .live-grip { display: none; }
  .live-idle { color: var(--gcn-fg-muted); text-align: center; font-size: .9em; }
  .live-lines { list-style: none; padding: 0; margin: 0; }
  .live-surface [dir="auto"],.live-surface { unicode-bidi: plaintext; }
  .live-lines li { white-space: pre-line; overflow-wrap: anywhere; }
  .live-lines b { color: var(--gcn-fg-muted); font-size: .86em; }
  .live-lines b:not(:empty)::before { content: '['; }
  .live-lines b:not(:empty)::after { content: '] '; }
  [data-scene="meeting"] .live-lines li { padding: 2px 4px; max-height: 5.8em; overflow: auto; }
  [data-scene="live"][data-enabled] .live-lines { display: grid; grid-template-rows: repeat(2, 2.9em);
    align-items: center; text-align: center; }
  [data-slot] { min-width: 0; max-height: 2.9em; overflow: auto; scrollbar-width: thin; }
  [data-slot="commit"] { grid-row: 1; font-weight: 600; }
  [data-slot="draft"] { grid-row: 2; opacity: .72; }
  :host([data-live-pip]) .live-surface { width: 100%; max-width: 100%; }
  :host([data-live-pip]) .live-surface > .live-hud { position: relative; inset: auto; transform: none; }
  :host([data-live-pip]) .live-grip { display: none; }
  :host([data-live-pip]) .live-face { touch-action: auto; cursor: auto; }
`

type Edge = 'left' | 'right' | 'top' | 'bottom'

export function createLiveSurface(
  labels: LiveLabels,
  toggle: (value: boolean) => void,
  mode: 'bilingual' | 'translation',
  appearance?: () => SurfacePreferences,
  scene: 'live' | 'meeting' = 'meeting',
  targetLanguage: () => TargetLanguage = () => 'zh-CN',
  surfaceHooks: { languageHooks?: MediaLanguageHooks; saveVocab?: SaveMediaVocab } = {},
) {
  const doc = document
  const life = new AbortController()
  const opt = { signal: life.signal }
  const host = doc.createElement('div')
  host.dataset.wtRoot = ''
  host.dir = 'auto'
  host.style.cssText =
    'all:initial!important;position:fixed!important;left:0!important;top:0!important;' +
    'z-index:2147483647!important;pointer-events:none!important;display:block!important;width:max-content!important;contain:content!important;'
  const root = host.attachShadow({ mode: 'closed' })
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(SURFACE_CSS + LIVE_CSS + MINUTES_CSS + HUD_CSS + SHADOW_MASK_CSS)
  root.adoptedStyleSheets = [sheet]
  const unwatchMask = subscribeLearningMask((blurred) => {
    if (blurred) host.setAttribute(MASK_HOST_ATTR, '1')
    else host.removeAttribute(MASK_HOST_ATTR)
  })

  const panel = doc.createElement('section')
  panel.className = 'live-surface'
  panel.dir = 'auto'
  panel.dataset.scene = scene
  panel.tabIndex = 0
  const card = doc.createElement('div')
  card.className = 'live-card'
  const face = doc.createElement('div')
  face.className = 'live-face'
  const grip = doc.createElement('i')
  grip.className = 'live-grip'
  grip.setAttribute('aria-hidden', 'true')
  const idle = doc.createElement('div')
  idle.className = 'live-idle'
  idle.textContent = labels.start

  let enabled = false
  let dormant = false,
    preferencesKey = ''
  let inPip = false
  let drawerOpen = false
  let feed: readonly LiveLine[] = []
  let fontSize = scene === 'meeting' ? 14 : 18
  let x: number | undefined
  let y: number | undefined
  let edge: Edge | undefined
  let drag: { id: number; startX: number; startY: number; dx: number; dy: number; moved: boolean } | undefined
  let frame: number | undefined
  let player: HTMLVideoElement | undefined
  let cue: VTTCue | undefined
  let cueTrack: TextTrack | undefined

  const view = createLiveCaptionView(doc, scene, syncNativePip, targetLanguage)
  const minutes = scene === 'meeting' ? createLiveMinutes(doc, labels, () => showDrawer(false)) : undefined
  const hud = createMediaHud(doc, labels, action, {
    supportsVocab: Boolean(surfaceHooks.saveVocab),
    languageHooks: surfaceHooks.languageHooks,
  })
  hud.element.classList.add('live-hud')
  const pip = createMediaPip(host, root, home, moved)
  const pipButton = hud.element.querySelector<HTMLButtonElement>('[data-action="pip"]')
  if (pipButton) pipButton.hidden = !pip.supported
  face.append(grip, idle, view.element)
  card.append(face)
  if (minutes) card.append(minutes.element)
  panel.append(card, hud.element)
  root.append(panel)
  hud.bind(panel)

  function home(): Element {
    const full = doc.fullscreenElement
    return full && !(full instanceof HTMLVideoElement) && !full.closest('[data-wt-root]') ? full : doc.documentElement
  }

  function moved(opened: boolean) {
    inPip = opened
    if (life.signal.aborted) return
    view.clockMoved()
    drag = undefined
    host.toggleAttribute('data-live-pip', opened)
    host.style.setProperty('position', opened ? 'static' : 'fixed', 'important')
    host.style.setProperty('width', opened ? '100%' : 'max-content', 'important')
    if (opened) {
      host.style.setProperty('transform', 'none', 'important')
      panel.style.removeProperty('max-width')
    } else queuePosition()
  }

  function videoBounds(parent: Element) {
    let largest = 0
    let selected: HTMLVideoElement | undefined
    let bounds: { left: number; bottom: number; width: number; height: number } | undefined
    for (const video of parent.querySelectorAll('video')) {
      const rect = video.getBoundingClientRect()
      const left = Math.max(0, rect.left)
      const bottom = Math.min(window.innerHeight, rect.bottom)
      const width = Math.min(window.innerWidth, rect.right) - left
      const height = bottom - Math.max(0, rect.top)
      if (width <= 0 || height <= 0 || width * height <= largest) continue
      largest = width * height
      selected = video
      bounds = { left, bottom, width, height }
    }
    if (selected !== player) {
      if (player) resize.unobserve(player)
      player = selected
      if (player) resize.observe(player)
    }
    return bounds
  }

  function position() {
    if (life.signal.aborted || dormant || inPip || pip.active()) return
    const parent = home()
    if (host.parentNode !== parent) parent.append(host)
    const video = scene === 'live' ? videoBounds(parent) : undefined
    const box = panel.getBoundingClientRect()
    const maxWidth = video ? video.width + 'px' : ''
    if (panel.style.maxWidth !== maxWidth) panel.style.maxWidth = maxWidth
    const maxX = Math.max(0, window.innerWidth - box.width)
    const maxY = Math.max(0, window.innerHeight - box.height)
    const inset = 12
    const center = video ? video.left + (video.width - box.width) / 2 : maxX / 2
    const bottom = video ? video.bottom - box.height - Math.min(56, video.height * 0.1) : maxY - 88
    const left =
      edge === 'left' ? inset : edge === 'right' ? maxX - inset : (x ?? (scene === 'live' ? center : maxX - 18))
    const top = edge === 'top' ? inset : edge === 'bottom' ? maxY - inset : (y ?? bottom)
    const tx = Math.round(Math.max(0, Math.min(left, maxX)))
    const ty = Math.round(Math.max(0, Math.min(top, maxY)))
    host.style.setProperty('transform', `translate3d(${tx}px, ${ty}px, 0)`, 'important')
  }

  function queuePosition() {
    if (frame !== undefined || life.signal.aborted || dormant || inPip) return
    frame = requestAnimationFrame(() => {
      frame = undefined
      position()
    })
  }

  function endDrag(event: PointerEvent) {
    if (drag?.id !== event.pointerId) return
    if (event.type === 'pointerup' && drag.moved) {
      x = event.clientX - drag.dx
      y = event.clientY - drag.dy
      const box = panel.getBoundingClientRect()
      const distances: [Edge, number][] = [
        ['left', x],
        ['right', window.innerWidth - box.width - x],
        ['top', y],
        ['bottom', window.innerHeight - box.height - y],
      ]
      edge = distances.reduce((best, current) => (current[1] < best[1] ? current : best))[0]
    } else if (event.type === 'pointerup' && !drag.moved && enabled) {
      const hitMask = isMaskActive() && Boolean((event.target as Element | null)?.closest(`[${MASK_TARGET_ATTR}="1"]`))
      if (!hitMask) showDrawer(!drawerOpen)
    }
    drag = undefined
    queuePosition()
  }

  panel.addEventListener(
    'click',
    (event) => {
      if (!event.isTrusted || !isMaskActive()) return
      const target = (event.target as Element | null)?.closest<HTMLElement>(`[${MASK_TARGET_ATTR}="1"]`)
      if (!target) return
      event.stopPropagation()
      toggleMaskReveal(target)
    },
    opt,
  )
  panel.addEventListener(
    'keydown',
    (event) => {
      if (!event.isTrusted || !isMaskActive() || (event.key !== 'Enter' && event.key !== ' ')) return
      const target = (event.target as Element | null)?.closest<HTMLElement>(`[${MASK_TARGET_ATTR}="1"]`)
      if (!target) return
      event.preventDefault()
      event.stopPropagation()
      toggleMaskReveal(target)
    },
    opt,
  )

  if (scene === 'meeting') {
    face.tabIndex = 0
    face.setAttribute('role', 'button')
    face.addEventListener(
      'keydown',
      (event) => {
        if (event.isTrusted && enabled && (event.key === 'Enter' || event.key === ' ')) {
          if (isMaskActive() && (event.target as Element | null)?.closest(`[${MASK_TARGET_ATTR}="1"]`)) return
          event.preventDefault()
          showDrawer(!drawerOpen)
        }
      },
      opt,
    )
    face.addEventListener(
      'click',
      (event) => {
        if (inPip && enabled && event.isTrusted) {
          if (isMaskActive() && (event.target as Element | null)?.closest(`[${MASK_TARGET_ATTR}="1"]`)) return
          showDrawer(!drawerOpen)
        }
      },
      opt,
    )
    face.addEventListener(
      'pointerdown',
      (event) => {
        if (!event.isTrusted || inPip || !event.isPrimary || event.button !== 0) return
        const box = panel.getBoundingClientRect()
        drag = {
          id: event.pointerId,
          startX: event.clientX,
          startY: event.clientY,
          dx: event.clientX - box.left,
          dy: event.clientY - box.top,
          moved: false,
        }
      },
      opt,
    )
    face.addEventListener(
      'pointermove',
      (event) => {
        if (drag?.id !== event.pointerId) return
        if (!drag.moved) {
          if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 4) return
          drag.moved = true
          face.setPointerCapture(event.pointerId)
        }
        edge = undefined
        x = event.clientX - drag.dx
        y = event.clientY - drag.dy
        queuePosition()
      },
      opt,
    )
    face.addEventListener('pointerup', endDrag, opt)
    face.addEventListener('pointercancel', endDrag, opt)
    face.addEventListener('lostpointercapture', endDrag, opt)
  }

  function clearNativePip() {
    if (cue?.track) cue.track.removeCue(cue)
    if (cueTrack) cueTrack.mode = 'hidden'
    cue = undefined
    cueTrack = undefined
  }

  function syncNativePip() {
    const video = doc.pictureInPictureElement
    const line = view.current()
    if (!enabled || !(video instanceof HTMLVideoElement) || !line?.translation || typeof VTTCue === 'undefined') {
      clearNativePip()
      return
    }
    const time = video.currentTime
    if (!Number.isFinite(time) || time < 0) return
    const text = [line.speaker, mode === 'bilingual' ? line.text : '', line.translation].filter(Boolean).join('\n')
    if (cue && cueTrack === pipTracks.get(video) && cue.text === text && cue.startTime <= time && time < cue.endTime)
      return
    clearNativePip()
    let track = pipTracks.get(video)
    if (!track) {
      track = video.addTextTrack('subtitles', 'WCT live bilingual')
      pipTracks.set(video, track)
    }
    track.mode = 'hidden'
    cueTrack = track
    cue = new VTTCue(time, time + 5, text)
    track.addCue(cue)
  }

  function showDrawer(open: boolean) {
    if (!minutes || drawerOpen === open) return
    const restoreFocus = !open && minutes.element.contains(root.activeElement)
    drawerOpen = open
    face.setAttribute('aria-expanded', String(open))
    minutes.setOpen(open)
    if (restoreFocus) panel.focus({ preventScroll: true })
    queuePosition()
  }

  function refresh() {
    if (dormant || life.signal.aborted) return
    const prefs = appearance?.() ?? DEFAULT_SURFACE_PREFERENCES
    const key = [prefs.language, prefs.theme, prefs.uiStyle].join('/')
    if (key !== preferencesKey) {
      preferencesKey = key
      applySurfacePreferences(host, prefs)
    }
    panel.style.fontSize = fontSize + 'px'
    panel.toggleAttribute('data-enabled', enabled)
    panel.setAttribute('aria-label', enabled ? labels.expand : labels.start)
    if (minutes) face.setAttribute('aria-label', drawerOpen ? labels.collapse : labels.expand)
    idle.hidden = enabled
    view.render(enabled ? feed : [], mode === 'bilingual')
    syncNativePip()
  }

  function render(next: readonly LiveLine[], changed?: readonly LiveLine[]) {
    if (life.signal.aborted) return
    feed = next
    minutes?.update(next, changed)
    refresh()
  }

  function setEnabled(value: boolean) {
    if (life.signal.aborted || enabled === value) return
    enabled = value
    if (!value) showDrawer(false)
    hud.setState(enabled, mode === 'bilingual', Boolean(minutes))
    refresh()
  }

  function status(): MediaStatus {
    if (life.signal.aborted) return { enabled: false, pip: false, transcript: false }
    return { enabled, pip: pip.supported, transcript: Boolean(minutes) }
  }

  async function action(command: HudAction): Promise<MediaResult> {
    if (life.signal.aborted) return { ok: false }
    switch (command) {
      case 'toggle': {
        const value = !enabled
        toggle(value)
        setEnabled(value)
        break
      }
      case 'pip': {
        const result = await pip.open()
        if (result.gestureRequired && !life.signal.aborted) hud.revealPip()
        return result
      }
      case 'transcript':
        if (!minutes) return { ok: false }
        showDrawer(!drawerOpen)
        break
      case 'export':
        return minutes ? { ok: true, markdown: minutes.markdown() } : { ok: false }
      case 'bilingual':
        mode = mode === 'bilingual' ? 'translation' : 'bilingual'
        hud.setState(enabled, mode === 'bilingual', Boolean(minutes))
        refresh()
        break
      case 'font-increase':
      case 'font-decrease':
        fontSize = Math.max(12, Math.min(32, fontSize + (command === 'font-increase' ? 2 : -2)))
        refresh()
        break
      case 'vocab-save': {
        if (!surfaceHooks.saveVocab || !enabled) return { ok: false }
        const line = view.current()
        const item = extractCaptionVocab(
          readRootSelection(root, host.ownerDocument),
          line?.text ?? '',
          line?.translation ?? '',
        )
        if (!item) return { ok: false }
        const ok = await surfaceHooks.saveVocab(item)
        if (ok && !life.signal.aborted) hud.markVocabSaved()
        return { ok: Boolean(ok) }
      }
      case 'ab-loop':
        return { ok: false }
    }
    return { ok: true }
  }

  panel.addEventListener(
    'keydown',
    (event) => {
      if (event.isTrusted && drawerOpen && event.key === 'Escape') {
        event.stopPropagation()
        showDrawer(false)
      }
    },
    opt,
  )
  const resize = new ResizeObserver(queuePosition)
  let geometries: AbortController
  function activateGeometry() {
    geometries = new AbortController()
    const capture = { signal: geometries.signal, capture: true, passive: true }
    resize.observe(panel)
    if (scene === 'live') {
      if (player) resize.observe(player)
      doc.addEventListener('visibilitychange', view.clockMoved, capture)
      doc.addEventListener('playing', queuePosition, capture)
      doc.addEventListener('scroll', queuePosition, capture)
    }
    window.addEventListener('resize', queuePosition, capture)
    doc.addEventListener('fullscreenchange', queuePosition, capture)
    doc.addEventListener('enterpictureinpicture', syncNativePip, capture)
    doc.addEventListener('leavepictureinpicture', clearNativePip, capture)
    doc.addEventListener(
      'timeupdate',
      (event) => {
        if (event.target === doc.pictureInPictureElement) syncNativePip()
      },
      capture,
    )
  }
  function setDormant(value: boolean) {
    if (life.signal.aborted || dormant === value) return
    dormant = value
    if (value) {
      geometries.abort()
      resize.disconnect()
      if (frame !== undefined) cancelAnimationFrame(frame)
      frame = undefined
      clearNativePip()
      view.dispose()
      if (drawerOpen) minutes?.setOpen(false)
      host.style.setProperty('display', 'none', 'important')
    } else {
      host.style.setProperty('display', 'block', 'important')
      activateGeometry()
      if (drawerOpen) minutes?.setOpen(true)
      refresh()
      queuePosition()
    }
  }
  activateGeometry()
  hud.setState(enabled, mode === 'bilingual', Boolean(minutes))
  refresh()
  position()

  return {
    render,
    setEnabled,
    setDormant,
    status,
    action,
    refresh() {
      idle.textContent = labels.start
      minutes?.refreshLabels()
      refresh()
      hud.setState(enabled, mode === 'bilingual', Boolean(minutes))
    },
    dispose() {
      if (life.signal.aborted) return
      life.abort()
      unwatchMask()
      geometries.abort()
      resize.disconnect()
      if (frame !== undefined) cancelAnimationFrame(frame)
      clearNativePip()
      view.dispose()
      minutes?.dispose()
      hud.dispose()
      pip.dispose()
      feed = []
      host.remove()
    },
  }
}
