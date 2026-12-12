import { FRAMEWORK_COMMITTED_EVENT, REACT_HYDRATING_EVENT } from './framework-ownership'

const SCRIPT_TYPE = /^(?:module|(?:(?:text|application)\/(?:java|ecma)script)(?:\s*;.*)?)$/i
const SUSPENSE_START = new Set(['$', '$?', '$!', '$~'])
const ROOT_IDS = ['root', 'app', '__next', '___gatsby']
const ROOT_SELECTOR = ROOT_IDS.map((id) => '#' + id)
  .concat('[data-reactroot]', '[data-v-app]')
  .join(',')
// Chromium's network-idle convention uses 500 ms of continuous quiet. Quiet is confirmed at
// the following render/idle opportunity. Neither condition declares a known renderer committed.
export const STARTUP_QUIET_MS = 500
export const STARTUP_IDLE_TIMEOUT_MS = 1000
const UNCLAIMED_LIMIT_MS = 10 * STARTUP_QUIET_MS

function hasExecutableScript(doc: Document): boolean {
  for (const script of doc.scripts) {
    const type = script.type.trim()
    if ((!type || SCRIPT_TYPE.test(type)) && !script.noModule) return true
  }
  return false
}

function answers(node: Node, event: string): boolean {
  return !EventTarget.prototype.dispatchEvent.call(node, new Event(event, { cancelable: true }))
}

function declaresRoot(el: Element): boolean {
  return (
    ROOT_IDS.includes(el.getAttribute('id') ?? '') || el.hasAttribute('data-reactroot') || el.hasAttribute('data-v-app')
  )
}

/** Parser chunks can arrive before the bootstrap script. Only a newly declared, added or newly
 * populated container can change an earlier negative lookup. Character data cannot create one. */
function introducesRoot(record: MutationRecord): boolean {
  const target = record.target.nodeType === 1 ? (record.target as Element) : null
  if (record.type === 'attributes') {
    const name = record.attributeName
    return (
      (name === 'id' || name === 'data-reactroot' || name === 'data-v-app') &&
      Boolean(target?.firstChild && declaresRoot(target))
    )
  }
  if (record.type !== 'childList' || !record.addedNodes.length) return false
  if (target?.firstChild && declaresRoot(target)) return true
  for (const node of record.addedNodes) {
    if (node.nodeType !== 1 || !node.firstChild) continue
    const el = node as Element
    if (declaresRoot(el) || (el.firstElementChild && el.querySelector(ROOT_SELECTOR))) return true
  }
  return false
}

/** Common boot containers only schedule one initial yield. Actual outstanding React work is
 * checked separately; an elapsed timer or an application-like ID cannot declare ownership. */
export function createHydrationStart(
  doc: Document,
  ready: () => void,
  protectedElement: (el: Element) => boolean,
  outside?: (blocked: ReadonlySet<Element>) => void,
) {
  const win = doc.defaultView
  let state: 'new' | 'waiting' | 'done' = 'new'
  let frame: number | undefined
  let idle: number | undefined
  let timer: number | undefined
  let retry = 16
  let parsing = false
  let indexed = false
  let started = 0
  let lastActivity = 0
  let generation = 0
  let confirmation: number | undefined
  let unclaimed = false
  let networkWaiting = false
  let resourceObserver: PerformanceObserver | undefined
  let knownScripts = new WeakSet<HTMLScriptElement>()
  let loadedScripts = new WeakSet<HTMLScriptElement>()
  const loadingScripts = new Set<WeakRef<HTMLScriptElement>>()
  let checked = new WeakSet<Comment>()
  let settledShells = new WeakSet<Element>()
  const scopes = new Set<WeakRef<Element>>()
  const comments = new Set<WeakRef<Comment>>()
  let held = new Set<WeakRef<Element>>()

  function noteActivity(): void {
    lastActivity = win?.performance.now() ?? 0
    generation++
  }
  function onScript(event: Event): void {
    if (event.target instanceof HTMLScriptElement) {
      loadedScripts.add(event.target)
      noteActivity()
    }
  }
  function stopActivity(): void {
    resourceObserver?.disconnect()
    resourceObserver = undefined
    loadingScripts.clear()
    loadedScripts = new WeakSet()
    knownScripts = new WeakSet()
    doc.removeEventListener('load', onScript, true)
    doc.removeEventListener('error', onScript, true)
  }

  function index(node: Node): void {
    const note = (comment: Comment): void => {
      if (!checked.has(comment) && SUSPENSE_START.has(comment.data)) {
        checked.add(comment)
        comments.add(new WeakRef(comment))
      }
    }
    if (node.nodeType === 8) {
      note(node as Comment)
      return
    }
    if (node.nodeType !== 1 || protectedElement(node as Element)) return
    const walker = doc.createTreeWalker(node, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_COMMENT, {
      acceptNode: (child) =>
        child.nodeType === 8
          ? NodeFilter.FILTER_ACCEPT
          : protectedElement(child as Element)
            ? NodeFilter.FILTER_REJECT
            : NodeFilter.FILTER_SKIP,
    })
    for (let child = walker.nextNode(); child; child = walker.nextNode()) note(child as Comment)
  }

  function blockedRegions(): Set<Element> {
    const blocked = new Set<Element>()
    const now = win?.performance.now() ?? 0
    networkWaiting = false
    for (const ref of loadingScripts) {
      const script = ref.deref()
      if (!script?.isConnected || loadedScripts.has(script)) loadingScripts.delete(ref)
      else networkWaiting = true
    }
    // Ordinary apps can log or fetch indefinitely. Only a verified pending renderer, boundary
    // or outstanding bootstrap download may hold server text past the initial five seconds.
    const releaseUnclaimed =
      !networkWaiting &&
      (now - started >= UNCLAIMED_LIMIT_MS || (now - lastActivity >= STARTUP_QUIET_MS && confirmation === generation))
    unclaimed = false
    for (const ref of scopes) {
      const el = ref.deref()
      if (!el?.isConnected) {
        scopes.delete(ref)
        continue
      }
      if (!indexed) index(el)
      if (answers(el, REACT_HYDRATING_EVENT)) blocked.add(el)
      else if (!settledShells.has(el)) {
        if (answers(el, FRAMEWORK_COMMITTED_EVENT) || releaseUnclaimed) settledShells.add(el)
        else {
          blocked.add(el)
          unclaimed = true
        }
      }
    }
    indexed = true
    for (const ref of comments) {
      const comment = ref.deref()
      if (!comment?.isConnected || !comment.parentElement) {
        comments.delete(ref)
        continue
      }
      if (answers(comment, REACT_HYDRATING_EVENT)) blocked.add(comment.parentElement)
    }
    return blocked
  }

  function holds(node: Node): boolean {
    if (state !== 'waiting') return false
    const target = node.getRootNode() instanceof ShadowRoot ? (node.getRootNode() as ShadowRoot).host : node
    for (const ref of held) if (ref.deref()?.contains(target)) return true
    return false
  }

  function clear(): void {
    win?.removeEventListener('load', afterLoad)
    doc.removeEventListener('DOMContentLoaded', afterParse)
    doc.removeEventListener('visibilitychange', afterLoad)
    if (frame !== undefined) win?.cancelAnimationFrame(frame)
    if (idle !== undefined) win?.cancelIdleCallback(idle)
    if (timer !== undefined) win?.clearTimeout(timer)
    frame = idle = timer = undefined
  }

  function inspect(): void {
    if (!win || state !== 'waiting') return
    idle = timer = undefined
    const blocked = blockedRegions()
    confirmation = undefined
    const changed = blocked.size !== held.size || Array.from(held).some((ref) => !blocked.has(ref.deref()!))
    held = new Set(Array.from(blocked, (el) => new WeakRef(el)))
    if (blocked.size) {
      if (changed) outside?.(blocked)
      const now = win.performance.now()
      const untilQuiet = STARTUP_QUIET_MS - (now - lastActivity)
      const untilLimit = UNCLAIMED_LIMIT_MS - (now - started)
      if (unclaimed && !networkWaiting && untilQuiet <= 0) {
        confirmation = generation
        if (doc.hidden) afterPaint()
        else frame = win.requestAnimationFrame(afterPaint)
        return
      }
      // A backgrounded or suspended boundary need not consume every frame while waiting.
      const delay = unclaimed && !networkWaiting ? Math.min(retry, untilQuiet, untilLimit) : retry
      timer = win.setTimeout(inspect, Math.max(1, delay))
      retry = Math.min(retry * 2, 1000)
      return
    }
    finish()
  }

  function finish(): void {
    clear()
    stopActivity()
    scopes.clear()
    comments.clear()
    held.clear()
    checked = new WeakSet()
    settledShells = new WeakSet()
    state = 'done'
    ready()
  }

  function afterPaint(): void {
    if (!win || state !== 'waiting') return
    frame = undefined
    if (typeof win.requestIdleCallback === 'function')
      idle = win.requestIdleCallback(inspect, { timeout: STARTUP_IDLE_TIMEOUT_MS })
    else timer = win.setTimeout(inspect)
  }

  function afterLoad(): void {
    if (!win || state !== 'waiting') return
    clear()
    confirmation = undefined
    doc.addEventListener('visibilitychange', afterLoad)
    if (doc.hidden) afterPaint()
    else
      frame = win.requestAnimationFrame(() => {
        frame = win.requestAnimationFrame(afterPaint)
      })
  }

  function afterParse(): void {
    doc.removeEventListener('DOMContentLoaded', afterParse)
    // A parser chunk can introduce the application container before a later script tag. Once
    // parsing ends, a script-free document can be translated immediately.
    if (!hasExecutableScript(doc)) {
      finish()
      return
    }
    // Deferred and module scripts run before DOMContentLoaded. Async scripts can still execute
    // until load even though the parser has finished.
    if (doc.readyState !== 'complete' && Array.from(doc.scripts).some((s) => s.async && Boolean(s.src))) {
      win?.addEventListener('load', afterLoad, { once: true })
    } else {
      afterLoad()
    }
  }

  function start(): boolean {
    if (state === 'waiting') return true
    if (state === 'done' || !win || typeof win.requestAnimationFrame !== 'function') return false
    parsing = doc.readyState === 'loading'
    if (!parsing && !hasExecutableScript(doc)) return false
    const candidates = new Set<Element>()
    const add = (el: Element | null): void => {
      if (!el?.firstChild || protectedElement(el)) return
      for (let parent = el.parentElement; parent; parent = parent.parentElement) if (protectedElement(parent)) return
      candidates.add(el)
    }
    for (const id of ROOT_IDS) add(doc.getElementById(id))
    // These are framework-published roots even when a site uses an arbitrary container ID.
    for (const el of doc.querySelectorAll('[data-reactroot],[data-v-app]')) add(el)
    if (candidates.size === 0) return false
    parsing = false
    state = 'waiting'
    noteActivity()
    started = lastActivity
    for (const script of doc.scripts) knownScripts.add(script)
    doc.addEventListener('load', onScript, true)
    doc.addEventListener('error', onScript, true)
    const entries = win.PerformanceObserver?.supportedEntryTypes
    if (typeof win.PerformanceObserver === 'function' && entries) {
      const types = ['resource', 'longtask'].filter((type) => entries.includes(type))
      resourceObserver = new win.PerformanceObserver((list) => {
        if (
          list
            .getEntries()
            .some(
              (entry) =>
                entry.entryType === 'longtask' ||
                ['script', 'link', 'fetch'].includes((entry as PerformanceResourceTiming).initiatorType),
            )
        )
          noteActivity()
      })
      if (types.length) resourceObserver.observe({ entryTypes: types })
    }
    for (const el of candidates) scopes.add(new WeakRef(el))
    held = new Set(scopes)
    outside?.(candidates)
    if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', afterParse, { once: true })
    else afterParse()
    return true
  }

  return {
    get pending(): boolean {
      return state === 'waiting'
    },
    get watchingParser(): boolean {
      return parsing
    },
    /** The synchronous site scanner can discover published islands during its own traversal.
     * A conventional nonempty mount point still takes the full startup path before any writes. */
    discoverDuringWalk(): boolean {
      if (state !== 'new' || !win || typeof win.requestAnimationFrame !== 'function') return false
      if (ROOT_IDS.some((id) => doc.getElementById(id)?.firstChild)) return false
      parsing = doc.readyState === 'loading'
      return true
    },
    start,
    holds,
    /** Only new subtrees inside still-held roots can introduce new streamed Suspense comments. */
    track(records: readonly MutationRecord[]): void {
      if (parsing && state === 'new') {
        if (records.some(introducesRoot)) start()
        if (doc.readyState !== 'loading') parsing = false
      }
      if (state !== 'waiting') return
      for (const record of records) {
        if (record.type === 'childList') {
          for (const node of record.addedNodes) {
            if (!(node instanceof HTMLScriptElement) || knownScripts.has(node)) continue
            knownScripts.add(node)
            const type = node.type.trim()
            if ((type && !SCRIPT_TYPE.test(type)) || node.noModule) continue
            noteActivity()
            if (node.src && !loadedScripts.has(node)) loadingScripts.add(new WeakRef(node))
          }
        }
        if (!holds(record.target)) continue
        const parent = record.target.nodeType === 1 ? (record.target as Element) : record.target.parentElement
        let excluded = false
        for (let el = parent; el; el = el.parentElement) {
          if (protectedElement(el)) {
            excluded = true
            break
          }
        }
        if (!excluded) {
          if (record.type === 'childList' || record.type === 'characterData') noteActivity()
          if (indexed && record.type === 'childList') for (const node of record.addedNodes) index(node)
        }
      }
    },
    queueOutside(node: Node, queue: (node: Node) => void): void {
      if (state !== 'waiting') {
        queue(node)
        return
      }
      const blocked = Array.from(held, (ref) => ref.deref()).filter((el): el is Element => el !== undefined)
      const visit = (current: Node): void => {
        if (holds(current)) return
        if (blocked.some((el) => current.contains(el))) {
          for (const child of current.childNodes) visit(child)
        } else queue(current)
      }
      visit(node)
    },
    stop(): void {
      clear()
      stopActivity()
      scopes.clear()
      comments.clear()
      held.clear()
      checked = new WeakSet()
      settledShells = new WeakSet()
      indexed = parsing = false
      confirmation = undefined
      if (state === 'waiting') state = 'new'
      retry = 16
    },
  }
}
