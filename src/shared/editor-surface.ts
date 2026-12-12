/** Ownership of editable DOM for passive page translation. Keep manual input commands independent. */
const editorClasses = [
  'monaco-editor',
  'CodeMirror',
  'cm-editor',
  'ProseMirror',
  'tiptap',
  'ql-editor',
  'ace_editor',
  'xterm',
]
const EDITOR_CLASS_SET: ReadonlySet<string> = new Set(editorClasses)
const classSeparator = /[\t\n\f\r ]/
const editorClass = new RegExp(`(?:^|[\\t\\n\\f\\r ])(?:${editorClasses.join('|')})(?=$|[\\t\\n\\f\\r ])`)
export const EDITOR_MARKERS = ['contenteditable', 'role', 'data-lexical-editor', 'data-slate-editor'] as const
export const EDITOR_SELECTORS = [
  ...editorClasses.map((name) => `.${name}`),
  '[data-lexical-editor]',
  '[data-slate-editor]',
  '[contenteditable=""]',
  '[contenteditable="true" i]',
  '[contenteditable="plaintext-only" i]',
  '[role="textbox" i]',
]
export const FORM_UI_ATTRIBUTES = ['title', 'aria-label', 'placeholder'] as const

export function isNativeField(element: Element): boolean {
  return element.localName === 'input' || element.localName === 'textarea'
}

export function isFormUiAttribute(name: string): boolean {
  return name === 'placeholder' || name === 'title' || name === 'aria-label'
}

export function isEditorMarker(name: string, value: string | null): boolean {
  if (value === null) return false
  if (name === 'class') return classSeparator.test(value) ? editorClass.test(value) : EDITOR_CLASS_SET.has(value)
  if (name === 'contenteditable') return /^(?:true|plaintext-only)?$/i.test(value)
  if (name === 'role') return value.length === 7 && /^textbox$/i.test(value)
  return name === 'data-slate-editor' || name === 'data-lexical-editor'
}

export function editorMarkerChanged(name: string, previous: string | null, current: string | null): boolean {
  return isEditorMarker(name, previous) !== isEditorMarker(name, current)
}

function hasEditorMarker(element: Element): boolean {
  if (!element.hasAttributes()) return false
  const attrs = element.attributes
  for (let i = 0; i < attrs.length; i++) {
    const attr = attrs[i]!
    if (isEditorMarker(attr.name, attr.value)) return true
  }
  return false
}

export function lightDomOwner(element: Element): Element {
  let owner = element
  while (true) {
    const host = (owner.getRootNode() as Partial<ShadowRoot>).host
    if (!host) return owner
    owner = host
  }
}

/** Memoization is valid only within one synchronous DOM read/translation batch. */
export function inEditor(element: Element, memo?: WeakMap<Element, boolean>): boolean {
  const cached = memo?.get(element)
  if (cached !== undefined) return cached
  let ancestors: Element[] | undefined
  let current: Element | null = element
  let blocked = false
  while (current !== null) {
    if (memo && current !== element) {
      const known = memo.get(current)
      if (known !== undefined) {
        blocked = known
        break
      }
      ancestors ??= []
      ancestors.push(current)
    }
    if (hasEditorMarker(current)) {
      blocked = true
      break
    }
    // Both the light ancestry and the slot's composed ancestry retain ownership.
    const slot = current.assignedSlot
    if (slot && inEditor(slot, memo)) {
      blocked = true
      break
    }
    current = current.parentElement ?? (current.getRootNode() as Partial<ShadowRoot>).host ?? null
  }
  if (memo) {
    memo.set(element, blocked)
    if (ancestors) for (const ancestor of ancestors) memo.set(ancestor, blocked)
  }
  return blocked
}

/** Releasing an owned translation must not reset a live caret to offset zero. */
export function restoreTextData(node: Text, original: string): void {
  const selection = node.ownerDocument.getSelection()
  const anchor = selection?.anchorNode
  const focus = selection?.focusNode
  if (!selection || !anchor || !focus || (anchor !== node && focus !== node)) {
    node.data = original
    return
  }
  const anchorOffset = anchor === node ? Math.min(selection.anchorOffset, original.length) : selection.anchorOffset
  const focusOffset = focus === node ? Math.min(selection.focusOffset, original.length) : selection.focusOffset
  node.data = original
  if (
    selection.anchorOffset !== anchorOffset ||
    selection.focusOffset !== focusOffset ||
    selection.anchorNode !== anchor ||
    selection.focusNode !== focus
  ) {
    selection.setBaseAndExtent(anchor, anchorOffset, focus, focusOffset)
  }
}
