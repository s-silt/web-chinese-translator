const players = [
  '.html5-video-player',
  '.bpx-player-container',
  '.bilibili-player',
  '.squirtle-video-wrap',
  '.video-js',
  '.plyr',
  '.jwplayer',
  '.shaka-video-container',
  'media-controller',
  '[data-player-container]',
  '[data-player]',
  '.video-player',
].join(',')

const bars = [
  '.ytp-chrome-bottom',
  '.bpx-player-control-wrap',
  '.bpx-player-control-bottom',
  '.bilibili-player-video-control',
  '.bpx-player-control-entity',
  '.squirtle-controller-wrap',
  '.vjs-control-bar',
  '.plyr__controls',
  '.jw-controlbar',
  '.shaka-bottom-controls',
  'media-control-bar',
  '.player-controls',
  '.video-controls',
  '.media-controls',
  '.control-bar',
  '.controls',
  '#controls',
  '[data-player-controls]',
  '[data-video-controls]',
  '[role="toolbar"]',
].join(',')

function playerScope(video: HTMLVideoElement): Element {
  const player = video.parentElement?.closest(players)
  if (player) return player
  const parent = video.parentElement
  const outer = parent?.parentElement
  // A plain video wrapper often has a sibling transport bar.
  return outer && outer !== video.ownerDocument.body && outer !== video.ownerDocument.documentElement
    ? outer
    : (parent ?? video)
}

function visibleBar(bar: Element): boolean {
  if (bar.closest('[hidden],[aria-hidden="true"],.ytp-autohide')) return false
  if (typeof bar.checkVisibility === 'function') {
    return bar.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
  }
  for (let node: Element | null = bar; node; node = node.parentElement) {
    const style = getComputedStyle(node)
    if (
      style.display === 'none' ||
      style.opacity === '0' ||
      style.visibility === 'hidden' ||
      style.visibility === 'collapse'
    )
      return false
  }
  return true
}

/** All measurements are taken by the surface's single animation-frame read phase. */
export function observePlayerControls(video: HTMLVideoElement, invalidate: () => void) {
  let scope: Element | undefined
  let controls: Element[] = []
  let discover = true
  let moving = false,
    overNativeBar = false
  let videoBox: DOMRectReadOnly | undefined
  let idleTimer: ReturnType<typeof setTimeout> | undefined
  let events = new AbortController()
  const sizes = new ResizeObserver(invalidate)
  const visibility = new MutationObserver(invalidate)
  // A banner or sibling can move a fixed overlay's anchor without resizing the video.
  const shifts =
    typeof PerformanceObserver !== 'undefined' && PerformanceObserver.supportedEntryTypes?.includes('layout-shift')
      ? new PerformanceObserver(invalidate)
      : undefined
  shifts?.observe({ type: 'layout-shift' })

  function affectsBar(target: EventTarget | null) {
    return target instanceof Element && controls.some((bar) => target.contains(bar))
  }
  const mutations = new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === 'childList') {
        if (
          Array.from(record.addedNodes).some(
            (node) => node instanceof Element && (node.matches(bars) || node.querySelector(bars)),
          ) ||
          controls.some((bar) => !scope?.contains(bar))
        ) {
          discover = true
          break
        }
      } else if (record.target instanceof Element) {
        const target = record.target
        if (target.matches(bars) !== controls.includes(target)) {
          discover = true
          break
        }
      }
    }
    if (discover || !scope?.contains(video)) invalidate()
  })

  function motion(event: Event) {
    if (!video.controls) return
    if (event instanceof PointerEvent && videoBox) {
      overNativeBar = event.pointerType === 'mouse' && event.clientY >= videoBox.bottom - 48
    }
    if (!moving) {
      moving = true
      invalidate()
    }
    clearTimeout(idleTimer)
    idleTimer = setTimeout(() => {
      moving = false
      invalidate()
    }, 2500)
  }
  function bind(next: Element) {
    events.abort()
    events = new AbortController()
    const listen = { passive: true, signal: events.signal }
    scope = next
    mutations.disconnect()
    mutations.observe(next, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['class', 'id', 'role', 'data-player-controls', 'data-video-controls'],
    })
    for (const type of ['pointerover', 'pointerout', 'focusin', 'focusout'])
      next.addEventListener(type, invalidate, listen)
    for (const type of ['transitionstart', 'transitionend', 'transitioncancel', 'animationend']) {
      next.addEventListener(
        type,
        (event) => {
          if (affectsBar(event.target)) invalidate()
        },
        listen,
      )
    }
    for (const type of ['pointermove', 'pointerdown', 'keydown']) video.addEventListener(type, motion, listen)
    video.addEventListener(
      'pointerleave',
      () => {
        if (overNativeBar) {
          overNativeBar = false
          invalidate()
        }
      },
      listen,
    )
    for (const type of ['play', 'pause', 'ended']) video.addEventListener(type, invalidate, listen)
    discover = true
  }

  function inset(box: DOMRectReadOnly): number {
    videoBox = box
    const next = playerScope(video)
    if (next !== scope) bind(next)
    if (discover) {
      discover = false
      sizes.disconnect()
      visibility.disconnect()
      controls = Array.from(next.querySelectorAll(bars))
      sizes.observe(video)
      if (next !== video) sizes.observe(next)
      visibility.observe(video, { attributes: true, attributeFilter: ['controls'] })
      // Players use class, style, ARIA and custom state attributes to hide a bar or one of its parents.
      const watched = new Set<Element>()
      for (const bar of controls) {
        sizes.observe(bar)
        for (let node: Element | null = bar; node && !watched.has(node); node = node.parentElement) {
          watched.add(node)
          visibility.observe(node, { attributes: true })
          if (node === next) break
        }
      }
    }
    // Browser-owned controls expose no DOM geometry. Reserve space while paused or interacting.
    let depth = video.controls && (video.paused || moving || overNativeBar || video.matches(':focus-visible')) ? 48 : 0
    for (const bar of controls) {
      if (!visibleBar(bar)) continue
      const rect = bar.getBoundingClientRect()
      const overlap = Math.min(rect.right, box.right) - Math.max(rect.left, box.left)
      if (
        rect.height <= 0 ||
        overlap < Math.min(32, box.width / 4) ||
        rect.top < box.top + box.height * 0.45 ||
        rect.top >= box.bottom ||
        rect.bottom < box.bottom - Math.max(24, box.height * 0.15)
      )
        continue
      depth = Math.max(depth, box.bottom - rect.top)
    }
    return Math.min(box.height * 0.55, depth)
  }
  return {
    inset,
    dispose() {
      events.abort()
      clearTimeout(idleTimer)
      mutations.disconnect()
      visibility.disconnect()
      shifts?.disconnect()
      sizes.disconnect()
    },
  }
}
