/**
 * 内容脚本里的语言学习层：按学习设置开关遮罩、难词微注、生词偶遇高亮，并给输入浮窗提供胶囊/语境/点拨。
 * controller.ts 只在启动、页面可用性变化与销毁时调用这里。
 */
import type { UiLanguage } from '../shared/locale'
import { createId } from './id'
import type { LanguageCode } from './language-catalog'
import { chipLanguages, DEFAULT_LANGUAGE_PREFERENCES, siteLanguage, type LanguageSlot, getLanguagePreferences, languagePreferencesItem, recordLanguageUse, sanitizeLanguagePreferences, suggestedLanguages, type LanguagePreferences } from './language-preferences'
import { createGlossRuntime, type GlossRuntime } from './learning-gloss'
import type { InputLearningHooks } from './learning-input-coach'
import { setLearningMask } from './learning-mask'
import { sendLearningMessage } from './learning-messages'
import { DEFAULT_LEARNING_SETTINGS, getLearningSettings, watchLearningSettings, type LearningSettings } from './learning-settings'
import { createVaultHighlighter, type VaultHighlighter } from './learning-vault-highlight'
import type { MediaLanguageHooks } from './live-media'
import type { VocabHint, VocabInput } from './vocab-vault'

export interface LearningLayerOptions {
  /** 页面可用（总开关开、未暂停、扩展上下文有效） */
  readonly active: () => boolean
  /** 本站允许自动模型处理（难词微注用） */
  readonly modelAllowed: () => boolean
  readonly readingLanguage: () => LanguageCode
  readonly uiLanguage: () => UiLanguage
}

export interface LearningLayer {
  sync(): void
  saveWord(entry: VocabInput): Promise<boolean>
  /** 本站记住的目标语言 */
  siteLanguage(slot: LanguageSlot): LanguageCode | undefined
  subscribePreferences(listener: () => void): () => void
  readonly inputHooks: InputLearningHooks
  readonly mediaLanguageHooks: MediaLanguageHooks
  dispose(): void
}

const CARD_CSS = `.card { position: fixed; max-width: min(320px, calc(100vw - 16px)); padding: 8px 10px; border-radius: 8px; font: 12px/1.45 system-ui, sans-serif;
  color: #111; background: #fff; border: 1px solid #d0d7de; box-shadow: 0 6px 20px rgba(0,0,0,.18); pointer-events: none; unicode-bidi: plaintext; }
.card b { font-size: 13px; } .card .src { opacity: .7; overflow-wrap: anywhere; }
@media (prefers-color-scheme: dark) { .card { color: #e6edf3; background: #161b22; border-color: #30363d; } }`

export function createLearningLayer(options: LearningLayerOptions): LearningLayer {
  let settings: LearningSettings = DEFAULT_LEARNING_SETTINGS
  let prefs: LanguagePreferences = DEFAULT_LANGUAGE_PREFERENCES
  let disposed = false
  let highlighter: VaultHighlighter | undefined
  let gloss: GlossRuntime | undefined
  let card: { host: HTMLElement; body: HTMLElement } | undefined
  let hoverFrame = 0
  let pointer: { x: number; y: number } | undefined
  const seen = new Set<string>()
  const prefListeners = new Set<() => void>()
  const notifyPrefs = (): void => {
    for (const fn of prefListeners) fn()
  }

  function hideCard(): void {
    card?.host.remove()
  }

  function showCard(hint: VocabHint, x: number, y: number): void {
    if (card === undefined) {
      const host = document.createElement('div')
      host.setAttribute('data-wt-root', '')
      host.style.cssText = 'all: initial !important; position: fixed !important; inset: 0 !important; pointer-events: none !important; z-index: 2147483647 !important;'
      const shadow = host.attachShadow({ mode: 'closed' })
      const style = document.createElement('style')
      style.textContent = CARD_CSS
      const body = document.createElement('div')
      body.className = 'card'
      body.dataset.action = 'vault-card'
      shadow.append(style, body)
      card = { host, body }
    }
    const { host, body } = card
    body.textContent = ''
    const term = document.createElement('b')
    term.textContent = hint.term
    const gloss = document.createElement('div')
    gloss.textContent = hint.gloss
    const src = document.createElement('div')
    src.className = 'src'
    src.textContent = `${hint.title} · ${new Date(hint.seenAt).toLocaleDateString()}`
    body.append(term, gloss, src)
    body.style.left = `${Math.max(8, Math.min(x + 12, innerWidth - 330))}px`
    body.style.top = `${Math.max(8, Math.min(y + 16, innerHeight - 100))}px`
    if (!host.isConnected) document.documentElement.append(host)
    if (!seen.has(hint.term)) {
      seen.add(hint.term)
      void sendLearningMessage({ type: 'wt:learn-vault-seen', term: hint.term })
    }
  }

  function onPointer(event: PointerEvent): void {
    pointer = { x: event.clientX, y: event.clientY }
    if (hoverFrame !== 0) return
    hoverFrame = requestAnimationFrame(() => {
      hoverFrame = 0
      const hit = pointer === undefined ? undefined : highlighter?.hitAt(pointer.x, pointer.y)
      if (hit === undefined || pointer === undefined) hideCard()
      else showCard(hit, pointer.x, pointer.y)
    })
  }

  async function refreshHints(): Promise<void> {
    const reply = await sendLearningMessage({ type: 'wt:learn-vault-hints' })
    if (disposed || !reply.ok || highlighter === undefined) return
    highlighter.update(reply.hints ?? [])
  }

  function sync(): void {
    if (disposed) return
    const on = options.active()
    setLearningMask(on && settings.mask)
    const wantVault = on && settings.vaultHighlight
    if (wantVault && highlighter === undefined) {
      highlighter = createVaultHighlighter()
      if (highlighter !== undefined) {
        addEventListener('pointermove', onPointer, { passive: true })
        void refreshHints()
      }
    } else if (!wantVault && highlighter !== undefined) {
      highlighter.dispose()
      highlighter = undefined
      removeEventListener('pointermove', onPointer)
      hideCard()
    }
    const level = on && options.modelAllowed() ? settings.gloss : 'off'
    if (level !== 'off') gloss ??= createGlossRuntime()
    gloss?.setLevel(level)
  }

  const unwatchSettings = watchLearningSettings((next) => {
    settings = next
    sync()
  })
  const unwatchPrefs = languagePreferencesItem.watch((next) => {
    prefs = sanitizeLanguagePreferences(next)
    notifyPrefs()
  })
  void Promise.all([
    getLearningSettings().catch(() => DEFAULT_LEARNING_SETTINGS),
    getLanguagePreferences().catch(() => DEFAULT_LANGUAGE_PREFERENCES),
  ]).then(([s, p]) => {
    settings = s
    prefs = p
    sync()
    notifyPrefs()
  })

  const host = location.hostname
  const currentReading = (): LanguageCode => siteLanguage(prefs, host, 'reading') ?? options.readingLanguage()

  return {
    sync,
    siteLanguage: (slot) => siteLanguage(prefs, host, slot),
    subscribePreferences(listener) {
      prefListeners.add(listener)
      return () => { prefListeners.delete(listener) }
    },
    async saveWord(entry) {
      const reply = await sendLearningMessage({ type: 'wt:learn-vault-add', entry })
      if (reply.ok) void refreshHints()
      return reply.ok
    },
    mediaLanguageHooks: {
      current: currentReading,
      chips: (current) => chipLanguages(prefs, current, suggestedLanguages(options.readingLanguage())),
      pick(code) {
        void recordLanguageUse(code, host ? { host, slot: 'reading' } : undefined).then((next) => {
          prefs = next
          notifyPrefs()
        }, () => undefined)
      },
      subscribe(listener) {
        prefListeners.add(listener)
        return () => { prefListeners.delete(listener) }
      },
    },
    inputHooks: {
      chips: (current) => chipLanguages(prefs, current, suggestedLanguages(options.readingLanguage())),
      get coach() {
        if (!settings.coach) return undefined
        return async (draft: string, translation: string, target: LanguageCode) => {
          const ui = options.uiLanguage()
          const reply = await sendLearningMessage({ type: 'wt:learn-coach', requestId: createId(), draft, translation, target, ui })
          return reply.ok ? reply.tip ?? '' : ''
        }
      },
      used(code) {
        void recordLanguageUse(code, { host, slot: 'input' }).catch(() => undefined)
      },
    },
    dispose() {
      disposed = true
      // 扩展失效后存储监听可能已不可用：解除失败不影响其余清理
      for (const unwatch of [unwatchSettings, unwatchPrefs]) {
        try {
          unwatch()
        } catch {
          void 0
        }
      }
      setLearningMask(false)
      prefListeners.clear()
      highlighter?.dispose()
      gloss?.dispose()
      removeEventListener('pointermove', onPointer)
      cancelAnimationFrame(hoverFrame)
      hideCard()
    },
  }
}
