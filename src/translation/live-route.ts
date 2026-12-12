import { liveSite } from './live-source'
import { invalidateLiveExclusions } from './sites'

/** Player classes, a voice connection or a native audio element can appear after SPA navigation. */
export function watchLiveRoute(onChange: (roomChanged?: boolean) => void): () => void {
  const url = new URL(location.href),
    lifetime = new AbortController()
  const options = { signal: lifetime.signal, capture: true }
  const youtube =
    ['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(url.hostname) &&
    url.pathname === '/watch' &&
    url.searchParams.has('v')
  const spaces =
    /^(?:(?:www|mobile)\.)?(?:x|twitter)\.com$/.test(url.hostname) && !/^\/i\/spaces\/[\w-]+(?:\/|$)/.test(url.pathname)
  const discord = /^(?:(?:canary|ptb)\.)?discord\.com$/.test(url.hostname)
  let current = liveSite(location.href),
    queued = false
  const audio = document.getElementsByTagName('audio'),
    videos = document.getElementsByTagName('video')
  let audioCount = audio.length,
    videoCount = videos.length
  const marker = youtube
    ? '#movie_player,.html5-video-player'
    : spaces
      ? '[data-testid="audioSpacePlayer"],[data-testid="SpaceDock"],[data-testid="SpaceCaptions"],[data-space-captions]'
      : discord
        ? '[data-testid="voice-call"],[data-testid="voice-panel"],[class*="voiceConnection_"],[data-voice-captions],[aria-label="Voice Connected" i]'
        : ''
  let observed: Element[] = []
  const dock = '[data-testid="audioSpacePlayer"],[data-testid="SpaceDock"]'
  const linkSelector = 'a[href*="/i/spaces/"]'
  let roomLink: HTMLAnchorElement | null = null
  let roomId: string | undefined
  const classes = new MutationObserver(schedule)
  const discovery = new MutationObserver(() => {
    if (
      audio.length !== audioCount ||
      videos.length !== videoCount ||
      observed.some((el) => !el.isConnected) ||
      (spaces &&
        (roomLink
          ? !roomLink.isConnected
          : observed.some((el) => el.matches(dock) && el.querySelector(linkSelector)))) ||
      (marker && !observed.length && document.querySelector(marker))
    )
      schedule()
  })
  function inspect() {
    queued = false
    if (lifetime.signal.aborted || document.hidden) return
    const hadVideo = videoCount > 0
    audioCount = audio.length
    videoCount = videos.length
    const nodes = marker ? Array.from(document.querySelectorAll(marker)) : []
    const nextLink = spaces
      ? (nodes.find((el) => el.matches(dock))?.querySelector<HTMLAnchorElement>(linkSelector) ?? null)
      : null
    if (nodes.length !== observed.length || nodes.some((el, i) => el !== observed[i]) || nextLink !== roomLink) {
      classes.disconnect()
      for (const el of nodes)
        classes.observe(el, { attributes: true, attributeFilter: ['class', 'aria-label', 'data-connected'] })
      if (nextLink) classes.observe(nextLink, { attributes: true, attributeFilter: ['href'] })
      roomLink = nextLink
      observed = nodes
    }
    const next = liveSite(location.href)
    const nextId =
      next === 'spaces' &&
      roomLink?.protocol === 'https:' &&
      /^(?:(?:www|mobile)\.)?(?:x|twitter)\.com$/.test(roomLink.hostname)
        ? /^\/i\/spaces\/([\w-]+)(?:\/|$)/.exec(roomLink.pathname)?.[1]
        : undefined
    const roomChanged = Boolean(roomId && nextId && roomId !== nextId)
    if (nextId || next !== 'spaces') roomId = nextId
    if (next !== current || roomChanged || (!next && hadVideo !== videoCount > 0)) {
      current = next
      invalidateLiveExclusions(document)
      onChange(roomChanged)
    }
  }
  function schedule() {
    if (!queued && !document.hidden) {
      queued = true
      queueMicrotask(inspect)
    }
  }
  function visibility() {
    discovery.disconnect()
    classes.disconnect()
    observed = []
    if (document.hidden || lifetime.signal.aborted) return
    discovery.observe(document.documentElement, { childList: true, subtree: true })
    inspect()
  }
  for (const name of ['yt-navigate-finish', 'loadedmetadata', 'playing', 'emptied'])
    document.addEventListener(name, schedule, options)
  document.addEventListener('visibilitychange', visibility, options)
  visibility()
  return () => {
    lifetime.abort()
    discovery.disconnect()
    classes.disconnect()
    observed = []
  }
}
