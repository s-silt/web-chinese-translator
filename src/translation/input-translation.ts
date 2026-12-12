import {
  isChatEditorCandidate,
  isChatPlainEditor,
  readChatDraft,
  type ChatReplacementRequest,
  type ChatReplacementStatus,
} from './chat-input'
import { copySelectionText } from './clipboard'
import { INPUT_AUTO_REPLACE_DELAY_DEFAULT, isInputAutoReplaceDelay, type InputReplaceMode } from './input-replace-mode'
import {
  isDiscordPlainEditor,
  readDiscordDraft,
  type DiscordReplacementRequest,
  type DiscordReplacementStatus,
} from './discord-input'
import { createId } from './id'
import type { LiveTranslationOptions, LiveTranslationWatcher } from './live-translation'
import {
  isNativeVideoChatEditor,
  nativeVideoChatKind,
  planNativeVideoChatDraft,
  readNativeVideoChatDraft,
} from './video-chat-input'
import { formatHotkey, matchesHotkey } from './input-hotkey'
import { DEFAULT_INPUT_TRIGGER_HOTKEY, type InputTriggerMode } from './preferences-extra'
import type { TranslationReply } from './messages'
import { closestComposed } from './sites'
import {
  isCandidateDraft,
  isTargetLanguage,
  TARGET_LANGUAGES,
  TARGET_LANGUAGE_NATIVE_LABEL,
  type SourceLanguage,
  type TargetLanguage,
} from './target-language'
import {
  applySurfacePreferences,
  createCopyFeedbackTimer,
  createProgressIndicator,
  createShadowHost,
  createSurfaceExit,
  DEFAULT_SURFACE_PREFERENCES,
  SURFACE_CSS,
  syncSurfaceVisibility,
} from './ui-surface'

export { isCandidateDraft } from './target-language'
import { createInputLearningExtras, INPUT_LEARNING_CSS, type InputLearningHooks } from './learning-input-coach'
import type { UiLanguage } from '../shared/locale'

export interface InputTranslationWatcher extends LiveTranslationWatcher {
  translateAndReplace(): boolean
}

export interface InputTranslationOptions extends Omit<LiveTranslationOptions, 'translate'> {
  readonly translate: (
    texts: string[],
    requestId: string,
    manualInput?: boolean,
    inputTargetLanguage?: TargetLanguage,
  ) => Promise<TranslationReply<'wt:translate'>>
  readonly autoPreview?: () => boolean
  readonly sourceLanguage?: () => SourceLanguage
  readonly targetLanguage?: () => TargetLanguage
  /** 语言学习：胶囊条、楼层语境与写作点拨 */
  readonly learning?: InputLearningHooks
  readonly uiLanguage?: () => UiLanguage
  readonly replaceKey?: () => string
  readonly replaceMode?: () => InputReplaceMode
  readonly autoReplaceDelayMs?: () => number
  readonly triggerMode?: () => InputTriggerMode
  readonly triggerHotkey?: () => string
  replaceDiscordInput?: (request: DiscordReplacementRequest) => Promise<DiscordReplacementStatus>
  replaceChatInput?: (request: ChatReplacementRequest) => Promise<ChatReplacementStatus>
}

const DEBOUNCE_MS = 600

const RICH_EDITOR_SELECTOR =
  '.ProseMirror,[data-lexical-editor],[data-slate-editor],.DraftEditor-root,.ql-editor,.ck-editor,.ck-editor__editable,.mce-content-body,.monaco-editor,.cm-editor,.CodeMirror'

const SENSITIVE_AUTOCOMPLETE = /^(?:username|current-password|new-password|one-time-code|cc-[a-z-]+)$/i
const SENSITIVE_METADATA_PATTERN =
  /(?:(?<![a-z\d])(?:(?:pass(?:word|code|phrase)?|pwd|pin)(?:\d{1,3})?(?![a-z\d])|(?:token|secret|api[-_\s]?key|private[-_\s]?key|access[-_\s]?key|auth(?:entication)?[-_\s]?(?:code|key|token)?|otp|totp|2fa|mfa|verif(?:y|ication)[-_\s]?code|security[-_\s]?code|card[-_\s]?(?:number|no|num)|credit[-_\s]?card|debit[-_\s]?card|cvv|cvc|csc|pin[-_\s]?code|ssn|tax[-_\s]?id|bank[-_\s]?account|routing[-_\s]?number|iban|swift|mnemonic|(?:seed|recovery)[-_\s]?phrase)(?![a-z\d]))|密码|口令|密钥|秘钥|私钥|令牌|验证码|动态码|安全码|校验码|银行卡|信用卡|卡号|身份证|社保|支付密码|助记词|密碼|密鑰|金鑰|權杖|驗證碼|動態碼|校驗碼|銀行卡|卡號|安全碼|身分證|護照|支付密碼|助記詞|私鑰|パスワード|暗証番号|トークン|シークレット|秘密鍵|APIキー|認証コード|確認コード|ワンタイム|セキュリティコード|カード番号|クレジットカード|口座番号|비밀번호|패스워드|암호|토큰|인증번호|인증코드|보안코드|카드번호|신용카드|비밀키|개인키|니모닉)/i
const CAMEL_SENSITIVE_PATTERN =
  /(?<=[a-z])(?:Pass(?:word|code|phrase)?|Pwd|Token|Secret|ApiKey|PrivateKey|AccessKey|Auth(?:entication)?(?:Code|Key|Token)?|Otp|Totp|Mfa|Verif(?:y|ication)Code|SecurityCode|Card(?:Number|No|Num)|CreditCard|DebitCard|Pin(?:Code)?|TaxId|BankAccount|RoutingNumber|Mnemonic|(?:Seed|Recovery)Phrase)(?![a-z])/
const parentElGetter =
  typeof Node !== 'undefined' ? Object.getOwnPropertyDescriptor(Node.prototype, 'parentElement')?.get : undefined
const formElementsGetter =
  typeof HTMLFormElement !== 'undefined'
    ? Object.getOwnPropertyDescriptor(HTMLFormElement.prototype, 'elements')?.get
    : undefined
const nativeGetAttr = typeof Element !== 'undefined' ? Element.prototype.getAttribute : undefined
const nativeHasAttr = typeof Element !== 'undefined' ? Element.prototype.hasAttribute : undefined
const nativeMatches = typeof Element !== 'undefined' ? Element.prototype.matches : undefined
const nativeQuerySelector = typeof Element !== 'undefined' ? Element.prototype.querySelector : undefined
const getParentEl = (node: Node): Element | null =>
  parentElGetter ? parentElGetter.call(node) : node.parentNode instanceof Element ? node.parentNode : null
const elAttr = (el: Element, name: string): string | null =>
  nativeGetAttr ? nativeGetAttr.call(el, name) : el.getAttribute(name)
const elHasAttr = (el: Element, name: string): boolean =>
  nativeHasAttr ? nativeHasAttr.call(el, name) : el.hasAttribute(name)
const elMatches = (el: Element, sel: string): boolean => {
  try {
    return nativeMatches ? nativeMatches.call(el, sel) : el.matches(sel)
  } catch {
    return false
  }
}
const elQuery = (el: Element, sel: string): Element | null => {
  try {
    return nativeQuerySelector ? nativeQuerySelector.call(el, sel) : el.querySelector(sel)
  } catch {
    return null
  }
}
const assignedSlotGetter =
  typeof Element !== 'undefined' ? Object.getOwnPropertyDescriptor(Element.prototype, 'assignedSlot')?.get : undefined
const nativeGetRootNode = typeof Node !== 'undefined' ? Node.prototype.getRootNode : undefined
const hasSensitiveMeta = (text: string): boolean => {
  if (SENSITIVE_METADATA_PATTERN.test(text) || CAMEL_SENSITIVE_PATTERN.test(text)) return true
  const split = text.replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/(?<=[A-Z])(?=[A-Z][a-z])/g, ' ')
  return split !== text && SENSITIVE_METADATA_PATTERN.test(split)
}

const PLAIN_EDITABLE_CHILD_TAGS = new Set(['BR', 'DIV', 'P', 'SPAN'])
const PLAIN_EDITABLE_ALLOWED_ATTRS = new Set(['dir', 'lang', 'style'])

export const INPUT_POPOVER_CSS = `${SURFACE_CSS}
.popover { box-sizing: border-box; position: fixed; z-index: 2147483647; max-width: min(400px,calc(100vw - 16px)); min-width: min(240px,calc(100vw - 16px)); max-height: min(480px,calc(100vh - 16px)); overflow: auto; padding: 12px; font: 13px/1.5 var(--gcn-font); color: var(--gcn-fg); background: var(--wt-surface); border: 1px solid var(--gcn-surface-border); border-radius: var(--gcn-radius-overlay); box-shadow: var(--gcn-shadow-overlay); pointer-events: auto; }
:host([data-style='glass']) .popover { backdrop-filter: blur(var(--gcn-surface-blur)); -webkit-backdrop-filter: blur(var(--gcn-surface-blur)); }
.header { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
.input-logo { width: 24px; height: 24px; flex: none; border-radius: 6px; }
.title { flex: 1; min-width: 0; overflow-wrap: anywhere; font-size: 12px; font-weight: 600; }
.close { box-sizing: border-box; flex: none; min-width: var(--gcn-control-sm); min-height: var(--gcn-control-sm); padding: 0 4px; font: inherit; color: var(--gcn-fg-muted); cursor: pointer; background: transparent; border: 1px solid var(--gcn-border); border-radius: var(--gcn-radius); }
.close:hover { background: var(--gcn-btn-hover-bg); }
.status { max-height: clamp(48px,40vh,240px); overflow: auto; font-size: 14px; line-height: 1.6; white-space: pre-wrap; overflow-wrap: anywhere; }
.status.is-error { color: var(--gcn-danger-fg); font-size: 13px; }
.actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 12px; }
.actions:empty { display: none; }
.actions button { box-sizing: border-box; max-width: 100%; min-width: 0; min-height: var(--gcn-control-md); padding: 4px 12px; font: inherit; font-size: 12px; color: var(--gcn-btn-fg); background: var(--gcn-btn-bg); border: 1px solid var(--gcn-btn-border); border-radius: var(--gcn-radius); cursor: pointer; overflow-wrap: anywhere; }
.actions button:hover:not(:disabled) { background: var(--gcn-btn-hover-bg); }
.lang-select { box-sizing: border-box; max-width: 100%; min-height: var(--gcn-control-md); font: inherit; color: var(--gcn-btn-fg); background: var(--gcn-btn-bg); border: 1px solid var(--gcn-btn-border); border-radius: var(--gcn-radius); }
.lang-select:focus-visible { outline: 2px solid var(--gcn-focus); outline-offset: 2px; }
.actions button[data-action='replace'] { color: var(--gcn-primary-fg); background: var(--gcn-primary-bg); border-color: var(--gcn-primary-border); font-weight: 600; }
.actions button[data-action='replace']:hover:not(:disabled) { background: var(--gcn-primary-hover-bg); }
.actions button:disabled { color: var(--gcn-fg-disabled); background: var(--gcn-bg-disabled); cursor: default; }
.popover button.is-key-focus:focus { outline: 2px solid var(--gcn-focus); outline-offset: 2px; }
.auto-hint { flex-basis: 100%; font-size: 12px; font-variant-numeric: tabular-nums; color: var(--gcn-fg-muted); }
`

type EditableElement = HTMLInputElement | HTMLTextAreaElement | HTMLElement

function isTextControl(node: Element): node is HTMLInputElement | HTMLTextAreaElement {
  if (node instanceof HTMLTextAreaElement) return true
  if (node instanceof HTMLInputElement) {
    // 网页里的搜索框按普通文本处理；网址、邮箱、数字等格式化字段译了反而不能用
    const rawAttr = (node.getAttribute('type') ?? '').trim().toLowerCase()
    if (rawAttr !== '' && rawAttr !== 'text' && rawAttr !== 'search') return false
    return node.type === 'text' || node.type === 'search' || node.type === ''
  }
  return false
}

function isPlainContentEditable(node: Element): node is HTMLElement {
  if (!(node instanceof HTMLElement)) return false
  const attr = elAttr(node, 'contenteditable')
  if (attr === null) {
    if (!node.isContentEditable) return false
  } else {
    const normalized = attr.toLowerCase()
    if (normalized !== '' && normalized !== 'true' && normalized !== 'plaintext-only') return false
  }
  if (closestComposed(node, RICH_EDITOR_SELECTOR) !== null) return false
  const walker = node.ownerDocument.createTreeWalker(node, NodeFilter.SHOW_ELEMENT)
  for (let current = walker.nextNode(); current !== null; current = walker.nextNode()) {
    if (!(current instanceof Element)) continue
    if (!PLAIN_EDITABLE_CHILD_TAGS.has(current.tagName)) return false
    for (let i = 0; i < current.attributes.length; i += 1) {
      const attrName = current.attributes[i]?.name.toLowerCase() ?? ''
      if (!PLAIN_EDITABLE_ALLOWED_ATTRS.has(attrName)) return false
    }
  }
  return true
}

function collectLabelsText(element: HTMLElement): string {
  const parts: string[] = []
  const push = (val: string | null | undefined): void => {
    if (typeof val === 'string' && val.trim() !== '') parts.push(val.trim())
  }
  push(elAttr(element, 'name'))
  push(elAttr(element, 'id'))
  push(elAttr(element, 'placeholder'))
  push(elAttr(element, 'aria-label'))
  push(elAttr(element, 'title'))
  const labelledBy = elAttr(element, 'aria-labelledby')
  if (labelledBy !== null && labelledBy.trim() !== '') {
    const root = element.getRootNode()
    const scope: Document | ShadowRoot | null = root instanceof Document || root instanceof ShadowRoot ? root : null
    for (const id of labelledBy.trim().split(/\s+/)) {
      const labelEl = scope?.getElementById(id) ?? element.ownerDocument.getElementById(id)
      push(labelEl?.textContent)
    }
  }
  if ('labels' in element) {
    const labels = (element as HTMLInputElement | HTMLTextAreaElement).labels
    if (labels !== null && labels !== undefined) {
      for (let i = 0; i < labels.length; i += 1) {
        push(labels[i]?.textContent)
      }
    }
  }
  const parentLabel = closestComposed(element, 'label')
  if (parentLabel !== null) push(parentLabel.textContent)
  const id = elAttr(element, 'id') ?? ''
  if (id !== '') {
    try {
      const root = element.getRootNode()
      const scope: Document | ShadowRoot =
        root instanceof Document || root instanceof ShadowRoot ? root : element.ownerDocument
      const selector = `label[for="${CSS.escape(id)}"]`
      const explicitLabel = scope.querySelector(selector) ?? element.ownerDocument.querySelector(selector)
      push(explicitLabel?.textContent)
    } catch {
      void 0
    }
  }
  return parts.join(' ')
}

export function isSensitiveField(element: HTMLElement): boolean {
  if (closestComposed(element, '[data-sensitive],[data-wt-root]') !== null) return true
  const elWin = element.ownerDocument?.defaultView
  let sec = ''
  try {
    const cs = elWin?.getComputedStyle?.(element) as (CSSStyleDeclaration & { webkitTextSecurity?: string }) | undefined
    sec = (cs?.webkitTextSecurity || cs?.getPropertyValue('-webkit-text-security') || '').trim().toLowerCase()
  } catch {
    /* ignore */
  }
  if (!sec) {
    sec = (
      elAttr(element, 'style')?.match(
        /-webkit-text-security\s*:\s*([a-z-]+)(?![\s\S]*-webkit-text-security\s*:)/i,
      )?.[1] ?? ''
    ).toLowerCase()
  }
  if (sec === 'disc' || sec === 'circle' || sec === 'square') return true
  const autoComplete = (elAttr(element, 'autocomplete') ?? '').trim().toLowerCase()
  if (autoComplete !== '') {
    const tokens = autoComplete.split(/\s+/)
    if (tokens.some((token) => SENSITIVE_AUTOCOMPLETE.test(token))) return true
  }
  const metadata = collectLabelsText(element)
  if (metadata !== '' && hasSensitiveMeta(metadata)) return true
  const forms: Element[] = []
  const ownerForm = element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement ? element.form : null
  if (ownerForm !== null) forms.push(ownerForm)
  const ancestorForm = closestComposed(element, 'form')
  if (ancestorForm !== null && ancestorForm !== ownerForm) forms.push(ancestorForm)
  for (const form of forms) {
    if (!(form instanceof HTMLElement)) continue
    if (closestComposed(form, '[data-sensitive],[data-wt-root]') !== null) return true
    if (elQuery(form, 'input[type="password" i]') !== null) return true
    if (form instanceof HTMLFormElement) {
      const controls = formElementsGetter ? formElementsGetter.call(form) : form.elements
      if (Array.from(controls).some((el) => el instanceof HTMLInputElement && el.type.toLowerCase() === 'password')) {
        return true
      }
    }
    const formMeta = [elAttr(form, 'name'), elAttr(form, 'id'), elAttr(form, 'action'), elAttr(form, 'aria-label')]
      .filter((v): v is string => typeof v === 'string' && v !== '')
      .join(' ')
    if (formMeta !== '' && hasSensitiveMeta(formMeta)) return true
  }
  return false
}

function isHiddenByStyle(el: Element, self = true): boolean {
  if (elHasAttr(el, 'hidden') || elHasAttr(el, 'inert') || elAttr(el, 'aria-hidden') === 'true') return true
  const win = el.ownerDocument?.defaultView
  if (win && typeof win.getComputedStyle === 'function') {
    try {
      const cs = win.getComputedStyle(el) as CSSStyleDeclaration & { contentVisibility?: string }
      return cs.display === 'none' || cs.contentVisibility === 'hidden' || (self && cs.visibility === 'hidden')
    } catch {
      // Fallback to inline styles below when getComputedStyle fails
    }
  }
  return el instanceof HTMLElement && (el.style.display === 'none' || (self && el.style.visibility === 'hidden'))
}

export function isHiddenOrDisabled(element: HTMLElement): boolean {
  if (!element.isConnected) return true
  if (
    closestComposed(element, '[hidden],[inert],[aria-hidden="true"],[aria-disabled="true"],[aria-readonly="true"]') !==
    null
  ) {
    return true
  }
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
    if (element.disabled || element.readOnly || elMatches(element, ':disabled')) return true
  } else if (elMatches(element, ':disabled')) {
    return true
  }
  const queue: Element[] = [element]
  const seen = new Set<Element>()
  for (let i = 0; i < queue.length; i += 1) {
    if (seen.size >= 4096) return true
    const cur = queue[i]!
    if (seen.has(cur)) continue
    seen.add(cur)
    if (isHiddenByStyle(cur, cur === element)) return true
    const slot = assignedSlotGetter ? assignedSlotGetter.call(cur) : cur.assignedSlot
    if (slot instanceof Element) queue.push(slot)
    const p = getParentEl(cur)
    if (p !== null) queue.push(p)
    else {
      const root = nativeGetRootNode ? nativeGetRootNode.call(cur) : cur.getRootNode()
      if (root instanceof ShadowRoot && root.host instanceof Element) queue.push(root.host)
    }
  }
  return false
}

function resolveEditableField(target: EventTarget | null): EditableElement | undefined {
  let node: Node | null = target instanceof Node ? target : null
  while (node !== null && !(node instanceof Element)) {
    node = node.parentNode
  }
  if (!(node instanceof Element)) return undefined
  if (closestComposed(node, '[data-wt-root]') !== null) return undefined
  if (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement) {
    if (!isTextControl(node)) return undefined
    if (isHiddenOrDisabled(node) || isSensitiveField(node)) return undefined
    if (closestComposed(node, RICH_EDITOR_SELECTOR) !== null) return undefined
    return node
  }
  let current: Element | null = node
  const seen = new Set<Element>()
  while (current !== null && !seen.has(current)) {
    seen.add(current)
    if (current instanceof HTMLElement && elHasAttr(current, 'contenteditable')) {
      const ce = (elAttr(current, 'contenteditable') ?? '').toLowerCase()
      if (ce === 'false') return undefined
      if (ce === '' || ce === 'true' || ce === 'plaintext-only') break
    }
    const parent = getParentEl(current)
    if (parent !== null) {
      current = parent
    } else {
      const rootNode = current.getRootNode()
      current = rootNode instanceof ShadowRoot ? rootNode.host : null
    }
  }
  const editableCandidate =
    current instanceof HTMLElement && elHasAttr(current, 'contenteditable')
      ? current
      : node instanceof HTMLElement && node.isContentEditable
        ? node
        : undefined
  if (editableCandidate === undefined) return undefined
  if (isHiddenOrDisabled(editableCandidate) || isSensitiveField(editableCandidate)) return undefined
  if (isDiscordPlainEditor(editableCandidate)) return editableCandidate
  if (isChatPlainEditor(editableCandidate)) return editableCandidate
  if (isNativeVideoChatEditor(editableCandidate)) return editableCandidate
  if (nativeVideoChatKind(editableCandidate) !== undefined) return undefined
  if (!isPlainContentEditable(editableCandidate)) return undefined
  return editableCandidate
}

function isCurrentEditable(field: EditableElement): boolean {
  return resolveEditableField(field) === field
}

function elementIsHiddenShallow(el: HTMLElement): boolean {
  return (
    el.hidden ||
    (el as HTMLElement & { inert?: boolean }).inert === true ||
    elAttr(el, 'aria-hidden') === 'true' ||
    elAttr(el, 'aria-disabled') === 'true' ||
    elAttr(el, 'aria-readonly') === 'true' ||
    isHiddenByStyle(el)
  )
}

function readPlainEditableWithHidden(element: HTMLElement): { text: string; skippedHidden: boolean } {
  let result = ''
  let skippedHidden = false
  type Frame =
    { readonly kind: 'visit'; readonly node: Node } | { readonly kind: 'block-end'; readonly node: HTMLElement }
  const stack: Frame[] = []
  for (let i = element.childNodes.length - 1; i >= 0; i--) stack.push({ kind: 'visit', node: element.childNodes[i]! })
  while (stack.length > 0) {
    const frame = stack.pop()!
    if (frame.kind === 'block-end') {
      if (frame.node.nextSibling !== null && !result.endsWith('\n')) result += '\n'
      continue
    }
    const node = frame.node
    if (node instanceof Text) {
      result += node.data
    } else if (node instanceof HTMLElement) {
      if (elementIsHiddenShallow(node)) {
        skippedHidden = true
        continue
      }
      if (node.tagName === 'BR') {
        result += '\n'
      } else {
        const isInline = node.tagName === 'SPAN'
        if (!isInline && result !== '' && !result.endsWith('\n')) result += '\n'
        if (!isInline) stack.push({ kind: 'block-end', node })
        for (let i = node.childNodes.length - 1; i >= 0; i--) stack.push({ kind: 'visit', node: node.childNodes[i]! })
      }
    }
  }
  return { text: result, skippedHidden }
}

function readPlainEditable(element: HTMLElement): string {
  return readPlainEditableWithHidden(element).text
}

function readFieldValue(field: EditableElement): string {
  if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) {
    return field.value
  }
  if (isDiscordPlainEditor(field)) return readDiscordDraft(field)
  if (isChatPlainEditor(field)) return readChatDraft(field)
  if (isNativeVideoChatEditor(field)) return readNativeVideoChatDraft(field)
  return readPlainEditable(field)
}

function setNativeControlValue(control: HTMLInputElement | HTMLTextAreaElement, nextValue: string): void {
  const proto = control instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'value')
  if (descriptor?.set !== undefined) {
    descriptor.set.call(control, nextValue)
  } else {
    control.value = nextValue
  }
}

function moveCaretToEnd(field: EditableElement): void {
  try {
    if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) {
      const len = field.value.length
      field.setSelectionRange(len, len)
      return
    }
    const selection = window.getSelection()
    if (selection === null) return
    const range = document.createRange()
    range.selectNodeContents(field)
    range.collapse(false)
    selection.removeAllRanges()
    selection.addRange(range)
  } catch {
    void 0
  }
}

function applyFieldReplacement(
  field: EditableElement,
  expectedBefore: string,
  nextValue: string,
  canProceed?: () => boolean,
  popoverHost?: Element,
): 'ok' | 'changed' | 'canceled' | 'failed' | 'failed-modified' {
  if (!isCurrentEditable(field)) return 'failed'
  if (readFieldValue(field) !== expectedBefore) return 'changed'

  const normalizedNext = nextValue.replace(/\r\n?/g, '\n')
  const nativeVideoField: HTMLElement | undefined =
    field instanceof HTMLElement && isNativeVideoChatEditor(field) ? field : undefined
  const plan =
    nativeVideoField !== undefined && planNativeVideoChatDraft(expectedBefore) !== undefined
      ? planNativeVideoChatDraft(normalizedNext)
      : undefined
  if (nativeVideoField !== undefined && plan === undefined) return 'failed'
  if (
    !(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) &&
    !isDiscordPlainEditor(field) &&
    !isChatPlainEditor(field) &&
    nativeVideoField === undefined &&
    readPlainEditableWithHidden(field).skippedHidden
  ) {
    return 'failed'
  }
  if (field instanceof HTMLInputElement && normalizedNext.includes('\n')) return 'failed'

  const beforeInput = new InputEvent('beforeinput', {
    bubbles: true,
    cancelable: true,
    composed: true,
    inputType: 'insertReplacementText',
    data: normalizedNext,
  })
  const allowed = field.dispatchEvent(beforeInput)
  if (!allowed || beforeInput.defaultPrevented || canProceed?.() === false) return 'canceled'
  if (!isCurrentEditable(field)) return 'failed'
  if (
    !(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) &&
    !isDiscordPlainEditor(field) &&
    !isChatPlainEditor(field) &&
    nativeVideoField === undefined
  ) {
    const afterBeforeInput = readPlainEditableWithHidden(field)
    if (afterBeforeInput.skippedHidden) return 'failed'
    if (afterBeforeInput.text !== expectedBefore) return 'changed'
  }
  if (readFieldValue(field) !== expectedBefore) return 'changed'

  if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) {
    setNativeControlValue(field, normalizedNext)
  } else if (nativeVideoField !== undefined && plan !== undefined) {
    const field = nativeVideoField
    let wrote = false
    const getSelectionForField = (): Selection | null => {
      const root = field.getRootNode()
      const shadowSelection =
        root instanceof ShadowRoot
          ? (root as ShadowRoot & { getSelection?: () => Selection | null }).getSelection?.()
          : undefined
      return shadowSelection ?? field.ownerDocument.getSelection()
    }
    const canEdit = (): boolean => {
      if (!isCurrentEditable(field) || deepActiveElement(field.ownerDocument) !== field) return false
      const currentSelection = getSelectionForField()
      return (
        currentSelection !== null &&
        field.contains(currentSelection.anchorNode) &&
        field.contains(currentSelection.focusNode)
      )
    }
    const edit = (command: string, value?: string): boolean => {
      if (canProceed?.() === false || !canEdit()) return false
      const ok = field.ownerDocument.execCommand(command, false, value)
      if (ok) wrote = true
      return ok
    }
    const failure = (): 'canceled' | 'failed' | 'failed-modified' => {
      const canceled = canProceed?.() === false
      if (readNativeVideoChatDraft(field) === expectedBefore) return canceled ? 'canceled' : 'failed'
      if (wrote && canEdit()) {
        try {
          field.ownerDocument.execCommand('undo', false)
        } catch {
          void 0
        }
      }
      if (readNativeVideoChatDraft(field) === expectedBefore) return canceled ? 'canceled' : 'failed'
      return 'failed-modified'
    }
    try {
      if (
        (plan.lines.length > 1 || plan.trailingBreaks > 0) &&
        typeof field.ownerDocument.queryCommandSupported === 'function' &&
        !field.ownerDocument.queryCommandSupported('insertLineBreak')
      ) {
        return failure()
      }
      field.focus({ preventScroll: true })
      if (canProceed?.() === false || !isCurrentEditable(field)) return failure()
      if (readFieldValue(field) !== expectedBefore) return 'changed'
      const selection = getSelectionForField()
      if (selection === null || typeof field.ownerDocument.execCommand !== 'function') return failure()
      const range = field.ownerDocument.createRange()
      range.selectNodeContents(field)
      selection.removeAllRanges()
      selection.addRange(range)
      if (plan.lines.length === 1 && plan.trailingBreaks === 0) {
        if (!edit('insertText', normalizedNext)) return failure()
      } else {
        if (!edit('delete')) return failure()
        const first = plan.lines[0] ?? ''
        if (first !== '' && !edit('insertText', first)) return failure()
        for (const line of plan.lines.slice(1)) {
          if (!edit('insertLineBreak')) return failure()
          if (line !== '' && !edit('insertText', line)) return failure()
        }
        for (let i = 0; i < plan.trailingBreaks; i += 1) {
          if (!edit('insertLineBreak')) return failure()
        }
      }
      if (canProceed?.() === false || !isCurrentEditable(field) || readFieldValue(field) !== normalizedNext)
        return failure()
      return 'ok'
    } catch {
      return failure()
    }
  } else if (!normalizedNext.includes('\n') && field.childNodes.length === 1 && field.firstChild instanceof Text) {
    field.firstChild.data = normalizedNext
  } else {
    const fragment = field.ownerDocument.createDocumentFragment()
    normalizedNext.split('\n').forEach((line, index) => {
      if (index > 0) fragment.append(field.ownerDocument.createElement('br'))
      fragment.append(field.ownerDocument.createTextNode(line))
    })
    const range = field.ownerDocument.createRange()
    range.selectNodeContents(field)
    range.deleteContents()
    range.insertNode(fragment)
  }
  const inputEvent = new InputEvent('input', {
    bubbles: true,
    cancelable: false,
    composed: true,
    inputType: 'insertReplacementText',
    data: normalizedNext,
  })
  field.dispatchEvent(inputEvent)
  if (!isCurrentEditable(field) || readFieldValue(field) !== normalizedNext) {
    return readFieldValue(field) === expectedBefore ? 'failed' : 'failed-modified'
  }
  const activeAfterInput = deepActiveElement(field.ownerDocument)
  if (activeAfterInput === field || activeAfterInput === popoverHost || activeAfterInput === field.ownerDocument.body) {
    try {
      field.focus({ preventScroll: true })
    } catch {
      void 0
    }
    moveCaretToEnd(field)
    if (!isCurrentEditable(field) || readFieldValue(field) !== normalizedNext) {
      return readFieldValue(field) === expectedBefore ? 'failed' : 'failed-modified'
    }
  }
  return 'ok'
}

const MANAGED_BRIDGE_MS = 5000
const MANAGED_SETTLE_MS = 250

export function deepActiveElement(doc: Document = document): Element | null {
  let active: Element | null = doc.activeElement
  for (
    let depth = 0;
    depth < 32 && active?.shadowRoot?.activeElement !== undefined && active?.shadowRoot?.activeElement !== null;
    depth += 1
  ) {
    active = active.shadowRoot.activeElement
  }
  return active
}

function isSlateEditor(field: EditableElement): boolean {
  return field instanceof HTMLElement && field.hasAttribute('data-slate-editor')
}

function isManagedPlainEditor(field: EditableElement): field is HTMLElement {
  return isDiscordPlainEditor(field) || isChatPlainEditor(field)
}

function isManagedCandidate(field: EditableElement): field is HTMLElement {
  return isSlateEditor(field) || isChatEditorCandidate(field)
}

export function inputTranslationTitle(
  options: Pick<InputTranslationOptions, 't' | 'sourceLanguage' | 'targetLanguage'>,
): string {
  const source = options.sourceLanguage?.() ?? 'auto'
  const target = options.targetLanguage?.() ?? 'en'
  const sourceLabel = source === 'auto' ? options.t('wtSourceAuto') : TARGET_LANGUAGE_NATIVE_LABEL[source]
  const targetLabel = TARGET_LANGUAGE_NATIVE_LABEL[target]
  return `${options.t('wtInputTranslation')} · ${sourceLabel} → ${targetLabel}`
}

export function createInputTranslation(options: InputTranslationOptions): InputTranslationWatcher {
  let disposed = false
  let epoch = 0
  let activeField: EditableElement | undefined
  let composingField: EditableElement | undefined
  let debounceTimer: ReturnType<typeof setTimeout> | undefined
  let beforeInputTimer: ReturnType<typeof setTimeout> | undefined
  let gestureTimer: ReturnType<typeof setTimeout> | undefined
  let autoReplaceTimer: ReturnType<typeof setTimeout> | undefined
  let lastEditAt = 0
  let inFlightId: string | undefined
  let ownInputWrite: EditableElement | undefined
  let directReplaceRequestId: string | undefined
  let snapshotText = ''
  let previewTranslation = ''
  let recoveryOriginalText: string | undefined
  let suppressedSnapshot: { field: EditableElement; value: string } | undefined
  let backupState:
    | {
        readonly field: EditableElement
        readonly original: string
        readonly inserted: string
        readonly language: TargetLanguage
      }
    | undefined
  const copyFeedback = createCopyFeedbackTimer()
  const copyOriginalFeedback = createCopyFeedbackTimer()
  let pointerInsidePopover = false
  let replacementBusy = false
  let previewVisible = false
  let pendingManagedToken:
    | {
        field: HTMLElement
        token: string
        attribute: 'data-wt-discord-input' | 'data-wt-chat-input'
        prior: string | null
      }
    | undefined

  const { host, shadow, style } = createShadowHost(
    `${INPUT_POPOVER_CSS}${INPUT_LEARNING_CSS}`,
    options.appearance?.() ?? DEFAULT_SURFACE_PREFERENCES,
  )

  const popover = document.createElement('div')
  popover.className = 'popover'
  popover.setAttribute('role', 'dialog')
  popover.setAttribute('aria-modal', 'false')
  popover.setAttribute('aria-labelledby', 'wt-input-title')
  const header = document.createElement('div')
  header.className = 'header'
  const iconUrl = options.iconUrl
  const logo = iconUrl !== undefined && iconUrl !== '' ? document.createElement('img') : undefined
  if (logo !== undefined && iconUrl !== undefined) {
    logo.className = 'input-logo'
    logo.alt = ''
    logo.width = 24
    logo.height = 24
    logo.src = iconUrl
  }
  const title = document.createElement('span')
  title.className = 'title'
  title.id = 'wt-input-title'
  const closeButton = document.createElement('button')
  closeButton.type = 'button'
  closeButton.className = 'close'
  closeButton.dataset.action = 'close'
  closeButton.textContent = '✕'
  header.append(...(logo !== undefined ? [logo] : []), title, closeButton)

  const statusNode = document.createElement('div')
  statusNode.className = 'status'
  statusNode.setAttribute('role', 'status')
  statusNode.setAttribute('aria-live', 'polite')

  const actions = document.createElement('div')
  actions.className = 'actions'

  const replaceButton = document.createElement('button')
  replaceButton.type = 'button'
  replaceButton.dataset.action = 'replace'

  const copyButton = document.createElement('button')
  copyButton.type = 'button'
  copyButton.dataset.action = 'copy'

  const copyOriginalButton = document.createElement('button')
  copyOriginalButton.type = 'button'
  copyOriginalButton.dataset.action = 'copy-original'

  const restoreButton = document.createElement('button')
  restoreButton.type = 'button'
  restoreButton.dataset.action = 'restore'

  const langSelect = document.createElement('select')
  langSelect.className = 'lang-select'
  langSelect.dataset.action = 'target-lang'
  for (const lang of TARGET_LANGUAGES) {
    const opt = document.createElement('option')
    opt.value = lang
    opt.textContent = TARGET_LANGUAGE_NATIVE_LABEL[lang]
    langSelect.append(opt)
  }
  function switchLanguage(next: TargetLanguage): void {
    if (disposed || replacementBusy || !backupState || !activeField) return
    if (next === backupState.language || backupState.field !== activeField) return
    activeField.focus({ preventScroll: true })
    if (
      focusedField() !== activeField ||
      !isCurrentEditable(activeField) ||
      readFieldValue(activeField) !== backupState.inserted
    )
      return
    if (next === options.sourceLanguage?.()) restoreOriginal()
    else startTranslationForField(activeField, true, next)
  }
  langSelect.addEventListener('change', (event) => {
    if (!event.isTrusted || !isTargetLanguage(langSelect.value)) return
    options.learning?.used(langSelect.value)
    switchLanguage(langSelect.value)
  })
  const learningExtras =
    options.learning === undefined ? undefined : createInputLearningExtras(options.learning, options.t, switchLanguage)

  const autoHintNode = document.createElement('span')
  autoHintNode.className = 'auto-hint'
  autoHintNode.dataset.action = 'auto-hint'

  popover.append(header, statusNode, actions, createProgressIndicator())
  shadow.append(style, popover)
  const popoverExit = createSurfaceExit(popover, host)

  function currentReplaceKey(): string {
    return ''
  }

  function currentReplaceMode(): InputReplaceMode {
    return 'auto'
  }

  function currentAutoReplaceDelayMs(): number {
    const raw = options.autoReplaceDelayMs?.()
    return isInputAutoReplaceDelay(raw) ? raw : INPUT_AUTO_REPLACE_DELAY_DEFAULT
  }

  function isDraftCandidate(value: string, manual = false): boolean {
    const source = options.sourceLanguage?.() ?? 'auto'
    const target = options.targetLanguage?.() ?? 'en'
    return isCandidateDraft(value, source, target, manual)
  }

  function syncLabels(): void {
    applySurfacePreferences(host, options.appearance?.() ?? DEFAULT_SURFACE_PREFERENCES)
    title.textContent = inputTranslationTitle({
      ...options,
      targetLanguage: () => backupState?.language ?? options.targetLanguage?.() ?? 'en',
    })
    langSelect.setAttribute('aria-label', options.t('wtInputLocalTarget'))
    langSelect.title = options.t('wtInputLocalTarget')
    closeButton.setAttribute('aria-label', options.t('wtPanelClose'))
    replaceButton.textContent = options.t('wtInputReplace')
    const replaceKey = currentReplaceKey()
    if (replaceKey === '') {
      replaceButton.title = options.t('wtInputReplaceClickHint')
      replaceButton.removeAttribute('aria-keyshortcuts')
    } else {
      const isMac = /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent)
      const keyLabel = formatHotkey(replaceKey, isMac)
      // 调用方的 t 未必处理参数，此处兜底替换
      replaceButton.title = options.t('wtInputReplaceHint', { key: keyLabel }).replace('{key}', keyLabel)
      // ARIA 规定修饰键写作 Control
      replaceButton.setAttribute('aria-keyshortcuts', replaceKey.replace(/^Ctrl\+/, 'Control+'))
    }
    if (!copyFeedback.isActive()) copyButton.textContent = options.t('wtToolbarCopy')
    if (!copyOriginalFeedback.isActive()) copyOriginalButton.textContent = options.t('wtInputCopyOriginal')
    restoreButton.textContent = options.t('wtInputRestore')
    restoreButton.setAttribute('aria-keyshortcuts', 'Alt+Z')
  }

  function clearDebounce(): void {
    if (debounceTimer !== undefined) {
      clearTimeout(debounceTimer)
      debounceTimer = undefined
    }
  }

  function clearBeforeInput(): void {
    if (beforeInputTimer !== undefined) {
      clearTimeout(beforeInputTimer)
      beforeInputTimer = undefined
    }
    if (gestureTimer !== undefined) {
      clearTimeout(gestureTimer)
      gestureTimer = undefined
    }
  }

  function clearAutoReplace(): void {
    if (autoReplaceTimer !== undefined) {
      clearTimeout(autoReplaceTimer)
      autoReplaceTimer = undefined
    }
    autoHintNode.remove()
  }

  function clearCopyTimer(): void {
    copyFeedback.clear()
    copyOriginalFeedback.clear()
  }

  function cancelInFlight(): void {
    const id = inFlightId
    inFlightId = undefined
    directReplaceRequestId = undefined
    if (id !== undefined) {
      options.cancel(id)
    }
  }

  function eventTarget(event: Event): EventTarget | null {
    return event.composedPath()[0] ?? event.target
  }

  function focusedField(): EditableElement | undefined {
    if (!document.hasFocus()) return undefined
    return resolveEditableField(deepActiveElement())
  }

  function isEventInsidePopover(event: Event): boolean {
    const path = event.composedPath()
    if (path.includes(host) || path.includes(shadow)) return true
    return event.target instanceof Node && (event.target === host || shadow.contains(event.target))
  }

  function updatePosition(): void {
    if (disposed || activeField === undefined || !activeField.isConnected || host.style.display === 'none') {
      return
    }
    const rect = activeField.getBoundingClientRect()
    const viewW = Math.min(window.innerWidth, document.documentElement.clientWidth || window.innerWidth) || 800
    const viewH = Math.min(window.innerHeight, document.documentElement.clientHeight || window.innerHeight) || 600
    const margin = 8
    const popRect = popover.getBoundingClientRect()
    const popW = popRect.width || 260
    const popH = popRect.height || 96
    let top = rect.bottom + 6
    if (top + popH > viewH - margin && rect.top - 6 - popH >= margin) {
      top = rect.top - 6 - popH
    } else {
      top = Math.max(margin, Math.min(top, viewH - popH - margin))
    }
    const left = Math.max(margin, Math.min(rect.left, viewW - popW - margin))
    popover.style.left = `${Math.round(left)}px`
    popover.style.top = `${Math.round(top)}px`
  }

  function showPopover(): void {
    if (disposed || activeField === undefined || !activeField.isConnected) return
    popoverExit.show()
    syncLabels()
    if (!host.isConnected) {
      document.documentElement.append(host)
    }
    host.style.setProperty('display', 'block', 'important')
    updatePosition()
  }

  function hidePopover(clearBackup = true): void {
    clearAutoReplace()
    clearCopyTimer()
    previewVisible = false
    previewTranslation = ''
    if (clearBackup) backupState = undefined
    popover.setAttribute('aria-busy', 'false')
    const finalize = () => {
      statusNode.textContent = ''
      statusNode.className = 'status'
      actions.textContent = ''
      learningExtras?.clear()
      host.style.setProperty('display', 'none', 'important')
    }
    if (disposed) {
      popoverExit.show()
      finalize()
    } else popoverExit.hide(finalize)
  }

  function clearPopoverContent(): void {
    statusNode.textContent = ''
    statusNode.className = 'status'
    actions.textContent = ''
    learningExtras?.clear()
  }

  function releasePendingManagedToken(): void {
    const pending = pendingManagedToken
    if (pending === undefined) return
    if (pending.field.getAttribute(pending.attribute) === pending.token) {
      if (pending.prior === null) pending.field.removeAttribute(pending.attribute)
      else pending.field.setAttribute(pending.attribute, pending.prior)
    }
    pendingManagedToken = undefined
  }

  function clearAllState(clearBackup = true): void {
    epoch += 1
    clearDebounce()
    clearBeforeInput()
    clearAutoReplace()
    cancelInFlight()
    releasePendingManagedToken()
    snapshotText = ''
    recoveryOriginalText = undefined
    hidePopover(clearBackup)
  }

  function dismissPopover(): void {
    const owned = document.activeElement === host
    const field = activeField
    if (field !== undefined && field.isConnected) {
      suppressedSnapshot = { field, value: readFieldValue(field) }
    }
    clearAllState(true)
    if (owned && field !== undefined && field.isConnected) {
      field.focus({ preventScroll: true })
    }
  }

  function managedBackupStillLive(): boolean {
    return (
      backupState !== undefined &&
      activeField !== undefined &&
      backupState.field === activeField &&
      isManagedCandidate(activeField) &&
      activeField.isConnected &&
      readFieldValue(activeField) === backupState.inserted
    )
  }

  function leaveFieldForFocus(): void {
    releasePendingManagedToken()
    epoch += 1
    clearDebounce()
    clearBeforeInput()
    clearAutoReplace()
    cancelInFlight()
    composingField = undefined
    clearAllState(true)
  }

  function renderLoading(): void {
    popover.setAttribute('aria-busy', 'true')
    previewVisible = false
    statusNode.className = 'status'
    statusNode.textContent = options.t('wtPanelLoading')
    actions.textContent = ''
    learningExtras?.clear()
    showPopover()
  }

  function renderPreview(translation: string, _autoHint?: string): void {
    const normalized = translation.replace(/\r\n?/g, '\n')
    previewVisible = true
    previewTranslation = normalized
  }

  function renderReplaced(inserted: string): void {
    popover.setAttribute('aria-busy', 'false')
    const normalized = inserted.replace(/\r\n?/g, '\n')
    previewVisible = false
    previewTranslation = normalized
    statusNode.className = 'status'
    statusNode.textContent = options.t('wtInputRestoreHint')
    actions.textContent = ''
    actions.append(restoreButton)
    if (backupState) langSelect.value = backupState.language
    actions.append(langSelect)
    const state = backupState
    if (learningExtras !== undefined && state !== undefined) {
      popover.append(learningExtras.element)
      learningExtras.render(
        {
          field: state.field,
          original: state.original,
          inserted: state.inserted,
          language: state.language,
          uiLanguage: options.uiLanguage?.() ?? 'en',
        },
        () => backupState === state && host.isConnected,
      )
    }
    showPopover()
  }

  function renderError(message: string): void {
    popover.setAttribute('aria-busy', 'false')
    previewVisible = false
    statusNode.className = 'status is-error'
    statusNode.textContent = message
    actions.textContent = ''
    learningExtras?.clear()
    if (backupState && activeField === backupState.field && readFieldValue(activeField) === backupState.inserted) {
      langSelect.value = backupState.language
      actions.append(restoreButton, langSelect)
    }
    if (previewTranslation !== '') {
      actions.append(copyButton)
    }
    if (recoveryOriginalText !== undefined) {
      actions.append(copyOriginalButton)
    }
    showPopover()
  }

  function canAutoReplace(field: EditableElement, requestEpoch: number): boolean {
    return (
      !disposed &&
      requestEpoch === epoch &&
      activeField === field &&
      focusedField() === field &&
      isCurrentEditable(field) &&
      composingField !== field &&
      readFieldValue(field) === snapshotText &&
      !replacementBusy &&
      previewVisible &&
      previewTranslation !== ''
    )
  }

  function scheduleAutoReplace(field: EditableElement, requestEpoch: number, translation: string): void {
    clearAutoReplace()
    const delay = currentAutoReplaceDelayMs()
    const elapsed = Date.now() - lastEditAt
    const remaining = delay - elapsed
    const isStalePreview = (): boolean =>
      disposed ||
      requestEpoch !== epoch ||
      activeField !== field ||
      !isCurrentEditable(field) ||
      readFieldValue(field) !== snapshotText
    if (remaining <= 0) {
      renderPreview(translation)
      if (canAutoReplace(field, requestEpoch)) {
        replacePreview()
      } else if (!replacementBusy && isStalePreview()) {
        hidePopover(false)
      }
      return
    }
    // 显示实际剩余时间（向上取到 0.1 秒），而非完整等待时间
    const seconds = String(Math.ceil(remaining / 100) / 10)
    const hint = options.t('wtInputAutoReplaceCountdown', { seconds }).replace('{seconds}', seconds)
    renderPreview(translation, hint)
    autoReplaceTimer = setTimeout(() => {
      autoReplaceTimer = undefined
      autoHintNode.remove()
      if (canAutoReplace(field, requestEpoch)) {
        replacePreview()
      } else if (!replacementBusy && isStalePreview()) {
        hidePopover(false)
      }
    }, remaining)
  }

  function startTranslationForField(field: EditableElement, manualInput = false, language?: TargetLanguage): void {
    if (disposed || composingField === field || focusedField() !== field || document.hidden) return
    if (!isCurrentEditable(field)) {
      clearAllState(true)
      return
    }
    const liveValue = readFieldValue(field)
    if (
      suppressedSnapshot !== undefined &&
      suppressedSnapshot.field === field &&
      suppressedSnapshot.value === liveValue
    ) {
      return
    }
    const existing = backupState?.field === field && liveValue === backupState.inserted ? backupState : undefined
    if (existing && language === undefined) return
    if (language !== undefined && !existing) return
    if (!existing) backupState = undefined
    const source = existing?.original ?? liveValue
    if (!isCandidateDraft(source, options.sourceLanguage?.(), language ?? options.targetLanguage?.(), manualInput)) {
      clearAllState(true)
      return
    }
    epoch += 1
    const requestEpoch = epoch
    const requestId = createId()
    clearAutoReplace()
    cancelInFlight()
    directReplaceRequestId = manualInput ? requestId : undefined
    activeField = field
    snapshotText = liveValue
    recoveryOriginalText = undefined
    inFlightId = requestId
    renderLoading()

    const request =
      language === undefined
        ? options.translate([source], requestId, manualInput ? true : undefined)
        : options.translate([source], requestId, true, language)
    void request
      .then((reply) => {
        if (disposed || requestEpoch !== epoch || activeField !== field) {
          return
        }
        if (inFlightId === requestId) {
          inFlightId = undefined
        }
        if (
          !isCurrentEditable(field) ||
          focusedField() !== field ||
          composingField === field ||
          readFieldValue(field) !== snapshotText
        ) {
          if (directReplaceRequestId === requestId) directReplaceRequestId = undefined
          hidePopover(true)
          return
        }
        if (
          reply.ok &&
          Array.isArray(reply.texts) &&
          typeof reply.texts[0] === 'string' &&
          reply.texts[0].trim() !== ''
        ) {
          const shouldReplace = directReplaceRequestId === requestId
          directReplaceRequestId = undefined
          if (shouldReplace) {
            renderPreview(reply.texts[0])
            if (focusedField() === field) replacePreview(language)
            return
          }
          if (currentReplaceMode() === 'auto') {
            scheduleAutoReplace(field, requestEpoch, reply.texts[0])
            return
          }
          renderPreview(reply.texts[0])
          return
        }
        if (directReplaceRequestId === requestId) directReplaceRequestId = undefined
        if (!reply.ok && reply.code === 'cancelled') {
          hidePopover(true)
          return
        }
        renderError(!reply.ok && reply.error !== '' ? reply.error : options.t('wtRetryBubbleTitle'))
      })
      .catch(() => {
        if (inFlightId === requestId) {
          inFlightId = undefined
        }
        if (directReplaceRequestId === requestId) directReplaceRequestId = undefined
        if (disposed || requestEpoch !== epoch || activeField !== field) return
        if (!isCurrentEditable(field) || composingField === field || readFieldValue(field) !== snapshotText) {
          hidePopover(true)
          return
        }
        renderError(options.t('wtRetryBubbleTitle'))
      })
  }

  function scheduleFieldCheck(field: EditableElement): void {
    if (disposed) return
    const liveValue = readFieldValue(field)
    if (suppressedSnapshot !== undefined) {
      if (suppressedSnapshot.field === field && suppressedSnapshot.value === liveValue) {
        return
      }
      suppressedSnapshot = undefined
    }
    if (backupState !== undefined) {
      if (backupState.field === field && liveValue === backupState.inserted) {
        return
      }
      backupState = undefined
    }
    lastEditAt = Date.now()
    if (activeField !== undefined && activeField !== field) {
      clearAllState(true)
    }
    activeField = field
    epoch += 1
    clearDebounce()
    clearAutoReplace()
    cancelInFlight()
    hidePopover(false)
    if (composingField === field) return
    if ((options.triggerMode?.() ?? 'auto') === 'manual') return
    if (!isDraftCandidate(liveValue)) {
      backupState = undefined
      return
    }
    // 用户选择「停止输入后自动替换」即表示同意自动处理草稿，不应被「自动弹窗」开关阻断
    const autoMode = currentReplaceMode() === 'auto'
    if (!autoMode && options.autoPreview?.() === false) return
    const debounceMs = autoMode ? currentAutoReplaceDelayMs() : DEBOUNCE_MS
    debounceTimer = setTimeout(() => {
      debounceTimer = undefined
      startTranslationForField(field)
    }, debounceMs)
  }

  function deferManagedFieldCheck(field: HTMLElement, followUpMs = 0): void {
    clearBeforeInput()
    if (activeField !== undefined && activeField !== field) clearAllState(true)
    activeField = field
    const requestEpoch = epoch
    beforeInputTimer = setTimeout(() => {
      beforeInputTimer = undefined
      if (disposed || epoch !== requestEpoch || activeField !== field || composingField === field) return
      if (!isCurrentEditable(field)) {
        clearAllState(true)
        return
      }
      const sampledAtZero = readFieldValue(field)
      scheduleFieldCheck(field)
      if (followUpMs > 0) {
        const afterZeroEpoch = epoch
        gestureTimer = setTimeout(() => {
          gestureTimer = undefined
          if (disposed || epoch !== afterZeroEpoch || activeField !== field || composingField === field) return
          if (!isCurrentEditable(field)) {
            clearAllState(true)
            return
          }
          if (readFieldValue(field) !== sampledAtZero) {
            scheduleFieldCheck(field)
          }
        }, followUpMs)
      }
    }, 0)
  }

  function scheduleSilentMutationCheck(field: EditableElement, beforeValue: string): void {
    if (gestureTimer !== undefined) {
      clearTimeout(gestureTimer)
      gestureTimer = undefined
    }
    gestureTimer = setTimeout(() => {
      gestureTimer = undefined
      if (disposed || composingField === field || field === ownInputWrite) return
      if (!isCurrentEditable(field)) return
      const afterValue = readFieldValue(field)
      if (afterValue === beforeValue) return
      backupState = undefined
      if (suppressedSnapshot?.field === field && suppressedSnapshot.value !== afterValue) {
        suppressedSnapshot = undefined
      }
      releasePendingManagedToken()
      scheduleFieldCheck(field)
    }, 0)
  }

  function onBeforeInput(event: Event): void {
    if (disposed || !event.isTrusted || !(event instanceof InputEvent) || isEventInsidePopover(event)) {
      return
    }
    const field = resolveEditableField(eventTarget(event))
    if (event.defaultPrevented && (field === undefined || !isManagedPlainEditor(field))) return
    if (field !== undefined && field === ownInputWrite) return
    if (activeField !== undefined) clearAllState(activeField !== field)
    else if (backupState !== undefined && backupState.field !== field) backupState = undefined
    if (field !== undefined && (event.inputType === 'historyUndo' || event.inputType === 'historyRedo')) {
      activeField = field
      beforeInputTimer = setTimeout(() => {
        beforeInputTimer = undefined
        if (!disposed && activeField === field && focusedField() === field) {
          suppressedSnapshot = { field, value: readFieldValue(field) }
        }
      }, 0)
      return
    }
    if (
      field !== undefined &&
      suppressedSnapshot?.field === field &&
      suppressedSnapshot.value !== readFieldValue(field)
    )
      suppressedSnapshot = undefined
    if (field === undefined || !isManagedPlainEditor(field)) return
    clearBeforeInput()
    releasePendingManagedToken()
    epoch += 1
    clearDebounce()
    clearAutoReplace()
    cancelInFlight()
    hidePopover(false)
    if (event.isComposing) composingField = field
    if (composingField === field) return
    lastEditAt = Date.now()
    deferManagedFieldCheck(field)
  }

  function onCompositionStart(event: CompositionEvent): void {
    if (disposed || !event.isTrusted) return
    clearBeforeInput()
    releasePendingManagedToken()
    const field = resolveEditableField(eventTarget(event))
    if (field === undefined) return
    if (backupState !== undefined && backupState.field !== field) backupState = undefined
    composingField = field
    epoch += 1
    clearDebounce()
    clearAutoReplace()
    cancelInFlight()
    hidePopover(false)
  }

  function onCompositionEnd(event: CompositionEvent): void {
    if (disposed) return
    const field = resolveEditableField(eventTarget(event))
    // 多个站点或输入法环境下会出现原生 compositionend 被吞、只剩 isTrusted=false 副本的情况，所以不按站点放行；
    // 不可信事件只能结束由用户可信合成开启、且当前有焦点的同一输入框的合成；之后仍按实时 DOM 取样，不使用事件数据。
    if (!event.isTrusted) {
      if (field === undefined || composingField !== field) return
      const active = deepActiveElement(field.ownerDocument)
      if (active !== field && (active === null || !field.contains(active))) return
    }
    if (composingField !== undefined && (field === undefined || composingField === field)) {
      composingField = undefined
    }
    if (field === undefined) return
    lastEditAt = Date.now()
    if (isManagedPlainEditor(field)) deferManagedFieldCheck(field, 28)
    else scheduleFieldCheck(field)
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (disposed || !event.isTrusted) return
    if (
      event.key === 'Escape' &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.shiftKey &&
      !event.metaKey &&
      !event.isComposing &&
      composingField === undefined &&
      host.style.display !== 'none'
    ) {
      if (isEventInsidePopover(event)) {
        event.preventDefault()
        event.stopPropagation()
      }
      dismissPopover()
      return
    }
    if (event.isComposing) return
    if (event.key === 'Process' || event.keyCode === 229) return
    if (isEventInsidePopover(event)) return
    const field = focusedField()
    if (
      field &&
      field === resolveEditableField(eventTarget(event)) &&
      composingField === undefined &&
      backupState?.field === field &&
      !replacementBusy &&
      isCurrentEditable(field) &&
      matchesHotkey(event, 'Alt+Z') &&
      readFieldValue(field) === backupState.inserted
    ) {
      event.preventDefault()
      event.stopPropagation()
      restoreOriginal()
      return
    }
    if (
      (options.triggerMode?.() ?? 'auto') === 'manual' &&
      matchesHotkey(event, options.triggerHotkey?.() ?? DEFAULT_INPUT_TRIGGER_HOTKEY) &&
      !event.defaultPrevented &&
      field &&
      field === resolveEditableField(eventTarget(event)) &&
      translateAndReplace()
    ) {
      event.preventDefault()
      event.stopPropagation()
      return
    }
    if (composingField !== undefined) {
      // 原生 compositionend 被站点吞掉且未重发时的兜底：浏览器给出的可信 keydown 已不处于合成，
      // 且不是输入法开始合成时的 Process 键，就结束同一输入框的合成状态并重新取样。
      const field = resolveEditableField(eventTarget(event))
      if (field === undefined || field !== composingField) return
      composingField = undefined
      lastEditAt = Date.now()
      if (isManagedPlainEditor(field)) deferManagedFieldCheck(field, 28)
      else scheduleFieldCheck(field)
      return
    }
    if (
      !event.ctrlKey &&
      !event.altKey &&
      !event.metaKey &&
      (event.key === 'Backspace' || event.key === 'Delete' || event.key === 'Enter')
    ) {
      const field = resolveEditableField(eventTarget(event))
      if (field !== undefined && isManagedPlainEditor(field)) {
        scheduleSilentMutationCheck(field, readFieldValue(field))
      }
    }
  }

  function onClipboardOrDrop(event: Event): void {
    if (disposed || !event.isTrusted || isEventInsidePopover(event)) return
    const field = resolveEditableField(eventTarget(event))
    if (field === undefined || field === ownInputWrite || composingField === field) return
    scheduleSilentMutationCheck(field, readFieldValue(field))
  }

  function onInput(event: Event): void {
    if (disposed || !event.isTrusted) return
    if (isEventInsidePopover(event)) return
    const field = resolveEditableField(eventTarget(event))
    if (field !== undefined && field === ownInputWrite) return
    backupState = undefined
    clearBeforeInput()
    releasePendingManagedToken()
    if (field === undefined) {
      if (activeField !== undefined) clearAllState(true)
      return
    }
    if (event instanceof InputEvent && (event.inputType === 'historyUndo' || event.inputType === 'historyRedo')) {
      suppressedSnapshot = { field, value: readFieldValue(field) }
      clearAllState(true)
      return
    }
    if (event instanceof InputEvent && event.isComposing) {
      composingField = field
      epoch += 1
      clearDebounce()
      clearAutoReplace()
      cancelInFlight()
      hidePopover(false)
      return
    }
    lastEditAt = Date.now()
    scheduleFieldCheck(field)
  }

  function onFocusIn(event: FocusEvent): void {
    if (disposed) return
    if (isEventInsidePopover(event)) return
    const target = eventTarget(event)
    if (!(target instanceof Node) || activeField === undefined) return
    if (target === activeField || activeField.contains(target)) {
      if ((host.style.display === 'none' || popoverExit.isClosing()) && managedBackupStillLive())
        renderReplaced(backupState?.inserted ?? '')
      return
    }
    leaveFieldForFocus()
  }

  function onFocusOut(event: FocusEvent): void {
    if (disposed || activeField === undefined) return
    if (pointerInsidePopover) return
    const next = event.relatedTarget
    if (next instanceof Node && (next === host || shadow.contains(next) || activeField.contains(next))) {
      return
    }
    queueMicrotask(() => {
      if (disposed || activeField === undefined || pointerInsidePopover) return
      const docActive = deepActiveElement()
      if (
        docActive === host ||
        shadow.activeElement !== null ||
        docActive === activeField ||
        (docActive instanceof Node && activeField.contains(docActive))
      ) {
        return
      }
      clearAutoReplace()
      leaveFieldForFocus()
    })
  }

  function onViewportChange(): void {
    if (disposed) return
    if (activeField !== undefined && !activeField.isConnected) {
      activeField = undefined
      composingField = undefined
      suppressedSnapshot = undefined
      clearAllState(true)
      return
    }
    updatePosition()
  }

  let pointerInsideTimer: ReturnType<typeof setTimeout> | undefined
  function holdPointerInsidePopover(): void {
    pointerInsidePopover = true
    if (pointerInsideTimer !== undefined) clearTimeout(pointerInsideTimer)
    pointerInsideTimer = setTimeout(() => {
      pointerInsideTimer = undefined
      pointerInsidePopover = false
    }, 0)
  }

  popover.addEventListener('pointerdown', (event) => {
    holdPointerInsidePopover()
    if (!(event.target instanceof Element && event.target.closest('button,select') !== null)) {
      event.preventDefault()
    }
  })

  popover.addEventListener('mousedown', (event) => {
    holdPointerInsidePopover()
    if (!(event.target instanceof Element && event.target.closest('button,select') !== null)) {
      event.preventDefault()
    }
  })

  function removeManagedToken(
    field: HTMLElement,
    token: string,
    attribute: 'data-wt-discord-input' | 'data-wt-chat-input',
    prior: string | null,
  ): void {
    if (field.getAttribute(attribute) === token) {
      if (prior === null) field.removeAttribute(attribute)
      else field.setAttribute(attribute, prior)
    }
    if (pendingManagedToken?.token === token) pendingManagedToken = undefined
  }

  async function waitForManagedDom(field: HTMLElement, target: string): Promise<boolean> {
    const normalized = target.replace(/\r\n?/g, '\n')
    const matches = (): boolean =>
      field.isConnected && isManagedPlainEditor(field) && readFieldValue(field) === normalized
    if (matches()) return true
    await Promise.resolve()
    if (matches()) return true
    const deadline = Date.now() + MANAGED_SETTLE_MS
    while (Date.now() < deadline) {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 16)
      })
      if (matches()) return true
    }
    return matches()
  }

  async function performReplacement(
    field: HTMLElement,
    expectedText: string,
    text: string,
  ): Promise<DiscordReplacementStatus> {
    const discord = isDiscordPlainEditor(field)
    const replace = discord ? options.replaceDiscordInput : options.replaceChatInput
    const attribute = discord ? 'data-wt-discord-input' : 'data-wt-chat-input'
    if (replace === undefined) return 'unsupported'
    releasePendingManagedToken()
    const priorAttr = field.getAttribute(attribute)
    const token = createId()
    field.setAttribute(attribute, token)
    pendingManagedToken = { field, token, attribute, prior: priorAttr }
    let timer: ReturnType<typeof setTimeout> | undefined
    let timedOut = false
    const timeout = new Promise<DiscordReplacementStatus>((resolve) => {
      timer = setTimeout(() => {
        timedOut = true
        removeManagedToken(field, token, attribute, priorAttr)
        resolve('failed')
      }, MANAGED_BRIDGE_MS)
    })
    try {
      const status = await Promise.race([replace({ elementId: token, expectedText, text }), timeout])
      return timedOut ? 'failed' : status
    } catch {
      return 'failed'
    } finally {
      if (timer !== undefined) clearTimeout(timer)
      removeManagedToken(field, token, attribute, priorAttr)
    }
  }

  async function commitManagedDraft(
    field: HTMLElement,
    expected: string,
    next: string,
    requestEpoch: number,
    mode: 'replace' | 'restore',
    language?: TargetLanguage,
  ): Promise<void> {
    if (!isManagedPlainEditor(field)) {
      renderError(options.t('wtInputEditorUnsupported'))
      return
    }
    replacementBusy = true
    try {
      const status = await performReplacement(field, expected, next)
      if (
        disposed ||
        requestEpoch !== epoch ||
        activeField !== field ||
        composingField === field ||
        !isCurrentEditable(field)
      ) {
        return
      }
      if (status === 'changed') {
        renderError(options.t('wtInputTextChanged'))
        return
      }
      const normalizedExpected = expected.replace(/\r\n?/g, '\n')
      const reuseBackup =
        mode === 'replace' &&
        backupState !== undefined &&
        backupState.field === field &&
        backupState.inserted === normalizedExpected
      const originalText = (mode === 'replace' ? (reuseBackup ? backupState!.original : expected) : next).replace(
        /\r\n?/g,
        '\n',
      )
      const failWith = (key: 'wtInputEditorUnsupported' | 'wtInputReplaceFailed'): void => {
        // 桥可能已写入一部分再报错；草稿不再等于写入前的内容时，给出复制原文。
        if (readFieldValue(field) !== expected.replace(/\r\n?/g, '\n')) {
          recoveryOriginalText = originalText
          renderError(options.t('wtInputReplacePartial'))
          return
        }
        renderError(options.t(key))
      }
      if (status === 'unsupported') {
        failWith('wtInputEditorUnsupported')
        return
      }
      if (status !== 'ok') {
        failWith('wtInputReplaceFailed')
        return
      }
      const settled = await waitForManagedDom(field, next)
      if (
        disposed ||
        requestEpoch !== epoch ||
        activeField !== field ||
        composingField === field ||
        !isCurrentEditable(field)
      ) {
        return
      }
      if (!settled) {
        failWith('wtInputReplaceFailed')
        return
      }
      try {
        field.focus({ preventScroll: true })
      } catch {
        void 0
      }
      const normalizedNext = next.replace(/\r\n?/g, '\n')
      if (disposed || requestEpoch !== epoch || activeField !== field || !isCurrentEditable(field)) return
      if (readFieldValue(field) !== normalizedNext) {
        failWith('wtInputReplaceFailed')
        return
      }
      recoveryOriginalText = undefined
      if (mode === 'replace') {
        backupState = {
          field,
          original: originalText,
          inserted: normalizedNext,
          language: language ?? options.targetLanguage?.() ?? 'en',
        }
        snapshotText = normalizedNext
        renderReplaced(normalizedNext)
        return
      }
      suppressedSnapshot = { field, value: normalizedNext }
      clearPopoverContent()
      clearAllState(true)
    } finally {
      replacementBusy = false
    }
  }

  function commitPlainDraft(
    field: EditableElement,
    expected: string,
    next: string,
  ): ReturnType<typeof applyFieldReplacement> {
    const startEpoch = epoch
    ownInputWrite = field
    try {
      return applyFieldReplacement(field, expected, next, () => !disposed && epoch === startEpoch, host)
    } finally {
      ownInputWrite = undefined
    }
  }

  function replacePreview(language?: TargetLanguage): void {
    clearAutoReplace()
    if (disposed || replacementBusy || activeField === undefined || previewTranslation === '') return
    const field = activeField
    recoveryOriginalText = undefined
    if (isManagedCandidate(field)) {
      if (composingField === field) {
        renderError(options.t('wtInputReplaceFailed'))
        return
      }
      if (!isManagedPlainEditor(field) || !isCurrentEditable(field)) {
        renderError(options.t('wtInputEditorUnsupported'))
        return
      }
      const requestEpoch = epoch
      const expected = snapshotText
      const targetText = previewTranslation.replace(/\r\n?/g, '\n')
      void commitManagedDraft(field, expected, targetText, requestEpoch, 'replace', language)
      return
    }
    if (composingField === field || !isCurrentEditable(field)) {
      renderError(options.t('wtInputReplaceFailed'))
      return
    }
    const original =
      backupState !== undefined && backupState.field === field && backupState.inserted === snapshotText
        ? backupState.original
        : snapshotText
    const targetText = previewTranslation.replace(/\r\n?/g, '\n')
    const outcome = commitPlainDraft(field, snapshotText, targetText)
    if (outcome === 'ok') {
      backupState = { field, original, inserted: targetText, language: language ?? options.targetLanguage?.() ?? 'en' }
      snapshotText = targetText
      renderReplaced(targetText)
      return
    }
    if (outcome === 'changed') {
      renderError(options.t('wtInputTextChanged'))
      return
    }
    if (outcome === 'failed-modified') {
      recoveryOriginalText = original
      renderError(options.t('wtInputReplacePartial'))
      return
    }
    renderError(options.t('wtInputReplaceFailed'))
  }

  replaceButton.addEventListener('click', (event) => {
    if (disposed || !event.isTrusted) return
    replacePreview()
  })

  function translateAndReplace(): boolean {
    if (disposed || replacementBusy) return false
    const field = focusedField()
    if (field === undefined || composingField === field || !isCurrentEditable(field)) return false
    const live = readFieldValue(field)
    if (!isDraftCandidate(live, true)) return false
    if (backupState !== undefined && backupState.field === field && live === backupState.inserted) return false
    clearBeforeInput()
    clearDebounce()
    clearAutoReplace()
    suppressedSnapshot = undefined
    if (activeField === field && snapshotText === live && inFlightId !== undefined) {
      directReplaceRequestId = inFlightId
      return true
    }
    if (activeField === field && snapshotText === live && previewTranslation !== '') {
      replacePreview()
      return true
    }
    startTranslationForField(field, true)
    return true
  }

  restoreButton.addEventListener('click', (event) => {
    if (event.isTrusted) restoreOriginal()
  })

  function restoreOriginal(): void {
    if (disposed || replacementBusy || backupState === undefined) return
    epoch += 1
    cancelInFlight()
    const { field, original, inserted } = backupState
    recoveryOriginalText = undefined
    if (activeField !== field || composingField === field) {
      if (activeField !== field) backupState = undefined
      renderError(options.t('wtInputReplaceFailed'))
      return
    }
    if (isManagedCandidate(field) && !isManagedPlainEditor(field)) {
      renderError(options.t('wtInputEditorUnsupported'))
      return
    }
    if (!isCurrentEditable(field)) {
      renderError(options.t('wtInputReplaceFailed'))
      return
    }
    if (readFieldValue(field) !== inserted) {
      backupState = undefined
      renderError(options.t('wtInputTextChanged'))
      return
    }
    if (isManagedCandidate(field)) {
      const requestEpoch = epoch
      void commitManagedDraft(field, inserted, original.replace(/\r\n?/g, '\n'), requestEpoch, 'restore')
      return
    }
    const outcome = commitPlainDraft(field, inserted, original)
    if (outcome === 'ok') {
      suppressedSnapshot = { field, value: original }
      clearPopoverContent()
      clearAllState(true)
      return
    }
    if (outcome === 'changed' || outcome === 'failed-modified') {
      backupState = undefined
    }
    if (outcome === 'failed-modified') {
      recoveryOriginalText = original
      renderError(options.t('wtInputReplacePartial'))
      return
    }
    renderError(outcome === 'changed' ? options.t('wtInputTextChanged') : options.t('wtInputReplaceFailed'))
  }

  copyButton.addEventListener('click', (event) => {
    if (disposed || !event.isTrusted || previewTranslation === '') return
    const textToCopy = previewTranslation
    const copyEpoch = epoch
    void copySelectionText(textToCopy).then((copied) => {
      if (disposed || copyEpoch !== epoch || host.style.display === 'none') return
      copyFeedback.flash(
        () => {
          copyButton.textContent = options.t(copied ? 'wtToolbarCopied' : 'wtToolbarCopyFailed')
        },
        () => {
          copyButton.textContent = options.t('wtToolbarCopy')
        },
      )
    })
  })

  copyOriginalButton.addEventListener('click', (event) => {
    if (disposed || !event.isTrusted || recoveryOriginalText === undefined || recoveryOriginalText === '') return
    const textToCopy = recoveryOriginalText
    const copyEpoch = epoch
    void copySelectionText(textToCopy).then((copied) => {
      if (disposed || copyEpoch !== epoch || host.style.display === 'none') return
      copyOriginalFeedback.flash(
        () => {
          copyOriginalButton.textContent = options.t(copied ? 'wtToolbarCopied' : 'wtToolbarCopyFailed')
        },
        () => {
          copyOriginalButton.textContent = options.t('wtInputCopyOriginal')
        },
      )
    })
  })

  closeButton.addEventListener('click', (event) => {
    if (disposed || !event.isTrusted) return
    dismissPopover()
  })

  function onVisibilityChange(): void {
    syncSurfaceVisibility(host)
    if (document.hidden) leaveFieldForFocus()
  }

  function onWindowBlur(): void {
    if (!disposed) leaveFieldForFocus()
  }

  document.addEventListener('beforeinput', onBeforeInput, true)
  document.addEventListener('compositionstart', onCompositionStart, true)
  document.addEventListener('compositionend', onCompositionEnd, true)
  document.addEventListener('input', onInput, true)
  document.addEventListener('keydown', onKeyDown, true)
  document.addEventListener('paste', onClipboardOrDrop, true)
  document.addEventListener('cut', onClipboardOrDrop, true)
  document.addEventListener('drop', onClipboardOrDrop, true)
  document.addEventListener('focusin', onFocusIn, true)
  document.addEventListener('focusout', onFocusOut, true)
  document.addEventListener('visibilitychange', onVisibilityChange)
  window.addEventListener('scroll', onViewportChange, true)
  window.addEventListener('resize', onViewportChange)
  window.addEventListener('blur', onWindowBlur)

  return {
    translateAndReplace,
    dispose() {
      if (disposed) return
      disposed = true
      document.removeEventListener('beforeinput', onBeforeInput, true)
      document.removeEventListener('compositionstart', onCompositionStart, true)
      document.removeEventListener('compositionend', onCompositionEnd, true)
      document.removeEventListener('input', onInput, true)
      document.removeEventListener('keydown', onKeyDown, true)
      document.removeEventListener('paste', onClipboardOrDrop, true)
      document.removeEventListener('cut', onClipboardOrDrop, true)
      document.removeEventListener('drop', onClipboardOrDrop, true)
      document.removeEventListener('focusin', onFocusIn, true)
      document.removeEventListener('focusout', onFocusOut, true)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('scroll', onViewportChange, true)
      window.removeEventListener('resize', onViewportChange)
      window.removeEventListener('blur', onWindowBlur)
      if (pointerInsideTimer !== undefined) {
        clearTimeout(pointerInsideTimer)
        pointerInsideTimer = undefined
      }
      composingField = undefined
      suppressedSnapshot = undefined
      activeField = undefined
      clearAutoReplace()
      clearAllState(true)
      host.remove()
    },
  }
}
