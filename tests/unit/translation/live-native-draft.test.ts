// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createNativeDraftTranslator } from '../../../src/translation/live-native-draft'

const signal = () => new AbortController().signal

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

type Pair = { sourceLanguage: string; targetLanguage: string }
type Operation = { signal: AbortSignal }

function translatorSession() {
  return {
    translate: vi.fn(async (text: string, _options: Operation) => `translated ${text}`),
    destroy: vi.fn(),
  }
}

function mockTranslator() {
  const session = translatorSession()
  const api = {
    availability: vi.fn(async (_pair: Pair) => 'available'),
    create: vi.fn(async (_options: Pair & Operation) => session),
  }
  vi.stubGlobal('Translator', api)
  return { api, session }
}

function mockDetector() {
  const session = {
    detect: vi.fn(async (_text: string, _options: Operation) => [{ detectedLanguage: 'fr', confidence: 0.98 }]),
    destroy: vi.fn(),
  }
  const api = {
    availability: vi.fn(async () => 'available'),
    create: vi.fn(async (_options: Operation) => session),
  }
  vi.stubGlobal('LanguageDetector', api)
  return { api, session }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('native draft translation', () => {
  it('skips missing APIs, unsupported dialects, identical languages and pre-aborted drafts', async () => {
    const draft = createNativeDraftTranslator()
    vi.stubGlobal('Translator', undefined)
    expect(await draft.translate('Hello', 'en', 'fr', signal())).toBeUndefined()
    const { api } = mockTranslator()
    const detector = mockDetector()
    for (const [source, target] of [
      ['yue', 'en'],
      ['en', 'zh-HK'],
      ['en', 'en'],
      ['auto', 'auto'],
    ] as const) {
      expect(await draft.translate('Hello', source, target, signal())).toBeUndefined()
    }
    expect(await draft.translate('Hello', 'auto', 'fr', AbortSignal.abort())).toBeUndefined()
    expect(await draft.translate(' 123 ', 'auto', 'fr', signal())).toBeUndefined()
    expect(api.availability).not.toHaveBeenCalled()
    expect(detector.api.availability).not.toHaveBeenCalled()
  })

  it.each(['downloadable', 'downloading', 'unavailable'])('never creates a %s model', async (status) => {
    const translator = mockTranslator()
    const detector = mockDetector()
    const draft = createNativeDraftTranslator()
    detector.api.availability.mockResolvedValue(status)
    translator.api.availability.mockResolvedValue(status)
    expect(await draft.translate('こんにちは', 'auto', 'en', signal())).toBeUndefined()
    expect(detector.api.create).not.toHaveBeenCalled()
    expect(translator.api.create).not.toHaveBeenCalled()

    expect(await draft.translate('こんにちは', 'ja', 'en', signal())).toBeUndefined()
    expect(translator.api.create).not.toHaveBeenCalled()
    translator.api.availability.mockResolvedValue('available')
    expect(await draft.translate('こんにちは', 'ja', 'en', signal())).toBe('translated こんにちは')
    expect(translator.api.availability).toHaveBeenCalledTimes(3)
  })

  it('caches the ordered pair and replaces it when the translation direction reverses', async () => {
    const { api, session } = mockTranslator()
    const reverse = translatorSession()
    api.create.mockResolvedValueOnce(session).mockResolvedValueOnce(reverse)
    const draft = createNativeDraftTranslator()
    const first = new AbortController()
    expect(await draft.translate('Hi', 'en', 'zh-TW', first.signal)).toBe('translated Hi')
    first.abort()
    expect(await draft.translate('Next', 'en', 'zh-TW', signal())).toBe('translated Next')
    expect(api.create).toHaveBeenCalledTimes(1)
    const creation = api.create.mock.calls[0]![0]
    expect(creation.signal.aborted).toBe(false)
    expect(session.translate.mock.calls[1]![1].signal.aborted).toBe(false)

    expect(await draft.translate('記錄', 'zh-TW', 'en', signal())).toBe('translated 記錄')
    expect(api.availability.mock.calls).toEqual([
      [{ sourceLanguage: 'en', targetLanguage: 'zh-Hant' }],
      [{ sourceLanguage: 'zh-Hant', targetLanguage: 'en' }],
    ])
    expect(
      api.create.mock.calls.map(([{ sourceLanguage, targetLanguage }]) => [sourceLanguage, targetLanguage]),
    ).toEqual([
      ['en', 'zh-Hant'],
      ['zh-Hant', 'en'],
    ])
    expect(session.destroy).toHaveBeenCalledTimes(1)
    draft.dispose()
    draft.dispose()
    expect(reverse.destroy).toHaveBeenCalledTimes(1)
    expect(await draft.translate('Hi', 'en', 'fr', signal())).toBeUndefined()
  })

  it('uses the top confident detection and skips same-target or unsupported detections', async () => {
    const { api } = mockTranslator()
    const detector = mockDetector()
    const guess = vi.fn(() => 'en')
    const draft = createNativeDraftTranslator(guess)
    expect(await draft.translate('Merci', 'auto', 'en', signal())).toBe('translated Merci')
    expect(api.availability).toHaveBeenCalledWith({ sourceLanguage: 'fr', targetLanguage: 'en' })
    expect(await draft.translate('Merci', 'auto', 'fr', signal())).toBeUndefined()
    detector.session.detect.mockResolvedValueOnce([
      { detectedLanguage: 'yue', confidence: 0.94 },
      { detectedLanguage: 'zh', confidence: 0.05 },
    ])
    expect(await draft.translate('唔該', 'auto', 'en', signal())).toBeUndefined()
    expect(api.create).toHaveBeenCalledTimes(1)
    expect(guess).not.toHaveBeenCalled()
    expect(detector.api.create).toHaveBeenCalledTimes(1)
    draft.dispose()
    expect(detector.session.destroy).toHaveBeenCalledTimes(1)
  })

  it('uses local language features after uncertain detection and script evidence without a detector', async () => {
    const { api } = mockTranslator()
    const detector = mockDetector()
    detector.session.detect.mockResolvedValue([{ detectedLanguage: 'en', confidence: 0.25 }])
    const guess = vi.fn(() => 'fr')
    const withFeatures = createNativeDraftTranslator(guess)
    expect(await withFeatures.translate('Merci', 'auto', 'en', signal())).toBe('translated Merci')
    expect(guess).toHaveBeenCalledWith('Merci')
    expect(api.availability).toHaveBeenCalledWith({ sourceLanguage: 'fr', targetLanguage: 'en' })
    withFeatures.dispose()

    vi.stubGlobal('LanguageDetector', undefined)
    const draft = createNativeDraftTranslator()
    expect(await draft.translate('こんにちは', 'auto', 'en', signal())).toBe('translated こんにちは')
    expect(api.availability).toHaveBeenLastCalledWith({ sourceLanguage: 'ja', targetLanguage: 'en' })
    expect(await draft.translate('Hola', 'auto', 'fr', signal())).toBeUndefined()
    expect(await draft.translate('你好', 'auto', 'zh-TW', signal())).toBeUndefined()
    expect(api.create).toHaveBeenCalledTimes(2)
  })

  it('uses local features on detector failure and returns a miss on unavailable translation', async () => {
    const translator = mockTranslator()
    const detector = mockDetector()
    const guess = vi.fn(() => 'fr')
    const draft = createNativeDraftTranslator(guess)
    detector.session.detect.mockRejectedValueOnce(new Error('detection failed'))
    expect(await draft.translate('Bonjour', 'auto', 'en', signal())).toBe('translated Bonjour')
    expect(guess).toHaveBeenCalledWith('Bonjour')
    translator.api.create.mockRejectedValueOnce(new Error('pack removed'))
    expect(await draft.translate('Hello', 'en', 'fr', signal())).toBeUndefined()
    translator.session.translate.mockRejectedValueOnce(new Error('translation failed')).mockResolvedValueOnce('  ')
    expect(await draft.translate('Hello', 'en', 'fr', signal())).toBeUndefined()
    expect(await draft.translate('Hello', 'en', 'fr', signal())).toBeUndefined()
    expect(translator.api.availability).toHaveBeenCalledTimes(3)
  })

  it('times out a stalled availability check and ignores its late available reply', async () => {
    vi.useFakeTimers()
    const { api } = mockTranslator()
    const availability = deferred<string>()
    api.availability.mockReturnValueOnce(availability.promise)
    const draft = createNativeDraftTranslator()
    const old = draft.translate('Hi', 'en', 'fr', signal())
    await vi.advanceTimersByTimeAsync(5_000)
    expect(await old).toBeUndefined()
    availability.resolve('available')
    await availability.promise
    expect(api.create).not.toHaveBeenCalled()
    expect(await draft.translate('Again', 'en', 'fr', signal())).toBe('translated Again')
  })

  it('shares a pending create while giving each caller independent cancellation', async () => {
    const { api, session } = mockTranslator()
    const creation = deferred<typeof session>()
    api.create.mockReturnValueOnce(creation.promise)
    const first = new AbortController()
    const draft = createNativeDraftTranslator()
    const old = draft.translate('First', 'en', 'fr', first.signal)
    const next = draft.translate('Second', 'en', 'fr', signal())
    first.abort()
    expect(await old).toBeUndefined()
    expect(api.create.mock.calls[0]![0].signal.aborted).toBe(false)
    creation.resolve(session)
    expect(await next).toBe('translated Second')
    expect(api.create).toHaveBeenCalledTimes(1)
    expect(session.translate).toHaveBeenCalledTimes(1)
  })

  it('destroys a superseded late create without replacing the new pair', async () => {
    const { api, session } = mockTranslator()
    const started = deferred<void>()
    const creation = deferred<typeof session>()
    api.create.mockImplementationOnce(() => {
      started.resolve()
      return creation.promise
    })
    const draft = createNativeDraftTranslator()
    const old = draft.translate('First', 'en', 'fr', signal())
    await started.promise
    expect(await draft.translate('Second', 'en', 'de', signal())).toBe('translated Second')
    expect(await old).toBeUndefined()
    const late = translatorSession()
    creation.resolve(late)
    expect(await draft.translate('Third', 'en', 'de', signal())).toBe('translated Third')
    expect(late.translate).not.toHaveBeenCalled()
    expect(late.destroy).toHaveBeenCalledTimes(1)
    expect(session.destroy).not.toHaveBeenCalled()
    expect(api.create).toHaveBeenCalledTimes(2)
  })

  it('keeps the newer direction when an earlier draft finishes detection late', async () => {
    const detector = mockDetector()
    const translator = mockTranslator()
    const started = deferred<void>()
    const detection = deferred<{ detectedLanguage: string; confidence: number }[]>()
    detector.session.detect.mockImplementationOnce(() => {
      started.resolve()
      return detection.promise
    })
    const draft = createNativeDraftTranslator()
    const old = draft.translate('Merci', 'auto', 'en', signal())
    await started.promise
    expect(await draft.translate('New', 'en', 'de', signal())).toBe('translated New')
    detection.resolve([{ detectedLanguage: 'fr', confidence: 0.99 }])
    expect(await old).toBeUndefined()
    expect(translator.api.create).toHaveBeenCalledTimes(1)
    expect(translator.session.destroy).not.toHaveBeenCalled()
  })

  it('releases an in-flight detector create on disposal and destroys the late instance', async () => {
    const translator = mockTranslator()
    const { api, session } = mockDetector()
    const started = deferred<void>()
    const creation = deferred<typeof session>()
    api.create.mockImplementationOnce(() => {
      started.resolve()
      return creation.promise
    })
    const draft = createNativeDraftTranslator()
    const result = draft.translate('Bonjour', 'auto', 'en', signal())
    await started.promise
    draft.dispose()
    expect(await result).toBeUndefined()
    creation.resolve(session)
    await vi.waitFor(() => expect(session.destroy).toHaveBeenCalledTimes(1))
    expect(session.detect).not.toHaveBeenCalled()
    expect(translator.api.create).not.toHaveBeenCalled()
  })

  it('discards a late detection after abort and an in-flight translation after dispose', async () => {
    const detector = mockDetector()
    const translator = mockTranslator()
    const detecting = deferred<void>()
    const detection = deferred<{ detectedLanguage: string; confidence: number }[]>()
    detector.session.detect.mockImplementationOnce(() => {
      detecting.resolve()
      return detection.promise
    })
    const draft = createNativeDraftTranslator()
    const first = new AbortController()
    const old = draft.translate('先に', 'auto', 'en', first.signal)
    await detecting.promise
    first.abort()
    expect(await old).toBeUndefined()
    detection.resolve([{ detectedLanguage: 'ja', confidence: 0.99 }])
    const translating = deferred<void>()
    const translation = deferred<string>()
    translator.session.translate.mockImplementationOnce(() => {
      translating.resolve()
      return translation.promise
    })
    const next = draft.translate('Après', 'fr', 'en', signal())
    await translating.promise
    draft.dispose()
    expect(await next).toBeUndefined()
    expect(translator.session.translate.mock.calls[0]![1].signal.aborted).toBe(true)
    translation.resolve('obsolete')
    expect(translator.api.availability.mock.calls).toEqual([[{ sourceLanguage: 'fr', targetLanguage: 'en' }]])
    expect(detector.session.destroy).toHaveBeenCalledTimes(1)
    expect(translator.session.destroy).toHaveBeenCalledTimes(1)
  })
})
