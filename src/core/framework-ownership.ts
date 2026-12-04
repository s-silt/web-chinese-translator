/** GitHub adds "loaded" to the SSR host after the React commit (useEffect → animation frame → idle).
 * The data-target belongs to the direct host. Its siblings may already contain interactive controls.
 */
const rootTargets: Record<string, string | undefined> = {
  'react-app': 'react-app.reactRoot',
  'react-partial': 'react-partial.reactRoot',
}

function renderRoots(hostState: string): string {
  return Object.entries(rootTargets).map(([host, target]) =>
    host + hostState + ' > [data-target~="' + target + '"]',
  ).join(', ')
}

/** Catalyst's declared render targets, including client-rendered applications. */
export const FRAMEWORK_RENDER_ROOT = renderRoots('')
export const PENDING_FRAMEWORK_ROOT = renderRoots('[data-ssr="true"]:not(.loaded)')

export function isFrameworkHost(element: Element): boolean {
  return element.localName === 'react-app' || element.localName === 'react-partial'
}

function hasTarget(value: string | null, target: string): boolean {
  return value === target || (value !== null && value.includes(target) && value.split(/[\t\n\f\r ]+/).includes(target))
}

export function isPendingFrameworkRoot(element: Element, value: string | null = element.getAttribute('data-target')): boolean {
  if (!value?.includes('.reactRoot')) return false
  const host = element.parentElement
  if (!host || !isFrameworkHost(host) || host.getAttribute('data-ssr') !== 'true' || host.classList.contains('loaded')) return false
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
    if (element.getAttribute('data-ssr') !== 'true' || hasTarget(oldValue,'loaded') === element.classList.contains('loaded')) return []
  } else if (name !== 'data-ssr' || (oldValue === 'true') === (element.getAttribute(name) === 'true')) return []
  const target = rootTargets[element.localName]!
  return Array.from(element.children).filter(child => hasTarget(child.getAttribute('data-target'), target))
}
