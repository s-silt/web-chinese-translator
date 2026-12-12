import { FILTER_ACCEPT, FILTER_REJECT, SHOW_ELEMENT } from './dom'

/** These semantics affect scheduling only. The normal translator retains ownership and exclusion checks. */
export const TRANSIENT_UI_SELECTOR =
  'dialog,[popover],[cmdk-root],[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"],[role="tooltip"],[role="alert"],[data-sonner-toast]'
const queryDescendant = typeof Element === 'undefined' ? undefined : Element.prototype.querySelector

function isOverlayRole(role: string | null): boolean {
  return (
    role === 'dialog' ||
    role === 'alertdialog' ||
    role === 'menu' ||
    role === 'listbox' ||
    role === 'tooltip' ||
    role === 'alert'
  )
}

export function isTransientUi(element: Element): boolean {
  if (element.localName === 'dialog') return true
  if (!element.hasAttributes()) return false
  return (
    element.hasAttribute('popover') ||
    element.hasAttribute('cmdk-root') ||
    element.hasAttribute('data-sonner-toast') ||
    isOverlayRole(element.getAttribute('role'))
  )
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
  // Broad portal siblings often contain only ordinary controls. A negative element query
  // avoids invoking JS on every descendant. Positive branches still prune protected owners.
  if (root.childElementCount > 1 && queryDescendant?.call(root, TRANSIENT_UI_SELECTOR) === null) return
  const walker = root.ownerDocument.createTreeWalker(root, SHOW_ELEMENT, {
    acceptNode: (node) => visit(node as Element),
  })
  while (walker.nextNode()) {
    /* The filter collects outermost overlays and prunes protected subtrees. */
  }
}
