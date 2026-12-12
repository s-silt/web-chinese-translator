import { browser, type Browser } from 'wxt/browser'
import { sendToTabMessage } from '../shared/tab-messages'
import type { SelectionDocument } from './background-grants'
import type { MessageSender } from './background-sender'
import {
  isContentTranslationReply,
  type ContentTranslationMessage,
  type TranslationMessage,
  type TranslationReply,
} from './messages'
import { matchesBrowserUrl } from './page-lifecycle'
import { SITE_SCRIPT_FILES } from './registration'
import { createVideoAudioManager, TabInvocationRequired, type AudioService } from './video-audio-manager'
import { getTranslationConfig, hostPermissionPattern } from './config'
import { parseGitHubUrl } from '../shared/github'
import { isSensitivePage } from './page-policy'
import { probeMediaScene } from './live-scene'
import type { MediaState } from './messages'

type AudioControl = Extract<TranslationMessage, { type: 'wt:video-audio' }>
type AudioReply = TranslationReply<'wt:video-audio'>
type Surface = 'popup' | 'options'
type Target = { tabId: number; url: string; windowId: number }
type Binding = Target & {
  documentId: string
  documentUrl: string
  service: Readonly<AudioService>
  feedStarted: boolean
  pagePort?: Browser.runtime.Port
}
type Attempt = { tabId: number; cancelled: boolean }
type Consent = {
  id: string
  target: Target
  sender: MessageSender
  surface: Surface
  viewId?: string
  snapshot: Promise<{ documentId: string; origins: string[] } | undefined>
  deadline: number
  timer: ReturnType<typeof setTimeout>
  launch?: Promise<AudioReply>
  reopen?: boolean
  freshTab?: boolean
}

interface VideoBackgroundOptions {
  readTopDocument(tabId: number): Promise<SelectionDocument | undefined>
  getConfig(url: string): Promise<AudioService | undefined>
  allowMedia(url: string): Promise<boolean>
}

const CHANGED = '页面已变化，请重新操作'
const UNAVAILABLE = '请检查视频字幕设置、站点权限和语音转写接口授权'
const START_FAILED = '无法开始捕获，请在目标标签页打开扩展弹窗后重试'
const INVOKE = '请在原标签页再次打开扩展弹窗，继续已授权的音频同传'

function ownPage(url: string | undefined, page: Surface): boolean {
  return url?.split(/[?#]/, 1)[0] === browser.runtime.getURL(page === 'popup' ? '/popup.html' : '/options.html')
}

function controlSurface(sender: MessageSender): Surface | undefined {
  if (
    sender.id !== browser.runtime.id ||
    sender.tab?.incognito ||
    (sender.frameId !== undefined && sender.frameId !== 0)
  )
    return
  if (ownPage(sender.url, 'popup')) return 'popup'
  if (ownPage(sender.url, 'options') && sender.tab?.id !== undefined) return 'options'
}

function webTarget(tab: Browser.tabs.Tab | undefined): Target | undefined {
  if (
    !tab ||
    tab.incognito ||
    tab.id === undefined ||
    !tab.url ||
    tab.pendingUrl ||
    tab.status === 'loading' ||
    !/^https?:\/\//i.test(tab.url) ||
    tab.url.length > 8192
  )
    return
  return { tabId: tab.id, url: tab.url, windowId: tab.windowId }
}

async function activeTarget(): Promise<Target | undefined> {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true })
  return webTarget(tab)
}

async function selectedTarget(surface: Surface, sender: MessageSender): Promise<Target | undefined> {
  if (surface === 'popup') {
    const target = await activeTarget()
    if (!sender.tab || (sender.tab.windowId === target?.windowId && sender.tab.id === target?.tabId)) return target
    return
  }
  const tabs = await browser.tabs.query({ currentWindow: true })
  const optionsTab = tabs.find((tab) => tab.active)
  if (
    !sender.tab ||
    !optionsTab ||
    optionsTab.incognito ||
    optionsTab.id !== sender.tab.id ||
    optionsTab.windowId !== sender.tab.windowId ||
    !ownPage(optionsTab.url, 'options')
  )
    return
  const candidates = tabs.filter((tab) => tab.windowId === optionsTab.windowId && tab.id !== optionsTab.id)
  // Rank all tabs first. Skipping an unreadable last-used tab would silently substitute another page.
  if (candidates.length > 1) {
    if (candidates.some((tab) => !Number.isFinite(tab.lastAccessed))) return
    candidates.sort((a, b) => b.lastAccessed - a.lastAccessed)
    if (candidates[0]!.lastAccessed === candidates[1]!.lastAccessed) return
  }
  return webTarget(candidates[0])
}

function matchesTarget(target: Target | undefined, expected: Target): boolean {
  return target?.tabId === expected.tabId && target.url === expected.url && target.windowId === expected.windowId
}

function sameService(first: Readonly<AudioService>, second: Readonly<AudioService>): boolean {
  return first.endpoint === second.endpoint && first.model === second.model && first.apiKey === second.apiKey
}

async function sendFeed(
  bound: Binding,
  active: boolean,
  text?: string,
  problem?: 'overload' | 'service',
): Promise<void> {
  const message: ContentTranslationMessage = {
    type: 'wt:video-audio-feed',
    active,
    url: bound.documentUrl,
    ...(text === undefined ? {} : { text }),
    ...(problem ? { problem } : {}),
  }
  const reply = await sendToTabMessage(bound.tabId, message, bound.documentId)
  if (!isContentTranslationReply(reply, message) || !reply.ok) throw Error(START_FAILED)
}

export function createVideoBackground(options: VideoBackgroundOptions) {
  const mediaViews = new Map<string, { tabId: number; documentId: string; url: string }>()
  let binding: Binding | undefined
  let pending: Attempt | undefined
  let installed = false
  let closing = Promise.resolve()
  let notice: { tabId: number; url: string; problem: 'overload' | 'service' | 'gesture' | 'fresh-tab' } | undefined
  let consent: Consent | undefined
  let viewed: { id: string; tabId: number; url: string; hasCapture: boolean } | undefined

  function forgetConsent() {
    if (consent) clearTimeout(consent.timer)
    consent = undefined
  }

  async function snapshotConsent(target: Target) {
    const [top, cfg] = await Promise.all([options.readTopDocument(target.tabId), getTranslationConfig()])
    if (
      top?.frameId !== 0 ||
      !top.documentId ||
      !matchesBrowserUrl(top.url, target.url) ||
      !cfg.baseUrl ||
      !cfg.videoSubtitleEnabled
    )
      return
    return {
      documentId: top.documentId,
      origins: [...new Set([target.url, cfg.baseUrl, cfg.asrBaseUrl || cfg.baseUrl].map(hostPermissionPattern))],
    }
  }

  async function continueConsent(c: Consent, added?: Browser.permissions.Permissions): Promise<AudioReply> {
    const snapshot = await c.snapshot
    const changed = { ok: false, error: CHANGED } as const
    const idle = { ok: true, active: false, tabId: c.target.tabId, url: c.target.url } as const
    if (!snapshot || consent !== c || Date.now() > c.deadline) return changed
    if (c.launch) return c.launch
    if (
      added &&
      !added.permissions?.some((p) => p === 'tabCapture' || p === 'offscreen') &&
      !added.origins?.some((o) => snapshot.origins.includes(o))
    )
      return idle
    if (!(await browser.permissions.contains({ permissions: ['tabCapture', 'offscreen'], origins: snapshot.origins })))
      return idle
    if (c.freshTab && consent === c) {
      notice = { tabId: c.target.tabId, url: c.target.url, problem: 'fresh-tab' }
      return { ...idle, problem: 'fresh-tab' }
    }
    const [target, top] = await Promise.all([
      selectedTarget(c.surface, c.sender),
      options.readTopDocument(c.target.tabId),
    ])
    if (
      consent !== c ||
      Date.now() > c.deadline ||
      !matchesTarget(target, c.target) ||
      top?.documentId !== snapshot.documentId ||
      !matchesBrowserUrl(top.url, c.target.url)
    )
      return changed
    if (c.launch) return c.launch
    if (pending) return changed
    const attempt: Attempt = { tabId: c.target.tabId, cancelled: false }
    pending = attempt
    notice = undefined
    c.launch = start(c.target, attempt, c.surface, c.sender)
      .catch((): AudioReply => ({ ok: false, error: START_FAILED }))
      .then((reply) => {
        if (pending === attempt) pending = undefined
        if (!reply.ok && consent === c && reply.error === INVOKE)
          notice = {
            tabId: c.target.tabId,
            url: c.target.url,
            problem: c.surface === 'popup' ? 'fresh-tab' : 'gesture',
          }
        return reply
      })
    return c.launch
  }

  async function currentDocument(bound: Binding): Promise<boolean> {
    try {
      const [tab, top] = await Promise.all([browser.tabs.get(bound.tabId), options.readTopDocument(bound.tabId)])
      return (
        tab.active &&
        matchesTarget(webTarget(tab), bound) &&
        top?.frameId === 0 &&
        top.documentId === bound.documentId &&
        top.url === bound.documentUrl
      )
    } catch {
      return false
    }
  }

  function release(bound: Binding, problem?: 'overload' | 'service') {
    if (binding !== bound) return Promise.resolve()
    binding = undefined
    try {
      bound.pagePort?.disconnect()
    } catch {
      /* already disconnected */
    }
    return bound.feedStarted ? sendFeed(bound, false, undefined, problem).catch(() => undefined) : Promise.resolve()
  }

  async function currentService(bound: Binding): Promise<AudioService | undefined> {
    if (!(await currentDocument(bound)) || binding !== bound) return
    const config = await options.getConfig(bound.documentUrl)
    if (!config || !sameService(config, bound.service) || binding !== bound) return
    if ((await currentDocument(bound)) && binding === bound) return bound.service
  }

  const manager = createVideoAudioManager({
    async getConfig(tabId, url) {
      const bound = binding
      if (bound?.tabId === tabId && bound.url === url) return currentService(bound)
    },
    async onText(tabId, url, text, signal) {
      const bound = binding
      if (!bound || bound.tabId !== tabId || bound.url !== url || signal.aborted) return
      if (!(await currentService(bound))) {
        if (binding === bound) invalidate(tabId)
        return
      }
      if (!signal.aborted && binding === bound) await sendFeed(bound, true, text)
    },
    onStopped(tabId, url, problem) {
      if (binding?.tabId === tabId && binding.url === url) {
        if (problem) notice = { tabId, url, problem }
        closing = release(binding, problem)
      }
    },
  })

  function retire(bound: Binding): Promise<void> {
    // Await old onStopped and the document's final feed acknowledgement before reusing the same tab/URL.
    const result = Promise.all([release(bound), manager.stop()]).then(() => undefined)
    closing = result.catch(() => undefined)
    return result
  }

  function stop(tabId?: number): Promise<void> {
    if (consent && (tabId === undefined || consent.target.tabId === tabId)) forgetConsent()
    if (pending && (tabId === undefined || pending.tabId === tabId)) pending.cancelled = true
    const bound = binding
    if (!bound || (tabId !== undefined && bound.tabId !== tabId)) return closing
    return retire(bound)
  }

  function invalidate(tabId?: number): void {
    if (notice && (tabId === undefined || notice.tabId === tabId)) notice = undefined
    void stop(tabId).catch(() => undefined)
  }

  function install() {
    if (installed) return
    installed = true
    manager.install()
    browser.runtime.onConnect.addListener((port) => {
      if (port.name !== 'wt:video-page-session') return
      const bound = binding,
        sender = port.sender
      if (
        !bound?.feedStarted ||
        bound.pagePort ||
        sender?.id !== browser.runtime.id ||
        sender.frameId !== 0 ||
        sender.tab?.id !== bound.tabId ||
        sender.documentId !== bound.documentId ||
        sender.url !== bound.documentUrl
      ) {
        port.disconnect()
        return
      }
      bound.pagePort = port
      port.onDisconnect.addListener(() => {
        void browser.runtime.lastError
        if (binding === bound && bound.pagePort === port) invalidate(bound.tabId)
      })
    })
    browser.permissions.onAdded.addListener((added) => {
      const c = consent
      if (c) void continueConsent(c, added).catch(() => undefined)
    })
    browser.permissions.onRemoved.addListener(() => forgetConsent())
    // The manager starts after document selection and script injection. Fence this earlier interval too.
    browser.tabs.onUpdated.addListener((id, change) => {
      if (change.status === 'loading' || change.url !== undefined) invalidate(id)
    })
    browser.tabs.onRemoved.addListener(invalidate)
    // Some browser implementations omit these optional notifications. Each clip rechecks the window and document.
    try {
      browser.tabs.onDetached?.addListener(invalidate)
    } catch {
      /* unavailable */
    }
    try {
      browser.tabs.onReplaced?.addListener((_added, removed) => invalidate(removed))
    } catch {
      /* unavailable */
    }
  }

  async function start(target: Target, attempt: Attempt, surface: Surface, sender: MessageSender): Promise<AudioReply> {
    const top = await options.readTopDocument(target.tabId)
    if (attempt.cancelled || top?.frameId !== 0 || !top.documentId || !matchesBrowserUrl(top.url, target.url)) {
      return { ok: false, error: CHANGED }
    }
    const service = await options.getConfig(top.url)
    if (!service) return { ok: false, error: UNAVAILABLE }
    const bound: Binding = {
      ...target,
      documentId: top.documentId,
      documentUrl: top.url,
      service: { ...service },
      feedStarted: false,
    }
    if (!matchesTarget(await selectedTarget(surface, sender), target) || attempt.cancelled) {
      return { ok: false, error: CHANGED }
    }
    if (surface === 'options') await browser.tabs.update(target.tabId, { active: true })
    if (!matchesTarget(await activeTarget(), target) || !(await currentDocument(bound)) || attempt.cancelled) {
      return { ok: false, error: CHANGED }
    }
    if (
      binding?.documentId === bound.documentId &&
      matchesTarget(binding, target) &&
      sameService(binding.service, bound.service) &&
      manager.status(target.tabId)
    ) {
      return { ok: true, active: true, tabId: target.tabId, url: target.url }
    }
    const old = binding
    if (old) await retire(old)
    else await closing
    if (attempt.cancelled) return { ok: false, error: CHANGED }
    binding = bound
    try {
      await browser.scripting.executeScript({
        target: { tabId: bound.tabId, documentIds: [bound.documentId] },
        files: SITE_SCRIPT_FILES,
        injectImmediately: true,
      })
      if (binding !== bound || attempt.cancelled) throw Error(CHANGED)
      bound.feedStarted = true
      await sendFeed(bound, true)
      if (
        !matchesTarget(await activeTarget(), target) ||
        !(await currentDocument(bound)) ||
        binding !== bound ||
        attempt.cancelled
      )
        throw Error(CHANGED)
      await manager.start(target.tabId, target.url)
      if (
        !matchesTarget(await activeTarget(), target) ||
        !(await currentService(bound)) ||
        binding !== bound ||
        attempt.cancelled ||
        !manager.status(target.tabId)
      )
        throw Error(CHANGED)
      return { ok: true, active: true, tabId: target.tabId, url: target.url }
    } catch (error) {
      if (binding === bound) await retire(bound)
      if (error instanceof TabInvocationRequired) return { ok: false, error: INVOKE }
      return { ok: false, error: error instanceof Error && error.message === CHANGED ? CHANGED : START_FAILED }
    }
  }

  async function dispatch(message: AudioControl, sender: MessageSender): Promise<AudioReply> {
    const surface = controlSurface(sender)
    if (!surface) return { ok: false, error: '无权访问' }
    let attempt: Attempt | undefined
    if (message.action === 'start' && !message.requestId) {
      if (pending || message.tabId === undefined || message.url === undefined) return { ok: false, error: CHANGED }
      pending = attempt = { tabId: message.tabId, cancelled: false }
    }
    try {
      const target = await selectedTarget(surface, sender)
      if (
        (message.action !== 'status' || message.tabId !== undefined) &&
        (!target || target.tabId !== message.tabId || target.url !== message.url)
      )
        return { ok: false, error: CHANGED }
      if (!target) return { ok: true, active: false }
      if (message.action === 'status' && message.viewId) {
        const hasCapture = await browser.permissions.contains({ permissions: ['tabCapture'] })
        viewed = { id: message.viewId, tabId: target.tabId, url: target.url, hasCapture }
      }
      // Reopening the actual toolbar on this document invokes the newly granted Chrome API.
      // This one continuation is scoped to the original consent, document, URL and deadline.
      const previous = consent
      const newView =
        previous &&
        (message.viewId && previous.viewId
          ? previous.viewId !== message.viewId
          : sender.documentId && previous.sender.documentId !== sender.documentId)
      if (
        message.action === 'status' &&
        surface === 'popup' &&
        newView &&
        previous &&
        !previous.reopen &&
        matchesTarget(previous.target, target)
      ) {
        const reply = await (previous.launch ?? continueConsent(previous))
        if (reply.ok && reply.problem === 'fresh-tab') return reply
        if (
          !reply.ok &&
          reply.error === INVOKE &&
          consent === previous &&
          !previous.reopen &&
          Date.now() < previous.deadline
        ) {
          previous.reopen = true
          // Chrome caches the first, API-less activeTab grant when that first gesture already
          // came from this tab's toolbar. Keep this document open and let the user choose
          // when to open a fresh tab. Options can instead precede the first toolbar invocation.
          if (previous.surface === 'popup')
            return { ok: true, active: false, tabId: target.tabId, url: target.url, problem: 'fresh-tab' }
          previous.sender = sender
          previous.surface = surface
          previous.launch = undefined
          const resumed = await continueConsent(previous)
          if (resumed.ok) return resumed
          if (resumed.error !== INVOKE) return resumed
          return { ok: true, active: false, tabId: target.tabId, url: target.url, problem: 'fresh-tab' }
        }
      }
      if (message.action === 'prepare' && message.requestId) {
        forgetConsent()
        const id = message.requestId
        const delay = 30_000
        const freshTab =
          surface === 'popup' &&
          viewed &&
          viewed.id === message.viewId &&
          viewed.tabId === target.tabId &&
          viewed.url === target.url &&
          !viewed.hasCapture
        const c: Consent = {
          id,
          target,
          surface,
          sender,
          viewId: message.viewId,
          freshTab: !!freshTab,
          snapshot: snapshotConsent(target).catch(() => undefined),
          deadline: Date.now() + delay,
          timer: setTimeout(() => {
            if (consent === c) forgetConsent()
          }, delay),
        }
        consent = c
        return await continueConsent(c)
      }
      if ((message.action === 'start' || message.action === 'cancel') && message.requestId) {
        const c = consent
        if (
          !c ||
          c.id !== message.requestId ||
          c.sender.documentId !== sender.documentId ||
          !matchesTarget(c.target, target)
        )
          return { ok: false, error: CHANGED }
        if (message.action === 'cancel') {
          forgetConsent()
          if (c.launch) await stop(target.tabId)
          return { ok: true, active: false, tabId: target.tabId, url: target.url }
        }
        return await continueConsent(c)
      }
      if (attempt) {
        notice = undefined
        return await start(target, attempt, surface, sender)
      }
      if (message.action === 'stop') await stop(target.tabId)
      const bound = binding
      const active =
        bound !== undefined &&
        matchesTarget(bound, target) &&
        manager.status(target.tabId) &&
        (await currentDocument(bound)) &&
        binding === bound
      const problem =
        !active && notice?.tabId === target.tabId && notice.url === target.url ? notice.problem : undefined
      return { ok: true, active, tabId: target.tabId, url: target.url, ...(problem ? { problem } : {}) }
    } catch {
      return { ok: false, error: START_FAILED }
    } finally {
      if (attempt && pending === attempt) pending = undefined
    }
  }
  async function pageAudio(action: 'status' | 'stop', sender: MessageSender) {
    const bound = binding
    if (
      !bound ||
      !bound.feedStarted ||
      bound.tabId !== sender.tab?.id ||
      bound.documentId !== sender.documentId ||
      bound.documentUrl !== sender.url
    )
      return false
    if (action === 'stop') {
      await stop(bound.tabId)
      return false
    }
    return true
  }
  async function media(
    message: Extract<TranslationMessage, { type: 'wt:media-scene' | 'wt:media-action' }>,
    sender: MessageSender,
  ): Promise<TranslationReply<'wt:media-scene' | 'wt:media-action'>> {
    if (controlSurface(sender) !== 'popup') return { ok: false, error: '无权访问' }
    const target = await selectedTarget('popup', sender)
    const fallback: MediaState = {
      scene: target && parseGitHubUrl(target.url) ? 'github' : 'article',
      enabled: false,
      pip: false,
      transcript: false,
    }
    const passive = message.type === 'wt:media-scene'
    const denied = { ok: false, error: CHANGED } as const
    if (!target || isSensitivePage(target.url)) return passive ? { ok: true, ...fallback } : denied
    if (!passive && (message.tabId !== target.tabId || message.url !== target.url)) return denied
    const top = await options.readTopDocument(target.tabId)
    if (!top?.documentId || top.frameId !== 0 || !matchesBrowserUrl(top.url, target.url))
      return passive ? { ok: true, ...fallback } : denied
    const view = sender.documentId ?? 'toolbar-window-' + target.windowId
    const stillHere = async () => {
      const [tab, doc] = await Promise.all([selectedTarget('popup', sender), options.readTopDocument(target.tabId)])
      return matchesTarget(tab, target) && doc?.documentId === top.documentId && doc.url === top.url
    }
    if (passive) {
      mediaViews.delete(view)
      mediaViews.set(view, { tabId: target.tabId, documentId: top.documentId, url: top.url })
      if (mediaViews.size > 16) mediaViews.delete(mediaViews.keys().next().value!)
    } else if (!passive) {
      const seen = mediaViews.get(view)
      if (
        message.documentId !== top.documentId ||
        !seen ||
        seen.tabId !== target.tabId ||
        seen.documentId !== top.documentId ||
        seen.url !== top.url
      )
        return denied
      if (!(await options.allowMedia(top.url))) return { ok: false, error: UNAVAILABLE }
    }
    const query = {
      type: 'wt:media-view',
      url: top.url,
      ...(passive ? {} : { action: message.action }),
      ...(!passive && message.enabled !== undefined ? { enabled: message.enabled } : {}),
    } as const
    if (!passive) {
      // Injection is idempotent. A toggle or a PiP request must be delivered only once.
      await browser.scripting.executeScript({
        target: { tabId: target.tabId, documentIds: [top.documentId] },
        files: SITE_SCRIPT_FILES,
        injectImmediately: true,
      })
      if (!(await stillHere())) return denied
    }
    const reply: unknown = await sendToTabMessage(target.tabId, query, top.documentId).catch(() => undefined)
    if (isContentTranslationReply(reply, query) && reply.ok) {
      if (!(await stillHere())) return denied
      if (passive)
        return {
          ok: true,
          scene: reply.scene,
          pip: reply.pip,
          transcript: reply.transcript,
          enabled: reply.enabled,
          tabId: target.tabId,
          url: target.url,
          documentId: top.documentId,
        }
      if (message.action === 'export' && (!(await options.allowMedia(top.url)) || !(await stillHere()))) return denied
      return {
        ok: true,
        ...(reply.gestureRequired ? { gestureRequired: true } : {}),
        ...(message.action === 'export' && reply.markdown !== undefined ? { markdown: reply.markdown } : {}),
      }
    }
    if (!passive) return { ok: false, error: UNAVAILABLE }
    if (fallback.scene !== 'github') {
      const result = await browser.scripting
        .executeScript({ target: { tabId: target.tabId, documentIds: [top.documentId] }, func: probeMediaScene })
        .catch(() => [])
      const row = result[0]
      if (
        row?.documentId === top.documentId &&
        (row.result === 'vod' || row.result === 'live' || row.result === 'meeting')
      )
        fallback.scene = row.result
    }
    return (await stillHere())
      ? { ok: true, ...fallback, tabId: target.tabId, url: target.url, documentId: top.documentId }
      : denied
  }
  return { dispatch, install, invalidate, pageAudio, media }
}
