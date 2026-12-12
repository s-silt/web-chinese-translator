/**
 * 输入翻译浮窗的学习扩展（纯 DOM，无 Vue）：
 * - 最近/钉选 3 语胶囊：1 次点击把本次草稿改译为该语言；
 * - 楼层语境跟随：回复帖子时检测周围楼层语种，与目标语言不同则给出可点提示；
 * - 写作点拨：替换完成后异步取一行（≤30 字）对比提示，不阻塞替换。
 */
import { LANGUAGE_CATALOG, type LanguageCode } from './language-catalog'
import { detectLanguage } from './language-detect'
import type { MessageKey, MessageParams } from '../i18n/surface'

export interface InputLearningHooks {
  /** 胶囊条语言（含当前语言） */
  chips(current: LanguageCode): readonly LanguageCode[]
  /** 写作点拨；未开启时为 undefined */
  readonly coach?: (draft: string, translation: string, target: LanguageCode) => Promise<string>
  /** 用户选了某种语言（记入最近使用与站点偏好） */
  used(code: LanguageCode): void
}

export const INPUT_LEARNING_CSS = `
.learn { display: flex; flex-direction: column; gap: 6px; margin-top: 6px; min-width: 0; }
.learn:empty { display: none; }
.chips { display: flex; flex-wrap: wrap; gap: 4px; }
.chip { font: inherit; font-size: 12px; line-height: 1.4; padding: 2px 10px; border-radius: 999px; border: 1px solid color-mix(in srgb, currentColor 22%, transparent); background: transparent; color: inherit; cursor: pointer; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.chip[aria-pressed="true"] { background: color-mix(in srgb, currentColor 12%, transparent); font-weight: 600; }
.chip:focus-visible, .context:focus-visible { outline: 2px solid currentColor; outline-offset: 1px; }
.context { font: inherit; font-size: 12px; text-align: start; padding: 4px 8px; border-radius: 6px; border: 1px dashed color-mix(in srgb, currentColor 30%, transparent); background: transparent; color: inherit; cursor: pointer; overflow-wrap: anywhere; }
.tip { font-size: 12px; opacity: 0.8; overflow-wrap: anywhere; unicode-bidi: plaintext; }
`

const CONTEXT_SELECTOR =
  'article, [role="article"], [role="comment"], li, [data-testid*="comment" i], [class*="comment" i], [class*="message" i], [class*="post" i]'
const CONTEXT_MAX = 1200
const CONTEXT_MARGIN = 4

/** 回复框周围楼层的语种：沿祖先找到帖子/评论容器，取容器内输入框以外的文字 */
export function contextLanguageOf(field: Element): LanguageCode | undefined {
  let container: Element | null = field.parentElement
  for (let depth = 0; container !== null && depth < 8; depth += 1, container = container.parentElement) {
    const text = textOutside(container, field)
    if (text.length >= 40) {
      const detected = detectLanguage(text)
      return detected.margin >= CONTEXT_MARGIN ? detected.language : undefined
    }
    if (container.matches(CONTEXT_SELECTOR) && depth >= 2) break
  }
  return undefined
}

function textOutside(container: Element, field: Element): string {
  const doc = container.ownerDocument
  const walker = doc.createTreeWalker(container, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement
      if (
        parent === null ||
        field.contains(node) ||
        parent.closest('script,style,noscript,[contenteditable="true"],textarea,input,[data-wt-root]') !== null
      )
        return NodeFilter.FILTER_REJECT
      return NodeFilter.FILTER_ACCEPT
    },
  })
  let out = ''
  for (let node = walker.nextNode(); node !== null && out.length < CONTEXT_MAX; node = walker.nextNode())
    out += ` ${node.nodeValue ?? ''}`
  return out.replace(/\s+/g, ' ').trim().slice(0, CONTEXT_MAX)
}

export interface InputLearningState {
  readonly field: Element
  readonly original: string
  readonly inserted: string
  readonly language: LanguageCode
  /** 用户界面语言，用于胶囊副标 */
  readonly uiLanguage: keyof (typeof LANGUAGE_CATALOG)['en']['names']
}

export interface InputLearningExtras {
  readonly element: HTMLElement
  render(state: InputLearningState, still: () => boolean): void
  clear(): void
}

export function createInputLearningExtras(
  hooks: InputLearningHooks,
  t: (key: MessageKey, params?: MessageParams) => string,
  switchTo: (code: LanguageCode) => void,
): InputLearningExtras {
  const element = document.createElement('div')
  element.className = 'learn'
  element.dataset.action = 'learning'
  let token = 0

  function chipButton(
    code: LanguageCode,
    current: LanguageCode,
    ui: InputLearningState['uiLanguage'],
  ): HTMLButtonElement {
    const info = LANGUAGE_CATALOG[code]
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'chip'
    button.dataset.lang = code
    button.lang = code
    button.dir = 'auto'
    button.textContent = info.autonym
    button.title = info.names[ui]
    button.setAttribute('aria-pressed', String(code === current))
    button.addEventListener('click', (event) => {
      if (!event.isTrusted || code === current) return
      hooks.used(code)
      switchTo(code)
    })
    return button
  }

  return {
    element,
    render(state, still) {
      const current = ++token
      element.textContent = ''
      const chips = document.createElement('div')
      chips.className = 'chips'
      chips.setAttribute('role', 'group')
      chips.setAttribute('aria-label', t('wtLearnRecentLanguages'))
      for (const code of hooks.chips(state.language)) chips.append(chipButton(code, state.language, state.uiLanguage))
      element.append(chips)
      const context = contextLanguageOf(state.field)
      if (context !== undefined && context !== state.language) {
        const name = LANGUAGE_CATALOG[context].autonym
        const hint = document.createElement('button')
        hint.type = 'button'
        hint.className = 'context'
        hint.dataset.action = 'context-language'
        hint.dataset.lang = context
        hint.textContent = t('wtLearnContextHint', { name })
        hint.addEventListener('click', (event) => {
          if (!event.isTrusted) return
          hooks.used(context)
          switchTo(context)
        })
        element.append(hint)
      }
      const coach = hooks.coach
      if (coach === undefined) return
      const tip = document.createElement('div')
      tip.className = 'tip'
      tip.dataset.action = 'coach-tip'
      tip.setAttribute('role', 'status')
      element.append(tip)
      void coach(state.original, state.inserted, state.language).then(
        (text) => {
          if (current !== token || !still() || text === '') {
            if (current === token && text === '') tip.remove()
            return
          }
          tip.textContent = `💡 ${text}`
        },
        () => {
          if (current === token) tip.remove()
        },
      )
    },
    clear() {
      token += 1
      element.textContent = ''
    },
  }
}
