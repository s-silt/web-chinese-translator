import { createMediaHud, HUD_CSS } from './live-hud'
import type { MediaAction, MediaHudLabels, MediaResult, MediaStatus } from './live-media'
import { createMediaPip } from './live-pip'
import { observePlayerControls } from './video-control-geometry'
import { applySurfacePreferences, DEFAULT_SURFACE_PREFERENCES, SURFACE_CSS } from './ui-surface'
import type { SurfacePreferences } from './ui-surface'
import { layoutCaptionLines } from './video-caption-lines'
import type { TargetLanguage } from './target-language'

interface DisplayCue {
  readonly startMs: number
  readonly endMs: number
  readonly text: string
  readonly translation?: string
}

// addTextTrack has no removal API. Reuse exactly one extension-created track per video.
const ownedTracks = new WeakMap<HTMLVideoElement, TextTrack>()
export function isPlayerOwnedTrack(video: HTMLVideoElement, track: TextTrack): boolean {
  return ownedTracks.get(video) === track
}

export function createPlayerSurface(
  video: HTMLVideoElement,
  labels: MediaHudLabels,
  toggle: (enabled: boolean) => void,
  options: { displayMode?: 'bilingual' | 'translation'; appearance?: () => SurfacePreferences; targetLanguage?:()=>TargetLanguage } = {},
) {
  const doc = video.ownerDocument
  const win = doc.defaultView!
  const host = doc.createElement('div')
  host.dataset.wtRoot = ''
  host.dir = 'auto'
  host.style.cssText = 'all:initial!important;position:fixed!important;display:none!important;' +
    'left:0!important;top:0!important;z-index:2147483647!important;pointer-events:none!important;contain:content!important;'
  const root = host.attachShadow({ mode: 'closed' })
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(SURFACE_CSS + HUD_CSS + `
    .media-hud{position:absolute;z-index:1;inset:8px 8px auto auto;max-inline-size:calc(100% - 16px);
      flex-direction:row-reverse}
    :host([data-no-pip]) .media-hud [data-action="pip"]{display:none}
    .caption{position:absolute;inset:auto 4% 0;text-align:center;color:white;pointer-events:none;touch-action:none;
      font:600 calc(clamp(15px,2.3vw,30px) * var(--wt-caption-scale,1))/1.35 system-ui,sans-serif;
      white-space:pre-line;overflow-wrap:anywhere;unicode-bidi:plaintext}
    .caption span{background:#151515d9;box-decoration-break:clone;-webkit-box-decoration-break:clone;
      unicode-bidi:plaintext;cursor:move;touch-action:none}
    .caption bdi{unicode-bidi:plaintext}.caption span:not(:empty){pointer-events:auto}`)
  root.adoptedStyleSheets = [sheet]
  const captionBox = doc.createElement('div')
  captionBox.className = 'caption'
  captionBox.dir = 'auto'
  const caption = doc.createElement('span')
  caption.dir = 'auto'
  captionBox.append(caption)
  const lifetime = new AbortController()
  const listen = { signal: lifetime.signal }
  let bilingual = options.displayMode !== 'translation'
  let scalePercent = 100
  let drag: { id: number; x: number; y: number; left: number; bottom: number } | undefined
  let left = 4, bottom = 10
  let width = 0, height = 0, captionHeight = 0, controlsDepth = 0
  let enabled = false, inDocumentPip = false, pendingFrame = 0
  let rendered: DisplayCue | null = null, ownedCue: VTTCue | undefined
  const controls = observePlayerControls(video, queueGeometry)
  const hud = createMediaHud(doc, labels, action)
  const pip = createMediaPip(host, root, home, moved)
  host.toggleAttribute('data-no-pip', !pip.supported)
  root.append(captionBox, hud.element)
  hud.bind(caption)

  function clearCue() {
    const track = ownedTracks.get(video)
    if (ownedCue?.track === track && track && ownedCue) track.removeCue(ownedCue)
    ownedCue = undefined
  }
  function syncTrack() {
    clearCue()
    const inPiP = doc.pictureInPictureElement === video
    const nativeFullscreen = doc.fullscreenElement === video
    let track = ownedTracks.get(video)
    if (!enabled || !rendered || (!inPiP && !nativeFullscreen) || typeof VTTCue !== 'function') {
      if (track && track.mode !== 'hidden') track.mode = 'hidden'
      return
    }
    if (!track) {
      track = video.addTextTrack('subtitles', 'WCT bilingual')
      ownedTracks.set(video, track)
    }
    track.mode = nativeFullscreen && !inPiP ? 'showing' : 'hidden'
    ownedCue = new VTTCue(rendered.startMs / 1000, rendered.endMs / 1000, caption.textContent ?? '')
    track.addCue(ownedCue)
  }
  function home(): Element {
    const full = doc.fullscreenElement
    return full && full !== video && full.contains(video) ? full : doc.documentElement
  }

  function hostStyle(name: string, value: string) {
    if (host.style.getPropertyValue(name) !== value) host.style.setProperty(name, value, 'important')
  }

  function placeCaption() {
    const room = Math.max(0, height - captionHeight)
    const offset = Math.round(Math.min(room, height * bottom / 100 + controlsDepth))
    captionBox.style.transform = `translate3d(${Math.round(width * (left - 4) / 100)}px, ${-offset}px, 0)`
  }

  function geometry() {
    pendingFrame = 0
    if (lifetime.signal.aborted || inDocumentPip || pip.active()) return
    const parent = home()
    const full = doc.fullscreenElement
    const box = video.getBoundingClientRect()
    controlsDepth = controls.inset(box)
    width = box.width
    height = box.height
    const show = video.isConnected && width >= 96 && height >= 56 && (!full || parent === full)

    // All player layout reads precede reparenting or changing our overlay.
    if (show) {
      hostStyle('transform', `translate3d(${box.left}px, ${box.top}px, 0)`)
      hostStyle('width', width + 'px')
      hostStyle('height', height + 'px')
      placeCaption()
    }
    hostStyle('display', show ? 'block' : 'none')
    if (host.parentNode !== parent) parent.append(host)
  }
  function queueGeometry() {
    if (!pendingFrame && !inDocumentPip && !lifetime.signal.aborted) pendingFrame = win.requestAnimationFrame(geometry)
  }

  function moved(opened: boolean) {
    inDocumentPip = opened
    drag = undefined
    if (lifetime.signal.aborted) return
    win.cancelAnimationFrame(pendingFrame)
    pendingFrame = 0
    resize.disconnect()
    resize = observeSurfaceSize()
    if (!opened) {
      hostStyle('display', 'none')
      queueGeometry()
      return
    }
    controlsDepth = 0
    const viewport = host.ownerDocument.defaultView!
    width = viewport.innerWidth
    height = viewport.innerHeight
    hostStyle('transform','none')
    hostStyle('width', '100%')
    hostStyle('height', '100%')
    hostStyle('display', 'block')
    placeCaption()
  }

  function render(cue: DisplayCue | null) {
    if (lifetime.signal.aborted) return
    rendered = enabled && cue && Number.isSafeInteger(cue.startMs) && Number.isSafeInteger(cue.endMs) &&
      cue.startMs >= 0 && cue.endMs > cue.startMs ? cue : null
    // Playback includes original + newline + translation in text. Either part can be multiline.
    const translated = rendered?.translation
    const text = rendered?.text ?? ''
    const suffix = translated ? '\n' + translated : ''
    const sourceText = suffix && text.endsWith(suffix) ? text.slice(0,-suffix.length) : text
    const formatted = translated ? layoutCaptionLines(translated,options.targetLanguage?.() ?? 'zh-CN',
      rendered!.endMs - rendered!.startMs).lines.join('\n') : ''
    const parts = [bilingual || !translated ? sourceText : '',formatted].filter(Boolean)
    caption.replaceChildren()
    for (const [i,part] of parts.entries()) {
      const run = doc.createElement('bdi')
      run.dir = 'auto'; run.textContent = part
      if (i) caption.append('\n')
      caption.append(run)
    }
    applySurfacePreferences(host, options.appearance?.() ?? DEFAULT_SURFACE_PREFERENCES)
    syncTrack()
  }
  function refresh() {
    if (lifetime.signal.aborted) return
    render(rendered)
    hud.setState(enabled, bilingual, false)
  }
  function setEnabled(next: boolean) {
    if (lifetime.signal.aborted) return
    enabled = next
    refresh()
  }
  function status(): MediaStatus {
    return { enabled, pip: pip.supported, transcript: false }
  }

  async function action(command: MediaAction): Promise<MediaResult> {
    if (lifetime.signal.aborted || !video.isConnected) return { ok: false }
    switch (command) {
      case 'toggle':
        setEnabled(!enabled)
        toggle(enabled)
        break
      case 'pip': {
        const result = await pip.open()
        if (result.gestureRequired && !lifetime.signal.aborted) hud.revealPip()
        return result
      }
      case 'bilingual':
        bilingual = !bilingual
        refresh()
        break
      case 'font-increase':
      case 'font-decrease':
        scalePercent = Math.max(75, Math.min(200, scalePercent + (command === 'font-increase' ? 25 : -25)))
        captionBox.style.setProperty('--wt-caption-scale', String(scalePercent / 100))
        break
      case 'transcript':
      case 'export':
        return { ok: false }
    }
    return { ok: true }
  }

  caption.addEventListener('pointerdown', event => {
    if (!event.isTrusted || event.button !== 0 || !event.isPrimary || !width || !height) return
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, left, bottom }
    caption.setPointerCapture(event.pointerId)
  }, listen)
  caption.addEventListener('pointermove', event => {
    if (event.pointerId !== drag?.id || !width || !height) return
    left = Math.max(0, Math.min(60, drag.left + (event.clientX - drag.x) * 100 / width))
    bottom = Math.max(0, Math.min(85, drag.bottom - (event.clientY - drag.y) * 100 / height))
    placeCaption()
  }, listen)
  caption.addEventListener('lostpointercapture', () => { drag = undefined }, listen)

  function observeSurfaceSize() {
    // The opener may be backgrounded while the user resizes the Document PiP window.
    const viewport = host.ownerDocument.defaultView!
    const observer = new viewport.ResizeObserver(entries => {
      for (const entry of entries) {
        if (entry.target === captionBox) captionHeight = entry.contentRect.height
        if (inDocumentPip && entry.target === host) {
          width = entry.contentRect.width
          height = entry.contentRect.height
        }
      }
      placeCaption()
    })
    observer.observe(captionBox)
    observer.observe(host)
    return observer
  }
  let resize = observeSurfaceSize()
  doc.addEventListener('scroll', queueGeometry, { ...listen, capture: true, passive: true })
  win.addEventListener('resize', queueGeometry, listen)
  doc.addEventListener('fullscreenchange', () => { queueGeometry(); syncTrack() }, listen)
  video.addEventListener('enterpictureinpicture', syncTrack, listen)
  video.addEventListener('leavepictureinpicture', syncTrack, listen)
  setEnabled(false)
  geometry()
  return { setEnabled, render, refresh, status, action, dispose() {
    if (lifetime.signal.aborted) return
    enabled = false
    rendered = null
    syncTrack()
    lifetime.abort()
    resize.disconnect()
    controls.dispose()
    if (pendingFrame) win.cancelAnimationFrame(pendingFrame)
    pip.dispose()
    hud.dispose()
    host.remove()
  } }
}
