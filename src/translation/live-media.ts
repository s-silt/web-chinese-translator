import type { LanguageCode } from './language-catalog'
import type { CaptionVocabItem } from './media-vocab'

export type MediaAction = 'toggle' | 'pip' | 'transcript' | 'export' | 'bilingual' | 'font-increase' | 'font-decrease'
export type HudAction = MediaAction | 'ab-loop' | 'vocab-save'
export interface MediaResult {
  ok: boolean
  gestureRequired?: boolean
  markdown?: string
}
export interface MediaStatus {
  enabled: boolean
  pip: boolean
  transcript: boolean
}
export interface MediaController {
  status(): MediaStatus
  action(command: MediaAction): Promise<MediaResult>
}
export interface MediaLanguageHooks {
  readonly current: () => LanguageCode
  readonly chips: (current: LanguageCode) => readonly LanguageCode[]
  readonly pick: (code: LanguageCode) => void
  readonly subscribe?: (listener: () => void) => () => void
}
export type SaveMediaVocab = (item: CaptionVocabItem) => Promise<boolean> | boolean
export interface MediaHudLabels {
  start: string
  stop: string
  bilingual?: string
  translatedOnly?: string
  pip?: string
  minutes?: string
  copy?: string
  smaller?: string
  larger?: string
  loop?: string
  saveWord?: string
  savedWord?: string
}
