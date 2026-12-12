export const editorMarkers = [
  ['class', 'monaco-editor'],
  ['class', 'CodeMirror'],
  ['class', 'cm-editor'],
  ['class', 'ProseMirror'],
  ['class', 'tiptap'],
  ['class', 'ql-editor'],
  ['class', 'ace_editor'],
  ['class', 'xterm'],
  ['data-lexical-editor', 'true'],
  ['data-slate-editor', 'true'],
  ['contenteditable', 'TrUe'],
  ['contenteditable', ''],
  ['contenteditable', 'PlainText-Only'],
  ['role', 'textbox'],
] as const

/** happy-dom implements assignedNodes(), but does not expose the slottable Text.assignedSlot getter. */
export function exposeTextSlot(text: Text, slot: HTMLSlotElement): void {
  if (!('assignedSlot' in text))
    Object.defineProperty(text, 'assignedSlot', {
      configurable: true,
      get: () => (slot.assignedNodes().includes(text) ? slot : null),
    })
}
