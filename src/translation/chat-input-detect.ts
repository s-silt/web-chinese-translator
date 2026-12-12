export type ChatReplacementStatus = 'ok' | 'changed' | 'unsupported' | 'failed'

export interface ChatReplacementRequest {
  readonly elementId: string
  readonly expectedText: string
  readonly text: string
}

const EXACT_CHAT_HOSTS = new Set([
  'chatgpt.com',
  'github.com',
  'claude.ai',
  'web.telegram.org',
  'web.whatsapp.com',
  'teams.microsoft.com',
  'teams.live.com',
  'teams.cloud.microsoft',
  'x.com',
  'www.x.com',
  'pro.x.com',
  'twitter.com',
  'www.twitter.com',
  'mobile.twitter.com',
  'tweetdeck.twitter.com',
  'www.reddit.com',
  'reddit.com',
  'old.reddit.com',
  'new.reddit.com',
  'sh.reddit.com',
  'www.threads.net',
  'threads.net',
  'www.threads.com',
  'threads.com',
  'bsky.app',
  'www.facebook.com',
  'facebook.com',
  'm.facebook.com',
  'web.facebook.com',
  'www.messenger.com',
  'messenger.com',
  'www.instagram.com',
  'instagram.com',
  'www.linkedin.com',
  'linkedin.com',
  'www.zhihu.com',
  'zhihu.com',
  'zhuanlan.zhihu.com',
  'weibo.com',
  'www.weibo.com',
  's.weibo.com',
  'm.weibo.cn',
  'www.xiaohongshu.com',
  'xiaohongshu.com',
  'www.douyin.com',
  'douyin.com',
  'www.twitch.tv',
  'twitch.tv',
  'dashboard.twitch.tv',
  'substack.com',
  'medium.com',
  'dev.to',
  'www.quora.com',
  'quora.com',
  'www.producthunt.com',
  'producthunt.com',
  'linux.do',
  'v2ex.com',
  'www.v2ex.com',
  'nodeseek.com',
  'www.nodeseek.com',
  'gemini.google.com',
  'aistudio.google.com',
  'notebooklm.google.com',
  'grok.com',
  'www.grok.com',
  'chat.deepseek.com',
  'www.deepseek.com',
  'www.perplexity.ai',
  'perplexity.ai',
  'poe.com',
  'www.poe.com',
  'chat.mistral.ai',
  'copilot.microsoft.com',
  'kimi.moonshot.cn',
  'www.kimi.com',
  'kimi.com',
  'www.doubao.com',
  'doubao.com',
  'yuanbao.tencent.com',
  'chat.qwen.ai',
  'qwen.ai',
  'tongyi.aliyun.com',
  'www.tongyi.com',
  'qianwen.com',
  'www.qianwen.com',
  'chatglm.cn',
  'www.chatglm.cn',
  'huggingface.co',
  'openrouter.ai',
  'devin.ai',
  'app.devin.ai',
  'cursor.com',
  'www.cursor.com',
  'bolt.new',
  'lovable.dev',
  'replit.com',
  'v0.dev',
  'linear.app',
  'www.notion.so',
  'notion.so',
])
const BLOCKED_CHAT_PATH =
  /(?:^|\/)(?:settings|api[-_]?keys?|secrets|passwords?|oauth|checkout|payments?|billing|accounts?|auth|sign-?in|sign-?up|log-?in|register)(?:\/|$)/i
const SLACK_CHAT_PATH = /^\/(?:client|messages)(?:\/|$)/
const ALLOWED_CHAT_TAGS = new Set(['DIV', 'P', 'SPAN', 'BR', 'STRONG', 'EM', 'B', 'I', 'U', 'S'])
const BLOCKED_CHAT_SELECTOR =
  'img,svg,canvas,button,input,textarea,a,ul,ol,li,table,pre,code,.ProseMirror-widget,[data-node-view-wrapper],[data-decoration-id],[data-mention],[data-lexical-decorator],[data-lexical-mention],[data-slate-void="true"]'

function isSlackChatHost(host: string): boolean {
  return host === 'app.slack.com' || host.endsWith('.slack.com')
}

function isTeamsChatHost(host: string): boolean {
  return host === 'teams.microsoft.com' || host === 'teams.live.com' || host === 'teams.cloud.microsoft'
}

function isTwitterChatHost(host: string): boolean {
  return (
    host === 'x.com' ||
    host === 'www.x.com' ||
    host === 'pro.x.com' ||
    host === 'twitter.com' ||
    host === 'www.twitter.com' ||
    host === 'mobile.twitter.com' ||
    host === 'tweetdeck.twitter.com'
  )
}

function isMetaLexicalHost(host: string): boolean {
  return (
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
  )
}

function decodeChatPathname(pathname: string): string | undefined {
  const segments = pathname.split('/')
  const decoded: string[] = []
  for (const segment of segments) {
    if (/%2f|%5c/i.test(segment)) return undefined
    try {
      const value = decodeURIComponent(segment)
      if (value.includes('/') || value.includes('\\')) return undefined
      decoded.push(value)
    } catch {
      return undefined
    }
  }
  return decoded.join('/')
}

export function isSupportedChatUrl(value: string): boolean {
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:') return false
    const host = url.hostname.toLowerCase()
    const slack = isSlackChatHost(host)
    if (!slack && !EXACT_CHAT_HOSTS.has(host)) return false
    const pathname = decodeChatPathname(url.pathname)
    if (pathname === undefined) return false
    if (host === 'web.telegram.org' && !/^\/(?:a|k)(?:\/|$)/.test(pathname)) return false
    if (slack && !SLACK_CHAT_PATH.test(pathname)) return false
    return !BLOCKED_CHAT_PATH.test(pathname)
  } catch {
    return false
  }
}

export type ChatEditorKind = 'pm' | 'lexical' | 'quill' | 'rooster' | 'draft' | 'slate'

function pageHost(): string {
  try {
    return new URL(location.href).hostname.toLowerCase()
  } catch {
    return ''
  }
}

const parentElGetter =
  typeof Node !== 'undefined' ? Object.getOwnPropertyDescriptor(Node.prototype, 'parentElement')?.get : undefined
const shadowRootGetter =
  typeof Element !== 'undefined' ? Object.getOwnPropertyDescriptor(Element.prototype, 'shadowRoot')?.get : undefined
const elShadowRoot = (el: Element): ShadowRoot | null => (shadowRootGetter ? shadowRootGetter.call(el) : el.shadowRoot)
const nativeMatches = typeof Element !== 'undefined' ? Element.prototype.matches : undefined
const nativeGetAttr = typeof Element !== 'undefined' ? Element.prototype.getAttribute : undefined
const IGNORED_CHAT_ANCESTOR =
  '.public-DraftEditorPlaceholder-root,[data-placeholder],[data-slate-zero-width],[data-slate-placeholder]'

const getParentEl = (el: Node): Element | null =>
  parentElGetter ? parentElGetter.call(el) : el.parentNode instanceof Element ? el.parentNode : null

function elMatches(el: Element, selector: string): boolean {
  try {
    return nativeMatches ? nativeMatches.call(el, selector) : el.matches(selector)
  } catch {
    return false
  }
}

function elAttr(el: Element, name: string): string | null {
  return nativeGetAttr ? nativeGetAttr.call(el, name) : el.getAttribute(name)
}

const nativeGetRootNode = typeof Node !== 'undefined' ? Node.prototype.getRootNode : undefined

function isHiddenEl(el: Element, self = true): boolean {
  if (
    el instanceof HTMLElement &&
    (el.style.display === 'none' || (self && (el.style.visibility === 'hidden' || el.style.visibility === 'collapse')))
  ) {
    return true
  }
  if (elAttr(el, 'hidden') !== null || elAttr(el, 'inert') !== null || elAttr(el, 'aria-hidden') === 'true') return true
  const win = el.ownerDocument?.defaultView
  if (!win || typeof win.getComputedStyle !== 'function') return false
  try {
    const cs = win.getComputedStyle(el) as CSSStyleDeclaration & { contentVisibility?: string }
    return (
      cs.display === 'none' ||
      cs.contentVisibility === 'hidden' ||
      (self && (cs.visibility === 'hidden' || cs.visibility === 'collapse'))
    )
  } catch {
    return false
  }
}

function closestAcrossShadow(element: Element, selector: string, failClosed = false, checkHidden = false): boolean {
  const queue: Element[] = [element]
  const seen = new Set<Element>()
  const inspectClosed = (
    globalThis as { chrome?: { dom?: { openOrClosedShadowRoot?: (el: Element) => ShadowRoot | null } } }
  ).chrome?.dom?.openOrClosedShadowRoot
  for (let i = 0; i < queue.length; i += 1) {
    if (seen.size >= 128) return failClosed
    const cur = queue[i]!
    if (seen.has(cur)) continue
    seen.add(cur)
    if (elMatches(cur, selector) || (checkHidden && isHiddenEl(cur, cur === element))) return true
    if (cur.assignedSlot instanceof Element) {
      queue.push(cur.assignedSlot)
    } else if (failClosed) {
      const parent = getParentEl(cur)
      if (parent !== null) {
        let projected = false
        const hostShadow = elShadowRoot(parent)
        if (hostShadow !== null) {
          for (const slot of hostShadow.querySelectorAll('slot')) {
            if (slot.assignedNodes().includes(cur)) {
              queue.push(slot)
              projected = true
            }
          }
          if (checkHidden && !projected) return true
        } else if (typeof inspectClosed === 'function') {
          try {
            const closedRoot = inspectClosed(parent)
            if (closedRoot !== null && closedRoot !== undefined) {
              for (const slot of closedRoot.querySelectorAll('slot')) {
                if (slot.assignedNodes().includes(cur)) {
                  queue.push(slot)
                  projected = true
                }
              }
              if (checkHidden && !projected) return true
            }
          } catch {
            // Ignore unprivileged closed-root access errors
          }
        }
      }
    }
    const parent = getParentEl(cur)
    if (parent !== null) {
      queue.push(parent)
    } else {
      const root = nativeGetRootNode ? nativeGetRootNode.call(cur) : cur.getRootNode()
      if (root instanceof ShadowRoot && root.host instanceof Element) queue.push(root.host)
    }
  }
  return false
}

export function chatEditorKind(element: HTMLElement): ChatEditorKind | undefined {
  if (elAttr(element, 'contenteditable') !== 'true') return undefined
  if (elMatches(element, '.ProseMirror')) return 'pm'
  if (elMatches(element, '[data-lexical-editor="true"],[data-lexical-editor=""]')) return 'lexical'
  if (elMatches(element, '.ql-editor')) return 'quill'
  if (
    elMatches(element, '.public-DraftEditor-content') ||
    closestAcrossShadow(element, '.DraftEditor-root', false) ||
    element.querySelector('[data-contents="true"],[data-block="true"]') !== null
  ) {
    return 'draft'
  }
  if (elMatches(element, '[data-slate-editor="true"],[data-slate-editor=""]')) return 'slate'
  const host = pageHost()
  if (isMetaLexicalHost(host)) return 'lexical'
  if (isSlackChatHost(host) || host === 'gemini.google.com' || host === 'www.linkedin.com' || host === 'linkedin.com') {
    return 'quill'
  }
  if (isTeamsChatHost(host)) return 'rooster'
  if (isTwitterChatHost(host)) return 'draft'
  return undefined
}

export function isChatEditorCandidate(element: Element): element is HTMLElement {
  return element instanceof HTMLElement && isSupportedChatUrl(location.href) && chatEditorKind(element) !== undefined
}

function isAllowedChatMarkup(element: HTMLElement): boolean {
  if (elShadowRoot(element) !== null) return false
  const walker = element.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_ELEMENT)
  for (let current = walker.nextNode(); current !== null; current = walker.nextNode()) {
    if (!(current instanceof Element) || isIgnoredChatSubtree(current, element)) continue
    if (elShadowRoot(current) !== null) return false
    if (!ALLOWED_CHAT_TAGS.has(current.tagName)) return false
  }
  return true
}

function hasBlockedChatContent(element: HTMLElement): boolean {
  for (const node of element.querySelectorAll(BLOCKED_CHAT_SELECTOR)) {
    if (!isIgnoredChatSubtree(node, element)) return true
  }
  return false
}

function hasHiddenVisibleMismatch(element: HTMLElement): boolean {
  const stack: Node[] = [element]
  while (stack.length > 0) {
    const cur = stack.pop()!
    if (cur instanceof Element) {
      if (isIgnoredChatSubtree(cur, element)) continue
      if (cur !== element && isHiddenEl(cur)) {
        const sub: Node[] = [cur]
        while (sub.length > 0) {
          const inner = sub.pop()!
          if (inner instanceof Element) {
            if (inner !== cur && isIgnoredChatSubtree(inner, element)) continue
            if (inner instanceof HTMLBRElement) return true
            for (let i = inner.childNodes.length - 1; i >= 0; i--) sub.push(inner.childNodes[i]!)
          } else if (inner instanceof Text && inner.data !== '') {
            return true
          }
        }
        continue
      }
      for (let i = cur.childNodes.length - 1; i >= 0; i--) stack.push(cur.childNodes[i]!)
    }
  }
  return false
}

function isLexicalManagedBreak(node: Node): boolean {
  return node instanceof HTMLBRElement && elAttr(node, 'data-lexical-managed-linebreak') === 'true'
}

function isDraftManagedBreak(node: Node): boolean {
  return node instanceof HTMLBRElement && elAttr(node, 'data-text') === 'true'
}

function isIgnoredChatSubtree(node: Element, root: Element): boolean {
  if (node === root) return false
  if (isLexicalManagedBreak(node) || isDraftManagedBreak(node)) return true
  if (elMatches(node, '.ProseMirror-trailingBreak,.ProseMirror-separator,.ProseMirror-gapcursor')) {
    return true
  }
  for (let cur: Element | null = node; cur !== null && cur !== root; cur = getParentEl(cur)) {
    if (elMatches(cur, IGNORED_CHAT_ANCESTOR)) return true
  }
  return false
}

function directChatBlocks(element: HTMLElement): HTMLElement[] {
  const blocks: HTMLElement[] = []
  for (const child of element.childNodes) {
    if (child instanceof Text) {
      if (child.data !== '') return []
      continue
    }
    if (child instanceof Comment) continue
    if (!(child instanceof HTMLElement)) return []
    if (isIgnoredChatSubtree(child, element)) continue
    if (child.tagName !== 'P' && child.tagName !== 'DIV') return []
    blocks.push(child)
  }
  return blocks
}

function hasDirectBlockSiblingText(element: HTMLElement): boolean {
  let sawBlock = false
  let sawText = false
  for (const child of element.childNodes) {
    if (child instanceof Text && child.data !== '') sawText = true
    else if (
      child instanceof Element &&
      !isIgnoredChatSubtree(child, element) &&
      (child.tagName === 'P' || child.tagName === 'DIV')
    ) {
      sawBlock = true
    }
  }
  return sawBlock && sawText
}

function flatChatBlocks(element: HTMLElement): boolean {
  if (hasDirectBlockSiblingText(element)) return false
  const blocks = directChatBlocks(element)
  if (blocks.length === 0) return false
  for (const block of blocks) {
    if (block.querySelector('p,div') !== null) return false
  }
  return true
}

function allContentInsideBlocks(element: HTMLElement, blocks: readonly HTMLElement[]): boolean {
  const allowed = new Set<Element>(blocks)
  const stack: Node[] = []
  for (let i = element.childNodes.length - 1; i >= 0; i--) stack.push(element.childNodes[i]!)
  while (stack.length > 0) {
    const cur = stack.pop()!
    if (cur instanceof Element) {
      if (allowed.has(cur) || isIgnoredChatSubtree(cur, element)) continue
      if (cur instanceof HTMLBRElement) return false
      for (let i = cur.childNodes.length - 1; i >= 0; i--) stack.push(cur.childNodes[i]!)
    } else if (cur instanceof Text && cur.data !== '') {
      return false
    }
  }
  return true
}

function draftChatBlocks(element: HTMLElement): HTMLElement[] {
  const blocks: HTMLElement[] = []
  for (const node of element.querySelectorAll('[data-block="true"]')) {
    if (node instanceof HTMLElement && !isIgnoredChatSubtree(node, element)) blocks.push(node)
  }
  return blocks
}

function validDraftChatBlocks(element: HTMLElement): boolean {
  const blocks = draftChatBlocks(element)
  if (blocks.length === 0) return flatChatBlocks(element)
  for (const block of blocks) {
    if (block.querySelector('[data-block="true"],p') !== null) return false
  }
  return allContentInsideBlocks(element, blocks)
}

function slateChatBlocks(element: HTMLElement): HTMLElement[] {
  const blocks: HTMLElement[] = []
  for (const child of element.children) {
    if (
      child instanceof HTMLElement &&
      !isIgnoredChatSubtree(child, element) &&
      elAttr(child, 'data-slate-node') === 'element'
    ) {
      blocks.push(child)
    }
  }
  return blocks
}

function validSlateChatBlocks(element: HTMLElement): boolean {
  if (element.querySelector('[data-slate-node="element"] [data-slate-node="element"]') !== null) return false
  const blocks = slateChatBlocks(element)
  if (blocks.length === 0) return flatChatBlocks(element)
  return allContentInsideBlocks(element, blocks)
}

export function isChatPlainEditor(element: Element): element is HTMLElement {
  if (!isChatEditorCandidate(element) || !element.isConnected) return false
  if (elAttr(element, 'aria-readonly') === 'true' || elAttr(element, 'aria-disabled') === 'true') return false
  if (
    closestAcrossShadow(element, '[hidden],[inert],[aria-hidden="true"],[data-sensitive],[data-wt-root]', true, true)
  ) {
    return false
  }
  if (element.querySelector('[data-sensitive],[data-wt-root]') !== null) return false
  const kind = chatEditorKind(element)
  if (kind === 'draft') {
    if (hasDirectBlockSiblingText(element) || !validDraftChatBlocks(element)) return false
  } else if (kind === 'slate') {
    if (hasDirectBlockSiblingText(element) || !validSlateChatBlocks(element)) return false
  } else if (kind === 'pm') {
    if (hasDirectBlockSiblingText(element)) return false
    const blocks = directChatBlocks(element)
    if (blocks.length > 0 ? !flatChatBlocks(element) : element.querySelector('p,div') !== null) return false
  } else if (!flatChatBlocks(element)) {
    return false
  }
  if (!isAllowedChatMarkup(element)) return false
  if (hasBlockedChatContent(element) || hasHiddenVisibleMismatch(element)) return false
  for (const locked of element.querySelectorAll('[contenteditable]')) {
    if (!isIgnoredChatSubtree(locked, element)) return false
  }
  return true
}

function meaningfulChatChildren(node: Node, root: HTMLElement): Node[] {
  const meaningful: Node[] = []
  for (const child of node.childNodes) {
    if (child instanceof Element && isIgnoredChatSubtree(child, root)) continue
    if (child instanceof Text && child.data === '') continue
    meaningful.push(child)
  }
  return meaningful
}

function readInlineChat(node: Node, root: HTMLElement): string {
  const stack: Node[] = []
  for (let i = node.childNodes.length - 1; i >= 0; i--) stack.push(node.childNodes[i]!)
  let text = ''
  while (stack.length > 0) {
    const cur = stack.pop()!
    if (cur instanceof Element) {
      if (isIgnoredChatSubtree(cur, root) || isHiddenEl(cur)) continue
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

function readChatNode(block: HTMLElement, root: HTMLElement): string {
  const meaningful = meaningfulChatChildren(block, root)
  if (
    meaningful.length === 1 &&
    meaningful[0] instanceof HTMLBRElement &&
    block.querySelector('.ProseMirror-trailingBreak') === null
  ) {
    return ''
  }
  return readInlineChat(block, root)
}

function readLexicalBlock(block: HTMLElement, root: HTMLElement): string {
  return readInlineChat(block, root)
}

function readQuillBlock(block: HTMLElement, root: HTMLElement): string {
  const meaningful = meaningfulChatChildren(block, root)
  if (meaningful.length === 1 && meaningful[0] instanceof HTMLBRElement) return ''
  return readInlineChat(block, root)
}

function readRoosterBlock(block: HTMLElement, root: HTMLElement): string {
  const meaningful = meaningfulChatChildren(block, root)
  if (meaningful.length === 1 && meaningful[0] instanceof HTMLBRElement) return ''
  let text = readInlineChat(block, root)
  const last = meaningful[meaningful.length - 1]
  if (last instanceof HTMLBRElement && text.endsWith('\n')) text = text.slice(0, -1)
  return text
}

function readJoinedChat(
  element: HTMLElement,
  readBlock: (block: HTMLElement, root: HTMLElement) => string,
  separator: string,
): string {
  if (!flatChatBlocks(element)) return ''
  return directChatBlocks(element)
    .map((block) => readBlock(block, element))
    .join(separator)
}

export function readChatDraft(element: HTMLElement): string {
  const kind = chatEditorKind(element)
  if (kind === 'lexical') return readJoinedChat(element, readLexicalBlock, '\n\n')
  if (kind === 'quill') return readJoinedChat(element, readQuillBlock, '\n')
  if (kind === 'rooster') return readJoinedChat(element, readRoosterBlock, '\n')
  if (kind === 'draft') {
    if (!validDraftChatBlocks(element)) return ''
    const blocks = draftChatBlocks(element)
    if (blocks.length > 0) return blocks.map((block) => readQuillBlock(block, element)).join('\n')
    return readJoinedChat(element, readQuillBlock, '\n')
  }
  if (kind === 'slate') {
    if (!validSlateChatBlocks(element)) return ''
    const blocks = slateChatBlocks(element)
    if (blocks.length > 0) return blocks.map((block) => readInlineChat(block, element)).join('\n')
    return readJoinedChat(element, readInlineChat, '\n')
  }
  if (hasDirectBlockSiblingText(element)) return ''
  const blocks = directChatBlocks(element)
  if (blocks.length === 0) return readChatNode(element, element)
  return blocks.map((block) => readChatNode(block, element)).join('\n')
}
