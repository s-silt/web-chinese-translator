export type MediaAction = 'toggle' | 'pip' | 'transcript' | 'export' | 'bilingual' | 'font-increase' | 'font-decrease'
export interface MediaResult { ok: boolean; gestureRequired?: boolean; markdown?: string }
export interface MediaStatus { enabled: boolean; pip: boolean; transcript: boolean }
export interface MediaController {
  status(): MediaStatus
  action(command: MediaAction): Promise<MediaResult>
}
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
}
