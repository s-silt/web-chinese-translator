/** Read-only, page-realm collector. No input values, notebook output or issue/user prose are retained. */
export const OVERLAY =
  'dialog[open],[popover]:popover-open,[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"],[role="tooltip"],[role="status"],[role="alert"],[data-radix-popper-content-wrapper],[data-headlessui-state~="open"][id*="panel"],[data-slot="popover-content"],[data-sonner-toast],.popover-menu'
const protectedContent =
  'script,style,pre,code,kbd,samp,var,textarea,[contenteditable]:not([contenteditable=false]),.monaco-editor,.cm-editor,.markdown-body,.comment-body,.blob-code,colab-output,colab-output-container'
const controls =
  'button,a[href],summary,label,option,menuitem,[role="button"],[role^="menuitem"],[role="option"],[role="tab"]'
const short = /\b(Run|Close|Open|Check|Actions|Release|View)\b/gi

export interface Shape {
  ancestors: { tag: string; role: string; aria: boolean }[]
  words: number
  punct: boolean
  neighborWords: number
  sibling: boolean
}
export interface Term {
  text: string
  kind: string
  role: string
  tag: string
  shape: Shape
  structure?: { tag: string; role: string | null; markers: string[]; siblings: string[] }[]
}
export interface Sample {
  source: string
  label: 'ui' | 'prose' | 'error'
  shape: Shape
}
export interface Surface {
  signature: string
  role: string
  terms: Term[]
}
function visible(el: Element): boolean {
  return (
    el.getClientRects().length > 0 &&
    getComputedStyle(el).visibility !== 'hidden' &&
    !el.closest('[hidden],[aria-hidden="true"]')
  )
}
const clean = (text: string) => text.trim().replace(/\s+/g, ' ')
function safe(text: string) {
  return (
    text.length <= 108 &&
    /^[a-z][a-z0-9 /:'’(),.!&?+…-]*$/i.test(text) &&
    !/(https?:|\.com\b|[\\/@][\w.-]+[\\/@]|[a-f0-9]{10,})/i.test(text)
  )
}
export function shape(el: Element, text: string): Shape {
  const ancestors: Shape['ancestors'] = []
  for (let node: Element | null = el; node && ancestors.length < 5; node = node.parentElement) {
    ancestors.push({
      tag: node.localName,
      role: node.getAttribute('role') ?? '',
      aria: node.hasAttribute('aria-label') || node.hasAttribute('aria-expanded'),
    })
  }
  const neighbors = [el.previousSibling, el.nextSibling]
    .filter((n) => n?.nodeType === 3)
    .map((n) => (n?.nodeValue ?? '').slice(0, 100))
    .join(' ')
  return {
    ancestors,
    words: text.match(/[a-z]+/gi)?.length ?? 0,
    punct: /[.,!?;:]/.test(text),
    neighborWords: neighbors.match(/[a-z]+/gi)?.length ?? 0,
    sibling: Boolean(el.nextElementSibling || el.previousElementSibling),
  }
}
function termsIn(root: Element): Term[] {
  const result = new Map<string, Term>()
  const add = (el: Element, text: string, kind: string) => {
    text = clean(text)
    if (!safe(text) || el.closest(protectedContent) || !visible(el)) return
    const role = el.closest('[role]')?.getAttribute('role') ?? ''
    const key = [kind, el.localName, role, text].join('|')
    if (!result.has(key)) {
      const structure: NonNullable<Term['structure']> = []
      for (let n: Element | null = el; n && structure.length < 5; n = n.parentElement) {
        const markers = [
          'data-title',
          'data-content',
          'data-description',
          'data-sonner-toast',
          'data-radix-popper-content-wrapper',
        ].filter((name) => n!.hasAttribute(name))
        const siblings = [n.previousElementSibling, n.nextElementSibling]
          .filter((s): s is Element => s !== null)
          .map((s) => s.localName + (s.getAttribute('role') ? '[role=' + s.getAttribute('role') + ']' : ''))
        structure.push({ tag: n.localName, role: n.getAttribute('role'), markers, siblings })
      }
      result.set(key, { text, kind, role, tag: el.localName, shape: shape(el, text), structure })
    }
  }
  const tree = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let node = tree.nextNode(); node; node = tree.nextNode()) {
    const el = node.parentElement
    if (el && !el.closest('input,select')) add(el, node.nodeValue ?? '', 'text')
  }
  for (const el of [root, ...root.querySelectorAll('[aria-label],[title],[placeholder]')]) {
    for (const name of ['aria-label', 'title', 'placeholder']) {
      const value = el.getAttribute(name)
      if (value) add(el, value, name)
    }
  }
  return [...result.values()]
}
export function surfaces(): Surface[] {
  const roots = new Set(document.querySelectorAll(OVERLAY + ',details[open],.goog-menu,[data-testid="filter-panel"]'))
  for (const trigger of document.querySelectorAll('[aria-expanded="true"][aria-controls]')) {
    const controlled = document.getElementById(trigger.getAttribute('aria-controls')!)
    if (controlled && !controlled.matches('html,body,main,article') && !controlled.contains(trigger))
      roots.add(controlled)
  }
  return [...roots]
    .filter(visible)
    .map((root) => {
      const terms = termsIn(root)
      const role = root.getAttribute('role') ?? root.getAttribute('data-slot') ?? root.localName
      return { role, signature: JSON.stringify([role, terms.map((t) => [t.kind, t.text])]), terms }
    })
    .filter((row) => row.terms.length > 0)
}

export function samples(docs: boolean): Sample[] {
  const result: Sample[] = []
  const seen = new Set<string>()
  const add = (el: Element, source: string, label: Sample['label']) => {
    const structural = shape(el, source)
    const observed = (source.match(short) ?? []).map((w) => w[0]!.toUpperCase() + w.slice(1).toLowerCase())
    for (const word of observed.length ? observed : ['']) {
      const key = JSON.stringify([label, word, structural])
      if (seen.has(key)) continue
      seen.add(key)
      result.push({ source: word, label, shape: structural })
    }
  }
  for (const el of document.querySelectorAll(controls)) {
    if (el.closest(protectedContent) || !visible(el)) continue
    const text = clean(el.textContent ?? '')
    if (safe(text) && text.length <= 45) add(el, text, 'ui')
  }
  // Labelled negatives come only from public framework documentation paragraphs and error/alert messages.
  if (docs)
    for (const el of document.querySelectorAll('main p,article p,[role="alert"]')) {
      if (el.closest(protectedContent) || el.closest(controls) || !visible(el)) continue
      const text = clean(el.textContent ?? '')
      if (text.split(' ').length >= 5) add(el, text, el.getAttribute('role') === 'alert' ? 'error' : 'prose')
    }
  return result
}
