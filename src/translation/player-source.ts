import { isPlayerOwnedTrack } from './player-surface'

export interface PlayerCue {
  startMs: number
  endMs: number
  text: string
  wordOffsetsMs?: number[]
  rolling?: boolean
}

const MAX_BYTES = 2 * 1024 * 1024
const MAX_CUES = 16000
const MAX_TEXT = 6000
const MAX_URL = 8192
const asRecord = (x: unknown): Record<string, unknown> | undefined =>
  x !== null && typeof x === 'object' ? (x as Record<string, unknown>) : undefined

// Serialized by scripting.executeScript({world: 'MAIN'}). Keep all executable dependencies local.
// Returns only a public track URL or the anonymous BCC metadata endpoint for the current part.
export function readPlayerTrackFromPage(expectedUrl: string): string | null {
  if (expectedUrl !== location.href || location.protocol !== 'https:' || location.port) return null
  const raw = (x: unknown): Record<string, unknown> =>
    x !== null && typeof x === 'object' ? (x as Record<string, unknown>) : {}
  const pick = (tracks: unknown, key: string): string | null => {
    if (!Array.isArray(tracks)) return null
    const rows = Array.from(tracks.slice(0, 64), raw)
    const row =
      rows.find(
        (r) =>
          /^(?:en|ai-en)(?:-|$)/i.test(String(r.languageCode ?? r.lan)) && typeof r[key] === 'string' && r[key] !== '',
      ) ?? rows.find((r) => typeof r[key] === 'string' && r[key] !== '')
    const url = row?.[key]
    return typeof url === 'string' && url.length <= 8192 ? url : null
  }
  try {
    if (['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(location.hostname)) {
      const ids = new URL(location.href).searchParams.getAll('v')
      const id =
        location.pathname === '/watch'
          ? ids.length === 1
            ? ids[0]
            : null
          : /^\/(?:shorts|live)\/([\w-]+)\/?$/.exec(location.pathname)?.[1]
      if (!id) return null
      const player = document.querySelector('#movie_player') as (Element & { getPlayerResponse?(): unknown }) | null
      const response = raw(player?.getPlayerResponse?.() ?? raw(window).ytInitialPlayerResponse)
      if (raw(response.videoDetails).videoId !== id) return null
      const list = raw(raw(response.captions).playerCaptionsTracklistRenderer).captionTracks
      return pick(list, 'baseUrl')
    }
    if (!['bilibili.com', 'www.bilibili.com', 'm.bilibili.com'].includes(location.hostname)) return null
    const id = /^\/video\/(BV[\da-zA-Z]+|av\d+)\/?$/.exec(location.pathname)?.[1]
    if (!id) return null
    const state = raw(raw(window).__INITIAL_STATE__)
    const data = raw(state.videoData)
    if (id !== data.bvid && id !== 'av' + String(data.aid)) return null
    const part = Number(new URL(location.href).searchParams.get('p') ?? '1')
    if (!Number.isSafeInteger(part) || part < 1) return null
    const page = Array.isArray(data.pages) ? raw(data.pages[part - 1]) : undefined
    const cid = page?.cid ?? (part === 1 ? data.cid : undefined)
    if (part === 1) {
      const url = pick(raw(data.subtitle).list, 'subtitle_url')
      if (url) return url
    }
    if (!/^\d{1,18}$/.test(String(cid))) return null
    const meta = new URL('https://api.bilibili.com/x/player/v2')
    meta.searchParams.set(id.startsWith('av') ? 'aid' : 'bvid', id.startsWith('av') ? id.slice(2) : id)
    meta.searchParams.set('cid', String(cid))
    return meta.href
  } catch {
    return null
  }
}

function platform(page: URL) {
  if (page.protocol !== 'https:' || page.port || page.username || page.password) return
  if (
    ['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(page.hostname) &&
    ((page.pathname === '/watch' && page.searchParams.getAll('v').length === 1 && page.searchParams.get('v')) ||
      /^\/(?:shorts|live)\/[\w-]+\/?$/.test(page.pathname))
  )
    return 'json3'
  if (
    ['bilibili.com', 'www.bilibili.com', 'm.bilibili.com'].includes(page.hostname) &&
    /^\/video\/(?:av\d+|BV[\da-zA-Z]+)\/?$/.test(page.pathname)
  )
    return 'bcc'
  if (['netflix.com', 'www.netflix.com'].includes(page.hostname) && /^\/(?:[\w-]+\/)?watch\/\d+/.test(page.pathname))
    return 'netflix'
}

export function playerTrackURL(pageUrl: string, trackUrl: string): URL | undefined {
  if (!trackUrl || trackUrl.length > MAX_URL) return
  try {
    const page = new URL(pageUrl),
      url = new URL(trackUrl, page),
      site = platform(page)
    if (url.protocol !== 'https:' || url.port || url.username || url.password || url.hash) return
    if (
      site === 'json3' &&
      ['www.youtube.com', 'youtube.com', 'm.youtube.com'].includes(url.hostname) &&
      url.pathname === '/api/timedtext'
    ) {
      const id = page.pathname === '/watch' ? page.searchParams.get('v') : page.pathname.split('/')[2]
      const ids = url.searchParams.getAll('v')
      if (!id || ids.length !== 1 || ids[0] !== id) return
      url.searchParams.set('fmt', 'json3')
      return url
    }
    if (
      site === 'bcc' &&
      ['aisubtitle.hdslb.com', 'subtitle.bilibili.com', 'i0.hdslb.com'].includes(url.hostname) &&
      /^\/bfs\/(?:ai_subtitle|subtitle)\/[a-zA-Z0-9_./-]+$/.test(url.pathname)
    )
      return url
  } catch {
    /* invalid descriptor */
  }
}

function biliMetadataURL(page: URL, descriptor: string): URL | undefined {
  if (descriptor.length > MAX_URL || platform(page) !== 'bcc') return
  try {
    const url = new URL(descriptor),
      id = page.pathname.split('/')[2] ?? ''
    if (
      url.origin !== 'https://api.bilibili.com' ||
      url.username ||
      url.password ||
      url.hash ||
      url.pathname !== '/x/player/v2' ||
      !/^\d{1,18}$/.test(url.searchParams.get('cid') ?? '')
    )
      return
    const key = id.startsWith('av') ? 'aid' : 'bvid'
    if (url.searchParams.get(key) !== (key === 'aid' ? id.slice(2) : id) || Array.from(url.searchParams).length !== 2)
      return
    return url
  } catch {
    /* invalid descriptor */
  }
}

function cue(start: unknown, end: unknown, text: unknown): PlayerCue | undefined {
  if (typeof start !== 'number' || typeof end !== 'number' || typeof text !== 'string' || text.length > MAX_TEXT) return
  const startMs = Math.round(start),
    endMs = Math.round(end)
  const clean = text.trim()
  if (Number.isSafeInteger(startMs) && startMs >= 0 && Number.isSafeInteger(endMs) && endMs > startMs && clean)
    return { startMs, endMs, text: clean }
}

export function parsePlayerTrack(data: unknown, format: 'json3' | 'bcc'): PlayerCue[] {
  const rows = asRecord(data)?.[format === 'json3' ? 'events' : 'body']
  if (!Array.isArray(rows) || rows.length > MAX_CUES) return []
  const cues: PlayerCue[] = []
  for (const value of rows) {
    const row = asRecord(value)
    if (!row) continue
    let item: PlayerCue | undefined
    if (format === 'bcc') {
      if (typeof row.from === 'number' && typeof row.to === 'number')
        item = cue(row.from * 1000, row.to * 1000, row.content)
    } else if (
      typeof row.tStartMs === 'number' &&
      typeof row.dDurationMs === 'number' &&
      Array.isArray(row.segs) &&
      row.segs.length <= 1000
    ) {
      let text = '',
        timed = false
      const offsets: number[] = []
      for (const segment of row.segs) {
        const s = asRecord(segment)
        if (typeof s?.utf8 !== 'string') continue
        text += s.utf8
        if (text.length > MAX_TEXT) break
        if (!s.utf8.trim()) continue
        const offset = s.tOffsetMs
        if (typeof offset === 'number') timed = true
        if (offset === undefined && offsets.length === 0) offsets.push(0)
        else if (
          typeof offset === 'number' &&
          Number.isSafeInteger(offset) &&
          offset >= (offsets.at(-1) ?? 0) &&
          offset < row.dDurationMs
        )
          offsets.push(offset)
      }
      item = cue(row.tStartMs, row.tStartMs + row.dDurationMs, text)
      if (item && (timed || row.aAppend === 1)) {
        item.rolling = true
        if (timed && offsets.length === item.text.split(/\s+/u).length) item.wordOffsetsMs = offsets
      }
    }
    if (item) cues.push(item)
  }
  return cues.sort((a, b) => a.startMs - b.startMs)
}

async function boundedText(url: URL, signal: AbortSignal): Promise<string | undefined> {
  const response = await fetch(url.href, {
    mode: 'cors',
    credentials: 'omit',
    redirect: 'error',
    signal,
    referrerPolicy: 'no-referrer',
  })
  if (!response.ok || !response.body || Number(response.headers.get('Content-Length')) > MAX_BYTES) {
    await response.body?.cancel()
    return
  }
  const reader = response.body.getReader(),
    decoder = new TextDecoder()
  let bytes = 0,
    text = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > MAX_BYTES) {
        await reader.cancel()
        return
      }
      text += decoder.decode(value, { stream: true })
    }
    return text + decoder.decode()
  } finally {
    reader.releaseLock()
  }
}

async function boundedJSON(url: URL, signal: AbortSignal): Promise<unknown> {
  const text = await boundedText(url, signal)
  return text && JSON.parse(text)
}

// A disabled <track> has no cues. Parse same-origin WebVTT without toggling its mode.
function parseWebVTT(raw: string): PlayerCue[] {
  if (!/^\uFEFF?WEBVTT(?:[\t ].*)?(?:\r?\n|$)/.test(raw)) return []
  const timestamp = (value: string | undefined) => {
    const parts = /^(?:(\d{2,}):)?([0-5]\d):([0-5]\d)\.(\d{3})$/.exec(value ?? '')
    return parts
      ? (Number(parts[1] ?? 0) * 3600 + Number(parts[2]) * 60 + Number(parts[3])) * 1000 + Number(parts[4])
      : NaN
  }
  const cues: PlayerCue[] = []
  for (const block of raw
    .replace(/\r\n?/g, '\n')
    .split(/\n[\t ]*\n+/)
    .slice(1)) {
    const lines = block.split('\n')
    if (/^(NOTE|STYLE|REGION)(?:\s|$)/.test(lines[0] ?? '')) continue
    const line = lines[0]?.includes('-->') ? 0 : 1
    const times = /^(\S+)[\t ]+-->[\t ]+(\S+)/.exec(lines[line] ?? '')
    if (!times) continue
    const text = lines
      .slice(line + 1)
      .join('\n')
      .replace(/<\/?(?:[bicu]|ruby|rt|v|lang)(?:[.\s][^>]*)?>|<[\d:.]+>/g, '')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
    const item = cue(timestamp(times[1]), timestamp(times[2]), text)
    if (item) cues.push(item)
    if (cues.length > MAX_CUES) return []
  }
  return cues.sort((a, b) => a.startMs - b.startMs)
}

function disabledTrackURL(video: HTMLVideoElement, page: URL): URL | undefined {
  const tracks = Array.from(video.querySelectorAll('track')).filter((t) => ['subtitles', 'captions'].includes(t.kind))
  const track = tracks.find((t) => /^en(?:-|$)/i.test(t.srclang)) ?? tracks[0]
  if (!track?.getAttribute('src') || track.src.length > MAX_URL) return
  try {
    const url = new URL(track.src)
    if (
      ['https:', 'http:'].includes(url.protocol) &&
      url.origin === page.origin &&
      !url.username &&
      !url.password &&
      !url.hash
    )
      return url
  } catch {
    /* malformed HTML track */
  }
}

const cueSnapshots = new WeakMap<TextTrack, WeakMap<TextTrackCue, PlayerCue>>()
function nativeTrackCues(video: HTMLVideoElement): PlayerCue[] {
  const tracks = Array.from(video.textTracks).filter(
    (t) =>
      !isPlayerOwnedTrack(video, t) &&
      ['subtitles', 'captions'].includes(t.kind) &&
      t.mode !== 'disabled' &&
      t.cues?.length,
  )
  const track = tracks.find((t) => /^en(?:-|$)/i.test(t.language)) ?? tracks[0]
  if (!track?.cues || track.cues.length > MAX_CUES) return []
  const result: PlayerCue[] = []
  const snapshot = new WeakMap<TextTrackCue, PlayerCue>()
  for (const c of Array.from(track.cues)) {
    const item = cue(c.startTime * 1000, c.endTime * 1000, (c as Partial<VTTCue>).text)
    if (item) {
      result.push(item)
      snapshot.set(c, item)
    }
  }
  cueSnapshots.set(track, snapshot)
  return result.sort((a, b) => a.startMs - b.startMs)
}

type Site = ReturnType<typeof platform>
function siteSelectors(site: Site) {
  if (site === 'json3') return ['.html5-video-player,#movie_player', '.ytp-caption-window-container'] as const
  if (site === 'bcc') return ['.bpx-player-container,#bilibili-player', '.bpx-player-subtitle-wrap'] as const
  if (site === 'netflix')
    return ['.watch-video,.watch-video--player-view,.nf-player-container', '.player-timedtext'] as const
}
function playerShell(video: HTMLVideoElement, selectors: readonly [string, string]) {
  return video.closest(selectors[0]) ?? video.parentElement?.parentElement ?? video.parentElement
}
// Structured files and native cue lists can be cached by the playback owner. DOM cues must be re-read on change.
const sourceMode = new WeakMap<HTMLVideoElement, 'structured' | 'native' | 'dom'>()
const lastDOM = new WeakMap<HTMLVideoElement, PlayerCue>()
const remote = new WeakMap<HTMLVideoElement, { page: string; src: string; expires: number; cues: PlayerCue[] }>()
function boundedCaption(root: Element | null): string | undefined {
  if (!root) return
  const nodes = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_ALL)
  let count = 0,
    text = ''
  for (let n = nodes.nextNode(); n; n = nodes.nextNode()) {
    if (++count > 512) return
    if (n.nodeType === Node.TEXT_NODE) {
      const fragment = n as Text
      if (text.length + fragment.length > MAX_TEXT) return
      text += fragment.data
    } else if (n.nodeName === 'BR') {
      if (text.length === MAX_TEXT) return
      text += '\n'
    }
  }
  return text.trim()
}
function domSnapshot(video: HTMLVideoElement, site: Site): PlayerCue[] {
  const selectors = siteSelectors(site)
  if (!selectors) return []
  const shell = playerShell(video, selectors)
  if (!shell || shell.querySelectorAll('video').length !== 1) return []
  const text = boundedCaption(shell.querySelector(selectors[1]))
  const now = Math.round(video.currentTime * 1000)
  const last = lastDOM.get(video)
  if (text && last?.text === text && last.startMs <= now && now < last.endMs) return [last]
  const item = cue(now, now + 2400, text)
  if (!item) {
    lastDOM.delete(video)
    return []
  }
  item.rolling = true
  lastDOM.set(video, item)
  return [item]
}

export async function readPlayerCues(
  video: HTMLVideoElement,
  lookup: () => Promise<string | undefined>,
  signal: AbortSignal,
): Promise<PlayerCue[]> {
  signal.throwIfAborted()
  const page = new URL(video.ownerDocument.location.href),
    site = platform(page)
  const native = nativeTrackCues(video)
  if (native.length) {
    sourceMode.set(video, 'native')
    return native
  }
  const cached = remote.get(video)
  const reusable =
    cached && cached.page === page.href && cached.src === video.currentSrc && cached.expires > performance.now()
  if (reusable && cached.cues.length) return cached.cues
  const htmlURL = disabledTrackURL(video, page)
  if (!reusable && (site === 'json3' || site === 'bcc' || htmlURL)) {
    const remember = (cues: PlayerCue[], ttl: number) =>
      remote.set(video, { page: page.href, src: video.currentSrc, expires: performance.now() + ttl, cues })
    try {
      const bounded = AbortSignal.any([signal, AbortSignal.timeout(7500)])
      if (htmlURL) {
        const text = await boundedText(htmlURL, bounded)
        signal.throwIfAborted()
        if (video.ownerDocument.location.href !== page.href) return []
        const cues = text ? parseWebVTT(text) : []
        if (cues.length) {
          sourceMode.set(video, 'structured')
          remember(cues, 60000)
          return cues
        }
      }
      const descriptor = site === 'json3' || site === 'bcc' ? await lookup() : undefined
      signal.throwIfAborted()
      if (descriptor && (site === 'json3' || site === 'bcc') && video.ownerDocument.location.href === page.href) {
        let url = playerTrackURL(page.href, descriptor)
        const meta = !url && biliMetadataURL(page, descriptor)
        if (meta) {
          const info = asRecord(await boundedJSON(meta, bounded))
          const tracks = asRecord(asRecord(info?.data)?.subtitle)?.subtitles
          if (Array.isArray(tracks)) {
            const rows = tracks.slice(0, 64).map(asRecord)
            const first =
              rows.find((r) => /^(?:en|ai-en)(?:-|$)/i.test(String(r?.lan)) && typeof r?.subtitle_url === 'string') ??
              rows.find((r) => typeof r?.subtitle_url === 'string')
            if (typeof first?.subtitle_url === 'string') url = playerTrackURL(page.href, first.subtitle_url)
          }
        }
        if (url) {
          const cues = parsePlayerTrack(await boundedJSON(url, bounded), site)
          signal.throwIfAborted()
          if (video.ownerDocument.location.href !== page.href) return []
          if (cues.length) {
            sourceMode.set(video, 'structured')
            remember(cues, page.pathname.startsWith('/live/') ? 5000 : 60000)
            return cues
          }
        }
      }
    } catch {
      signal.throwIfAborted()
    }
    remember([], 5000)
  }
  signal.throwIfAborted()
  if (video.ownerDocument.location.href !== page.href) return []
  sourceMode.set(video, 'dom')
  return domSnapshot(video, site)
}

export function watchPlayerSource(video: HTMLVideoElement, changed: (reset?: boolean) => void): () => void {
  const life = new AbortController(),
    opt = { signal: life.signal }
  const clear = () => {
    sourceMode.delete(video)
    lastDOM.delete(video)
    remote.delete(video)
  }
  const reset = () => {
    clear()
    changed(true)
  }
  const selectors = siteSelectors(platform(new URL(video.ownerDocument.location.href)))
  const shell = selectors && playerShell(video, selectors)
  const observe =
    shell && selectors
      ? new MutationObserver((records) => {
          if (sourceMode.get(video) !== 'dom') return
          const relevant = (node: Node) => {
            const el = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement
            return el?.closest(selectors[1])
          }
          if (
            records.some(
              (r) =>
                relevant(r.target) ||
                [...r.addedNodes, ...r.removedNodes].some(
                  (n) => relevant(n) || (n instanceof Element && n.querySelector(selectors[1])),
                ),
            )
          )
            changed(false)
        })
      : undefined
  if (shell) observe?.observe(shell, { childList: true, characterData: true, subtree: true })
  const active = () =>
    Array.from(video.textTracks).filter(
      (t) => !isPlayerOwnedTrack(video, t) && ['captions', 'subtitles'].includes(t.kind) && t.mode !== 'disabled',
    )
  let previous = active()
  let trackListeners = new AbortController()
  function observeCueLists() {
    trackListeners.abort()
    trackListeners = new AbortController()
    for (const track of previous) {
      let count = track.cues?.length,
        first = track.cues?.[0],
        last = track.cues?.[(count ?? 0) - 1]
      let previousActive: TextTrackCue[] = []
      track.addEventListener(
        'cuechange',
        () => {
          const cues = track.cues,
            length = cues?.length,
            end = cues?.[(length ?? 0) - 1]
          const activeCues = Array.from(track.activeCues ?? [])
          if (!activeCues.length && cues && length && length <= MAX_CUES) {
            // A cuechange may arrive before activeCues is populated on a newly enabled hidden track.
            let lo = 0,
              hi = length
            const time = video.currentTime
            while (lo < hi) {
              const mid = (lo + hi) >>> 1
              if (cues[mid]!.startTime <= time) lo = mid + 1
              else hi = mid
            }
            const current = cues[lo - 1]
            if (current && current.endTime > time) activeCues.push(current)
          }
          const snapshot = cueSnapshots.get(track)
          // Compare the active interval to our last source copy. A site can edit an existing VTTCue in place.
          const revised =
            snapshot &&
            [...previousActive, ...activeCues].some((c) => {
              const stored = snapshot.get(c),
                text = (c as Partial<VTTCue>).text
              return (
                !stored ||
                stored.startMs !== Math.round(c.startTime * 1000) ||
                stored.endMs !== Math.round(c.endTime * 1000) ||
                typeof text !== 'string' ||
                text.length > MAX_TEXT ||
                stored.text !== text.trim()
              )
            })
          previousActive = activeCues
          if (length === count && first === cues?.[0] && last === end && !revised) return
          count = length
          first = cues?.[0]
          last = end
          changed(true)
        },
        { signal: trackListeners.signal },
      )
    }
  }
  observeCueLists()
  const tracksChanged = () => {
    const next = active()
    if (next.length === previous.length && next.every((t, i) => previous[i] === t)) return
    previous = next
    observeCueLists()
    reset()
  }
  for (const event of ['addtrack', 'removetrack', 'change'])
    video.textTracks.addEventListener(event, tracksChanged, opt)
  for (const event of ['emptied', 'loadedmetadata']) video.addEventListener(event, reset, opt)
  video.addEventListener(
    'load',
    (e) => {
      if (e.target instanceof HTMLTrackElement) reset()
    },
    { ...opt, capture: true },
  )
  const htmlTracks = new MutationObserver((records) => {
    if (
      records.some(
        (r) =>
          r.target instanceof HTMLTrackElement ||
          [...r.addedNodes, ...r.removedNodes].some((n) => n instanceof HTMLTrackElement),
      )
    )
      reset()
  })
  htmlTracks.observe(video, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['src', 'kind', 'srclang', 'default'],
  })
  return () => {
    life.abort()
    trackListeners.abort()
    observe?.disconnect()
    htmlTracks.disconnect()
    clear()
  }
}
