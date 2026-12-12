import { createRollingStabilizer, groupCues, projectCues, type Cue } from './video-cue-rule'
import { readPlayerCues, watchPlayerSource, type PlayerCue } from './player-source'
import { createPlayerSurface } from './player-surface'
import type { SurfacePreferences } from './ui-surface'
import type {
  HudAction,
  MediaHudLabels,
  MediaLanguageHooks,
  MediaResult,
  MediaStatus,
  SaveMediaVocab,
} from './live-media'
import type { TargetLanguage } from './target-language'

interface PlaybackOptions {
  labels: MediaHudLabels
  displayMode?: 'bilingual' | 'translation'
  appearance?: () => SurfacePreferences
  targetLanguage?: () => TargetLanguage
  languageHooks?: MediaLanguageHooks
  saveVocab?: SaveMediaVocab
  readTrack(): Promise<string | undefined>
  translate(texts: string[], signal: AbortSignal): Promise<readonly string[] | undefined>
}

const weights = [1, 1, 1] as const
const cueKey = (cue: Cue) => JSON.stringify([cue.startMs, cue.endMs, cue.text])
const clock = (video: HTMLVideoElement) => Math.floor(video.currentTime * 1000)
type Gate = (signal: AbortSignal, run: () => Promise<void>) => void

/** First interval at or after the playhead. Tracks arrive ordered by startMs and can overlap. */
function cursor(cues: readonly Cue[], overlap: Int32Array, time: number): number {
  let lo = 0,
    hi = cues.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (cues[mid]!.startMs <= time) lo = mid + 1
    else hi = mid
  }
  let i = lo - 1
  while (i >= 0 && cues[i]!.endMs <= time) i = overlap[i]!
  return i >= 0 ? i : lo
}

// Previous interval ending later than this one. Disjoint tracks have no backtracking at all.
function overlaps(cues: readonly Cue[]): Int32Array<ArrayBuffer> {
  const previous = new Int32Array(cues.length)
  for (let i = 0; i < cues.length; i++) {
    let j = i - 1
    while (j >= 0 && cues[j]!.endMs <= cues[i]!.endMs) j = previous[j]!
    previous[i] = j
  }
  return previous
}

function bindPlayer(video: HTMLVideoElement, options: PlaybackOptions, dispatch: Gate) {
  const life = new AbortController()
  let epoch = new AbortController()
  let enabled = false,
    reading = false,
    readAgain = false,
    emptyRetryAt = 0
  let cues: PlayerCue[] = []
  let overlap = new Int32Array(0)
  const translated = new Map<string, Cue & { translation: string }>()
  let shown: Cue | null = null
  let wakeTimer: ReturnType<typeof setTimeout> | undefined
  let blockedUntil = 0
  const misses = new Map<string, { attempts: number; after: number }>()
  const rolling = createRollingStabilizer()
  let stable: Cue | undefined
  let lastWordTimes: number[] = [],
    priorWindowEnd = -1,
    previousSnapshot = ''
  let mediaSource = video.currentSrc
  let stopSource: (() => void) | undefined
  const surface = createPlayerSurface(
    video,
    options.labels,
    (value) => {
      if (value === enabled || life.signal.aborted) return
      enabled = value
      surface.setEnabled(value)
      invalidate()
      stopSource?.()
      stopSource = value ? watchPlayerSource(video, changed) : undefined
      if (value) load()
    },
    options,
  )
  const playing = () =>
    enabled && !life.signal.aborted && video.isConnected && !video.paused && !video.ended && !video.seeking
  function display(cue: Cue | null) {
    if (shown === cue) return
    shown = cue
    surface.render(cue)
  }
  function invalidate() {
    epoch.abort()
    epoch = new AbortController()
    clearTimeout(wakeTimer)
    wakeTimer = undefined
    rolling.reset()
    stable = undefined
    lastWordTimes = []
    priorWindowEnd = -1
    previousSnapshot = ''
    translated.clear()
    misses.clear()
    display(null)
    cues = []
    overlap = new Int32Array(0)
    readAgain = false
    emptyRetryAt = 0
  }
  function changed(replaced = false) {
    if (replaced) invalidate()
    load()
  }
  function load() {
    if (!playing()) return
    if (reading) {
      readAgain = true
      return
    }
    reading = true
    const signal = epoch.signal
    void readPlayerCues(video, options.readTrack, signal)
      .then((next) => {
        if (signal.aborted || readAgain || !playing()) return
        cues = next
        overlap = overlaps(next)
        if (!next.length) {
          rolling.reset()
          lastWordTimes = []
          priorWindowEnd = -1
          previousSnapshot = ''
          stable = undefined
        }
      })
      .catch(() => {
        if (!signal.aborted) {
          cues = []
          stable = undefined
        }
      })
      .finally(() => {
        reading = false
        emptyRetryAt = performance.now() + 3000
        if (readAgain) {
          readAgain = false
          load()
        }
        wake()
      })
  }
  function rollingCue(cue: PlayerCue, now: number): Cue | undefined {
    if (priorWindowEnd >= 0 && cue.startMs - priorWindowEnd > 650) {
      rolling.reset()
      stable = undefined
      lastWordTimes = []
    }
    priorWindowEnd = cue.endMs
    const words = cue.text.trim().split(/\s+/u)
    const offsets = cue.wordOffsetsMs
    let text = cue.text,
      dropped: number | undefined
    if (offsets?.length === words.length) {
      const times = offsets.map((offset) => cue.startMs + offset).filter((time) => time <= now)
      if (!times.length) return
      text = words.slice(0, times.length).join(' ')
      if (lastWordTimes.length) dropped = lastWordTimes.filter((time) => time < times[0]!).length
      lastWordTimes = times
    } else {
      lastWordTimes = []
      // DOM-only players can replace a complete line without an intermediate empty mutation.
      // Its first word can even match the old line ("The cat." -> "The dog.").
      if (
        stable &&
        previousSnapshot.endsWith(stable.text) &&
        text !== previousSnapshot &&
        !text.startsWith(previousSnapshot + ' ')
      ) {
        const old = previousSnapshot.split(/\s+/u)
        const shifted = old.findIndex(
          (word, i) => i > 0 && word === words[0] && old.slice(i).every((part, j) => part === words[j]),
        )
        if (shifted < 0) {
          rolling.reset()
          stable = undefined
        } else dropped = shifted
      }
    }
    previousSnapshot = text
    const parts = rolling.update(text, now, dropped)
    if (parts.length) stable = { startMs: cue.startMs, endMs: cue.endMs, text: parts[0]! }
    return stable && stable.endMs > now ? stable : undefined
  }
  function wake() {
    if (!playing()) return
    clearTimeout(wakeTimer)
    const now = clock(video),
      index = cursor(cues, overlap, now),
      first = cues[index]
    if (!first) {
      display(null)
      if (!reading && performance.now() >= emptyRetryAt) load()
      return
    }
    const active = first.startMs <= now
    const delayed = (ms: number) => {
      wakeTimer = setTimeout(
        wake,
        Math.max(20, Math.min(misses.size ? 1000 : 8000, ms / Math.max(0.1, video.playbackRate))),
      )
    }
    let source: Cue | undefined = first
    if (first.rolling) {
      if (!active || first.text.length > 6000) {
        display(null)
        delayed(Math.max(80, first.startMs - now))
        return
      }
      source = rollingCue(first, now)
      delayed(Math.min(100, first.endMs - now))
    } else {
      delayed(active ? first.endMs - now : first.startMs - now)
    }
    display(active && source ? (translated.get(cueKey(source)) ?? null) : null)
    const wall = performance.now()
    if (!source || wall < blockedUntil) return
    const horizon = first.rolling ? 0 : Math.round(60000 * Math.min(1.5, Math.max(0.75, video.playbackRate)))
    const lookahead = first.rolling ? [source] : cues.slice(index, index + 192)
    const candidates: Cue[] = []
    let end = -1
    for (const cue of lookahead) {
      if (cue.startMs > now + horizon || (!first.rolling && (cue as PlayerCue).rolling)) break
      if (cue.endMs <= now) continue
      const key = cueKey(cue),
        miss = misses.get(key)
      if (
        cue.startMs < end ||
        !cue.text.trim() ||
        cue.text.length > 1500 ||
        translated.has(key) ||
        (miss && (miss.attempts >= 3 || wall < miss.after))
      ) {
        if (candidates.length) break
        continue
      }
      candidates.push(cue)
      end = cue.endMs
    }
    if (!candidates.length) return
    // Background automatic limits are tighter than the wire format: 1,500 per item, 4,000 total.
    const groups: Cue[][] = []
    let chars = 0
    for (const group of groupCues(candidates)) {
      let part: Cue[] = [],
        length = 0
      for (const cue of group) {
        if (length && length + 1 + cue.text.length > 1500) {
          groups.push(part)
          part = []
          length = 0
        }
        if (groups.length === 4 || chars + Number(length > 0) + cue.text.length > 4000) break
        chars += Number(length > 0) + cue.text.length
        length += Number(length > 0) + cue.text.length
        part.push(cue)
      }
      if (part.length) groups.push(part)
      if (groups.length >= 4) break
    }
    if (!groups.length) return
    const signal = epoch.signal
    function retry(group: Cue[]) {
      for (const cue of group) {
        const key = cueKey(cue),
          attempts = (misses.get(key)?.attempts ?? 0) + 1
        misses.set(key, { attempts, after: performance.now() + 1000 * 2 ** (attempts - 1) })
      }
      while (misses.size > 64) misses.delete(misses.keys().next().value!)
    }
    dispatch(signal, async () => {
      try {
        const replies = await options.translate(
          groups.map((g) => g.map((c) => c.text).join(' ')),
          signal,
        )
        if (signal.aborted || !playing()) return
        if (!replies || replies.length !== groups.length) throw Error('Invalid caption reply')
        groups.forEach((group, i) => {
          const text = replies[i]
          if (typeof text !== 'string' || !text.trim() || text.length > 6000) {
            retry(group)
            return
          }
          projectCues(group, text, weights).forEach((cue, j) => {
            const original = group[j]!
            misses.delete(cueKey(original))
            translated.set(cueKey(original), { ...cue, text: original.text + '\n' + cue.text, translation: cue.text })
          })
        })
        for (const [key, cue] of translated) if (cue.endMs < now - 3000) translated.delete(key)
        while (translated.size > 256) translated.delete(translated.keys().next().value!)
      } catch (error) {
        if (signal.aborted || !playing()) return
        const after = (error as { retryAfterMs?: number } | null)?.retryAfterMs
        if (Number.isFinite(after)) blockedUntil = performance.now() + Math.max(0, after!)
        groups.forEach(retry)
      }
    })
  }
  function reset(event: Event) {
    // A seek invalidates pending work, but a parsed WebVTT/BCC/json3 timeline still describes the same media.
    const first = cues[0]
    const sameTrack =
      video.currentSrc === mediaSource && !['loadstart', 'emptied', 'loadedmetadata'].includes(event.type)
    const timeline = sameTrack && first && (!first.rolling || first.wordOffsetsMs) ? cues : []
    const retainedOverlap = overlap
    const retainedTranslations = sameTrack && timeline.length ? new Map(translated) : undefined
    invalidate()
    cues = timeline
    if (cues.length) overlap = retainedOverlap
    if (retainedTranslations) for (const [key, cue] of retainedTranslations) translated.set(key, cue)
    if (mediaSource && video.currentSrc !== mediaSource) {
      enabled = false
      surface.setEnabled(false)
      stopSource?.()
      stopSource = undefined
    }
    mediaSource = video.currentSrc
    if (cursor(cues, overlap, clock(video)) < cues.length) wake()
    else load()
  }
  const listen = (event: string, fn: (e: Event) => void) => video.addEventListener(event, fn, { signal: life.signal })
  for (const event of ['seeking', 'seeked', 'ratechange', 'pause', 'ended', 'loadstart', 'emptied', 'loadedmetadata'])
    listen(event, reset)
  listen('playing', () => {
    if (cues.length) wake()
    else load()
  })
  listen('timeupdate', wake)
  return {
    wake,
    status: surface.status,
    action: surface.action,
    refresh(invalidateTranslation: boolean) {
      if (invalidateTranslation) {
        invalidate()
        if (enabled) load()
      }
      surface.refresh()
    },
    dispose() {
      enabled = false
      life.abort()
      invalidate()
      stopSource?.()
      surface.dispose()
    },
  }
}

export function createVideoPlayback(options: PlaybackOptions) {
  const life = new AbortController()
  const videos = document.getElementsByTagName('video')
  let selected: HTMLVideoElement | undefined, player: ReturnType<typeof bindPlayer> | undefined
  let dormant = false,
    resumeVideo: HTMLVideoElement | undefined,
    events: AbortController | undefined
  let frame = 0,
    waiting: AbortSignal | undefined,
    readyAt = 0
  let reconnect: ReturnType<typeof setTimeout> | undefined
  const outstanding = new Set<AbortSignal>()
  function dispatch(signal: AbortSignal, run: () => Promise<void>) {
    if (outstanding.has(signal) || outstanding.size >= 2) return
    if (outstanding.size) {
      if (![...outstanding].every((old) => old.aborted)) return
      // MV3 can lose a reply across suspension. One superseding request may pass a stuck,
      // cancelled transport after the seek storm settles. Two unresolved transports are a hard ceiling.
      if (waiting !== signal) {
        waiting = signal
        readyAt = performance.now() + 500
        clearTimeout(reconnect)
        reconnect = setTimeout(() => player?.wake(), 501)
      }
      if (performance.now() < readyAt) return
    }
    clearTimeout(reconnect)
    waiting = undefined
    outstanding.add(signal)
    void run().finally(() => {
      outstanding.delete(signal)
      player?.wake()
    })
  }
  function select() {
    frame = 0
    if (life.signal.aborted || dormant) return
    let best: HTMLVideoElement | undefined,
      score = 0
    for (const video of videos) {
      if (document.pictureInPictureElement === video) {
        best = video
        break
      }
      const box = video.getBoundingClientRect()
      const height = Math.max(0, Math.min(innerHeight, box.bottom) - Math.max(0, box.top))
      const width = Math.max(0, Math.min(innerWidth, box.right) - Math.max(0, box.left))
      const area = height * width
      if (!area || ['hidden', 'collapse'].includes(getComputedStyle(video).visibility)) continue
      const rank = area + (!video.paused ? innerWidth * innerHeight : 0)
      if (rank > score || (rank === score && video === selected)) {
        best = video
        score = rank
      }
    }
    if (best === selected) return
    player?.dispose()
    selected = best
    player = best ? bindPlayer(best, options, dispatch) : undefined
    if (player && best === resumeVideo) void player.action('toggle')
    resumeVideo = undefined
  }
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(select)
  }
  const reset = () => {
    player?.dispose()
    player = undefined
    selected = undefined
    schedule()
  }
  const observer = new MutationObserver((records) => {
    if (selected && !selected.isConnected) {
      reset()
      return
    }
    if (
      records.some((r) =>
        Array.from(r.addedNodes).some(
          (n) =>
            n instanceof Element && (n.localName === 'video' || (n.childElementCount > 0 && n.querySelector('video'))),
        ),
      )
    )
      schedule()
  })
  function subscribe() {
    events = new AbortController()
    observer.observe(document.documentElement, { childList: true, subtree: true })
    const listen = { capture: true, passive: true, signal: events.signal }
    document.addEventListener('play', schedule, listen)
    document.addEventListener('yt-navigate-finish', reset, listen)
    window.addEventListener('popstate', reset, listen)
    window.addEventListener('resize', schedule, listen)
    window.addEventListener('scroll', schedule, listen)
    select()
  }
  function setDormant(value: boolean) {
    if (life.signal.aborted || value === dormant) return
    dormant = value
    if (!value) {
      subscribe()
      return
    }
    resumeVideo = player?.status().enabled ? selected : undefined
    events?.abort()
    observer.disconnect()
    cancelAnimationFrame(frame)
    frame = 0
    clearTimeout(reconnect)
    player?.dispose()
    player = undefined
    selected = undefined
  }
  subscribe()
  const status = (): MediaStatus => player?.status() ?? { enabled: Boolean(resumeVideo), pip: false, transcript: false }
  return {
    status,
    action: (cmd: HudAction): Promise<MediaResult> => player?.action(cmd) ?? Promise.resolve({ ok: false }),
    setDormant,
    refresh(labels?: MediaHudLabels, invalidateTranslation = false) {
      if (labels) Object.assign(options.labels, labels)
      player?.refresh(invalidateTranslation)
    },
    dispose() {
      life.abort()
      events?.abort()
      resumeVideo = undefined
      observer.disconnect()
      cancelAnimationFrame(frame)
      clearTimeout(reconnect)
      player?.dispose()
      player = undefined
    },
  }
}
