import { FILTER_ACCEPT, FILTER_REJECT, SHOW_ELEMENT } from './dom'

/** These semantics affect scheduling only. The normal translator retains ownership and exclusion checks. */
export const TRANSIENT_UI_SELECTOR = 'dialog,[popover],[cmdk-root],[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"],[role="tooltip"],[role="alert"],[data-sonner-toast]'
const roles = new Set(['dialog', 'alertdialog', 'menu', 'listbox', 'tooltip', 'alert'])

export function isTransientUi(element: Element): boolean {
  return element.localName === 'dialog' || element.hasAttribute('popover') || element.hasAttribute('cmdk-root') ||
    element.hasAttribute('data-sonner-toast') || roles.has(element.getAttribute('role') ?? '')
}

export function collectTransientUi(root: Element, into: Set<Element>, excluded: (element: Element) => boolean): void {
  function visit(element: Element): number {
    const overlay = isTransientUi(element)
    if ((!overlay && !element.firstElementChild) || excluded(element)) return FILTER_REJECT
    if (!overlay) return FILTER_ACCEPT
    into.add(element)
    return FILTER_REJECT
  }
  if (visit(root) === FILTER_REJECT) return
  const walker = root.ownerDocument.createTreeWalker(root, SHOW_ELEMENT, { acceptNode: node => visit(node as Element) })
  while (walker.nextNode()) { /* The filter collects outermost overlays and prunes protected subtrees. */ }
}
