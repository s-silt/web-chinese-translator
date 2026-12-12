/** Bound work on the browser's opening stack before handing larger panels to normal mutation delivery. */
export function smallOverlayNodes(
  root: Element,
  excluded: (el: Element) => boolean,
  beforeOpen = false,
): Node[] | undefined {
  const win = root.ownerDocument.defaultView
  if (
    !win ||
    excluded(root) ||
    root.shadowRoot ||
    root.assignedSlot ||
    root.localName.includes('-') ||
    root.hasAttribute('is')
  )
    return
  const nodes: Node[] = [root]
  let size = 0
  let visited = 1
  let node = root.firstChild
  while (node) {
    if (++visited > 24) return
    const element = node.nodeType === 1 ? (node as Element) : null
    const literal = element && /^(?:code|pre|kbd|samp)$/.test(element.localName)
    const blocked = element && excluded(element)
    if (element && (blocked || literal)) {
      // Only an ordinary protected code leaf can be passed over. Its contents are never inspected.
      if (!literal || element.firstElementChild || !blocked) return
    } else {
      if (
        element &&
        (element.shadowRoot || element.assignedSlot || element.localName.includes('-') || element.hasAttribute('is'))
      )
        return
      if (node.nodeType === 3 && (node as Text).assignedSlot) return
      nodes.push(node)
      if (node.nodeType === 3 && (size += (node as Text).length) > 1024) return
      if (node.firstChild) {
        node = node.firstChild
        continue
      }
    }
    while (node && node !== root && !node.nextSibling) node = node.parentNode as ChildNode | null
    if (!node || node === root) break
    node = node.nextSibling
  }
  function hidden(element: Element): boolean {
    if (element.hasAttribute('hidden') || element.hasAttribute('inert')) return true
    const ariaHidden = element.getAttribute('aria-hidden')
    if (ariaHidden?.length === 4 && /^true$/i.test(ariaHidden)) return true
    const style = win!.getComputedStyle(element)
    return (
      (style.display === 'none' && !(beforeOpen && element === root)) ||
      style.visibility === 'hidden' ||
      style.visibility === 'collapse' ||
      style.contentVisibility === 'hidden'
    )
  }
  for (const item of nodes) if (item.nodeType === 1 && hidden(item as Element)) return
  let ancestor: Element | null = root
  for (let i = 0; ancestor; i++) {
    if (i >= 32) return
    const parent: Element | null =
      ancestor.assignedSlot ?? ancestor.parentElement ?? (ancestor.getRootNode() as Partial<ShadowRoot>).host ?? null
    if (parent && hidden(parent)) return
    ancestor = parent
  }
  return nodes
}

/** beforetoggle does not bubble. Add an at-target listener after the site's existing cancel handlers. */
export function atNativeOpen(event: Event, doc: Document, visit: (root: Element, event: Event) => void): void {
  const target = event.target
  const Html = doc.defaultView?.HTMLElement
  if (
    !event.isTrusted ||
    event.type !== 'beforetoggle' ||
    !('newState' in event) ||
    event.newState !== 'open' ||
    event.defaultPrevented ||
    !Html ||
    !(target instanceof Html) ||
    target.ownerDocument !== doc ||
    (target.localName !== 'dialog' && !target.hasAttribute('popover'))
  )
    return
  const atTarget = (next: Event): void => {
    if (next !== event) return
    target.removeEventListener('beforetoggle', atTarget)
    if (!next.defaultPrevented && target.isConnected) visit(target, next)
  }
  target.addEventListener('beforetoggle', atTarget)
  // A site can stop propagation before the target, or detach it during dispatch.
  queueMicrotask(() => target.removeEventListener('beforetoggle', atTarget))
}
