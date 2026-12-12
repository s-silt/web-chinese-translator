/** GitHub adds "loaded" to the SSR host after the React commit (useEffect → animation frame → idle).
 * The data-target belongs to the direct host. Its siblings may already contain interactive controls.
 */
const rootTargets: Record<string, string | undefined> = {
  'react-app': 'react-app.reactRoot',
  'react-partial': 'react-partial.reactRoot',
}

function renderRoots(hostState: string): string {
  return Object.entries(rootTargets)
    .map(([host, target]) => host + hostState + ' > [data-target~="' + target + '"]')
    .join(', ')
}

/** Catalyst's declared render targets, including client-rendered applications. */
export const FRAMEWORK_RENDER_ROOT = renderRoots('')
export const PENDING_FRAMEWORK_ROOT = renderRoots('[data-ssr="true"]:not(.loaded)')
export const VUE_MOUNTED_EVENT = 'gcn:vue-mounted'
export const REACT_HYDRATING_EVENT = 'gcn:react-hydrating'
export const FRAMEWORK_COMMITTED_EVENT = 'gcn:framework-committed'

function allowsTranslation(value: string | null): boolean {
  return value === '' || value?.toLowerCase() === 'yes'
}

/** Inheriting the page setting leaves existing ordinary content alone. A committed framework
 * root can also release its own SSR fence by removing translate="no". */
export function releasesTranslationFence(element: Element, oldValue: string | null): boolean {
  const value = Element.prototype.getAttribute.call(element, 'translate')
  if (allowsTranslation(value)) return !allowsTranslation(oldValue)
  if (value !== null || oldValue?.toLowerCase() !== 'no') return false
  if (Element.prototype.matches.call(element, FRAMEWORK_RENDER_ROOT)) return !isPendingFrameworkRoot(element)
  return !EventTarget.prototype.dispatchEvent.call(element, new Event(VUE_MOUNTED_EVENT, { cancelable: true }))
}

function ownData(owner: object, key: string): unknown {
  return Object.getOwnPropertyDescriptor(owner, key)?.value
}

function dataObject(owner: unknown, name: string): object | undefined {
  if (!owner || typeof owner !== 'object') return undefined
  const value = ownData(owner, name)
  return value && typeof value === 'object' ? value : undefined
}

function reactRootState(target: Node, key: string): boolean | undefined {
  const root = dataObject(dataObject(target, key), 'stateNode')
  if (!root || ownData(root, 'containerInfo') !== target) return undefined
  const current = dataObject(root, 'current')
  if (!current || ownData(current, 'stateNode') !== root) return undefined
  const state = dataObject(current, 'memoizedState')
  const pending = state && ownData(state, 'isDehydrated')
  return typeof pending === 'boolean' ? pending : undefined
}

export function isCommittedFrameworkRoot(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  if (isMountedVueContainer(target)) return true
  try {
    return Object.getOwnPropertyNames(target).some(
      (key) => key.startsWith('__reactContainer$') && reactRootState(target, key) === false,
    )
  } catch {
    return false
  }
}

function fiberRoot(fiber: object): object | undefined {
  const seen = new Set<object>()
  let parent = fiber
  for (;;) {
    if (seen.has(parent)) return undefined
    seen.add(parent)
    const next = ownData(parent, 'return')
    if (next === null) return parent
    if (!next || typeof next !== 'object') return undefined
    parent = next
  }
}

/** React 18/19 register their HostRoot on the DOM container before hydration. For Suspense,
 * check the active fiber (including its alternate) and the exact server comment. No host props,
 * component state, application methods, accessor properties or user text are read. */
export function hasPendingReactHydration(target: EventTarget | null): boolean {
  if (!(target instanceof Node)) return false
  try {
    for (const key of Object.getOwnPropertyNames(target)) {
      if (target.nodeType === 8 && key.startsWith('__reactFiber$')) {
        const fiber = dataObject(target, key)
        if (!fiber) continue
        for (const candidate of [fiber, dataObject(fiber, 'alternate')]) {
          if (!candidate) continue
          const top = fiberRoot(candidate)
          const root = dataObject(top, 'stateNode')
          if (!top || !root || ownData(root, 'current') !== top) continue
          const state = dataObject(candidate, 'memoizedState')
          if (state && ownData(state, 'dehydrated') === target) return true
        }
      } else if (key.startsWith('__reactContainer$')) {
        if (reactRootState(target, key) === true) return true
      }
    }
  } catch {
    // An author may have defined or revoked an unrelated expando with the same prefix.
  }
  return false
}

/** Runs in the page world. Vue links the rendered root VNode, its app context and the
 * container after hydration. The app reference is removed on unmount, unlike data-v-app. */
export function isMountedVueContainer(element: EventTarget | null): boolean {
  if (!(element instanceof HTMLElement)) return false
  try {
    const app = ownData(element, '__vue_app__')
    const vnode = ownData(element, '_vnode')
    if (app === null || typeof app !== 'object' || vnode === null || typeof vnode !== 'object') return false
    if (ownData(vnode, '__v_isVNode') !== true) return false
    const context = ownData(vnode, 'appContext')
    if (
      context === null ||
      typeof context !== 'object' ||
      ownData(context, 'app') !== app ||
      ownData(app, '_container') !== element
    )
      return false
    const version = ownData(app, 'version')
    return (
      typeof version === 'string' &&
      /^3\.\d+\.\d+(?:[-+][\w.-]+)*$/.test(version) &&
      typeof ownData(app, 'mount') === 'function' &&
      typeof ownData(app, 'unmount') === 'function'
    )
  } catch {
    // A revoked or otherwise unreadable page object cannot confirm a completed mount.
    return false
  }
}

export function isFrameworkHost(element: Element): boolean {
  return element.localName === 'react-app' || element.localName === 'react-partial'
}

function hasTarget(value: string | null, target: string): boolean {
  return value === target || (value !== null && value.includes(target) && value.split(/[\t\n\f\r ]+/).includes(target))
}

export function isPendingFrameworkRoot(
  element: Element,
  value: string | null = element.getAttribute('data-target'),
): boolean {
  if (!value?.includes('.reactRoot')) return false
  const host = element.parentElement
  if (!host || !isFrameworkHost(host) || host.getAttribute('data-ssr') !== 'true' || host.classList.contains('loaded'))
    return false
  return hasTarget(value, rootTargets[host.localName]!)
}

/** Revisit exactly the root on either side of a hydration transition or a reused Catalyst target. */
export function changedFrameworkRoots(element: Element, name: string, oldValue: string | null): Element[] {
  if (name === 'data-target') {
    const host = element.parentElement
    if (!host || !isFrameworkHost(host)) return []
    const target = rootTargets[host.localName]!
    return hasTarget(oldValue, target) !== hasTarget(element.getAttribute(name), target) ? [element] : []
  }
  if (!isFrameworkHost(element)) return []
  if (name === 'class') {
    if (
      element.getAttribute('data-ssr') !== 'true' ||
      hasTarget(oldValue, 'loaded') === element.classList.contains('loaded')
    )
      return []
  } else if (name !== 'data-ssr' || (oldValue === 'true') === (element.getAttribute(name) === 'true')) return []
  const target = rootTargets[element.localName]!
  return Array.from(element.children).filter((child) => hasTarget(child.getAttribute('data-target'), target))
}
