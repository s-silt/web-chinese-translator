/** 语言学习辅助的开关（与翻译设置分开存储，各页面与内容脚本直接读写）。 */
import { storage } from 'wxt/utils/storage'

export type GlossLevel = 'off' | 'basic' | 'advanced' | 'expert'
export const GLOSS_LEVELS: readonly GlossLevel[] = ['off', 'basic', 'advanced', 'expert']

export interface LearningSettings {
  /** 双语译文行毛玻璃遮罩 */
  readonly mask: boolean
  /** 难词微注档位 */
  readonly gloss: GlossLevel
  /** 输入翻译附带一句写作点拨 */
  readonly coach: boolean
  /** 生词跨页偶遇高亮（默认关闭，因 CSS.highlights 注册表对页面可见，需用户显式开启） */
  readonly vaultHighlight: boolean
}

export const DEFAULT_LEARNING_SETTINGS: LearningSettings = {
  mask: false,
  gloss: 'off',
  coach: false,
  vaultHighlight: false,
}

export function isGlossLevel(value: unknown): value is GlossLevel {
  return typeof value === 'string' && (GLOSS_LEVELS as readonly string[]).includes(value)
}

export function sanitizeLearningSettings(value: unknown): LearningSettings {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return DEFAULT_LEARNING_SETTINGS
  const v = value as Record<string, unknown>
  return {
    mask: v.mask === true,
    gloss: isGlossLevel(v.gloss) ? v.gloss : 'off',
    coach: v.coach === true,
    vaultHighlight: v.vaultHighlight === true,
  }
}

export const learningSettingsItem = /* @__PURE__ */ storage.defineItem<LearningSettings>('local:learningSettings', {
  fallback: DEFAULT_LEARNING_SETTINGS,
})

export async function getLearningSettings(): Promise<LearningSettings> {
  return sanitizeLearningSettings(await learningSettingsItem.getValue())
}

let queue: Promise<unknown> = Promise.resolve()

export function updateLearningSettings(patch: Partial<LearningSettings>): Promise<LearningSettings> {
  const next = queue.then(async () => {
    const value = sanitizeLearningSettings({ ...(await getLearningSettings()), ...patch })
    await learningSettingsItem.setValue(value)
    return value
  })
  queue = next.catch(() => undefined)
  return next
}

export function watchLearningSettings(callback: (value: LearningSettings) => void): () => void {
  return learningSettingsItem.watch((value) => callback(sanitizeLearningSettings(value)))
}
