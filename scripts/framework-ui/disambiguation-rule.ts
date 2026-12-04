/** Prototype bound with the cloud-selected weights only by the offline experiment. */
export const words = ['Run', 'Close', 'Open', 'Check', 'Actions', 'Release', 'View'] as const
const target = new Set<string>(words)
const controls = new Set(['button', 'a', 'summary', 'label', 'option', 'menuitem', 'select'])
const roles = new Set(['button', 'option', 'tab', 'menuitem', 'menuitemradio', 'menuitemcheckbox', 'combobox', 'link'])
const prose = new Set(['p', 'article', 'blockquote', 'figcaption'])
export function allow(text: string, el: Element | null, w: readonly number[]): boolean {
  if (!target.has(text) || !el) return true
  let neighboringProse = false
  if (w[5]) {
    const sides = [el.previousSibling, el.nextSibling]
      .filter((node) => node?.nodeType === 3)
      .map((node) => (node?.nodeValue ?? '').slice(0, 100))
      .join(' ')
    neighboringProse = (sides.match(/[a-z]+/gi)?.length ?? 0) >= 2
  }
  let ctl = false,
    body = false,
    error = false,
    aria = false
  for (let depth = 0; el && depth < 4; depth++, el = el.parentElement) {
    const role = el.getAttribute('role') ?? ''
    ctl ||= controls.has(el.localName) || roles.has(role)
    body ||= prose.has(el.localName)
    error ||= role === 'alert' || role === 'log'
    if (w[4]) aria ||= el.hasAttribute('aria-label') || el.hasAttribute('aria-expanded')
  }
  return (
    w[0]! +
      Number(ctl) * w[1]! +
      Number(body) * w[2]! +
      Number(error) * w[3]! +
      Number(aria) * w[4]! +
      Number(neighboringProse) * w[5]! >
    0
  )
}
