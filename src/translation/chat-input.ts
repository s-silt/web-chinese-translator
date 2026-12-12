import type { ChatReplacementRequest, ChatReplacementStatus } from './chat-input-detect'
export {
  chatEditorKind,
  isChatEditorCandidate,
  isChatPlainEditor,
  isSupportedChatUrl,
  readChatDraft,
  type ChatEditorKind,
  type ChatReplacementRequest,
  type ChatReplacementStatus,
} from './chat-input-detect'

export function replaceChatDraftInMainWorld(request: ChatReplacementRequest): ChatReplacementStatus {
  const IGNORED_ANCESTOR_SEL =
    '.public-DraftEditorPlaceholder-root,[data-placeholder],[data-slate-zero-width],[data-slate-placeholder]'
  const parentGetter = Object.getOwnPropertyDescriptor(Node.prototype, 'parentElement')?.get
  const nativeAssignedSlotGetter = Object.getOwnPropertyDescriptor(Element.prototype, 'assignedSlot')?.get
  const nativeElMatches = Element.prototype.matches
  const nativeElAttr = Element.prototype.getAttribute
  const getParent = (n: Node): Element | null =>
    parentGetter ? parentGetter.call(n) : n.parentNode instanceof Element ? n.parentNode : null
  const elMatch = (el: Element, sel: string): boolean => {
    try {
      return nativeElMatches.call(el, sel)
    } catch {
      return false
    }
  }
  const elAttr = (el: Element, name: string): string | null => nativeElAttr.call(el, name)
  const elHidden = (el: Element, self = true): boolean => {
    if (el instanceof HTMLElement && (el.style.display === 'none' || (self && el.style.visibility === 'hidden')))
      return true
    if (el.hasAttribute('hidden') || el.hasAttribute('inert') || elAttr(el, 'aria-hidden') === 'true') return true
    const win = el.ownerDocument?.defaultView
    if (!win || typeof win.getComputedStyle !== 'function') return false
    try {
      const cs = win.getComputedStyle(el) as CSSStyleDeclaration & { contentVisibility?: string }
      return cs.display === 'none' || cs.contentVisibility === 'hidden' || (self && cs.visibility === 'hidden')
    } catch {
      return false
    }
  }
  const isDocumentHidden = (): boolean => document.visibilityState === 'hidden'
  try {
    return commitChatReplacement(request)
  } catch {
    return 'failed'
  }

  function commitChatReplacement(input: ChatReplacementRequest): ChatReplacementStatus {
    if (typeof input !== 'object' || input === null) return 'failed'
    const elementId = input.elementId
    const expectedText = input.expectedText
    const text = input.text
    if (
      typeof elementId !== 'string' ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(elementId)
    ) {
      return 'failed'
    }
    if (typeof expectedText !== 'string' || typeof text !== 'string') return 'failed'
    if (expectedText.length < 1 || expectedText.length > 6000 || text.length < 1 || text.length > 6000) return 'failed'
    if (!chatUrl(location.href) || isDocumentHidden()) return 'failed'
    const matches = findMarkedElements(elementId)
    if (matches.length !== 1) return 'failed'
    const element = matches[0]
    if (!(element instanceof HTMLElement) || !plainEditor(element)) return 'failed'
    if (draftText(element) !== expectedText) return 'changed'
    const view = findHandle(element, expectedText)
    if (view === undefined) return 'unsupported'
    const before = readActual(view)
    if (before === undefined) return 'unsupported'
    if (before !== expectedText) return 'changed'
    const blocked = guardHandle(view)
    if (blocked !== undefined) return blocked
    try {
      element.focus({ preventScroll: true })
    } catch {
      return 'failed'
    }
    if (!chatUrl(location.href) || isDocumentHidden()) return 'failed'
    if (!element.isConnected || element.getAttribute('data-wt-chat-input') !== elementId || !plainEditor(element)) {
      return 'failed'
    }
    const recheck = findMarkedElements(elementId)
    if (recheck.length !== 1 || recheck[0] !== element) return 'failed'
    if (draftText(element) !== expectedText) return 'changed'
    const freshView = findHandle(element, expectedText)
    if (freshView === undefined) return 'unsupported'
    const freshBlocked = guardHandle(freshView)
    if (freshBlocked !== undefined) return freshBlocked
    const fresh = readActual(freshView)
    if (fresh === undefined) return 'unsupported'
    if (fresh !== expectedText) return 'changed'
    const normalized = text.replace(/\r\n?/g, '\n')
    return writeHandle(freshView, normalized, expectedText)
  }

  function findMarkedElements(elementId: string): Element[] {
    const direct = Array.from(document.querySelectorAll(`[data-wt-chat-input="${elementId}"]`))
    if (direct.length > 1) return direct
    const roots: Array<Document | ShadowRoot> = [document]
    const matches: Element[] = [...direct]
    let scanned = 0
    let truncated = false
    for (let index = 0; index < roots.length; index += 1) {
      if (index >= 1024 || (index > 0 && scanned >= 20000)) {
        truncated = true
        break
      }
      const root = roots[index]!
      const walker = document.createTreeWalker(root as unknown as Node, NodeFilter.SHOW_ELEMENT)
      for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        if (index > 0) {
          if (scanned >= 20000) {
            truncated = true
            break
          }
          scanned += 1
        }
        const el = node as Element
        if (el.shadowRoot !== null) {
          if (roots.length < 1024) roots.push(el.shadowRoot)
          else truncated = true
        }
        if (index > 0 && el.getAttribute('data-wt-chat-input') === elementId) {
          matches.push(el)
        }
      }
    }
    if (truncated && matches.length <= 1) return []
    return matches
  }

  function closestShadow(element: Element, selector: string, failClosed = false): Element | null {
    const queue: Element[] = [element]
    const seen = new Set<Element>()
    for (let i = 0; i < queue.length; i += 1) {
      if (seen.size >= 128) return failClosed ? element : null
      const current = queue[i]!
      if (seen.has(current)) continue
      seen.add(current)
      if (elMatch(current, selector)) return current
      const slot = nativeAssignedSlotGetter ? nativeAssignedSlotGetter.call(current) : current.assignedSlot
      if (slot instanceof Element) queue.push(slot)
      const parent = getParent(current)
      if (parent !== null) {
        queue.push(parent)
      } else {
        const root = current.getRootNode()
        if (root instanceof ShadowRoot && root.host instanceof Element) queue.push(root.host)
      }
    }
    return null
  }

  function allowedHost(host: string): boolean {
    switch (host) {
      case 'chatgpt.com':
      case 'github.com':
      case 'claude.ai':
      case 'web.telegram.org':
      case 'web.whatsapp.com':
      case 'teams.microsoft.com':
      case 'teams.live.com':
      case 'teams.cloud.microsoft':
      case 'x.com':
      case 'www.x.com':
      case 'pro.x.com':
      case 'twitter.com':
      case 'www.twitter.com':
      case 'mobile.twitter.com':
      case 'tweetdeck.twitter.com':
      case 'www.reddit.com':
      case 'reddit.com':
      case 'old.reddit.com':
      case 'new.reddit.com':
      case 'sh.reddit.com':
      case 'www.threads.net':
      case 'threads.net':
      case 'www.threads.com':
      case 'threads.com':
      case 'bsky.app':
      case 'www.facebook.com':
      case 'facebook.com':
      case 'm.facebook.com':
      case 'web.facebook.com':
      case 'www.messenger.com':
      case 'messenger.com':
      case 'www.instagram.com':
      case 'instagram.com':
      case 'www.linkedin.com':
      case 'linkedin.com':
      case 'www.zhihu.com':
      case 'zhihu.com':
      case 'zhuanlan.zhihu.com':
      case 'weibo.com':
      case 'www.weibo.com':
      case 's.weibo.com':
      case 'm.weibo.cn':
      case 'www.xiaohongshu.com':
      case 'xiaohongshu.com':
      case 'www.douyin.com':
      case 'douyin.com':
      case 'www.twitch.tv':
      case 'twitch.tv':
      case 'dashboard.twitch.tv':
      case 'substack.com':
      case 'medium.com':
      case 'dev.to':
      case 'www.quora.com':
      case 'quora.com':
      case 'www.producthunt.com':
      case 'producthunt.com':
      case 'linux.do':
      case 'v2ex.com':
      case 'www.v2ex.com':
      case 'nodeseek.com':
      case 'www.nodeseek.com':
      case 'gemini.google.com':
      case 'aistudio.google.com':
      case 'notebooklm.google.com':
      case 'grok.com':
      case 'www.grok.com':
      case 'chat.deepseek.com':
      case 'www.deepseek.com':
      case 'www.perplexity.ai':
      case 'perplexity.ai':
      case 'poe.com':
      case 'www.poe.com':
      case 'chat.mistral.ai':
      case 'copilot.microsoft.com':
      case 'kimi.moonshot.cn':
      case 'www.kimi.com':
      case 'kimi.com':
      case 'www.doubao.com':
      case 'doubao.com':
      case 'yuanbao.tencent.com':
      case 'chat.qwen.ai':
      case 'qwen.ai':
      case 'tongyi.aliyun.com':
      case 'www.tongyi.com':
      case 'qianwen.com':
      case 'www.qianwen.com':
      case 'chatglm.cn':
      case 'www.chatglm.cn':
      case 'huggingface.co':
      case 'openrouter.ai':
      case 'devin.ai':
      case 'app.devin.ai':
      case 'cursor.com':
      case 'www.cursor.com':
      case 'bolt.new':
      case 'lovable.dev':
      case 'replit.com':
      case 'v0.dev':
      case 'linear.app':
      case 'www.notion.so':
      case 'notion.so':
        return true
      default:
        return false
    }
  }

  function chatUrl(value: string): boolean {
    try {
      const url = new URL(value)
      if (url.protocol !== 'https:') return false
      const host = url.hostname.toLowerCase()
      const slack = host === 'app.slack.com' || host.endsWith('.slack.com')
      if (!slack && !allowedHost(host)) return false
      const rawSegs = url.pathname.split('/')
      const decSegs: string[] = []
      for (const seg of rawSegs) {
        if (/%2f|%5c/i.test(seg)) return false
        try {
          const decoded = decodeURIComponent(seg)
          if (decoded.includes('/') || decoded.includes('\\')) return false
          decSegs.push(decoded)
        } catch {
          return false
        }
      }
      const pathname = decSegs.join('/')
      if (host === 'web.telegram.org' && !/^\/(?:a|k)(?:\/|$)/.test(pathname)) return false
      if (slack && !/^\/(?:client|messages)(?:\/|$)/.test(pathname)) return false
      return !/(?:^|\/)(?:settings|api[-_]?keys?|secrets|passwords?|oauth|checkout|payments?|billing|accounts?|auth|sign-?in|sign-?up|log-?in|register)(?:\/|$)/i.test(
        pathname,
      )
    } catch {
      return false
    }
  }

  function managedBreak(node: Node): boolean {
    return (
      node instanceof HTMLBRElement &&
      (node.getAttribute('data-lexical-managed-linebreak') === 'true' || node.getAttribute('data-text') === 'true')
    )
  }

  function ignoredSubtree(node: Element, root: Element): boolean {
    if (node === root) return false
    if (managedBreak(node)) return true
    if (
      node.classList.contains('ProseMirror-trailingBreak') ||
      node.classList.contains('ProseMirror-separator') ||
      node.classList.contains('ProseMirror-gapcursor')
    )
      return true
    for (let cur: Element | null = node; cur !== null && cur !== root; cur = getParent(cur)) {
      if (elMatch(cur, IGNORED_ANCESTOR_SEL)) return true
    }
    return false
  }

  function allowedMarkup(element: HTMLElement): boolean {
    const walker = element.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_ELEMENT)
    for (let current = walker.nextNode(); current !== null; current = walker.nextNode()) {
      if (!(current instanceof Element) || ignoredSubtree(current, element)) continue
      const tag = current.tagName
      if (
        tag !== 'DIV' &&
        tag !== 'P' &&
        tag !== 'SPAN' &&
        tag !== 'BR' &&
        tag !== 'STRONG' &&
        tag !== 'EM' &&
        tag !== 'B' &&
        tag !== 'I' &&
        tag !== 'U' &&
        tag !== 'S'
      )
        return false
    }
    return true
  }

  function blockedContent(element: HTMLElement): boolean {
    for (const node of element.querySelectorAll(
      'img,svg,canvas,button,input,textarea,a,ul,ol,li,table,pre,code,.ProseMirror-widget,[data-node-view-wrapper],[data-decoration-id],[data-mention],[data-lexical-decorator],[data-lexical-mention],[data-slate-void="true"]',
    )) {
      if (!ignoredSubtree(node, element)) return true
    }
    return false
  }

  function mainKind(element: HTMLElement): 'pm' | 'lexical' | 'quill' | 'rooster' | 'draft' | 'slate' | undefined {
    if (element.getAttribute('contenteditable') !== 'true') return undefined
    if (element.matches('.ProseMirror')) return 'pm'
    if (element.matches('[data-lexical-editor="true"],[data-lexical-editor=""]')) return 'lexical'
    if (element.matches('.ql-editor')) return 'quill'
    if (
      element.matches('.public-DraftEditor-content') ||
      closestShadow(element, '.DraftEditor-root') !== null ||
      element.querySelector('[data-contents="true"],[data-block="true"]') !== null
    ) {
      return 'draft'
    }
    if (element.matches('[data-slate-editor="true"],[data-slate-editor=""]')) return 'slate'
    let host: string
    try {
      host = new URL(location.href).hostname.toLowerCase()
    } catch {
      return undefined
    }
    if (
      host === 'web.whatsapp.com' ||
      host === 'www.facebook.com' ||
      host === 'facebook.com' ||
      host === 'm.facebook.com' ||
      host === 'web.facebook.com' ||
      host === 'www.messenger.com' ||
      host === 'messenger.com' ||
      host === 'www.instagram.com' ||
      host === 'instagram.com' ||
      host === 'www.threads.net' ||
      host === 'threads.net' ||
      host === 'www.threads.com' ||
      host === 'threads.com'
    ) {
      return 'lexical'
    }
    if (
      host === 'app.slack.com' ||
      host.endsWith('.slack.com') ||
      host === 'gemini.google.com' ||
      host === 'www.linkedin.com' ||
      host === 'linkedin.com'
    ) {
      return 'quill'
    }
    if (host === 'teams.microsoft.com' || host === 'teams.live.com' || host === 'teams.cloud.microsoft')
      return 'rooster'
    if (
      host === 'x.com' ||
      host === 'www.x.com' ||
      host === 'pro.x.com' ||
      host === 'twitter.com' ||
      host === 'www.twitter.com' ||
      host === 'mobile.twitter.com' ||
      host === 'tweetdeck.twitter.com'
    ) {
      return 'draft'
    }
    return undefined
  }

  function mainBlocks(element: HTMLElement): HTMLElement[] {
    const blocks: HTMLElement[] = []
    for (const child of element.children) {
      if (
        child instanceof HTMLElement &&
        !ignoredSubtree(child, element) &&
        (child.tagName === 'P' || child.tagName === 'DIV')
      ) {
        blocks.push(child)
      }
    }
    return blocks
  }

  function mainFlat(element: HTMLElement): boolean {
    const blocks = mainBlocks(element)
    let nonIgnored = 0
    for (const child of element.children) {
      if (!ignoredSubtree(child, element)) nonIgnored += 1
    }
    if (blocks.length === 0 || blocks.length !== nonIgnored) return false
    for (const block of blocks) {
      if (block.querySelector('p,div') !== null) return false
    }
    return true
  }

  function mainContentInBlocks(element: HTMLElement, blocks: readonly HTMLElement[]): boolean {
    const allowed = new Set<Element>(blocks)
    const stack: Node[] = []
    for (let i = element.childNodes.length - 1; i >= 0; i--) stack.push(element.childNodes[i]!)
    while (stack.length > 0) {
      const cur = stack.pop()!
      if (cur instanceof Element) {
        if (allowed.has(cur) || ignoredSubtree(cur, element)) continue
        if (cur instanceof HTMLBRElement) return false
        for (let i = cur.childNodes.length - 1; i >= 0; i--) stack.push(cur.childNodes[i]!)
      } else if (cur instanceof Text && cur.data !== '') return false
    }
    return true
  }

  function mainDraftBlocks(element: HTMLElement): HTMLElement[] {
    const blocks: HTMLElement[] = []
    for (const node of element.querySelectorAll('[data-block="true"]')) {
      if (node instanceof HTMLElement && !ignoredSubtree(node, element)) blocks.push(node)
    }
    return blocks
  }

  function mainDraftValid(element: HTMLElement): boolean {
    const blocks = mainDraftBlocks(element)
    if (blocks.length === 0) return mainFlat(element)
    for (const block of blocks) {
      if (block.querySelector('[data-block="true"],p') !== null) return false
    }
    return mainContentInBlocks(element, blocks)
  }

  function mainSlateBlocks(element: HTMLElement): HTMLElement[] {
    const blocks: HTMLElement[] = []
    for (const child of element.children) {
      if (
        child instanceof HTMLElement &&
        !ignoredSubtree(child, element) &&
        elAttr(child, 'data-slate-node') === 'element'
      ) {
        blocks.push(child)
      }
    }
    return blocks
  }

  function mainSlateValid(element: HTMLElement): boolean {
    if (element.querySelector('[data-slate-node="element"] [data-slate-node="element"]') !== null) return false
    const blocks = mainSlateBlocks(element)
    if (blocks.length === 0) return mainFlat(element)
    return mainContentInBlocks(element, blocks)
  }

  function plainEditor(element: HTMLElement): boolean {
    const kind = mainKind(element)
    if (kind === undefined || !element.isConnected) return false
    if (elAttr(element, 'aria-readonly') === 'true' || elAttr(element, 'aria-disabled') === 'true') return false
    if (
      elHidden(element) ||
      closestShadow(
        element,
        '[hidden],[inert],[aria-hidden="true"],[aria-disabled="true"],[data-sensitive],[data-wt-root]',
        true,
      ) !== null
    ) {
      return false
    }
    const visQueue: Element[] = [element]
    const visSeen = new Set<Element>()
    for (let i = 0; i < visQueue.length; i += 1) {
      if (visSeen.size >= 256) return false
      const anc = visQueue[i]!
      if (visSeen.has(anc)) continue
      visSeen.add(anc)
      if (elHidden(anc, anc === element)) return false
      const slot = nativeAssignedSlotGetter ? nativeAssignedSlotGetter.call(anc) : anc.assignedSlot
      if (slot instanceof Element) visQueue.push(slot)
      const p = getParent(anc)
      if (p !== null) visQueue.push(p)
      else {
        const root = anc.getRootNode()
        if (root instanceof ShadowRoot && root.host instanceof Element) visQueue.push(root.host)
      }
    }
    if (element.querySelector('[data-sensitive],[data-wt-root]') !== null) return false
    let sawBlock = false
    let sawText = false
    for (const child of element.childNodes) {
      if (child instanceof Text && child.data !== '') sawText = true
      else if (
        child instanceof Element &&
        !ignoredSubtree(child, element) &&
        (child.tagName === 'P' || child.tagName === 'DIV')
      )
        sawBlock = true
    }
    if (sawBlock && sawText) return false
    if (kind === 'draft') {
      if (!mainDraftValid(element)) return false
    } else if (kind === 'slate') {
      if (!mainSlateValid(element)) return false
    } else if (kind === 'pm') {
      const blocks = mainBlocks(element)
      if (blocks.length > 0 ? !mainFlat(element) : element.querySelector('p,div') !== null) return false
    } else if (!mainFlat(element)) {
      return false
    }
    if (!allowedMarkup(element)) return false
    if (blockedContent(element)) return false
    for (const locked of element.querySelectorAll('[contenteditable]')) {
      if (!ignoredSubtree(locked, element)) return false
    }
    return !sensitiveField(element)
  }

  function labelText(element: HTMLElement): string {
    const parts: string[] = []
    const push = (value: string | null | undefined): void => {
      if (typeof value === 'string' && value.trim() !== '') parts.push(value.trim())
    }
    push(element.getAttribute('name'))
    push(element.getAttribute('id'))
    push(element.getAttribute('placeholder'))
    push(element.getAttribute('aria-label'))
    push(element.getAttribute('title'))
    const labelledBy = element.getAttribute('aria-labelledby')
    if (labelledBy !== null && labelledBy.trim() !== '') {
      const rootNode = element.getRootNode()
      for (const id of labelledBy.trim().split(/\s+/)) {
        const shadowTarget = rootNode instanceof ShadowRoot ? (rootNode.getElementById?.(id) ?? null) : null
        push((shadowTarget ?? element.ownerDocument.getElementById(id))?.textContent)
      }
    }
    const parentLabel = element.closest('label')
    if (parentLabel !== null) push(parentLabel.textContent)
    return parts.join(' ')
  }

  function sensitiveField(element: HTMLElement): boolean {
    const autoComplete = (element.getAttribute('autocomplete') ?? '').trim().toLowerCase()
    if (
      autoComplete !== '' &&
      autoComplete
        .split(/\s+/)
        .some((token) => /^(?:username|current-password|new-password|one-time-code|cc-[a-z-]+)$/i.test(token))
    ) {
      return true
    }
    const metadata = labelText(element)
    if (
      metadata !== '' &&
      /(?:pass(?:word|code|phrase)?|pwd|token|secret|api[-_\s]?key|private[-_\s]?key|access[-_\s]?key|auth(?:entication)?[-_\s]?(?:code|key|token)?|otp|totp|2fa|mfa|verif(?:y|ication)[-_\s]?code|security[-_\s]?code|card[-_\s]?(?:number|no|num)|credit[-_\s]?card|debit[-_\s]?card|cvv|cvc|csc|pin(?:\b|[-_\s]?code)|ssn|tax[-_\s]?id|bank[-_\s]?account|routing[-_\s]?number|iban|swift|mnemonic|seed[-_\s]?phrase|密码|口令|密钥|秘钥|私钥|令牌|验证码|动态码|安全码|校验码|银行卡|信用卡|卡号|身份证|社保|支付密码|助记词|密碼|密鑰|私鑰|驗證碼|動態碼|安全碼|校驗碼|銀行卡|卡號|身分證|支付密碼|助記詞|パスワード|暗証番号|トークン|シークレット|秘密鍵|APIキー|認証コード|確認コード|ワンタイム|セキュリティコード|カード番号|クレジットカード|口座番号|비밀번호|암호|토큰|인증번호|보안코드|신용카드|계좌번호|주민등록번호)/i.test(
        metadata,
      )
    ) {
      return true
    }
    const form = closestShadow(element, 'form')
    if (form === null) return false
    if (Element.prototype.querySelector.call(form, 'input[type="password" i]') !== null) return true
    const formMeta = [elAttr(form, 'name'), elAttr(form, 'id'), elAttr(form, 'action'), elAttr(form, 'aria-label')]
      .filter((value): value is string => typeof value === 'string' && value !== '')
      .join(' ')
    return (
      formMeta !== '' &&
      /(?:pass(?:word|code|phrase)?|pwd|token|secret|api[-_\s]?key|private[-_\s]?key|密码|口令|密钥|验证码|パスワード|暗証番号)/i.test(
        formMeta,
      )
    )
  }

  function mainMeaningful(node: Node, root: Element): Node[] {
    const meaningful: Node[] = []
    for (const child of node.childNodes) {
      if (child instanceof Element && ignoredSubtree(child, root)) continue
      if (child instanceof Text && child.data === '') continue
      meaningful.push(child)
    }
    return meaningful
  }

  function mainInline(node: Node, root: Element): string {
    const stack: Node[] = []
    for (let i = node.childNodes.length - 1; i >= 0; i--) stack.push(node.childNodes[i]!)
    let text = ''
    while (stack.length > 0) {
      const cur = stack.pop()!
      if (cur instanceof Element) {
        if (ignoredSubtree(cur, root)) continue
        if (cur instanceof HTMLBRElement) {
          text += '\n'
          continue
        }
        for (let i = cur.childNodes.length - 1; i >= 0; i--) stack.push(cur.childNodes[i]!)
      } else if (cur instanceof Text) {
        text += cur.data
      }
    }
    return text
  }

  function readNode(node: Node, block: HTMLElement, root: Element): string {
    if (node instanceof Element && ignoredSubtree(node, root)) return ''
    if (!(node instanceof Element)) return ''
    const meaningful = mainMeaningful(block, root)
    if (
      node === block &&
      meaningful.length === 1 &&
      meaningful[0] instanceof HTMLBRElement &&
      block.querySelector('.ProseMirror-trailingBreak') === null
    )
      return ''
    return mainInline(node, root)
  }

  function mainQuillBlock(block: HTMLElement, root: Element): string {
    const meaningful = mainMeaningful(block, root)
    if (meaningful.length === 1 && meaningful[0] instanceof HTMLBRElement) return ''
    return mainInline(block, root)
  }

  function mainRoosterBlock(block: HTMLElement, root: Element): string {
    const meaningful = mainMeaningful(block, root)
    if (meaningful.length === 1 && meaningful[0] instanceof HTMLBRElement) return ''
    let text = mainInline(block, root)
    const last = meaningful[meaningful.length - 1]
    if (last instanceof HTMLBRElement && text.endsWith('\n')) text = text.slice(0, -1)
    return text
  }

  function draftText(element: HTMLElement): string {
    const kind = mainKind(element)
    if (kind === 'lexical' || kind === 'quill' || kind === 'rooster') {
      if (!mainFlat(element)) return ''
      const separator = kind === 'lexical' ? '\n\n' : '\n'
      const readBlock = kind === 'quill' ? mainQuillBlock : kind === 'rooster' ? mainRoosterBlock : mainInline
      return mainBlocks(element)
        .map((block) => readBlock(block, element))
        .join(separator)
    }
    if (kind === 'draft') {
      if (!mainDraftValid(element)) return ''
      const blocks = mainDraftBlocks(element)
      if (blocks.length > 0) return blocks.map((block) => mainQuillBlock(block, element)).join('\n')
      return mainBlocks(element)
        .map((block) => mainQuillBlock(block, element))
        .join('\n')
    }
    if (kind === 'slate') {
      if (!mainSlateValid(element)) return ''
      const blocks = mainSlateBlocks(element)
      if (blocks.length > 0) return blocks.map((block) => mainInline(block, element)).join('\n')
      return mainBlocks(element)
        .map((block) => mainInline(block, element))
        .join('\n')
    }
    const blocks = mainBlocks(element)
    if (blocks.length === 0) return readNode(element, element, element)
    return blocks.map((block) => readNode(block, block, element)).join('\n')
  }

  function isDataRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
  }

  function isPlainDoc(doc: PmDoc): boolean {
    if (typeof doc.descendants !== 'function') return false
    let nodes = 0
    let ok = true
    doc.descendants((node) => {
      nodes += 1
      if (nodes > 12000 || !withinDepth(node, 0)) {
        ok = false
        return false
      }
      const name = node.type?.name
      if (name !== 'doc' && name !== 'paragraph' && name !== 'text' && name !== 'hard_break' && name !== 'hardBreak') {
        ok = false
        return false
      }
      if (Array.isArray(node.marks) && node.marks.length > 0) {
        ok = false
        return false
      }
      if (isDataRecord(node.attrs)) {
        const defaults = (node.type as { defaultAttrs?: Record<string, unknown> } | undefined)?.defaultAttrs
        for (const key of Object.keys(node.attrs)) {
          const val = node.attrs[key]
          if (defaults && Object.hasOwn(defaults, key)) {
            if (val !== undefined && val !== defaults[key]) {
              ok = false
              return false
            }
          } else if (val !== undefined && val !== null && val !== false && val !== '') {
            ok = false
            return false
          }
        }
      }
      return name === 'doc' || name === 'paragraph'
    })
    return ok && withinDepth(doc, 0)
  }

  function withinDepth(node: PmNode, depth: number): boolean {
    if (depth > 32) return false
    const content = node.content
    if (content === undefined || typeof content.forEach !== 'function') return true
    let ok = true
    content.forEach((child) => {
      if (!withinDepth(child, depth + 1)) ok = false
    })
    return ok
  }

  function canonicalText(doc: PmDoc): string | undefined {
    const size = doc.content?.size
    if (typeof size !== 'number' || !Number.isFinite(size) || size < 0 || size > 12000) return undefined
    if (typeof doc.textBetween !== 'function' || !isPlainDoc(doc)) return undefined
    const text = doc.textBetween(0, size, '\n', '\n')
    if (typeof text !== 'string' || text.length > 6000) return undefined
    return text
  }

  function readLexicalJson(json: unknown): string | undefined {
    if (!isDataRecord(json)) return undefined
    const root = json.root
    if (!isDataRecord(root) || root.type !== 'root' || !Array.isArray(root.children)) return undefined
    const state = { nodes: 1, chars: 0 }
    const parts: string[] = []
    for (const child of root.children) {
      state.nodes += 1
      if (state.nodes > 12000) return undefined
      if (!isDataRecord(child) || child.type !== 'paragraph' || !Array.isArray(child.children)) return undefined
      if (
        (child.format !== undefined && child.format !== '' && child.format !== 0) ||
        (child.indent !== undefined && child.indent !== 0)
      ) {
        return undefined
      }
      const text = readLexicalInline(child.children, 2, state)
      if (text === undefined) return undefined
      parts.push(text)
    }
    const joined = parts.join('\n\n')
    if (joined.length > 6000 || state.chars > 6000) return undefined
    return joined
  }

  function readLexicalInline(
    children: readonly unknown[],
    depth: number,
    state: { nodes: number; chars: number },
  ): string | undefined {
    if (depth > 32) return undefined
    let text = ''
    for (const child of children) {
      state.nodes += 1
      if (state.nodes > 12000) return undefined
      if (!isDataRecord(child)) return undefined
      if (child.type === 'linebreak') {
        text += '\n'
        continue
      }
      if (child.type !== 'text' || typeof child.text !== 'string' || child.text.length > 6000) return undefined
      if (child.mode !== undefined && child.mode !== 'normal') return undefined
      if ((child.format !== undefined && child.format !== 0) || (child.style !== undefined && child.style !== ''))
        return undefined
      text += child.text
      state.chars += child.text.length
      if (state.chars > 6000) return undefined
    }
    return text
  }

  function readLexicalNodeMap(nodeMap: Map<unknown, unknown>): string | undefined {
    const root = nodeMap.get('root')
    if (!isDataRecord(root) || root.__type !== 'root') return undefined
    const seen = new Set<string>(['root'])
    let nodes = 1
    let chars = 0
    const parts: string[] = []
    let blockKey: unknown = root.__first
    while (blockKey !== null) {
      if (typeof blockKey !== 'string' || seen.has(blockKey)) return undefined
      seen.add(blockKey)
      nodes += 1
      if (nodes > 12000) return undefined
      const block = nodeMap.get(blockKey)
      if (!isDataRecord(block) || (block.__type !== 'paragraph' && block.__type !== 'bidi-paragraph')) {
        return undefined
      }
      if (
        (block.__format !== undefined && block.__format !== 0 && block.__format !== '') ||
        (block.__indent !== undefined && block.__indent !== 0)
      ) {
        return undefined
      }
      let text = ''
      let childKey: unknown = block.__first
      while (childKey !== null) {
        if (typeof childKey !== 'string' || seen.has(childKey)) return undefined
        seen.add(childKey)
        nodes += 1
        if (nodes > 12000) return undefined
        const child = nodeMap.get(childKey)
        if (!isDataRecord(child)) return undefined
        if (child.__type === 'linebreak') {
          text += '\n'
        } else if (
          child.__type === 'text' &&
          child.__mode === 0 &&
          (child.__format === undefined || child.__format === 0) &&
          (child.__style === undefined || child.__style === '') &&
          typeof child.__text === 'string' &&
          child.__text.length <= 6000
        ) {
          text += child.__text
          chars += child.__text.length
          if (chars > 6000) return undefined
        } else {
          return undefined
        }
        childKey = child.__next
      }
      parts.push(text)
      blockKey = block.__next
    }
    const joined = parts.join('\n\n')
    if (joined.length > 6000 || chars > 6000) return undefined
    return joined
  }

  function readLexicalState(editor: LexicalEditorHandle): string | undefined {
    try {
      const editorState = editor.getEditorState()
      if (!isDataRecord(editorState)) return undefined
      if (editorState._nodeMap instanceof Map) {
        return readLexicalNodeMap(editorState._nodeMap)
      }
      if (typeof editorState.toJSON !== 'function') return undefined
      return readLexicalJson(editorState.toJSON())
    } catch {
      return undefined
    }
  }

  function readQuillModel(editor: QuillEditorHandle): string | undefined {
    const contents = editor.getContents()
    if (!isDataRecord(contents) || !Array.isArray(contents.ops) || contents.ops.length > 12000) return undefined
    let concat = ''
    for (const op of contents.ops) {
      if (!isDataRecord(op) || typeof op.insert !== 'string') return undefined
      if (op.attributes !== undefined && (!isDataRecord(op.attributes) || Object.keys(op.attributes).length > 0))
        return undefined
      concat += op.insert
      if (concat.length > 6001) return undefined
    }
    const live = editor.getText()
    if (typeof live !== 'string' || live.length > 6001 || !live.endsWith('\n') || live !== concat) return undefined
    return live.slice(0, -1)
  }

  function roosterTextUnsafe(segment: Record<string, unknown>): boolean {
    if (
      'link' in segment ||
      'code' in segment ||
      'decorator' in segment ||
      'entity' in segment ||
      'data' in segment ||
      'dataset' in segment ||
      'mention' in segment
    ) {
      return true
    }
    const format = segment.format
    if (format === undefined) return false
    if (!isDataRecord(format)) return true
    for (const key of Object.keys(format)) {
      const val = format[key]
      if (/link|code|decorator|entity|mention|href/i.test(key)) return true
      if (key === 'fontWeight') {
        if (val !== undefined && val !== '' && val !== 'normal' && val !== '400' && val !== 400) return true
      } else if (
        /^(?:italic|underline|underlineColor|strikethrough|superscript|subscript|superOrSubScriptSequence)$/i.test(key)
      ) {
        if (val !== undefined && val !== false && val !== '' && val !== 'normal' && val !== 'none') return true
      }
    }
    return false
  }

  function readRoosterModel(model: unknown): string | undefined {
    if (!isDataRecord(model) || model.blockGroupType !== 'Document' || !Array.isArray(model.blocks)) return undefined
    if (model.blocks.length > 12000) return undefined
    const lines: string[] = []
    let nodes = 1
    let chars = 0
    for (const block of model.blocks) {
      nodes += 1
      if (nodes > 12000) return undefined
      if (!isDataRecord(block) || block.blockType !== 'Paragraph' || !Array.isArray(block.segments)) return undefined
      let line = ''
      let hadBr = false
      for (const segment of block.segments) {
        nodes += 1
        if (nodes > 12000) return undefined
        if (!isDataRecord(segment)) return undefined
        if (segment.segmentType === 'SelectionMarker') continue
        if (segment.segmentType === 'Br') {
          lines.push(line)
          line = ''
          hadBr = true
          continue
        }
        if (
          segment.segmentType !== 'Text' ||
          typeof segment.text !== 'string' ||
          segment.text.length > 6000 ||
          roosterTextUnsafe(segment)
        ) {
          return undefined
        }
        line += segment.text
        chars += segment.text.length
        if (chars > 6000) return undefined
      }
      if (line !== '' || !hadBr) lines.push(line)
    }
    const text = lines.join('\n')
    if (text.length > 6000) return undefined
    return text
  }

  function extractDraftBlocks(content: Record<string, unknown>): unknown[] | undefined {
    if (typeof content.getBlocksAsArray === 'function') {
      const list = content.getBlocksAsArray()
      if (Array.isArray(list)) return list
    }
    if (typeof content.getBlockMap === 'function') {
      const map = content.getBlockMap()
      if (isDataRecord(map)) {
        if (typeof map.toArray === 'function') {
          const list = map.toArray()
          if (Array.isArray(list)) return list
        }
        if (typeof map.forEach === 'function') {
          const list: unknown[] = []
          ;(map.forEach as (fn: (block: unknown) => void) => void)((block) => {
            if (list.length <= 12000) list.push(block)
          })
          return list
        }
        if (typeof map.values === 'function') {
          return Array.from(map.values() as Iterable<unknown>)
        }
      }
    }
    return undefined
  }

  function readDraftState(editorState: unknown):
    | {
        text: string
        firstKey: string
        lastKey: string
        lastLength: number
      }
    | undefined {
    if (!isDataRecord(editorState) || typeof editorState.getCurrentContent !== 'function') return undefined
    const content = editorState.getCurrentContent()
    if (!isDataRecord(content) || typeof content.getPlainText !== 'function') return undefined
    const blocks = extractDraftBlocks(content)
    if (blocks === undefined || blocks.length === 0 || blocks.length > 12000) return undefined
    let chars = 0
    const parts: string[] = []
    let firstKey = ''
    let lastKey = ''
    let lastLength = 0
    for (let index = 0; index < blocks.length; index += 1) {
      const block = blocks[index]
      if (!isDataRecord(block) || typeof block.getText !== 'function') return undefined
      const type = typeof block.getType === 'function' ? block.getType() : 'unstyled'
      if (type !== 'unstyled' && type !== 'paragraph') return undefined
      const text = block.getText()
      if (typeof text !== 'string' || text.length > 6000) return undefined
      chars += text.length
      if (chars > 6000) return undefined
      if (typeof block.getData === 'function') {
        const data = block.getData()
        if (isDataRecord(data) && typeof data.size === 'number' && data.size > 0) return undefined
      }
      for (let offset = 0; offset < text.length; offset += 1) {
        if (typeof block.getInlineStyleAt === 'function') {
          const style = block.getInlineStyleAt(offset)
          if (isDataRecord(style) && typeof style.size === 'number' && style.size > 0) return undefined
        }
        if (typeof block.getEntityAt === 'function') {
          const entity = block.getEntityAt(offset)
          if (entity !== null && entity !== undefined) {
            if (typeof content.getEntity !== 'function') return undefined
            const entityInstance = (content.getEntity as (key: unknown) => unknown)(entity)
            const entityType =
              isDataRecord(entityInstance) && typeof entityInstance.getType === 'function'
                ? String((entityInstance.getType as () => unknown)()).toUpperCase()
                : ''
            if (entityType !== 'MENTION' && entityType !== 'HASHTAG' && entityType !== 'CASHTAG') {
              return undefined
            }
          }
        }
      }
      const key = typeof block.getKey === 'function' ? block.getKey() : ''
      if (index === 0) firstKey = typeof key === 'string' ? key : ''
      if (index === blocks.length - 1) {
        lastKey = typeof key === 'string' ? key : ''
        lastLength = text.length
      }
      parts.push(text)
    }
    const joined = parts.join('\n')
    const plain = content.getPlainText('\n')
    if (typeof plain !== 'string' || plain !== joined || joined.length > 6000) return undefined
    return { text: joined, firstKey, lastKey, lastLength }
  }

  function isPlainSlateLeaf(node: Record<string, unknown>): boolean {
    for (const key of Object.keys(node)) {
      if (key === 'text') continue
      const val = node[key]
      if (val !== undefined && val !== false && val !== null && val !== '') return false
    }
    return true
  }

  function walkSlateNode(
    node: unknown,
    path: number[],
    depth: number,
    state: { nodes: number; chars: number },
    leaves: Array<{ path: number[]; text: string }>,
  ): boolean {
    if (state.nodes >= 12000 || depth > 32) return false
    state.nodes += 1
    if (!isDataRecord(node)) return false
    if (typeof node.text === 'string' && !Array.isArray(node.children)) {
      if (!isPlainSlateLeaf(node)) return false
      if (state.chars + node.text.length > 6000) return false
      state.chars += node.text.length
      leaves.push({ path: path.slice(), text: node.text })
      return true
    }
    if (depth > 0 || !Array.isArray(node.children) || node.children.length > 12000) return false
    if (node.type !== undefined && node.type !== 'paragraph') return false
    for (const key of Object.keys(node)) {
      if (key === 'type' || key === 'children') continue
      const val = node[key]
      if (val !== undefined && val !== false && val !== null && val !== '') return false
    }
    for (let index = 0; index < node.children.length; index += 1) {
      const childPath = path.slice()
      childPath.push(index)
      if (!walkSlateNode(node.children[index], childPath, depth + 1, state, leaves)) return false
    }
    return true
  }

  function readSlateModel(children: unknown):
    | {
        text: string
        firstPath: number[]
        lastPath: number[]
        lastText: string
      }
    | undefined {
    if (!Array.isArray(children) || children.length === 0 || children.length > 12000) return undefined
    const state = { nodes: 0, chars: 0 }
    const leaves: Array<{ path: number[]; text: string }> = []
    const parts: string[] = []
    for (let index = 0; index < children.length; index += 1) {
      const blockLeaves: Array<{ path: number[]; text: string }> = []
      if (!walkSlateNode(children[index], [index], 0, state, blockLeaves)) return undefined
      let block = ''
      for (const leaf of blockLeaves) {
        block += leaf.text
        leaves.push(leaf)
      }
      parts.push(block)
    }
    const text = parts.join('\n')
    const first = leaves[0]
    const last = leaves[leaves.length - 1]
    if (first === undefined || last === undefined || text.length > 6000) return undefined
    return { text, firstPath: first.path.slice(), lastPath: last.path.slice(), lastText: last.text }
  }

  function readActual(view: ChatEditorHandle): string | undefined {
    try {
      if (view.kind === 'pm') return canonicalText(view.value.state.doc)
      if (view.kind === 'lexical') return readLexicalState(view.value)
      if (view.kind === 'quill') return readQuillModel(view.value)
      if (view.kind === 'draft') return readDraftState(view.value.getEditorState())?.text
      if (view.kind === 'slate') return readSlateModel(view.value.children)?.text
      return readRoosterModel(view.value.getContentModelCopy('clean'))
    } catch {
      return undefined
    }
  }

  function guardHandle(view: ChatEditorHandle): ChatReplacementStatus | undefined {
    try {
      if (view.kind === 'pm') {
        if (view.value.composing === true || view.value.editable === false) return 'failed'
        return undefined
      }
      if (view.kind === 'lexical') {
        if (view.value.isEditable() !== true || view.value.isComposing() === true) return 'failed'
        return undefined
      }
      if (view.kind === 'quill') {
        if (view.value.isEnabled() !== true) return 'failed'
        return undefined
      }
      if (view.kind === 'draft') {
        if (view.value.isReadOnly() === true || view.value.isComposing() === true) return 'failed'
        return undefined
      }
      if (view.kind === 'slate') {
        return undefined
      }
      if (view.value.isDisposed() === true) return 'failed'
      return undefined
    } catch {
      return 'failed'
    }
  }

  function writeModel(view: EditorViewHandle, normalized: string): ChatReplacementStatus {
    const schema = view.state.schema
    const lines = normalized.split('\n')
    const paragraphType = schema.nodes?.paragraph
    const hardBreak = schema.nodes?.hard_break ?? schema.nodes?.hardBreak
    if (
      paragraphType === undefined ||
      typeof paragraphType.create !== 'function' ||
      typeof schema.text !== 'function'
    ) {
      return 'unsupported'
    }
    const transactionHost = view.state.tr
    if (
      transactionHost === undefined ||
      typeof transactionHost.replaceWith !== 'function' ||
      typeof view.dispatch !== 'function'
    ) {
      return 'unsupported'
    }
    const size = view.state.doc.content?.size
    if (typeof size !== 'number') return 'unsupported'
    let blockCount = 0
    view.state.doc.content?.forEach?.((child) => {
      if (child.type?.name === 'paragraph') blockCount += 1
    })
    const buildSingle = (): unknown | undefined => {
      if (lines.length <= 1) {
        const line = lines[0] ?? ''
        return paragraphType.create(null, line !== '' ? [schema.text!(line)] : [])
      }
      if (hardBreak === undefined || typeof hardBreak.create !== 'function') return undefined
      const inline: unknown[] = []
      for (let index = 0; index < lines.length; index += 1) {
        if (index > 0) inline.push(hardBreak.create())
        const line = lines[index] ?? ''
        if (line !== '') inline.push(schema.text!(line))
      }
      return paragraphType.create(null, inline)
    }
    const checkDoc = (doc: unknown): doc is PmNode => {
      const candidate = doc as
        | {
            readonly content?: { readonly size?: unknown; forEach(callback: (child: PmNode) => void): void }
            textBetween?(from: number, to: number, blockSep: string, leafSep: string): string
          }
        | undefined
      const candidateSize = candidate?.content?.size
      return (
        typeof candidateSize === 'number' &&
        typeof candidate?.textBetween === 'function' &&
        isPlainDoc(candidate as PmNode) &&
        candidate.textBetween(0, candidateSize, '\n', '\n') === normalized
      )
    }
    let replacement: unknown
    const useMulti =
      lines.length > 1 && (blockCount > 1 || hardBreak === undefined || typeof hardBreak.create !== 'function')
    if (useMulti) {
      replacement = lines.map((line) => paragraphType.create(null, line !== '' ? [schema.text!(line)] : []))
    } else {
      replacement = buildSingle()
      if (replacement === undefined) return 'unsupported'
    }
    let transaction = transactionHost.replaceWith(0, size, replacement)
    const txDoc = (transaction as { doc?: unknown } | undefined)?.doc
    if (txDoc !== undefined && !checkDoc(txDoc)) {
      const single = useMulti ? buildSingle() : undefined
      const freshTr = single !== undefined ? view.state.tr : undefined
      if (freshTr === undefined || typeof freshTr.replaceWith !== 'function') return 'failed'
      transaction = freshTr.replaceWith(0, size, single)
      const singleDoc = (transaction as { doc?: unknown } | undefined)?.doc
      if (singleDoc !== undefined && !checkDoc(singleDoc)) return 'failed'
    }
    view.dispatch(transaction)
    return checkDoc(view.state.doc) ? 'ok' : 'failed'
  }

  function writeLexical(editor: LexicalEditorHandle, normalized: string): ChatReplacementStatus {
    const paragraphs = normalized.split('\n\n').map((para) => {
      const children: unknown[] = []
      para.split('\n').forEach((line, index) => {
        if (index > 0) children.push({ type: 'linebreak', version: 1 })
        if (line !== '')
          children.push({ type: 'text', version: 1, text: line, detail: 0, format: 0, mode: 'normal', style: '' })
      })
      return {
        type: 'paragraph',
        version: 1,
        children,
        direction: null,
        format: '',
        indent: 0,
        textFormat: 0,
        textStyle: '',
      }
    })
    const serialized = {
      root: { type: 'root', version: 1, children: paragraphs, direction: null, format: '', indent: 0 },
    }
    let next: unknown
    try {
      next = editor.parseEditorState(JSON.stringify(serialized))
    } catch {
      return 'unsupported'
    }
    editor.setEditorState(next, { tag: 'history-push' })
    editor.focus?.(undefined, { defaultSelection: 'rootEnd' })
    return readLexicalState(editor) === normalized ? 'ok' : 'failed'
  }

  function writeQuill(editor: QuillEditorHandle, normalized: string): ChatReplacementStatus {
    const history = editor.history ?? editor.getModule?.('history')
    history?.cutoff?.()
    editor.setText(normalized + '\n', 'user')
    editor.setSelection?.(normalized.length, 0, 'silent')
    history?.cutoff?.()
    return readQuillModel(editor) === normalized ? 'ok' : 'failed'
  }

  function writeRooster(editor: RoosterEditorHandle, normalized: string, expectedText: string): ChatReplacementStatus {
    const blocks: RoosterWriteBlock[] = normalized.split('\n').map((line) => ({
      blockType: 'Paragraph',
      format: {},
      segments: line === '' ? [{ segmentType: 'Br', format: {} }] : [{ segmentType: 'Text', text: line, format: {} }],
    }))
    blocks[blocks.length - 1]!.segments.push({ segmentType: 'SelectionMarker', isSelected: true, format: {} })
    const outcome: { status: ChatReplacementStatus } = { status: 'failed' }
    editor.formatContentModel(
      (model) => {
        const live = readRoosterModel(model)
        if (live === undefined) {
          outcome.status = 'unsupported'
          return false
        }
        if (live !== expectedText) {
          outcome.status = 'changed'
          return false
        }
        model.blocks = blocks
        outcome.status = 'ok'
        return true
      },
      { apiName: 'inputTranslation', changeSource: 'inputTranslation' },
    )
    if (outcome.status !== 'ok') return outcome.status
    const verified = readRoosterModel(editor.getContentModelCopy('clean'))
    return verified === normalized ? 'ok' : 'failed'
  }

  function writeDraft(handle: DraftEditorHandle, normalized: string): ChatReplacementStatus {
    const editorState = handle.getEditorState()
    const before = readDraftState(editorState)
    if (!isDataRecord(editorState) || before === undefined) return 'unsupported'
    const content = editorState.getCurrentContent()
    if (!isDataRecord(content)) return 'unsupported'

    const ContentStateCtor = (
      content as { constructor?: { createFromText?: (text: string, delimiter?: string) => unknown } }
    ).constructor
    const EditorStateCtor = (
      editorState as {
        constructor?: {
          push?: (state: unknown, contentState: unknown, changeType: string) => unknown
          moveFocusToEnd?: (state: unknown) => unknown
          moveSelectionToEnd?: (state: unknown) => unknown
          forceSelection?: (state: unknown, selection: unknown) => unknown
          acceptSelection?: (state: unknown, selection: unknown) => unknown
        }
      }
    ).constructor
    if (typeof ContentStateCtor?.createFromText === 'function' && typeof EditorStateCtor?.push === 'function') {
      const nextContent = ContentStateCtor.createFromText(normalized, '\n')
      let nextState = EditorStateCtor.push(editorState, nextContent, 'insert-fragment')
      if (typeof EditorStateCtor.moveFocusToEnd === 'function') {
        nextState = EditorStateCtor.moveFocusToEnd(nextState)
      } else if (typeof EditorStateCtor.moveSelectionToEnd === 'function') {
        nextState = EditorStateCtor.moveSelectionToEnd(nextState)
      }
      if (!handle.commit(nextState)) return 'unsupported'
      const after = readDraftState(handle.getEditorState())
      if (after?.text === normalized) return 'ok'
      if (handle.controlled && (after === undefined || after.text === before.text)) return 'ok'
      if (!handle.controlled && draftText(handle.root) === normalized) return 'ok'
      return 'failed'
    }

    if (typeof editorState.getSelection === 'function' && before.firstKey !== '' && before.lastKey !== '') {
      const savedDomRanges: Range[] = []
      try {
        const sel = handle.root.ownerDocument.getSelection()
        if (sel) for (let r = 0; r < sel.rangeCount; r += 1) savedDomRanges.push(sel.getRangeAt(r).cloneRange())
      } catch {
        void 0
      }
      const restorePreSelection = (): void => {
        try {
          const cur = readDraftState(handle.getEditorState())
          if (cur && cur.text !== before.text) return
          handle.commit(editorState)
          const sel = handle.root.ownerDocument.getSelection()
          if (sel) {
            sel.removeAllRanges()
            for (const r of savedDomRanges) sel.addRange(r)
          }
        } catch {
          void 0
        }
      }
      const selection = editorState.getSelection()
      if (isDataRecord(selection) && typeof selection.merge === 'function') {
        const fullSelection = selection.merge({
          anchorKey: before.firstKey,
          anchorOffset: 0,
          focusKey: before.lastKey,
          focusOffset: before.lastLength,
          isBackward: false,
          hasFocus: true,
        })
        let selectedState: unknown
        if (typeof EditorStateCtor?.forceSelection === 'function') {
          selectedState = EditorStateCtor.forceSelection(editorState, fullSelection)
        } else if (typeof EditorStateCtor?.acceptSelection === 'function') {
          selectedState = EditorStateCtor.acceptSelection(editorState, fullSelection)
        } else if (typeof editorState.getImmutable === 'function' && typeof EditorStateCtor === 'function') {
          const imm = editorState.getImmutable()
          if (isDataRecord(imm) && typeof imm.merge === 'function') {
            selectedState = new (EditorStateCtor as unknown as new (record: unknown) => unknown)(
              imm.merge({ selection: fullSelection, forceSelection: true }),
            )
          }
        }
        if (selectedState !== undefined && !handle.commit(selectedState)) {
          restorePreSelection()
          return 'unsupported'
        }
      }
      const liveSel = handle.getEditorState()?.getSelection()
      const selOk =
        isDataRecord(liveSel) &&
        (typeof liveSel.getAnchorKey === 'function' ? liveSel.getAnchorKey() : liveSel.anchorKey) === before.firstKey &&
        (typeof liveSel.getAnchorOffset === 'function' ? liveSel.getAnchorOffset() : liveSel.anchorOffset) === 0 &&
        (typeof liveSel.getFocusKey === 'function' ? liveSel.getFocusKey() : liveSel.focusKey) === before.lastKey &&
        (typeof liveSel.getFocusOffset === 'function' ? liveSel.getFocusOffset() : liveSel.focusOffset) ===
          before.lastLength
      if (!selOk) {
        restorePreSelection()
        return 'unsupported'
      }
      try {
        const domSelection = handle.root.ownerDocument.getSelection()
        if (domSelection !== null) {
          const range = handle.root.ownerDocument.createRange()
          range.selectNodeContents(handle.root)
          domSelection.removeAllRanges()
          domSelection.addRange(range)
        }
      } catch {
        void 0
      }
      if (handle.pasteText(normalized)) {
        const afterPaste = readDraftState(handle.getEditorState())
        if (
          afterPaste?.text === normalized ||
          (handle.controlled && (afterPaste === undefined || afterPaste.text === before.text)) ||
          (!handle.controlled && draftText(handle.root) === normalized)
        ) {
          return 'ok'
        }
        if (afterPaste?.text === before.text) restorePreSelection()
        return 'failed'
      }
      try {
        if (typeof DataTransfer === 'function' && typeof ClipboardEvent === 'function') {
          const dt = new DataTransfer()
          dt.setData('text/plain', normalized)
          const pasteEvent = new ClipboardEvent('paste', {
            bubbles: true,
            cancelable: true,
            clipboardData: dt,
          })
          handle.root.dispatchEvent(pasteEvent)
          const afterDomPaste = readDraftState(handle.getEditorState())
          if (afterDomPaste?.text === normalized || (!handle.controlled && draftText(handle.root) === normalized)) {
            return 'ok'
          }
          if (afterDomPaste === undefined || afterDomPaste.text !== before.text || pasteEvent.defaultPrevented) {
            if (afterDomPaste?.text === before.text) restorePreSelection()
            return 'failed'
          }
        }
      } catch {
        restorePreSelection()
        return 'failed'
      }
      restorePreSelection()
    }
    return 'unsupported'
  }

  function writeSlate(editor: SlateEditorHandle, normalized: string, expectedText: string): ChatReplacementStatus {
    const fresh = readSlateModel(editor.children)
    if (fresh === undefined) return 'unsupported'
    if (fresh.text !== expectedText) return 'changed'
    editor.apply({
      type: 'set_selection',
      properties: editor.selection,
      newProperties: {
        anchor: { path: fresh.firstPath.slice(), offset: 0 },
        focus: { path: fresh.lastPath.slice(), offset: fresh.lastText.length },
      },
    })
    editor.insertText(normalized)
    const written = readSlateModel(editor.children)
    return written !== undefined && written.text === normalized ? 'ok' : 'failed'
  }

  function writeHandle(view: ChatEditorHandle, normalized: string, expectedText: string): ChatReplacementStatus {
    try {
      if (view.kind === 'rooster') return writeRooster(view.value, normalized, expectedText)
      if (view.kind === 'slate') return writeSlate(view.value, normalized, expectedText)
      if (view.kind === 'pm') return writeModel(view.value, normalized)
      if (view.kind === 'lexical') return writeLexical(view.value, normalized)
      if (view.kind === 'draft') return writeDraft(view.value, normalized)
      return writeQuill(view.value, normalized)
    } catch {
      return 'failed'
    }
  }

  function acceptView(value: unknown, root: HTMLElement): EditorViewHandle | undefined {
    if (!isDataRecord(value) || value.dom !== root) return undefined
    const state = value.state
    if (!isDataRecord(state) || !isDataRecord(state.schema) || !isDataRecord(state.doc)) return undefined
    if (!isDataRecord(state.tr) || typeof value.dispatch !== 'function') return undefined
    if (typeof state.doc.textBetween !== 'function') return undefined
    return value as unknown as EditorViewHandle
  }

  function acceptLexical(value: unknown, root: HTMLElement): LexicalEditorHandle | undefined {
    if (!isDataRecord(value)) return undefined
    if (
      typeof value.getRootElement !== 'function' ||
      typeof value.getEditorState !== 'function' ||
      typeof value.parseEditorState !== 'function' ||
      typeof value.setEditorState !== 'function' ||
      typeof value.isEditable !== 'function' ||
      typeof value.isComposing !== 'function'
    )
      return undefined
    try {
      if (value.getRootElement() !== root) return undefined
    } catch {
      return undefined
    }
    return value as unknown as LexicalEditorHandle
  }

  function acceptQuill(value: unknown, root: HTMLElement): QuillEditorHandle | undefined {
    if (!isDataRecord(value)) return undefined
    if (
      typeof value.getContents !== 'function' ||
      typeof value.getText !== 'function' ||
      typeof value.setText !== 'function' ||
      typeof value.isEnabled !== 'function'
    )
      return undefined
    try {
      if (value.root !== root) return undefined
    } catch {
      return undefined
    }
    return value as unknown as QuillEditorHandle
  }

  function acceptRooster(value: unknown, root: HTMLElement): RoosterEditorHandle | undefined {
    if (!isDataRecord(value)) return undefined
    if (
      typeof value.getCore !== 'function' ||
      typeof value.getContentModelCopy !== 'function' ||
      typeof value.formatContentModel !== 'function' ||
      typeof value.isDisposed !== 'function'
    )
      return undefined
    try {
      const core = value.getCore()
      if (!isDataRecord(core) || core.physicalRoot !== root) return undefined
    } catch {
      return undefined
    }
    return value as unknown as RoosterEditorHandle
  }

  function isDraftEditorState(value: unknown): value is DraftEditorState {
    return (
      isDataRecord(value) && typeof value.getCurrentContent === 'function' && typeof value.getSelection === 'function'
    )
  }

  function unwrapElementRef(value: unknown): Element | undefined {
    if (value instanceof Element) return value
    if (isDataRecord(value) && value.current instanceof Element) return value.current
    return undefined
  }

  function resolveDraftOwnership(value: Record<string, unknown>, root: HTMLElement): 'bound' | 'foreign' | 'unbound' {
    const refs = isDataRecord(value.refs) ? value.refs : undefined
    const editorEl =
      unwrapElementRef(value.editor) ??
      unwrapElementRef(value._editor) ??
      (refs !== undefined ? unwrapElementRef(refs.editor) : undefined)
    if (editorEl !== undefined) {
      return editorEl === root ? 'bound' : 'foreign'
    }
    const containerEl =
      unwrapElementRef(value.editorContainer) ??
      (refs !== undefined ? unwrapElementRef(refs.editorContainer) : undefined)
    if (containerEl !== undefined) {
      if (containerEl !== root && containerEl.querySelectorAll('.public-DraftEditor-content').length > 1)
        return 'foreign'
      return containerEl === root || containerEl.contains(root) ? 'bound' : 'foreign'
    }
    const entries = Object.values(value).slice(0, 32)
    let sawForeignDraftDom = false
    for (const entry of entries) {
      const el = unwrapElementRef(entry)
      if (el === undefined) continue
      if (el === root || (el.contains(root) && el.querySelectorAll('.public-DraftEditor-content').length <= 1)) {
        return 'bound'
      }
      if (el.matches?.('.public-DraftEditor-content,.DraftEditor-root,.DraftEditor-editorContainer') === true) {
        sawForeignDraftDom = true
      }
    }
    return sawForeignDraftDom ? 'foreign' : 'unbound'
  }

  function acceptDraft(
    value: unknown,
    root: HTMLElement,
    expectedText: string,
    allowUnboundProps = false,
  ): DraftEditorHandle | undefined {
    if (!isDataRecord(value)) return undefined
    const props = isDataRecord(value.props) ? value.props : undefined
    const stateCandidate = isDraftEditorState(value._latestEditorState)
      ? value._latestEditorState
      : props !== undefined && isDraftEditorState(props.editorState)
        ? props.editorState
        : isDraftEditorState(value.editorState)
          ? value.editorState
          : undefined
    if (stateCandidate === undefined) return undefined
    const updateFn = typeof value.update === 'function' ? value.update : undefined
    const onChangeFn =
      props !== undefined && typeof props.onChange === 'function'
        ? props.onChange
        : typeof value.onChange === 'function'
          ? value.onChange
          : undefined
    if (updateFn === undefined && onChangeFn === undefined) return undefined

    const ownership = resolveDraftOwnership(value, root)
    if (ownership === 'foreign') return undefined
    if (ownership === 'unbound') {
      if (!allowUnboundProps) return undefined
      const model = readDraftState(stateCandidate)
      if (model === undefined || model.text !== expectedText) return undefined
    }

    const controlled = props !== undefined && isDraftEditorState(props.editorState)
    let committedState: unknown
    return {
      root,
      controlled,
      getEditorState() {
        if (isDraftEditorState(value._latestEditorState)) return value._latestEditorState
        const liveProps = isDataRecord(value.props) ? value.props : undefined
        if (liveProps !== undefined && isDraftEditorState(liveProps.editorState)) {
          return liveProps.editorState
        }
        if (isDraftEditorState(committedState)) return committedState
        if (isDraftEditorState(value.editorState)) return value.editorState
        return undefined
      },
      isReadOnly() {
        const liveProps = isDataRecord(value.props) ? value.props : value
        return liveProps.readOnly === true || value.readOnly === true
      },
      isComposing() {
        if (value._isInCompositionMode === true) return true
        const current = this.getEditorState()
        return typeof current?.isInCompositionMode === 'function' && current.isInCompositionMode() === true
      },
      commit(nextState: unknown) {
        if (!isDraftEditorState(nextState)) return false
        if (typeof value.update === 'function') {
          ;(value.update as (s: unknown) => void).call(value, nextState)
          return true
        }
        const liveProps = isDataRecord(value.props) ? value.props : undefined
        if (liveProps !== undefined && typeof liveProps.onChange === 'function') {
          ;(liveProps.onChange as (s: unknown) => void).call(liveProps, nextState)
          return true
        }
        if (typeof value.onChange === 'function') {
          committedState = nextState
          ;(value.onChange as (s: unknown) => void).call(value, nextState)
          return true
        }
        return false
      },
      pasteText(text: string) {
        const handler =
          isDataRecord(value._handler) && typeof value._handler.onPaste === 'function'
            ? value._handler.onPaste
            : typeof value._onPaste === 'function'
              ? value._onPaste
              : undefined
        if (typeof handler !== 'function') return false
        const fakeEvent = {
          preventDefault() {
            return undefined
          },
          stopPropagation() {
            return undefined
          },
          clipboardData: {
            types: ['text/plain'],
            files: [],
            items: [],
            getData(format: string) {
              return format === 'text/plain' || format === 'Text' ? text : ''
            },
          },
        }
        try {
          if (isDataRecord(value._handler) && handler === value._handler.onPaste) {
            ;(handler as (ed: unknown, ev: unknown) => void).call(value._handler, value, fakeEvent)
          } else {
            ;(handler as (ev: unknown) => void).call(value, fakeEvent)
          }
          return true
        } catch {
          return false
        }
      },
    }
  }

  function acceptSlate(
    value: unknown,
    root: HTMLElement,
    allowUnbound: boolean,
    expectedText: string,
  ): SlateEditorHandle | undefined {
    if (!isDataRecord(value)) return undefined
    if (!Array.isArray(value.children) || typeof value.apply !== 'function' || typeof value.insertText !== 'function') {
      return undefined
    }
    const domRef = unwrapElementRef(value.dom) ?? unwrapElementRef(value.root) ?? unwrapElementRef(value.el)
    if (domRef !== undefined) {
      if (domRef !== root) return undefined
    } else if (!allowUnbound) {
      return undefined
    }
    let model: ReturnType<typeof readSlateModel>
    try {
      model = readSlateModel(value.children)
    } catch {
      return undefined
    }
    if (model === undefined || model.text !== expectedText) return undefined
    const apply = value.apply
    const insertText = value.insertText
    return {
      get children() {
        return (value as { children: unknown }).children
      },
      get selection() {
        return (value as { selection: unknown }).selection
      },
      apply(operation) {
        ;(apply as (op: unknown) => void).call(value, operation)
      },
      insertText(next) {
        ;(insertText as (t: string) => void).call(value, next)
      },
    }
  }

  function acceptHandle(
    value: unknown,
    root: HTMLElement,
    expectedText: string,
    allowUnbound = false,
  ): ChatEditorHandle | undefined {
    const view = acceptView(value, root)
    if (view !== undefined) return { kind: 'pm', value: view }
    const lexical = acceptLexical(value, root)
    if (lexical !== undefined) return { kind: 'lexical', value: lexical }
    const quill = acceptQuill(value, root)
    if (quill !== undefined) return { kind: 'quill', value: quill }
    const rooster = acceptRooster(value, root)
    if (rooster !== undefined) return { kind: 'rooster', value: rooster }
    const draft = acceptDraft(value, root, expectedText, allowUnbound)
    if (draft !== undefined) return { kind: 'draft', value: draft }
    if (mainKind(root) === 'slate') {
      const slate = acceptSlate(value, root, allowUnbound, expectedText)
      if (slate !== undefined) return { kind: 'slate', value: slate }
    }
    return undefined
  }

  function considerCandidate(
    value: unknown,
    root: HTMLElement,
    expectedText: string,
    seen: Set<unknown>,
    depth: number,
    allowUnbound = false,
  ): ChatEditorHandle | undefined {
    if (depth > 16 || typeof value !== 'object' || value === null || seen.has(value)) return undefined
    seen.add(value)
    const direct = acceptHandle(value, root, expectedText, allowUnbound)
    if (direct !== undefined) return direct
    if (Array.isArray(value)) {
      for (let i = 0; i < Math.min(value.length, 8); i += 1) {
        const item = considerCandidate(value[i], root, expectedText, seen, depth + 1, allowUnbound)
        if (item !== undefined) return item
      }
      return undefined
    }
    if (!isDataRecord(value)) return undefined
    for (const key of ['view', 'editor', 'current', 'quill', '_editor', 'draftEditor', 'deps'] as const) {
      if (key in value) {
        const nested = considerCandidate(value[key], root, expectedText, seen, depth + 1, allowUnbound)
        if (nested !== undefined) return nested
      }
    }
    return undefined
  }

  function holderOn(
    record: Record<string, unknown>,
    root: HTMLElement,
    expectedText: string,
    seen: Set<unknown>,
    allowUnbound = false,
  ): ChatEditorHandle | undefined {
    const direct = acceptHandle(record, root, expectedText, allowUnbound)
    if (direct !== undefined) return direct
    for (const key of ['editor', 'view', 'quill', '_editor', 'draftEditor'] as const) {
      if (key in record) {
        const nested = considerCandidate(record[key], root, expectedText, seen, 0, allowUnbound)
        if (nested !== undefined) return nested
      }
    }
    return undefined
  }

  function editorOnFiber(
    fiber: unknown,
    root: HTMLElement,
    expectedText: string,
    allowUnbound: boolean,
  ): ChatEditorHandle | undefined {
    if (!isDataRecord(fiber)) return undefined
    const seen = new Set<unknown>()
    try {
      const stateNode = fiber.stateNode
      if (isDataRecord(stateNode)) {
        const fromNode = holderOn(stateNode, root, expectedText, seen, allowUnbound)
        if (fromNode !== undefined) return fromNode
      }
      const props = fiber.memoizedProps
      if (isDataRecord(props)) {
        const fromProps = holderOn(props, root, expectedText, seen, allowUnbound)
        if (fromProps !== undefined) return fromProps
      }
      let hook: unknown = fiber.memoizedState
      const seenHooks = new Set<unknown>()
      for (let count = 0; count < 80 && isDataRecord(hook); count += 1) {
        if (seenHooks.has(hook)) break
        seenHooks.add(hook)
        const fromHook = considerCandidate(hook.memoizedState, root, expectedText, seen, 0, allowUnbound)
        if (fromHook !== undefined) return fromHook
        if (
          isDraftEditorState(hook.memoizedState) &&
          isDataRecord(hook.queue) &&
          typeof hook.queue.dispatch === 'function'
        ) {
          const fromDraftHook = acceptDraft(
            { editorState: hook.memoizedState, onChange: hook.queue.dispatch },
            root,
            expectedText,
            allowUnbound,
          )
          if (fromDraftHook !== undefined) return { kind: 'draft', value: fromDraftHook }
        }
        hook = hook.next
      }
      const dependencies = fiber.dependencies
      if (!isDataRecord(dependencies)) return undefined
      let context: unknown = dependencies.firstContext
      const seenContexts = new Set<unknown>()
      for (let count = 0; count < 30 && isDataRecord(context); count += 1) {
        if (seenContexts.has(context)) break
        seenContexts.add(context)
        if (isDataRecord(context.memoizedValue)) {
          const fromContext = holderOn(context.memoizedValue, root, expectedText, seen, allowUnbound)
          if (fromContext !== undefined) return fromContext
        }
        const directContext = considerCandidate(context.memoizedValue, root, expectedText, seen, 0, allowUnbound)
        if (directContext !== undefined) return directContext
        context = context.next
      }
    } catch {
      return undefined
    }
    return undefined
  }

  function fiberKey(node: Element): string | undefined {
    return Object.keys(node).find(
      (name) => name.startsWith('__reactFiber$') || name.startsWith('__reactInternalInstance$'),
    )
  }

  function findHandle(element: HTMLElement, expectedText: string): ChatEditorHandle | undefined {
    try {
      const bound = (element as unknown as { editor?: unknown }).editor
      const fromBinding = considerCandidate(bound, element, expectedText, new Set(), 0, false)
      if (fromBinding !== undefined) return fromBinding
      const lexicalBinding = (element as unknown as { __lexicalEditor?: unknown }).__lexicalEditor
      const fromLexical = considerCandidate(lexicalBinding, element, expectedText, new Set(), 0, false)
      if (fromLexical !== undefined) return fromLexical
      const draftBinding =
        (element as unknown as { _draftEditor?: unknown; __draftEditor?: unknown })._draftEditor ??
        (element as unknown as { __draftEditor?: unknown }).__draftEditor
      const fromDraft = considerCandidate(draftBinding, element, expectedText, new Set(), 0, true)
      if (fromDraft !== undefined) return fromDraft
      const parentQuill = (element.parentElement as (HTMLElement & { __quill?: unknown }) | null)?.__quill
      const fromQuill = considerCandidate(parentQuill, element, expectedText, new Set(), 0, false)
      if (fromQuill !== undefined) return fromQuill
      if (element.matches('.ql-editor')) {
        try {
          const quillGlobal = (
            window as unknown as { Quill?: { find?: (container: Element, bubble: boolean) => unknown } }
          ).Quill
          const container = closestShadow(element, '.ql-container')
          if (container !== null && typeof quillGlobal?.find === 'function') {
            const fromFind = considerCandidate(
              quillGlobal.find(container, true),
              element,
              expectedText,
              new Set(),
              0,
              false,
            )
            if (fromFind !== undefined) return fromFind
          }
        } catch {
          void 0
        }
      }
      const isCommittedFiber = (candidate: unknown): boolean => {
        let cur = candidate
        const seenRoots = new Set<unknown>()
        for (let i = 0; i < 80 && isDataRecord(cur) && !seenRoots.has(cur); i += 1) {
          seenRoots.add(cur)
          if (cur.return === null && cur.tag === 3 && isDataRecord(cur.stateNode)) {
            return cur.stateNode.current === cur
          }
          cur = cur.return
        }
        return false
      }
      let host: Element | null = element
      for (let hop = 0; hop <= 8 && host !== null; hop += 1) {
        const key = fiberKey(host)
        if (key !== undefined) {
          const domFiber = (host as unknown as Record<string, unknown>)[key]
          const altFiber = isDataRecord(domFiber) ? domFiber.alternate : undefined
          const domCommitted = isCommittedFiber(domFiber)
          const orderedBranches = domCommitted
            ? [domFiber]
            : altFiber !== undefined && isCommittedFiber(altFiber)
              ? [altFiber]
              : altFiber !== undefined
                ? [domFiber, altFiber]
                : [domFiber]
          for (const branch of orderedBranches) {
            let fiber: unknown = branch
            let crossedHost = false
            const seenFibers = new Set<unknown>()
            for (let depth = 0; depth < 80 && typeof fiber === 'object' && fiber !== null; depth += 1) {
              if (seenFibers.has(fiber)) break
              seenFibers.add(fiber)
              if (depth > 0 && isDataRecord(fiber) && fiber.tag === 5) crossedHost = true
              const view = editorOnFiber(fiber, element, expectedText, hop === 0 && !crossedHost)
              if (view !== undefined) return view
              fiber = isDataRecord(fiber) ? fiber.return : undefined
            }
          }
        }
        const rootNode = host.getRootNode()
        host = getParent(host) ?? (rootNode instanceof ShadowRoot ? rootNode.host : null)
      }
    } catch {
      return undefined
    }
    return undefined
  }
}

interface PmNode {
  readonly type?: { readonly name?: string; readonly defaultAttrs?: Record<string, unknown> }
  readonly marks?: readonly unknown[]
  readonly attrs?: unknown
  readonly content?: { forEach(callback: (child: PmNode) => void): void }
}

interface PmDoc extends PmNode {
  readonly content?: { readonly size?: number; forEach(callback: (child: PmNode) => void): void }
  textBetween?(from: number, to: number, blockSeparator: string, leafText: string): string
  descendants?(callback: (node: PmNode) => boolean | void): void
}

interface EditorViewHandle {
  readonly dom: HTMLElement
  readonly editable?: boolean
  readonly composing?: boolean
  readonly state: {
    readonly schema: {
      text?: (value: string) => unknown
      readonly nodes?: {
        readonly paragraph?: { create(attrs: null, content: readonly unknown[]): unknown }
        readonly hard_break?: { create(): unknown }
        readonly hardBreak?: { create(): unknown }
      }
    }
    readonly doc: PmDoc
    readonly tr?: { replaceWith(from: number, to: number, content: unknown): unknown }
  }
  dispatch(transaction: unknown): void
}

interface LexicalEditorHandle {
  getRootElement(): HTMLElement | null
  getEditorState(): { readonly _nodeMap?: unknown; toJSON?(): unknown }
  parseEditorState(state: string): unknown
  setEditorState(state: unknown, options?: { tag?: string }): void
  isEditable(): boolean
  isComposing(): boolean
  focus?(callback?: undefined, options?: { defaultSelection?: 'rootEnd' }): void
}

interface QuillEditorHandle {
  readonly root: HTMLElement
  readonly history?: { cutoff?(): void }
  getModule?(name: string): { cutoff?(): void } | undefined
  getContents(): unknown
  getText(): string
  setText(text: string, source: 'user'): void
  isEnabled(): boolean
  setSelection?(index: number, length: number, source: 'silent'): void
}

interface RoosterTextSegment {
  segmentType: 'Text'
  text: string
  format: Record<string, never>
}

interface RoosterBrSegment {
  segmentType: 'Br'
  format: Record<string, never>
}

interface RoosterSelectionSegment {
  segmentType: 'SelectionMarker'
  isSelected: true
  format: Record<string, never>
}

type RoosterWriteSegment = RoosterTextSegment | RoosterBrSegment | RoosterSelectionSegment

interface RoosterWriteBlock {
  blockType: 'Paragraph'
  format: Record<string, never>
  segments: RoosterWriteSegment[]
}

interface RoosterEditorHandle {
  getCore(): { physicalRoot?: unknown; logicalRoot?: unknown }
  getContentModelCopy(mode: 'clean'): unknown
  formatContentModel(
    formatter: (model: { blocks: RoosterWriteBlock[] }) => boolean,
    options: { apiName: string; changeSource: string },
  ): void
  isDisposed(): boolean
}

interface DraftEditorState {
  getCurrentContent(): unknown
  getSelection(): unknown
  getImmutable?(): unknown
  isInCompositionMode?(): boolean
}

interface DraftEditorHandle {
  readonly root: HTMLElement
  readonly controlled: boolean
  getEditorState(): DraftEditorState | undefined
  isReadOnly(): boolean
  isComposing(): boolean
  commit(nextState: unknown): boolean
  pasteText(text: string): boolean
}

interface SlateSelectionPoint {
  path: number[]
  offset: number
}

interface SlateSelectionOperation {
  type: 'set_selection'
  properties: unknown
  newProperties: { anchor: SlateSelectionPoint; focus: SlateSelectionPoint }
}

interface SlateEditorHandle {
  readonly children: unknown
  readonly selection: unknown
  apply(operation: SlateSelectionOperation): void
  insertText(text: string): void
}

type ChatEditorHandle =
  | { kind: 'pm'; value: EditorViewHandle }
  | { kind: 'lexical'; value: LexicalEditorHandle }
  | { kind: 'quill'; value: QuillEditorHandle }
  | { kind: 'rooster'; value: RoosterEditorHandle }
  | { kind: 'draft'; value: DraftEditorHandle }
  | { kind: 'slate'; value: SlateEditorHandle }
