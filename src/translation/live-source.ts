import { probeMediaScene } from './live-scene'

export const liveSelectors = {
  meet: {
    root: '[jsname="dsyhDe"],[jsname="tgaKEf"],[role="region"][aria-label*="caption" i]',
    text: '.ygicle,.iTTPOb,.bh44bd',
    row: '.nMcdL,.TBMuR',
    speaker: '.NWpY1d,.zs7s8d,.KcIKyf',
  },
  teams: {
    root: '[data-tid="closed-caption-v2-window-wrapper"],[data-tid="closed-captions-renderer"],[data-tid="closed-caption-renderer-wrapper"]',
    text: '[data-tid="closed-caption-text"],[data-tid="closed-caption-message"]',
    row: '[data-tid="closed-caption-item"],[role="listitem"]',
    speaker: '[data-tid="author"],[data-tid="closed-caption-author"]',
  },
  zoom: {
    root: '.lt-full-transcript__list,#live-transcription-subtitle,.live-transcription-subtitle__box',
    text: '.lt-full-transcript__message,.lt-full-transcript__text,.live-transcription-subtitle__text,.caption-text',
    row: '.lt-full-transcript__item,.live-transcription-subtitle__item',
    speaker: '.lt-full-transcript__display-name,.speaker-name,.live-transcription-subtitle__name',
  },
  twitch: {
    root: '[data-a-target="player-captions"],.player-captions-container',
    text: '.caption-line,[data-a-target="caption-line"]',
    row: '.caption-line',
    speaker: '.caption-speaker',
  },
  bilibili: {
    root: '.bpx-player-subtitle-wrap,.bilibili-player-video-subtitle,.live-player-subtitle',
    text: '.bpx-player-subtitle-panel-text,.subtitle-item-text,.subtitle-line',
    row: '.subtitle-item',
    speaker: '.subtitle-speaker',
  },
  youtube: {
    root: '.ytp-caption-window-container',
    text: '.ytp-caption-segment',
    row: '.caption-window',
    speaker: '.caption-speaker',
  },
  spaces: {
    root: '[data-testid="SpaceCaptions"],[data-testid="audioSpaceCaptions"],[data-space-captions]',
    text: '[data-testid="captionText"],[data-caption-text]',
    row: '[data-utterance-id],[data-testid="captionRow"],[data-caption-row]',
    speaker: '[data-testid="captionSpeaker"],[data-caption-speaker]',
  },
  discord: {
    root: '[data-testid="voice-captions"],[data-voice-captions]',
    text: '[data-testid="caption-text"],[data-caption-text]',
    row: '[data-utterance-id],[data-caption-row]',
    speaker: '[data-testid="caption-speaker"],[data-caption-speaker]',
  },
  podcast: {
    root: '[data-podcast-transcript],[data-testid="episode-transcript"],[itemprop="transcript"]',
    text: '[aria-current="true"] [data-caption-text],[data-caption-text][aria-current="true"],[data-transcript-segment][aria-current="true"]',
    row: '[data-transcript-segment],[data-caption-row],[data-utterance-id]',
    speaker: '[data-caption-speaker],[data-speaker-name]',
  },
} as const
export type LiveSite = keyof typeof liveSelectors
export const liveControls =
  '[contenteditable]:not([contenteditable="false"]),input,textarea,[role="textbox"],[role="menu"],[role="toolbar"],[data-tid="calling-bar"],[data-tid="meeting-toolbar"],[data-tid="chat-pane"],[data-a-target="chat-room-component-layout"],[data-a-target="player-controls"],[data-testid="DMDrawer"],[data-list-id="chat-messages"],.chat-container,.chat-room,.ytp-chrome-bottom,.bpx-player-control-wrap,.footer-button-base__button,.footer__inner,[data-wt-root]'
export function liveSite(href: string, documentHint?: Document): LiveSite | undefined {
  const doc = documentHint ?? (typeof document !== 'undefined' && document.location?.href === href ? document : null)
  return probeMediaScene(doc, href, true)
}

// Read only text nodes in a confirmed caption field. Never read arbitrary aria-live or meeting chat.
function boundedText(el: Element | null, limit: number, exclude?: string): string {
  if (!el || el.closest(liveControls)) return ''
  const blocked = exclude ? liveControls + ',' + exclude : liveControls
  if (exclude && el.matches(exclude)) return ''
  const walk = el.ownerDocument.createTreeWalker(el, NodeFilter.SHOW_ALL, {
    acceptNode(n) {
      return n instanceof Element && n.matches(blocked) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT
    },
  })
  let value = '',
    count = 0
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    if (++count > 350) return ''
    if (node.nodeType !== Node.TEXT_NODE) continue
    const text = node as Text
    if (text.length + value.length > limit) return ''
    value += text.data
  }
  return value.trim()
}

function captionParts(speaker: string, text: string) {
  speaker = speaker
    .trim()
    .replace(/[:：]\s*$/u, '')
    .trim()
  const leading = /^\[([^\]\n]{1,128})\]/u.exec(text)
  if (!speaker && leading) speaker = leading[1]!.trim()
  if (speaker) {
    for (;;) {
      const bracket = /^\[([^\]\n]{1,128})\]\s*[:：]?\s*/u.exec(text)
      if (bracket && bracket[1]!.trim() === speaker) {
        text = text.slice(bracket[0].length)
        continue
      }
      if (!text.startsWith(speaker)) break
      const separator = /^(?:[ \t]*[:：]\s*|[ \t]*\r?\n\s*)/u.exec(text.slice(speaker.length))
      if (!separator) break
      text = text.slice(speaker.length + separator[0].length)
    }
  }
  return { speaker, text: text.trim() }
}

interface CaptionRow {
  row: Element
  speaker: string
  text: string
  identity: string
}

export function observeLiveSource(
  site: LiveSite,
  ingest: (speaker: string, text: string, final?: boolean, utterance?: string) => void,
) {
  const selectors = liveSelectors[site],
    controller = new AbortController()
  const seen = new Map<string, string>()
  let previous: CaptionRow[] = [],
    sequence = 0,
    initial = true
  let scheduled = false,
    video: HTMLMediaElement | null = null,
    tracks = new AbortController()
  function forward(speaker: string, text: string, key: string, publish = true) {
    if (!text || !key) return
    const fingerprint = speaker + '\0' + text
    if (seen.get(key) === fingerprint) return
    seen.delete(key)
    seen.set(key, fingerprint)
    if (seen.size > 96) seen.delete(seen.keys().next().value!)
    if (publish) ingest(speaker, text, false, key)
  }
  function trackCue() {
    if (!video || document.querySelector(selectors.root)?.querySelector(selectors.text)) return
    for (const track of Array.from(video.textTracks)) {
      if (
        !['captions', 'subtitles'].includes(track.kind) ||
        track.mode === 'disabled' ||
        track.label.startsWith('WCT ')
      )
        continue
      const cue = track.activeCues?.[track.activeCues.length - 1]
      const text = (cue as Partial<VTTCue> | undefined)?.text
      if (!text || text.length > 1500) continue
      const voice = /^<v\s+([^>]{1,128})>/i.exec(text)
      const body = captionParts(voice?.[1] ?? '', text.replace(/<[^>]{1,140}>/g, '').trim())
      forward(body.speaker, body.text, 'track:' + track.language + '/' + cue!.startTime)
      break
    }
  }
  function bindTracks() {
    tracks.abort()
    tracks = new AbortController()
    const opt = { signal: tracks.signal }
    video?.textTracks.addEventListener('addtrack', bindTracks, opt)
    video?.textTracks.addEventListener('removetrack', bindTracks, opt)
    video?.textTracks.addEventListener('change', trackCue, opt)
    for (const track of Array.from(video?.textTracks ?? [])) track.addEventListener('cuechange', trackCue, opt)
    trackCue()
  }
  function readField(field: Element, region: Element): CaptionRow | undefined {
    if (field.closest(liveControls) || field.querySelector(selectors.text)) return
    let row = field.closest(selectors.row) ?? field.parentElement ?? field
    if (row === region || !region.contains(row)) row = field
    // Some Teams renderers omit the row role. Never cross into a sibling utterance.
    if (site === 'teams')
      for (let i = 0; !row.querySelector(selectors.speaker) && i < 3; i++) {
        const parent: Element | null = row.parentElement
        if (!parent || parent === region || parent.querySelectorAll(selectors.text).length > 1) break
        row = parent
      }
    const body = site === 'youtube' && row.matches(selectors.row) ? row : field
    const label = row.querySelector(selectors.speaker)
    const speaker = boundedText(label, 128)
    if (label && !speaker) return
    let text = boundedText(body, 1500, selectors.speaker)
    if (label && body.contains(label)) text = text.replace(/^\s*[:：]\s*/u, '')
    const parts = captionParts(speaker, text)
    if (!parts.text) return
    const keyed = field.closest('[data-utterance-id],[data-message-id]')
    const key =
      keyed &&
      keyed !== region &&
      region.contains(keyed) &&
      (keyed.getAttribute('data-utterance-id') || keyed.getAttribute('data-message-id'))
    const identity = key && key.length <= 128 ? 'id:' + key : ''
    return { row, ...parts, identity }
  }
  function read() {
    scheduled = false
    if (controller.signal.aborted) return
    if (!['meet', 'teams', 'zoom'].includes(site)) {
      const audioScene = ['podcast', 'spaces', 'discord'].includes(site)
      const media = document.querySelectorAll<HTMLMediaElement>(audioScene ? 'audio,video' : 'video')
      const candidates = Array.from(media).filter((el) => !el.closest(liveControls))
      const next = candidates.find((el) => !el.paused && !el.ended) ?? candidates[0] ?? null
      if (next !== video) {
        video = next
        bindTracks()
      }
    }
    const region = document.querySelector(selectors.root)
    const rows: CaptionRow[] = []
    if (region && !region.closest(liveControls)) {
      const fields = region.querySelectorAll(selectors.text)
      for (let i = Math.max(0, fields.length - 12); i < fields.length; i++) {
        const item = readField(fields[i]!, region)
        if (item && !rows.some((other) => other.row === item.row)) rows.push(item)
      }
    }
    const previousLast = previous[previous.length - 1]
    const claimed = new Set(rows.map((r) => r.identity).filter(Boolean))
    for (const item of rows) {
      if (item.identity) continue
      const same = previous.find(
        (p) => !claimed.has(p.identity) && p.speaker === item.speaker && (p.row === item.row || p.text === item.text),
      )
      // An unkeyed live field may be recreated on each partial. A retained sibling is a separate turn.
      const revised =
        previousLast &&
        item === rows[rows.length - 1] &&
        !claimed.has(previousLast.identity) &&
        item.speaker === previousLast.speaker &&
        (item.text.startsWith(previousLast.text) ||
          previousLast.text.startsWith(item.text) ||
          item.text.split(/\s+/, 2).join(' ') === previousLast.text.split(/\s+/, 2).join(' '))
      item.identity = same?.identity ?? (revised ? previousLast.identity : 'dom:' + ++sequence)
      claimed.add(item.identity)
    }
    const anchor = rows.findIndex((r) => r.identity === previousLast?.identity)
    for (let i = 0; i < rows.length; i++) {
      const item = rows[i]!
      // On attachment read the current caption. Afterwards accept every new row in delivery order,
      // including the previous active row's final revision immediately before its successor.
      const publish = initial
        ? i === rows.length - 1
        : i >= anchor && (!seen.has(item.identity) || item.identity === previousLast?.identity)
      forward(item.speaker, item.text, item.identity, publish)
    }
    initial = false
    if (rows.length) previous = rows
  }
  const schedule = () => {
    if (!scheduled) {
      scheduled = true
      queueMicrotask(read)
    }
  }
  document.addEventListener('play', schedule, { capture: true, signal: controller.signal })
  const observer = new MutationObserver((records) => {
    if (
      records.some((r) => {
        const el = r.target instanceof Element ? r.target : r.target.parentElement
        if (!el || el.closest(liveControls)) return false
        return (
          Boolean(el.closest(selectors.root)) ||
          Array.from(r.addedNodes).some(
            (n) =>
              n instanceof Element &&
              !n.matches('[data-wt-root]') &&
              (n.matches(selectors.root + ',video,audio') || n.querySelector(selectors.root + ',video,audio')),
          )
        )
      })
    )
      schedule()
  })
  observer.observe(document.documentElement, {
    childList: true,
    characterData: true,
    subtree: true,
    ...(site === 'podcast' ? { attributes: true, attributeFilter: ['aria-current'] } : {}),
  })
  read()
  return () => {
    controller.abort()
    tracks.abort()
    observer.disconnect()
    seen.clear()
  }
}
