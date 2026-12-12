import { isTargetLanguage, looksLikeTargetLanguage } from './target-language'

interface Session {
  destroy(): void
}

interface Detector extends Session {
  detect(text: string, options: { signal: AbortSignal }): Promise<{ detectedLanguage: string; confidence: number }[]>
}

interface TranslatorSession extends Session {
  translate(text: string, options: { signal: AbortSignal }): Promise<string>
}

interface Pair {
  sourceLanguage: string
  targetLanguage: string
}

interface Factory<T extends Session, O> {
  availability(options: O): Promise<string>
  create(options: O & { signal: AbortSignal }): Promise<T>
}

interface NativeAI {
  LanguageDetector?: Factory<Detector, object>
  Translator?: Factory<TranslatorSession, Pair>
}

const MIN_CONFIDENCE = 0.8
const DRAFT_TIMEOUT_MS = 2_000

function installed<T extends Session, O>(factory: Factory<T, O> | undefined, options: O) {
  return async (signal: AbortSignal) => {
    if (typeof factory?.availability !== 'function' || typeof factory.create !== 'function') return
    if ((await factory.availability(options)) !== 'available' || signal.aborted) return
    return factory.create({ ...options, signal })
  }
}

interface Entry<T> {
  key: string
  latestRequest: number
  lifetime: AbortController
  ready: Promise<T | undefined>
  session?: T
  users: Set<AbortSignal>
}

// A pending create belongs to the slot. One caller leaving must not cancel another
// caller's create, and a late instance must never replace a newer direction.
function sessionSlot<T extends Session>() {
  let current: Entry<T> | undefined

  function clear(): void {
    const entry = current
    current = undefined
    if (entry) {
      entry.lifetime.abort()
      entry.session?.destroy()
    }
  }

  async function run<R>(
    key: string,
    signal: AbortSignal,
    open: (lifetime: AbortSignal) => Promise<T | undefined>,
    use: (session: T, operation: AbortSignal) => Promise<R>,
    request = 0,
  ): Promise<R | undefined> {
    if (signal.aborted) return
    if (!current || current.key !== key) {
      // An older draft may still be detecting its source when the newer
      // draft acquires a translator. It cannot evict the newer direction.
      if (current && request < current.latestRequest) return
      clear()
      const lifetime = new AbortController()
      const ready = open(lifetime.signal).then((session) => {
        if (current?.lifetime === lifetime) {
          current.session = session
          return session
        }
        session?.destroy()
      })
      current = { key, latestRequest: request, lifetime, ready, users: new Set() }
    }

    const entry = current
    entry.latestRequest = Math.max(entry.latestRequest, request)
    const operation = AbortSignal.any([signal, entry.lifetime.signal])
    entry.users.add(operation)
    function release(): void {
      entry.users.delete(operation)
      if (current === entry && entry.users.size === 0 && !entry.session) clear()
    }

    // Some native promises settle well after abort (availability has no signal).
    // Release our caller immediately and continue observing late failures.
    let onAbort: () => void
    const cancelled = new Promise<undefined>((resolve) => {
      onAbort = () => {
        release()
        resolve(undefined)
      }
      operation.addEventListener('abort', onAbort, { once: true })
      if (operation.aborted) onAbort()
    })
    try {
      const work = entry.ready.then((session) => {
        if (session && !operation.aborted) return use(session, operation)
      })
      const result = await Promise.race([cancelled, work])
      return operation.aborted ? undefined : result
    } finally {
      operation.removeEventListener('abort', onAbort!)
      release()
    }
  }

  return { run, clear }
}

function nativeLanguage(language: string): string {
  if (language === 'zh-CN') return 'zh'
  if (language === 'zh-TW') return 'zh-Hant'
  return language
}

function detectorLanguage(tag: string): string | undefined {
  if (tag === 'zh-Hans' || tag === 'zh') return 'zh'
  if (tag === 'zh-Hant') return tag
  if (isTargetLanguage(tag)) return nativeLanguage(tag)
}

function scriptLanguage(text: string, target: string): string | undefined {
  const kana = looksLikeTargetLanguage(text, 'ja')
  const hangul = looksLikeTargetLanguage(text, 'ko')
  if (kana && hangul) return
  if (kana) return 'ja'
  if (hangul) return 'ko'
  // Han characters alone cannot establish a simplified-to-traditional direction.
  if (!target.startsWith('zh-') && looksLikeTargetLanguage(text, 'zh-CN')) return 'zh'
}

/**
 * The optional local guesser can distinguish languages that share a script.
 * An undefined preview leaves Commit to the caller.
 */
export function createNativeDraftTranslator(guessLanguage?: (text: string) => string | undefined) {
  const lifetime = new AbortController()
  const detector = sessionSlot<Detector>()
  const translator = sessionSlot<TranslatorSession>()
  let requestNumber = 0

  async function autoSource(
    ai: NativeAI,
    text: string,
    target: string,
    signal: AbortSignal,
  ): Promise<string | undefined> {
    if (ai.LanguageDetector) {
      const results = await detector
        .run('detector', signal, installed(ai.LanguageDetector, {}), (session, operation) =>
          session.detect(text, { signal: operation }),
        )
        .catch(() => undefined)
      if (signal.aborted) return
      // The API ranks candidates. Never substitute a lower-ranked supported
      // language for an unsupported high-confidence result.
      const best = results?.[0]
      if (best && best.confidence >= MIN_CONFIDENCE && best.detectedLanguage !== 'und') {
        return detectorLanguage(best.detectedLanguage)
      }
    }
    const guess = guessLanguage?.(text)
    return guess === undefined ? scriptLanguage(text, target) : detectorLanguage(guess)
  }

  async function translate(
    text: string,
    source: string,
    target: string,
    signal: AbortSignal,
  ): Promise<string | undefined> {
    if (signal.aborted || lifetime.signal.aborted || source === target || !isTargetLanguage(target)) return
    if (source !== 'auto' && !isTargetLanguage(source)) return
    if (!/\p{L}/u.test(text)) return
    const ai: NativeAI = globalThis as typeof globalThis & NativeAI
    if (
      !ai.Translator ||
      typeof ai.Translator.availability !== 'function' ||
      typeof ai.Translator.create !== 'function'
    )
      return

    const deadline = new AbortController()
    const timer = setTimeout(() => deadline.abort(), DRAFT_TIMEOUT_MS)
    const request = ++requestNumber
    try {
      const operation = AbortSignal.any([signal, lifetime.signal, deadline.signal])
      const sourceLanguage = source === 'auto' ? await autoSource(ai, text, target, operation) : nativeLanguage(source)
      const targetLanguage = nativeLanguage(target)
      if (operation.aborted || !sourceLanguage || sourceLanguage === targetLanguage) return
      const pair = { sourceLanguage, targetLanguage }
      const result = await translator.run(
        `${sourceLanguage}>${targetLanguage}`,
        operation,
        installed(ai.Translator, pair),
        (session, active) => session.translate(text, { signal: active }),
        request,
      )
      return !operation.aborted && result?.trim() ? result : undefined
    } catch {
      return undefined
    } finally {
      clearTimeout(timer)
    }
  }

  function dispose(): void {
    lifetime.abort()
    detector.clear()
    translator.clear()
  }

  return { translate, dispose }
}
