import { createLiveDraft, type LiveUpdate } from './live-draft'
import { postUiTask } from './live-task-scheduler'
import { liveSite, observeLiveSource } from './live-source'
import { createLiveSurface } from './live-surface'
import type { LiveLabels, LiveLine } from './live-surface'
import type { SurfacePreferences } from './ui-surface'
import type { TargetLanguage } from './target-language'
import { mediaScene } from './live-scene'
import type { HudAction, MediaLanguageHooks, SaveMediaVocab } from './live-media'

export interface LiveCaptionOptions {
  labels: LiveLabels
  translate(texts: string[], signal: AbortSignal): Promise<readonly string[] | undefined>
  translateDraft?(texts: string[], signal: AbortSignal): Promise<readonly string[] | undefined>
  displayMode?: 'bilingual' | 'translation'
  appearance?: () => SurfacePreferences
  enabled?: boolean
  observeNative?: boolean
  onToggle?(enabled: boolean): void
  scene?: 'meeting' | 'live'
  targetLanguage?: () => TargetLanguage
  languageHooks?: MediaLanguageHooks
  saveVocab?: SaveMediaVocab
}

export function createLiveCaptions(options: LiveCaptionOptions) {
  const model = createLiveDraft(),
    lines: LiveLine[] = []
  const lineById = new Map<number, LiveLine>()
  const pending = new Map<number, LiveUpdate>(),
    newest = new Map<number, number>()
  const active = new Map<AbortController, LiveUpdate>()
  let enabled = false,
    disposed = false,
    dormant = false,
    stopSource: (() => void) | undefined
  let native = options.observeNative !== false
  let lastNative: { speaker: string; text: string; utterance?: string } | undefined
  let skipResumed: typeof lastNative
  let timer: ReturnType<typeof setTimeout> | undefined,
    generation = 0
  const scene = options.scene ?? (mediaScene() === 'live' ? 'live' : 'meeting')
  let lastLanguage = options.targetLanguage?.()
  const surface = createLiveSurface(
    options.labels,
    (value) => {
      if (disposed || value === enabled) return
      setEnabled(value)
      options.onToggle?.(value)
    },
    options.displayMode ?? (scene === 'meeting' ? 'translation' : 'bilingual'),
    options.appearance,
    scene,
    options.targetLanguage,
    {
      languageHooks: options.languageHooks,
      saveVocab: options.saveVocab,
    },
  )
  function flush() {
    if (
      !enabled ||
      dormant ||
      disposed ||
      !pending.size ||
      active.size >= 2 ||
      [...active.keys()].some((c) => !c.signal.aborted)
    )
      return
    const job = [...pending.values()].find((j) => j.phase === 'commit') ?? pending.values().next().value!
    pending.delete(job.id)
    const c = new AbortController(),
      epoch = generation
    active.set(c, job)
    void postUiTask(async () => {
      if (c.signal.aborted || dormant) return
      if (job.phase === 'draft' && options.translateDraft) {
        const local = await options.translateDraft([job.text], c.signal).catch(() => undefined)
        if (local?.[0]?.trim() || c.signal.aborted || dormant) return local
      }
      return options.translate([job.text], c.signal)
    }, c.signal)
      .then((reply) => {
        if (
          disposed ||
          dormant ||
          !enabled ||
          c.signal.aborted ||
          epoch !== generation ||
          newest.get(job.id) !== job.revision
        )
          return
        const translated = reply?.[0]?.trim(),
          line = lineById.get(job.id)
        if (line && translated) {
          line.translation = translated
          line.confirmed = job.phase === 'commit'
          surface.render(lines, [line])
        }
      })
      .catch(() => {
        /* A subsequent source revision can retry after provider failure. */
      })
      .finally(() => {
        active.delete(c)
        if (!c.signal.aborted && job.phase === 'commit' && newest.get(job.id) === job.revision) {
          newest.delete(job.id)
          lineById.delete(job.id)
        }
        flush()
      })
  }
  function consume(updates: LiveUpdate[]) {
    const touched: LiveLine[] = []
    for (const job of updates) {
      let line = lineById.get(job.id)
      if (!line) {
        line = { id: job.id, speaker: job.speaker, text: '', translation: '', committed: false }
        lines.push(line)
        lineById.set(job.id, line)
      }
      const reused = line.text === job.text && Boolean(line.translation) && (job.phase !== 'commit' || line.committed)
      line.text = job.text
      line.committed = job.phase === 'commit'
      if (!reused) line.confirmed = false
      touched.push(line)
      newest.set(job.id, job.revision)
      for (const [c, old] of active) if (old.id === job.id && old.revision !== job.revision) c.abort()
      if (reused) pending.delete(job.id)
      else pending.set(job.id, job)
    }
    // Streaming video has no minutes drawer. Only meetings retain a session-length transcript.
    while (scene === 'live' && lines.length > 24) {
      const old = lines.shift()!
      lineById.delete(old.id)
      pending.delete(old.id)
      newest.delete(old.id)
      for (const [c, job] of active) if (job.id === old.id) c.abort()
    }
    if (updates.length) {
      surface.render(lines, touched)
      flush()
    }
  }
  function schedule() {
    if (!model.pending() || timer !== undefined) return
    timer = setTimeout(() => {
      timer = undefined
      if (enabled && !disposed) {
        consume(model.tick(performance.now()))
        schedule()
      }
    }, 90)
  }
  function ingest(speaker: string, text: string, final = false, utterance?: string) {
    if (disposed || dormant || !enabled) return
    consume(model.observe(speaker, text, final, performance.now(), utterance))
    schedule()
  }
  function suspend(preserveCommits = true) {
    ++generation
    clearTimeout(timer)
    timer = undefined
    const resume = preserveCommits
      ? [...active.values(), ...pending.values()].filter((job) => job.phase === 'commit')
      : []
    for (const c of active.keys()) c.abort()
    pending.clear()
    newest.clear()
    model.reset()
    for (const job of resume) {
      pending.set(job.id, job)
      newest.set(job.id, job.revision)
    }
    const last = lines.at(-1)
    skipResumed =
      preserveCommits && last?.committed && last.speaker === lastNative?.speaker && last.text === lastNative?.text
        ? lastNative
        : undefined
    if (last && !last.committed) {
      lines.pop()
      lineById.delete(last.id)
    }
  }
  function reset() {
    suspend(false)
    lastNative = undefined
    lines.length = 0
    lineById.clear()
    surface.render(lines)
  }
  function subscribe() {
    const site = liveSite(location.href)
    if (!enabled || dormant || !native || !site) return
    stopSource = observeLiveSource(site, (speaker, text, final, utterance) => {
      const prior = skipResumed
      skipResumed = undefined
      lastNative = { speaker, text, utterance }
      if (prior && prior.speaker === speaker && prior.text === text && prior.utterance === utterance) return
      ingest(speaker, text, final, utterance)
    })
  }
  function setDormant(value: boolean) {
    if (disposed || dormant === value) return
    dormant = value
    if (value) {
      stopSource?.()
      stopSource = undefined
      suspend()
    }
    surface.setDormant(value)
    if (!value) {
      surface.render(lines)
      subscribe()
      flush()
    }
  }
  function setEnabled(value: boolean) {
    if (disposed || enabled === value) return
    enabled = value
    stopSource?.()
    stopSource = undefined
    suspend()
    surface.setEnabled(enabled)
    surface.render(lines)
    subscribe()
    if (enabled && !dormant) flush()
  }
  setEnabled(options.enabled ?? false)
  function setNative(value: boolean) {
    if (disposed || native === value) return
    native = value
    stopSource?.()
    stopSource = undefined
    suspend()
    subscribe()
    if (!dormant) {
      surface.render(lines)
      flush()
    }
  }
  function refresh(labels?: LiveLabels, invalidateTranslation = false) {
    if (disposed) return
    if (labels) Object.assign(options.labels, labels)
    const language = options.targetLanguage?.()
    if (invalidateTranslation || language !== lastLanguage) {
      lastLanguage = language
      suspend()
      if (!dormant) flush()
    }
    surface.refresh()
  }
  return {
    ingest,
    setEnabled,
    setNative,
    setDormant,
    refresh,
    reset,
    status: surface.status,
    action: (command: HudAction) => surface.action(command),
    dispose() {
      if (disposed) return
      disposed = true
      enabled = false
      stopSource?.()
      reset()
      surface.dispose()
    },
  }
}
