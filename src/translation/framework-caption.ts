import { FRAMEWORK_RENDER_ROOT } from '../core/framework-ownership'
import type { BilingualStyle } from './preferences-extra'
import { closestComposed } from './sites'

const frameworkRoots = `${FRAMEWORK_RENDER_ROOT},[data-v-app],[data-reactroot],turbo-frame`
const ownedUi = '[cmdk-root],[data-sonner-toast],[data-radix-popper-content-wrapper],[data-headlessui-portal]'

/** Portals can be siblings of a declared render root. They share its document. */
export function needsNonstructuralCaption(element: Element): boolean {
  const doc = element.ownerDocument
  if (closestComposed(element, `slot,${ownedUi},${frameworkRoots}`)) return true
  let root = element.getRootNode()
  while (root instanceof ShadowRoot) {
    const host = root.host
    const customized = host.getAttribute('is')
    if (
      host.localName.includes('-') ||
      (customized && doc.defaultView?.customElements.get(customized)) ||
      root.querySelector('slot')
    )
      return true
    root = host.getRootNode()
  }
  return doc.querySelector(frameworkRoots) !== null
}

const slots = ['after', 'before'] as const
const attrFor = (side: (typeof slots)[number]) => `data-wt-caption-${side}`
const variantAttr = 'data-wt-caption-style'
const css = slots
  .map((side) => {
    const attr = attrFor(side)
    const selector = `[${attr}]`
    return `${selector}::${side}{content:attr(${attr});display:block;white-space:pre-wrap;pointer-events:none;font-size:.94em;line-height:1.55;opacity:.88}
    ${selector}[${variantAttr}="highlight"]::${side}{border-inline-start:3px solid currentColor;padding-inline-start:.55em}
    ${selector}[${variantAttr}="underline"]::${side}{text-decoration:underline}`
  })
  .join('\n')

const sheets = new WeakMap<Document | ShadowRoot, { sheet: CSSStyleSheet; count: number }>()
export interface FrameworkCaption {
  remove(): void
  setStyle(style: BilingualStyle): void
}

/** Use a free pseudo-element. A constructed stylesheet adds no children to an owned tree. */
export function attachFrameworkCaption(
  element: Element,
  text: string,
  style: BilingualStyle = 'subtle',
): FrameworkCaption | undefined {
  const tree = element.getRootNode()
  const view = element.ownerDocument.defaultView
  if (
    !view ||
    !(tree instanceof Document || tree instanceof ShadowRoot) ||
    !('adoptedStyleSheets' in tree) ||
    element.hasAttribute(variantAttr) ||
    slots.some((side) => element.hasAttribute(attrFor(side)))
  )
    return undefined
  const side = slots.find((s) => {
    const content = view.getComputedStyle(element, `::${s}`).content
    return !content || content === 'none' || content === 'normal'
  })
  if (!side) return undefined
  let shared = sheets.get(tree)
  if (!shared) {
    try {
      const sheet = new view.CSSStyleSheet()
      sheet.replaceSync(css)
      tree.adoptedStyleSheets = [...tree.adoptedStyleSheets, sheet]
      shared = { sheet, count: 0 }
      sheets.set(tree, shared)
    } catch {
      return undefined
    }
  }
  const attr = attrFor(side)
  const lease = shared
  element.setAttribute(attr, text)
  lease.count++
  let variant: BilingualStyle = 'subtle'
  let removed = false
  function setStyle(next: BilingualStyle): void {
    if (
      removed ||
      element.getAttribute(attr) !== text ||
      element.getAttribute(variantAttr) !== (variant === 'subtle' ? null : variant)
    )
      return
    if (next !== 'subtle') element.setAttribute(variantAttr, next)
    else if (variant !== 'subtle') element.removeAttribute(variantAttr)
    variant = next
  }
  setStyle(style)
  return {
    setStyle,
    remove() {
      if (removed) return
      removed = true
      if (element.getAttribute(attr) === text) element.removeAttribute(attr)
      if (variant !== 'subtle' && element.getAttribute(variantAttr) === variant) element.removeAttribute(variantAttr)
      if (--lease.count === 0) {
        tree.adoptedStyleSheets = tree.adoptedStyleSheets.filter((sheet) => sheet !== lease.sheet)
        sheets.delete(tree)
      }
    },
  }
}
