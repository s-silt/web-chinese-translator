/** 语言学习消息：内容脚本 ↔ 后台。与翻译消息分开校验、分开监听。 */
import { browser } from 'wxt/browser'
import { isLanguageCode, type LanguageCode } from './language-catalog'
import type { LanguagePreferences, LanguageSlot } from './language-preferences'
import type { GlossItem } from './learning-prompts'
import { isGlossLevel, type GlossLevel } from './learning-settings'
import { sanitizeVocabInput, type VocabEntry, type VocabHint, type VocabInput } from './vocab-vault'

export const GLOSS_MAX_PARAGRAPHS = 6
export const GLOSS_MAX_CHARS = 1200

export type LearningMessage =
  | { type: 'wt:learn-vault-add'; entry: VocabInput }
  | { type: 'wt:learn-vault-hints' }
  | { type: 'wt:learn-vault-detail'; term: string }
  | { type: 'wt:learn-vault-seen'; term: string }
  | { type: 'wt:learn-lang-use'; code: LanguageCode; slot?: LanguageSlot; host?: string }
  | { type: 'wt:learn-gloss'; requestId: string; level: Exclude<GlossLevel, 'off'>; paragraphs: string[] }
  | {
      type: 'wt:learn-coach'
      requestId: string
      draft: string
      translation: string
      target: LanguageCode
      ui: LanguageCode
    }

export type LearningReply =
  | {
      ok: true
      entry?: VocabEntry
      hints?: VocabHint[]
      hint?: VocabHint
      prefs?: LanguagePreferences
      glosses?: GlossItem[][]
      tip?: string
    }
  | { ok: false; error: string; disconnected?: true }

const REQUEST_ID = /^[A-Za-z0-9_-]{1,64}$/
const HOST = /^[a-z0-9.-]{1,253}$/
const text = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.trim() !== '' && value.length <= max

export function parseLearningMessage(value: unknown): LearningMessage | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const v = value as Record<string, unknown>
  switch (v.type) {
    case 'wt:learn-vault-add': {
      const entry = sanitizeVocabInput(v.entry)
      return entry === undefined ? undefined : { type: v.type, entry }
    }
    case 'wt:learn-vault-hints':
      return { type: v.type }
    case 'wt:learn-vault-detail':
      return text(v.term, 64) ? { type: v.type, term: v.term } : undefined
    case 'wt:learn-vault-seen':
      return text(v.term, 64) ? { type: v.type, term: v.term } : undefined
    case 'wt:learn-lang-use': {
      if (!isLanguageCode(v.code)) return undefined
      if (v.slot !== undefined && v.slot !== 'reading' && v.slot !== 'input') return undefined
      if (v.host !== undefined && (typeof v.host !== 'string' || !HOST.test(v.host))) return undefined
      return {
        type: v.type,
        code: v.code,
        ...(v.slot === undefined ? {} : { slot: v.slot }),
        ...(typeof v.host === 'string' ? { host: v.host } : {}),
      }
    }
    case 'wt:learn-gloss': {
      const paragraphs = v.paragraphs
      if (!REQUEST_ID.test(String(v.requestId)) || !isGlossLevel(v.level) || v.level === 'off') return undefined
      if (!Array.isArray(paragraphs) || paragraphs.length === 0 || paragraphs.length > GLOSS_MAX_PARAGRAPHS)
        return undefined
      if (!paragraphs.every((p) => text(p, GLOSS_MAX_CHARS))) return undefined
      return { type: v.type, requestId: String(v.requestId), level: v.level, paragraphs: paragraphs as string[] }
    }
    case 'wt:learn-coach':
      if (!REQUEST_ID.test(String(v.requestId)) || !text(v.draft, 2000) || !text(v.translation, 4000)) return undefined
      if (!isLanguageCode(v.target) || !isLanguageCode(v.ui)) return undefined
      return {
        type: v.type,
        requestId: String(v.requestId),
        draft: v.draft,
        translation: v.translation,
        target: v.target,
        ui: v.ui,
      }
    default:
      return undefined
  }
}

export async function sendLearningMessage(message: LearningMessage): Promise<LearningReply> {
  try {
    const reply = (await browser.runtime.sendMessage(message)) as LearningReply | undefined
    return reply ?? { ok: false, error: 'no reply', disconnected: true }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error), disconnected: true }
  }
}
