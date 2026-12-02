import type { MessageKey } from '../i18n/surface'
import {
  NO_SELECTION_ERROR,
  NOTHING_TO_TOGGLE_ERROR,
  SENSITIVE_FRAME_ERROR,
  TRANSLATION_PERMISSION_REMOVED_ERROR,
} from './messages'
import { SITE_SCOPE_BLOCKED_ERROR } from './site-scope'

const EXACT_ERROR_KEYS: Readonly<Record<string, MessageKey>> = {
  [SITE_SCOPE_BLOCKED_ERROR]: 'wtScopeBlocked',
  [SENSITIVE_FRAME_ERROR]: 'wtSensitiveFrameUnsupported',
  [NO_SELECTION_ERROR]: 'wtNoSelection',
  [NOTHING_TO_TOGGLE_ERROR]: 'wtNothingToToggle',
  [TRANSLATION_PERMISSION_REMOVED_ERROR]: 'wtTranslationPermissionRemoved',
  '选中文字过长（最多 6000 字）': 'wtSelectionTooLong',
  '暂不支持在嵌入框架中划词': 'wtFrameSelectionUnsupported',
  '嵌入页面暂不支持整页翻译，请在主页面操作': 'wtFramePageUnsupported',
  '总开关已关闭': 'wtAssistDisabled',
}

const FALLBACK_NON_ZH_CN_KEYS: Readonly<Record<string, MessageKey>> = {
  '页面已变化，请重新操作': 'wtPageChanged',
  '请先配置接口地址与模型': 'wtNotConfigured',
  '未授权访问站点': 'wtPermissionDenied',
  '未授权访问该接口地址': 'wtPermissionDenied',
  '当前页面不支持': 'stateUnavailable',
  '无痕窗口不启用模型功能': 'wtPageUnavailable',
}

export function localizeBackgroundError(error: string, t: (key: MessageKey) => string): string {
  const exact = EXACT_ERROR_KEYS[error]
  if (exact !== undefined) return t(exact)
  if (t('wtPageChanged') !== '页面已变化') {
    const fallback = FALLBACK_NON_ZH_CN_KEYS[error]
    if (fallback !== undefined) return t(fallback)
  }
  return error
}
