/** Offline candidate. The training labels are never exposed as DOM attributes. */
export const shortWords = ['Actions', 'Checks', 'Release', 'Fork', 'Issue', 'Run'] as const
const candidates = new Set<string>(shortWords)
const controls = new Set(['button', 'a', 'label', 'summary', 'select', 'option'])
const roles = new Set(['button', 'link', 'tab', 'menuitem', 'option', 'heading', 'treeitem'])
const prose = new Set(['p', 'blockquote', 'article', 'figcaption', 'dd'])

export function shortFeatures(element: Element): number[] {
  let control = 0,
    inProse = 0,
    aria = 0,
    heading = 0,
    navigation = 0
  for (let el: Element | null = element, depth = 0; el && depth < 5; el = el.parentElement, depth++) {
    const tag = el.localName
    const role = el.getAttribute('role') ?? ''
    if (controls.has(tag) || roles.has(role)) control = 1
    if (prose.has(tag) || role === 'article') inProse = 1
    if (el.hasAttribute('aria-label') || el.hasAttribute('aria-expanded')) aria = 1
    if (/^h[1-6]$/.test(tag) || tag === 'th') heading = 1
    if (tag === 'nav' || tag === 'header' || role === 'toolbar' || role === 'menu') navigation = 1
  }
  // Only inspect direct, bounded text. A sibling can contain an entire notebook.
  const nearby = [element.previousSibling, element.nextSibling]
    .map((node) => (node?.nodeType === 3 ? (node.nodeValue ?? '').slice(0, 96) : ''))
    .join(' ')
  return [
    1,
    control,
    inProse,
    aria,
    heading,
    navigation,
    Number(/\w+\s+\w+/.test(nearby)),
    Number(/[.,!?;:]/.test(nearby)),
    Number(element.nextElementSibling !== null || element.previousElementSibling !== null),
  ]
}

export function classifyShort(element: Element, weights: readonly number[]): boolean {
  const features = shortFeatures(element)
  let sum = 0
  for (let i = 0; i < features.length; i++) sum += features[i]! * weights[i]!
  return sum > 0
}

export function allowShort(source: string, element: Element | null, weights: readonly number[]): boolean {
  return !candidates.has(source.trim()) || element === null || classifyShort(element, weights)
}
