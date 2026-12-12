import { browser } from 'wxt/browser'
import type { ScriptPublicPath } from 'wxt/utils/inject-script'

export const INPUT_FRAME_SCRIPT_ID = 'wt-input-frames'
export const INPUT_FRAME_SCRIPT_FILES: ScriptPublicPath[] = ['/input-frame.js']

export interface InputFrameSnapshot {
  readonly url: string
  readonly topUrl: string
  readonly focused: boolean
  readonly inheritedUrl?: string
}

export interface InputFrameDocument {
  readonly frameId: number
  readonly documentId: string
  readonly snapshot: InputFrameSnapshot
}

function parseYouTubeUrl(value: string): URL | undefined {
  if (typeof value !== 'string' || value === '' || value.length > 8192) return undefined
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.port !== '' || url.username !== '' || url.password !== '') {
      return undefined
    }
    if (url.hostname !== 'youtube.com' && url.hostname !== 'www.youtube.com') {
      return undefined
    }
    return url
  } catch {
    return undefined
  }
}

export function isYouTubePageUrl(value: string): boolean {
  return parseYouTubeUrl(value) !== undefined
}

export function isYouTubeLiveChatUrl(value: string): boolean {
  const url = parseYouTubeUrl(value)
  return url !== undefined && url.pathname === '/live_chat'
}

export function isYouTubeInputFramePair(topUrl: string, frameUrl: string): boolean {
  const top = parseYouTubeUrl(topUrl)
  const frame = parseYouTubeUrl(frameUrl)
  if (top === undefined || frame === undefined) return false
  return frame.pathname === '/live_chat' && top.origin === frame.origin
}

export function currentYouTubeInputFrameTopUrl(): string | undefined {
  try {
    if (window.top === null || window.top === window) return undefined
    const topUrl = window.top.location.href
    const frameUrl = location.href
    if (typeof topUrl !== 'string' || typeof frameUrl !== 'string') return undefined
    return isYouTubeInputFramePair(topUrl, frameUrl) ? topUrl : undefined
  } catch {
    return undefined
  }
}

function isBlankFrameUrl(url: string): boolean {
  const bare = url.split('#', 1)[0]
  return bare === 'about:blank' || bare === 'about:srcdoc'
}

export function inputFrameUrl(topUrl: string, frameUrl: string): string | undefined {
  try {
    const top = new URL(topUrl)
    if (!['https:', 'http:'].includes(top.protocol) || top.username !== '' || top.password !== '') {
      return undefined
    }
    if (isBlankFrameUrl(frameUrl)) return top.href
    const frame = new URL(frameUrl)
    return frame.origin === top.origin &&
      ['https:', 'http:'].includes(frame.protocol) &&
      frame.username === '' &&
      frame.password === ''
      ? frame.href
      : undefined
  } catch {
    return undefined
  }
}

function inheritedConcreteUrl(): string | undefined {
  let cur: Window = window
  for (let depth = 0; depth < 32 && cur !== cur.parent; depth += 1) {
    const parent = cur.parent
    const href = typeof parent.location?.href === 'string' ? parent.location.href : ''
    if (href === '') return undefined
    if (!isBlankFrameUrl(href)) return href
    cur = parent
  }
  return undefined
}

export function currentInputFrameTopUrl(): string | undefined {
  try {
    if (window.top === null || window.top === window) return undefined
    const topUrl = window.top.location.href
    const frameUrl = location.href
    if (typeof topUrl !== 'string' || typeof frameUrl !== 'string') return undefined
    if (inputFrameUrl(topUrl, frameUrl) === undefined) return undefined
    if (isBlankFrameUrl(frameUrl)) {
      const concrete = inheritedConcreteUrl()
      if (concrete === undefined || inputFrameUrl(topUrl, concrete) === undefined) return undefined
    }
    return topUrl
  } catch {
    return undefined
  }
}

export function readInputFrameSnapshot(): InputFrameSnapshot | undefined {
  try {
    const url = typeof location?.href === 'string' ? location.href : ''
    const topUrl = typeof window.top?.location?.href === 'string' ? window.top.location.href : ''
    if (url === '' || topUrl === '') return undefined
    // 该函数通过 chrome.scripting.executeScript({ func }) 序列化执行，不能引用模块顶层辅助函数
    const isBlank = (raw: string): boolean => {
      const bare = raw.split('#', 1)[0]
      return bare === 'about:blank' || bare === 'about:srcdoc'
    }
    let inheritedUrl: string | undefined
    if (isBlank(url)) {
      let cur: Window = window
      for (let depth = 0; depth < 32 && cur !== cur.parent; depth += 1) {
        const parent = cur.parent
        const href = typeof parent.location?.href === 'string' ? parent.location.href : ''
        if (href === '') break
        if (!isBlank(href)) {
          inheritedUrl = href
          break
        }
        cur = parent
      }
    }
    const inspectClosed = (
      globalThis as { chrome?: { dom?: { openOrClosedShadowRoot?: (el: Element) => ShadowRoot | null } } }
    ).chrome?.dom?.openOrClosedShadowRoot
    let active: Element | null = document.activeElement
    let shadowExhausted = false
    for (let depth = 0; depth < 32 && active !== null; depth += 1) {
      let root: ShadowRoot | null = active.shadowRoot
      if (!root && typeof inspectClosed === 'function') {
        try {
          root = inspectClosed(active) ?? null
        } catch {
          root = null
        }
      }
      const next = root?.activeElement
      if (!next) break
      if (depth === 31) shadowExhausted = true
      active = next
    }
    const tag = active?.tagName?.toUpperCase() ?? ''
    const focused =
      !shadowExhausted &&
      document.hasFocus() &&
      tag !== 'IFRAME' &&
      tag !== 'FRAME' &&
      tag !== 'OBJECT' &&
      tag !== 'EMBED'
    return inheritedUrl === undefined ? { url, topUrl, focused } : { url, topUrl, focused, inheritedUrl }
  } catch {
    return undefined
  }
}

export function isInputFrameSnapshot(value: unknown): value is InputFrameSnapshot {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  return (
    typeof record.url === 'string' &&
    record.url.length > 0 &&
    record.url.length <= 8192 &&
    typeof record.topUrl === 'string' &&
    record.topUrl.length > 0 &&
    record.topUrl.length <= 8192 &&
    typeof record.focused === 'boolean' &&
    (record.inheritedUrl === undefined ||
      (typeof record.inheritedUrl === 'string' && record.inheritedUrl.length > 0 && record.inheritedUrl.length <= 8192))
  )
}

export function parseInputFrameDocument(value: unknown, allowSyntheticDocId = false): InputFrameDocument | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const entry = value as { frameId?: unknown; documentId?: unknown; result?: unknown }
  if (typeof entry.frameId !== 'number' || !Number.isSafeInteger(entry.frameId) || entry.frameId < 0) return undefined
  if (!isInputFrameSnapshot(entry.result)) return undefined
  const docId =
    typeof entry.documentId === 'string' && entry.documentId.length > 0 && entry.documentId.length <= 256
      ? entry.documentId
      : allowSyntheticDocId
        ? `frame:${entry.frameId}`
        : undefined
  if (docId === undefined) return undefined
  return {
    frameId: entry.frameId,
    documentId: docId,
    snapshot: entry.result,
  }
}

export async function readInputFrameDocuments(tabId: number): Promise<InputFrameDocument[]> {
  const scripting = browser.scripting
  if (typeof scripting?.executeScript !== 'function') return []
  try {
    let results: unknown
    try {
      results = await scripting.executeScript({
        target: { tabId, allFrames: true },
        func: readInputFrameSnapshot,
      })
    } catch {
      results = await scripting.executeScript({
        target: { tabId, frameIds: [0] },
        func: readInputFrameSnapshot,
      })
    }
    if (!Array.isArray(results)) return []
    const documents: InputFrameDocument[] = []
    for (const item of results) {
      const parsed = parseInputFrameDocument(item)
      if (parsed !== undefined) documents.push(parsed)
    }
    return documents
  } catch {
    return []
  }
}
