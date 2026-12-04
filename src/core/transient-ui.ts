/** These semantics affect scheduling only. The normal translator retains ownership and exclusion checks. */
export const TRANSIENT_UI_SELECTOR = 'dialog,[popover],[cmdk-root],[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"],[role="tooltip"],[role="alert"],[data-sonner-toast]'
const roles = new Set(['dialog', 'alertdialog', 'menu', 'listbox', 'tooltip', 'alert'])

export function isTransientUi(element: Element): boolean {
  return element.localName === 'dialog' || element.hasAttribute('popover') || element.hasAttribute('cmdk-root') ||
    element.hasAttribute('data-sonner-toast') || roles.has(element.getAttribute('role') ?? '')
}

export function collectTransientUi(root: Element, into: Set<Element>): void {
  if (isTransientUi(root)) into.add(root)
  else if (root.firstElementChild) {
    for (const child of root.querySelectorAll(TRANSIENT_UI_SELECTOR)) into.add(child)
  }
}
