import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDocumentInputTranslation } from '../../../src/translation/document-input'
import type { DocumentEditorRequest, DocumentEditorResult } from '../../../src/translation/document-editor'
import type { TranslationReply } from '../../../src/translation/messages'
import type { SourceLanguage, TargetLanguage } from '../../../src/translation/target-language'
import type { SurfacePreferences } from '../../../src/translation/ui-surface'
import { getCapturedShadowRoot, installShadowRootCapture } from '../shared/shadow-roots'

let restoreShadowCapture: (() => void) | undefined

function trustedClick(target: Element): void {
  const event = new MouseEvent('click', { bubbles: true, composed: true })
  Object.defineProperty(event, 'isTrusted', { value: true, configurable: true })
  target.dispatchEvent(event)
}

function trustedInput(target: Element): void {
  const event = new InputEvent('input', { bubbles: true, composed: true })
  Object.defineProperty(event, 'isTrusted', { value: true, configurable: true })
  target.dispatchEvent(event)
}

function trustedKeydown(target: EventTarget, init: KeyboardEventInit = {}, composing = false): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { bubbles: true, composed: true, cancelable: true, ...init })
  Object.defineProperty(event, 'isTrusted', { value: true, configurable: true })
  if (composing) Object.defineProperty(event, 'isComposing', { value: true, configurable: true })
  target.dispatchEvent(event)
  return event
}

function trustedEvent(target: EventTarget, type: string): void {
  const event = new Event(type, { bubbles: true, composed: true, cancelable: true })
  Object.defineProperty(event, 'isTrusted', { value: true, configurable: true })
  target.dispatchEvent(event)
}

function trustedFocusIn(target: Element): void {
  const event = new FocusEvent('focusin', { bubbles: true, composed: true })
  Object.defineProperty(event, 'isTrusted', { value: true, configurable: true })
  target.dispatchEvent(event)
}

function setDocumentHidden(hidden: boolean): void {
  Object.defineProperty(document, 'hidden', { value: hidden, configurable: true })
}

function deferred<T>(): { promise: Promise<T>; resolve(value: T): void } {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

function popoverShadow(): ShadowRoot | undefined {
  return getCapturedShadowRoot(document.querySelector('[data-wt-root]'))
}

function isPopoverOpen(): boolean {
  const host = document.querySelector<HTMLElement>('[data-wt-root]')
  return host !== null && host.style.display !== 'none'
}

function requireButton(action: string): HTMLButtonElement {
  const button = popoverShadow()?.querySelector<HTMLButtonElement>(`button[data-action="${action}"]`)
  if (button === null || button === undefined) throw new Error(`missing ${action}`)
  return button
}

function statusText(): string {
  return popoverShadow()?.querySelector('[role="status"]')?.textContent ?? ''
}

interface Harness {
  watcher: ReturnType<typeof createDocumentInputTranslation>
  editorCalls: DocumentEditorRequest[]
  translateCalls: string[][]
  manualRequests: (boolean | undefined)[]
  cancelCalls: string[]
  setRead: (result: DocumentEditorResult | (() => DocumentEditorResult | Promise<DocumentEditorResult>)) => void
  setReplace: (result: DocumentEditorResult | (() => DocumentEditorResult | Promise<DocumentEditorResult>)) => void
  setTranslate: (reply: TranslationReply<'wt:translate'> | (() => TranslationReply<'wt:translate'>)) => void
}

function setup(
  options: {
    enabled?: boolean
    root?: HTMLElement
    appearance?: () => SurfacePreferences
    iconUrl?: string
    sourceLanguage?: () => SourceLanguage
    targetLanguage?: () => TargetLanguage
    triggerMode?: () => 'manual' | 'auto'
    triggerHotkey?: () => string
  } = {},
): Harness {
  const editorCalls: DocumentEditorRequest[] = []
  const translateCalls: string[][] = []
  const manualRequests: (boolean | undefined)[] = []
  const cancelCalls: string[] = []
  let readResult: DocumentEditorResult | (() => DocumentEditorResult | Promise<DocumentEditorResult>) = {
    status: 'ok',
    text: '源文本',
    canReplace: true,
  }
  let replaceResult: DocumentEditorResult | (() => DocumentEditorResult | Promise<DocumentEditorResult>) = {
    status: 'ok',
    text: '译文',
    canReplace: true,
  }
  let translateReply: TranslationReply<'wt:translate'> | (() => TranslationReply<'wt:translate'>) = {
    ok: true,
    texts: ['译文'],
  }
  const watcher = createDocumentInputTranslation({
    enabled: () => options.enabled !== false,
    translate: async (texts, _request, manual) => {
      translateCalls.push([...texts])
      manualRequests.push(manual)
      return typeof translateReply === 'function' ? translateReply() : translateReply
    },
    cancel: (id) => {
      cancelCalls.push(id)
    },
    editor: async (request) => {
      editorCalls.push(request)
      if (request.action !== 'read') return typeof replaceResult === 'function' ? replaceResult() : replaceResult
      return typeof readResult === 'function' ? readResult() : readResult
    },
    t: (key) => key,
    ...(options.appearance !== undefined ? { appearance: options.appearance } : {}),
    ...(options.iconUrl !== undefined ? { iconUrl: options.iconUrl } : {}),
    ...(options.sourceLanguage !== undefined ? { sourceLanguage: options.sourceLanguage } : {}),
    ...(options.targetLanguage !== undefined ? { targetLanguage: options.targetLanguage } : {}),
    triggerMode: options.triggerMode,
    triggerHotkey: options.triggerHotkey,
  })
  activeWatchers.push(watcher)
  return {
    watcher,
    editorCalls,
    translateCalls,
    manualRequests,
    cancelCalls,
    setRead: (result) => {
      readResult = result
    },
    setReplace: (result) => {
      replaceResult = result
    },
    setTranslate: (reply) => {
      translateReply = reply
    },
  }
}

function makeEditorRoot(): { root: HTMLElement; editable: HTMLElement } {
  const root = document.createElement('div')
  root.className = 'cm-editor'
  const editable = document.createElement('div')
  editable.className = 'cm-content'
  editable.contentEditable = 'true'
  editable.tabIndex = 0
  root.append(editable)
  document.body.append(root)
  editable.focus()
  return { root, editable }
}

const activeWatchers: Array<{ dispose(): void }> = []

beforeEach(() => {
  document.body.innerHTML = ''
  document.documentElement.querySelectorAll('[data-wt-root]').forEach((node) => node.remove())
  restoreShadowCapture = installShadowRootCapture()
})

afterEach(() => {
  while (activeWatchers.length > 0) activeWatchers.pop()?.dispose()
  restoreShadowCapture?.()
  restoreShadowCapture = undefined
  vi.restoreAllMocks()
})

describe('createDocumentInputTranslation', () => {
  it('手动模式仅匹配可信热键：停输与合成不发请求、在途按键不重复、Alt+Z 仅还原本编辑器', async () => {
    vi.useFakeTimers()
    try {
      const { editable } = makeEditorRoot()
      const f = setup({ triggerMode: () => 'manual', triggerHotkey: () => 'Ctrl+Enter' })
      const trigger = { key: 'Enter', ctrlKey: true }
      const restore = { key: 'z', altKey: true }
      trustedInput(editable)
      trustedKeydown(editable, { key: 'a' })
      await vi.advanceTimersByTimeAsync(1200)
      editable.dispatchEvent(new KeyboardEvent('keydown', { ...trigger, bubbles: true }))
      expect(trustedKeydown(editable, { key: 'Enter', altKey: true }).defaultPrevented).toBe(false)
      expect(trustedKeydown(editable, restore).defaultPrevented).toBe(false)
      trustedEvent(editable, 'compositionstart')
      editable.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
      expect(trustedKeydown(editable, trigger).defaultPrevented).toBe(false)
      trustedEvent(editable, 'compositionend')
      expect(trustedKeydown(editable, trigger, true).defaultPrevented).toBe(false)
      await vi.advanceTimersByTimeAsync(1200)
      expect(f.editorCalls).toHaveLength(0)
      expect(f.translateCalls).toHaveLength(0)

      const read = deferred<DocumentEditorResult>()
      f.setRead(() => read.promise)
      expect(trustedKeydown(editable, trigger).defaultPrevented).toBe(true)
      trustedKeydown(editable, { ...trigger, repeat: true })
      trustedKeydown(editable, trigger)
      expect(f.editorCalls.map((call) => call.action)).toEqual(['read'])
      read.resolve({ status: 'ok', text: '手动草稿', canReplace: true })
      await vi.advanceTimersByTimeAsync(0)
      expect(f.translateCalls).toEqual([['手动草稿']])
      expect(f.manualRequests).toEqual([true])
      expect(f.editorCalls.at(-1)).toMatchObject({ action: 'replace', expectedText: '手动草稿', text: '译文' })
      expect(trustedKeydown(document.body, restore).defaultPrevented).toBe(false)
      expect(trustedKeydown(editable, restore).defaultPrevented).toBe(true)
      await vi.advanceTimersByTimeAsync(0)
      expect(f.editorCalls.at(-1)).toMatchObject({ action: 'replace', expectedText: '译文', text: '手动草稿' })
      expect(trustedKeydown(editable, restore).defaultPrevented).toBe(false)
      expect(f.translateCalls).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('手动读取尚未完成时失去焦点，不发送草稿或写入文档', async () => {
    const { editable } = makeEditorRoot()
    const f = setup({ triggerMode: () => 'manual' })
    const read = deferred<DocumentEditorResult>()
    f.setRead(() => read.promise)
    trustedKeydown(editable, { key: 'Enter', altKey: true })
    const outside = document.createElement('button')
    document.body.append(outside)
    outside.focus()
    read.resolve({ status: 'ok', text: '旧的草稿', canReplace: true })
    await vi.waitFor(() => expect(isPopoverOpen()).toBe(false))
    expect(f.editorCalls.map((call) => call.action)).toEqual(['read'])
    expect(f.translateCalls).toHaveLength(0)
  })

  it('译文换行归一化后写回，还原仍匹配实际写入内容', async () => {
    makeEditorRoot()
    const { watcher, editorCalls, setTranslate, setReplace } = setup()
    setTranslate({ ok: true, texts: ['First\r\nSecond\rThird'] })
    setReplace({ status: 'ok', text: 'First\nSecond\nThird', canReplace: true })
    await watcher.translate()
    await vi.waitFor(() => expect(requireButton('restore').style.display).toBe(''))
    expect(editorCalls.filter((call) => call.action === 'replace')[0]).toMatchObject({
      expectedText: '源文本',
      text: 'First\nSecond\nThird',
    })
    setReplace({ status: 'ok', text: '源文本', canReplace: true })
    trustedClick(requireButton('restore'))
    await vi.waitFor(() => expect(isPopoverOpen()).toBe(false))
    expect(editorCalls.filter((call) => call.action === 'replace')[1]).toMatchObject({
      expectedText: 'First\nSecond\nThird',
      text: '源文本',
    })
  })

  it('没有候选编辑器或桥接不支持时返回 false', async () => {
    const plain = document.createElement('div')
    document.body.append(plain)
    plain.focus()
    const { watcher } = setup()
    await expect(watcher.translate()).resolves.toBe(false)
    watcher.dispose()

    const { editable } = makeEditorRoot()
    const unsupported = setup()
    unsupported.setRead({ status: 'unsupported' })
    await expect(unsupported.watcher.translate()).resolves.toBe(false)
    expect(isPopoverOpen()).toBe(false)
    unsupported.watcher.dispose()
    void editable
  })

  it('enabled 为 false 时不响应', async () => {
    makeEditorRoot()
    const { watcher, editorCalls } = setup({ enabled: false })
    await expect(watcher.translate()).resolves.toBe(false)
    expect(editorCalls).toHaveLength(0)
    watcher.dispose()
  })

  it('读模型→翻译→直接写回；可还原原文并释放令牌', async () => {
    const { root } = makeEditorRoot()
    const { watcher, editorCalls, translateCalls, setReplace } = setup()
    await expect(watcher.translate()).resolves.toBe(true)
    expect(translateCalls).toEqual([['源文本']])
    expect(statusText()).toBe('wtInputRestoreHint')
    const readCall = editorCalls.find((call) => call.action === 'read')
    expect(readCall?.elementId).toMatch(/^[a-f0-9-]{36}$/)
    expect(document.querySelector(`[data-wt-document-input="${readCall?.elementId}"]`)).not.toBeNull()
    const panel = popoverShadow()?.querySelector('.popover')
    expect(panel?.getAttribute('role')).toBe('dialog')
    expect(panel?.getAttribute('aria-modal')).toBe('false')
    expect(panel?.getAttribute('aria-labelledby')).toBe('wt-document-input-title')
    expect(popoverShadow()?.getElementById('wt-document-input-title')?.textContent).toBe(
      'wtInputTranslation · wtSourceAuto → English',
    )
    expect(requireButton('replace').style.display).toBe('none')
    expect(requireButton('restore').style.display).toBe('')
    expect(isPopoverOpen()).toBe(true)
    expect(root.getAttribute('data-wt-document-input')).not.toBeNull()
    const writes = editorCalls.filter((call) => call.action === 'replace')
    expect(writes).toHaveLength(1)
    expect(writes[0]?.expectedText).toBe('源文本')
    expect(writes[0]?.text).toBe('译文')

    setReplace({ status: 'ok', text: '源文本', canReplace: true })
    trustedClick(requireButton('restore'))
    await vi.waitFor(() => expect(isPopoverOpen()).toBe(false))
    const afterRestore = editorCalls.filter((call) => call.action === 'replace')
    expect(afterRestore).toHaveLength(2)
    expect(afterRestore[1]?.expectedText).toBe('译文')
    expect(afterRestore[1]?.text).toBe('源文本')
    expect(translateCalls).toEqual([['源文本']])
    expect(root.getAttribute('data-wt-document-input')).toBeNull()
    watcher.dispose()
  })

  it('还原使用桥接返回的实际写入文本作为 expectedText', async () => {
    makeEditorRoot()
    const { watcher, editorCalls, setReplace } = setup()
    setReplace({ status: 'ok', text: 'normalized', canReplace: true })
    await watcher.translate()
    await vi.waitFor(() => expect(requireButton('restore').style.display).toBe(''))
    setReplace({ status: 'ok', text: '源文本', canReplace: true })
    trustedClick(requireButton('restore'))
    await vi.waitFor(() => expect(isPopoverOpen()).toBe(false))
    const writes = editorCalls.filter((call) => call.action === 'replace')
    expect(writes).toHaveLength(2)
    expect(writes[1]?.expectedText).toBe('normalized')
    expect(writes[1]?.text).toBe('源文本')
    watcher.dispose()
  })

  it('还原成功后在淡出开始时清除译文与操作入口，旧还原不再写入', async () => {
    const { root, editable } = makeEditorRoot()
    const { watcher, editorCalls, translateCalls, setReplace } = setup()
    await watcher.translate()
    await vi.waitFor(() => expect(requireButton('restore').style.display).toBe(''))
    const popover = popoverShadow()!.querySelector<HTMLElement>('.popover')!
    const animation = deferred<void>()
    Object.defineProperty(popover, 'getAnimations', {
      value: () => [{ animationName: 'wt-surface-exit', finished: animation.promise }],
    })
    const staleRestore = requireButton('restore')
    setReplace({ status: 'ok', text: '源文本', canReplace: true })
    trustedClick(staleRestore)
    await Promise.resolve()
    expect(popover.hasAttribute('data-wt-closing')).toBe(true)
    expect(statusText()).toBe('')
    for (const action of ['replace', 'restore', 'copy', 'copy-original']) {
      expect(requireButton(action).style.display).toBe('none')
    }
    expect(document.activeElement).toBe(editable)
    expect(root.hasAttribute('data-wt-document-input')).toBe(false)
    trustedClick(staleRestore)
    expect(editorCalls.filter((call) => call.action === 'replace')).toHaveLength(2)
    animation.resolve()
    await vi.waitFor(() => expect(isPopoverOpen()).toBe(false))
    expect(translateCalls).toHaveLength(1)
    setReplace({ status: 'ok', text: '译文', canReplace: true })
    await watcher.translate()
    expect(translateCalls).toHaveLength(2)
    expect(statusText()).toBe('wtInputRestoreHint')
    watcher.dispose()
  })

  it('替换成功后可信输入关闭会话；旧还原按钮不再触发桥接调用', async () => {
    const { editable } = makeEditorRoot()
    const { watcher, editorCalls } = setup()
    await watcher.translate()
    await vi.waitFor(() => expect(requireButton('restore').style.display).toBe(''))
    const writesBefore = editorCalls.filter((call) => call.action === 'replace').length
    trustedInput(editable)
    expect(isPopoverOpen()).toBe(false)
    const staleRestore = requireButton('restore')
    trustedClick(staleRestore)
    await Promise.resolve()
    await Promise.resolve()
    expect(editorCalls.filter((call) => call.action === 'replace')).toHaveLength(writesBefore)
    watcher.dispose()
  })

  it('还原挂起期间可信输入到达，迟到的 ok/failed 都被忽略', async () => {
    for (const late of [
      { status: 'ok', text: '译文', canReplace: true },
      { status: 'failed' },
    ] as DocumentEditorResult[]) {
      const { editable } = makeEditorRoot()
      let resolveWrite: ((value: DocumentEditorResult) => void) | undefined
      let writeCount = 0
      const watcher = createDocumentInputTranslation({
        enabled: () => true,
        translate: async () => ({ ok: true, texts: ['译文'] }),
        cancel: () => undefined,
        editor: (request) => {
          if (request.action === 'read') {
            return Promise.resolve({ status: 'ok', text: '源文本', canReplace: true })
          }
          writeCount += 1
          if (writeCount === 1) return Promise.resolve({ status: 'ok', text: '译文', canReplace: true })
          return new Promise<DocumentEditorResult>((resolve) => {
            resolveWrite = resolve
          })
        },
        t: (key) => key,
      })
      activeWatchers.push(watcher)
      await watcher.translate()
      await vi.waitFor(() => expect(requireButton('restore').style.display).toBe(''))
      trustedClick(requireButton('restore'))
      await vi.waitFor(() => expect(writeCount).toBe(2))
      trustedInput(editable)
      expect(isPopoverOpen()).toBe(false)
      resolveWrite?.(late)
      await Promise.resolve()
      await Promise.resolve()
      expect(isPopoverOpen()).toBe(false)
      watcher.dispose()
    }
  })

  it('还原时桥接报 changed：解除写入控件、保留复制原文且不误关', async () => {
    makeEditorRoot()
    const { watcher, setReplace } = setup()
    await watcher.translate()
    await vi.waitFor(() => expect(requireButton('restore').style.display).toBe(''))
    setReplace({ status: 'changed' })
    trustedClick(requireButton('restore'))
    await vi.waitFor(() => expect(statusText()).toBe('wtInputTextChanged'))
    expect(requireButton('replace').style.display).toBe('none')
    expect(requireButton('restore').style.display).toBe('none')
    expect(requireButton('copy-original').style.display).toBe('')
    expect(isPopoverOpen()).toBe(true)
    watcher.dispose()
  })

  it('还原前 enabled 变为 false 直接关闭会话不写入', async () => {
    makeEditorRoot()
    let enabled = true
    const replaceCalls: DocumentEditorRequest[] = []
    const watcher = createDocumentInputTranslation({
      enabled: () => enabled,
      translate: async () => ({ ok: true, texts: ['译文'] }),
      cancel: () => undefined,
      editor: async (request) => {
        if (request.action === 'replace') replaceCalls.push(request)
        return request.action === 'read'
          ? { status: 'ok', text: '源文本', canReplace: true }
          : { status: 'ok', text: '译文', canReplace: true }
      },
      t: (key) => key,
    })
    activeWatchers.push(watcher)
    await watcher.translate()
    await vi.waitFor(() => expect(requireButton('restore').style.display).toBe(''))
    enabled = false
    trustedClick(requireButton('restore'))
    await vi.waitFor(() => expect(isPopoverOpen()).toBe(false))
    expect(replaceCalls).toHaveLength(1)
    watcher.dispose()
  })

  it('还原时编辑器根节点已断开：不写入并提示内容变化', async () => {
    const { root } = makeEditorRoot()
    const { watcher, editorCalls } = setup()
    await watcher.translate()
    await vi.waitFor(() => expect(requireButton('restore').style.display).toBe(''))
    root.remove()
    const writesBefore = editorCalls.filter((call) => call.action === 'replace').length
    trustedClick(requireButton('restore'))
    await vi.waitFor(() => expect(statusText()).toBe('wtInputTextChanged'))
    expect(editorCalls.filter((call) => call.action === 'replace')).toHaveLength(writesBefore)
    watcher.dispose()
  })

  it('canReplace=false 时不显示 Replace 并给出提示', async () => {
    makeEditorRoot()
    const { watcher, setRead } = setup()
    setRead({ status: 'ok', text: '源文本', canReplace: false })
    await watcher.translate()
    expect(requireButton('replace').style.display).toBe('none')
    expect(popoverShadow()?.textContent).toContain('wtInputEditorUnsupported')
    watcher.dispose()
  })

  it('翻译失败显示错误且仍接管会话', async () => {
    makeEditorRoot()
    const { watcher, setTranslate } = setup()
    setTranslate({ ok: false, error: '模型不可用' })
    await expect(watcher.translate()).resolves.toBe(true)
    expect(statusText()).toBe('模型不可用')
    watcher.dispose()
  })

  it('替换返回 changed/failed 时显示对应错误且保留原文', async () => {
    makeEditorRoot()
    const { watcher, setReplace } = setup()
    setReplace({ status: 'changed' })
    await watcher.translate()
    await vi.waitFor(() => expect(statusText()).toBe('wtInputTextChanged'))
    setReplace({ status: 'failed' })
    await watcher.translate()
    await vi.waitFor(() => expect(statusText()).toBe('wtInputReplacePartial'))
    watcher.dispose()
  })

  it('替换后的可信输入使还原会话失效并关闭浮层', async () => {
    const { editable } = makeEditorRoot()
    const { watcher, cancelCalls } = setup()
    await watcher.translate()
    expect(isPopoverOpen()).toBe(true)
    trustedInput(editable)
    expect(isPopoverOpen()).toBe(false)
    // 翻译已完成，无在途请求可取消；再次触发输入不应残留会话
    expect(cancelCalls).toEqual([])
    watcher.dispose()
  })

  it('dispose 清理宿主与令牌', async () => {
    const { root } = makeEditorRoot()
    const { watcher, editorCalls } = setup()
    await watcher.translate()
    const token = editorCalls[0]?.elementId
    watcher.dispose()
    expect(document.querySelector('[data-wt-root]')).toBeNull()
    expect(root.getAttribute('data-wt-document-input')).toBeNull()
    void token
  })

  it('翻译请求 reject 时显示可读错误且返回 true', async () => {
    makeEditorRoot()
    const watcher = createDocumentInputTranslation({
      enabled: () => true,
      translate: async () => {
        throw new Error('channel closed')
      },
      cancel: () => undefined,
      editor: async (request) =>
        request.action === 'read'
          ? { status: 'ok', text: '源文本', canReplace: true }
          : { status: 'ok', text: '', canReplace: true },
      t: (key) => key,
    })
    activeWatchers.push(watcher)
    await expect(watcher.translate()).resolves.toBe(true)
    expect(statusText()).toBe('wtInputReplaceFailed')
    watcher.dispose()
  })

  it('读完成后 enabled 变为 false 不发起模型调用', async () => {
    makeEditorRoot()
    let enabled = true
    let resolveRead: (value: DocumentEditorResult) => void = () => undefined
    const translateCalls: string[][] = []
    const watcher = createDocumentInputTranslation({
      enabled: () => enabled,
      translate: async (texts) => {
        translateCalls.push([...texts])
        return { ok: true, texts: ['译文'] }
      },
      cancel: () => undefined,
      editor: (request) =>
        request.action === 'read'
          ? new Promise<DocumentEditorResult>((resolve) => {
              resolveRead = resolve
            })
          : Promise.resolve({ status: 'ok', text: '', canReplace: true }),
      t: (key) => key,
    })
    activeWatchers.push(watcher)
    const pending = watcher.translate()
    await Promise.resolve()
    enabled = false
    resolveRead({ status: 'ok', text: '源文本', canReplace: true })
    await expect(pending).resolves.toBe(true)
    expect(translateCalls).toEqual([])
    expect(isPopoverOpen()).toBe(false)
    watcher.dispose()
  })

  it('翻译返回后 enabled 变为 false 不展示结果', async () => {
    makeEditorRoot()
    let enabled = true
    let resolveTranslate: (value: TranslationReply<'wt:translate'>) => void = () => undefined
    const watcher = createDocumentInputTranslation({
      enabled: () => enabled,
      translate: () =>
        new Promise<TranslationReply<'wt:translate'>>((resolve) => {
          resolveTranslate = resolve
        }),
      cancel: () => undefined,
      editor: async (request) =>
        request.action === 'read'
          ? { status: 'ok', text: '源文本', canReplace: true }
          : { status: 'ok', text: '', canReplace: true },
      t: (key) => key,
    })
    activeWatchers.push(watcher)
    const pending = watcher.translate()
    await vi.waitFor(() => expect(statusText()).toBe('wtPanelLoading'))
    enabled = false
    resolveTranslate({ ok: true, texts: ['译文'] })
    await expect(pending).resolves.toBe(true)
    expect(isPopoverOpen()).toBe(false)
    watcher.dispose()
  })

  it('替换挂起期间可信输入到达，迟到的 ok/failed 都被忽略', async () => {
    const { editable } = makeEditorRoot()
    let resolveReplace: (value: DocumentEditorResult) => void = () => undefined
    const watcher = createDocumentInputTranslation({
      enabled: () => true,
      translate: async () => ({ ok: true, texts: ['译文'] }),
      cancel: () => undefined,
      editor: (request) => {
        if (request.action === 'read') {
          return Promise.resolve({ status: 'ok', text: '源文本', canReplace: true })
        }
        return new Promise<DocumentEditorResult>((resolve) => {
          resolveReplace = resolve
        })
      },
      t: (key) => key,
    })
    activeWatchers.push(watcher)
    const pending = watcher.translate()
    await vi.waitFor(() => expect(popoverShadow()?.querySelector('.popover')?.getAttribute('aria-busy')).toBe('true'))
    trustedInput(editable)
    expect(isPopoverOpen()).toBe(false)
    resolveReplace({ status: 'ok', text: '译文', canReplace: true })
    await pending
    expect(isPopoverOpen()).toBe(false)
    watcher.dispose()
  })

  it('请求中 enabled 变为 false 后迟到回复不发起写入', async () => {
    makeEditorRoot()
    let enabled = true
    const replaceCalls: DocumentEditorRequest[] = []
    let resolveTranslate: (value: TranslationReply<'wt:translate'>) => void = () => undefined
    const watcher = createDocumentInputTranslation({
      enabled: () => enabled,
      translate: () =>
        new Promise<TranslationReply<'wt:translate'>>((resolve) => {
          resolveTranslate = resolve
        }),
      cancel: () => undefined,
      editor: async (request) => {
        if (request.action === 'replace') replaceCalls.push(request)
        return request.action === 'read'
          ? { status: 'ok', text: '源文本', canReplace: true }
          : { status: 'ok', text: '译文', canReplace: true }
      },
      t: (key) => key,
    })
    activeWatchers.push(watcher)
    const pending = watcher.translate()
    await vi.waitFor(() => expect(statusText()).toBe('wtPanelLoading'))
    enabled = false
    resolveTranslate({ ok: true, texts: ['译文'] })
    await pending
    expect(replaceCalls).toHaveLength(0)
    expect(isPopoverOpen()).toBe(false)
    watcher.dispose()
  })

  it('Escape 在面板内关闭会话并把焦点还给编辑器', async () => {
    const { root, editable } = makeEditorRoot()
    const { watcher, editorCalls } = setup()
    await watcher.translate()
    const closeButton = popoverShadow()?.querySelector<HTMLButtonElement>('button[data-action="close"]')
    expect(closeButton).toBeDefined()
    closeButton!.focus()
    trustedKeydown(closeButton!, { key: 'Escape' })
    await vi.waitFor(() => expect(isPopoverOpen()).toBe(false))
    expect(document.activeElement).toBe(editable)
    expect(root.getAttribute('data-wt-document-input')).toBeNull()
    void editorCalls
    watcher.dispose()
  })

  it('可信关闭按钮点击同样还原焦点到编辑器', async () => {
    const { editable } = makeEditorRoot()
    const { watcher } = setup()
    await watcher.translate()
    const closeButton = popoverShadow()?.querySelector<HTMLButtonElement>('button[data-action="close"]')
    expect(closeButton).toBeDefined()
    closeButton!.focus()
    trustedClick(closeButton!)
    await vi.waitFor(() => expect(isPopoverOpen()).toBe(false))
    expect(document.activeElement).toBe(editable)
    watcher.dispose()
  })

  it('焦点移出面板或窗口失焦使会话失效时不重夺焦点', async () => {
    const { editable } = makeEditorRoot()
    const outside = document.createElement('button')
    document.body.append(outside)
    const { watcher } = setup()
    await watcher.translate()
    expect(isPopoverOpen()).toBe(true)

    outside.focus()
    trustedFocusIn(outside)
    await vi.waitFor(() => expect(isPopoverOpen()).toBe(false))
    expect(document.activeElement).toBe(outside)

    editable.focus()
    await watcher.translate()
    expect(isPopoverOpen()).toBe(true)
    outside.focus()
    window.dispatchEvent(new Event('blur'))
    await vi.waitFor(() => expect(isPopoverOpen()).toBe(false))
    expect(document.activeElement).toBe(outside)
    watcher.dispose()
  })

  it('Escape 忽略未信任事件、输入法合成与修饰键', async () => {
    makeEditorRoot()
    const { watcher } = setup()
    await watcher.translate()
    expect(isPopoverOpen()).toBe(true)

    const untrusted = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true })
    document.dispatchEvent(untrusted)
    expect(isPopoverOpen()).toBe(true)

    trustedKeydown(document, { key: 'Escape' }, true)
    expect(isPopoverOpen()).toBe(true)

    trustedKeydown(document, { key: 'Escape', ctrlKey: true })
    expect(isPopoverOpen()).toBe(true)

    trustedKeydown(document, { key: 'Escape' })
    await vi.waitFor(() => expect(isPopoverOpen()).toBe(false))
    watcher.dispose()
  })

  it('页面隐藏取消在途读取并关闭会话，迟到结果不再出现', async () => {
    const { root } = makeEditorRoot()
    let resolveRead: ((value: DocumentEditorResult) => void) | undefined
    const cancelCalls: string[] = []
    const watcher = createDocumentInputTranslation({
      enabled: () => true,
      translate: async () => ({ ok: true, texts: ['译文'] }),
      cancel: (id) => {
        cancelCalls.push(id)
      },
      editor: (request) =>
        request.action === 'read'
          ? new Promise<DocumentEditorResult>((resolve) => {
              resolveRead = resolve
            })
          : Promise.resolve({ status: 'ok', text: '', canReplace: true }),
      t: (key) => key,
    })
    activeWatchers.push(watcher)
    try {
      const pending = watcher.translate()
      await Promise.resolve()
      setDocumentHidden(true)
      document.dispatchEvent(new Event('visibilitychange'))
      expect(cancelCalls).toHaveLength(1)
      expect(isPopoverOpen()).toBe(false)
      expect(root.getAttribute('data-wt-document-input')).toBeNull()
      resolveRead?.({ status: 'ok', text: '源文本', canReplace: true })
      await expect(pending).resolves.toBe(true)
      expect(isPopoverOpen()).toBe(false)
    } finally {
      setDocumentHidden(false)
      watcher.dispose()
    }
  })

  it('页面隐藏取消在途翻译请求，迟到回复不再展示', async () => {
    makeEditorRoot()
    let resolveTranslate: ((value: TranslationReply<'wt:translate'>) => void) | undefined
    let translateStarted = false
    const cancelCalls: string[] = []
    const watcher = createDocumentInputTranslation({
      enabled: () => true,
      translate: () => {
        translateStarted = true
        return new Promise<TranslationReply<'wt:translate'>>((resolve) => {
          resolveTranslate = resolve
        })
      },
      cancel: (id) => {
        cancelCalls.push(id)
      },
      editor: async (request) =>
        request.action === 'read'
          ? { status: 'ok', text: '源文本', canReplace: true }
          : { status: 'ok', text: '', canReplace: true },
      t: (key) => key,
    })
    activeWatchers.push(watcher)
    try {
      const pending = watcher.translate()
      await vi.waitFor(() => expect(translateStarted).toBe(true))
      setDocumentHidden(true)
      document.dispatchEvent(new Event('visibilitychange'))
      expect(cancelCalls).toHaveLength(1)
      expect(isPopoverOpen()).toBe(false)
      resolveTranslate?.({ ok: true, texts: ['译文'] })
      await expect(pending).resolves.toBe(true)
      expect(isPopoverOpen()).toBe(false)
    } finally {
      setDocumentHidden(false)
      watcher.dispose()
    }
  })

  it('复制在途时会话关闭，迟到的剪贴板结果不再反馈', async () => {
    const { editable } = makeEditorRoot()
    const { watcher, setRead } = setup()
    setRead({ status: 'ok', text: '源文本', canReplace: false })
    await watcher.translate()
    const copyButton = requireButton('copy')
    expect(copyButton.textContent).toBe('wtToolbarCopy')

    const pending = deferred<boolean>()
    const writeText = vi.fn(() => pending.promise)
    const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    try {
      trustedClick(copyButton)
      await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith('译文'))
      trustedInput(editable)
      expect(isPopoverOpen()).toBe(false)
      pending.resolve(true)
      await Promise.resolve()
      await Promise.resolve()
      expect(copyButton.textContent).toBe('wtToolbarCopy')
    } finally {
      if (originalClipboard === undefined) {
        delete (navigator as unknown as { clipboard?: unknown }).clipboard
      } else {
        Object.defineProperty(navigator, 'clipboard', originalClipboard)
      }
      watcher.dispose()
    }
  })

  it('加载期间窗口失焦会话完全失效并释放令牌', async () => {
    const { root } = makeEditorRoot()
    let resolveRead: (value: DocumentEditorResult) => void = () => undefined
    const watcher = createDocumentInputTranslation({
      enabled: () => true,
      translate: async () => ({ ok: true, texts: ['译文'] }),
      cancel: () => undefined,
      editor: (request) =>
        request.action === 'read'
          ? new Promise<DocumentEditorResult>((resolve) => {
              resolveRead = resolve
            })
          : Promise.resolve({ status: 'ok', text: '', canReplace: true }),
      t: (key) => key,
    })
    activeWatchers.push(watcher)
    const pending = watcher.translate()
    await Promise.resolve()
    window.dispatchEvent(new Event('blur'))
    resolveRead({ status: 'ok', text: '源文本', canReplace: true })
    await expect(pending).resolves.toBe(true)
    expect(isPopoverOpen()).toBe(false)
    expect(root.getAttribute('data-wt-document-input')).toBeNull()
    watcher.dispose()
  })

  it('应用外观偏好、图标、对话框语义与源→目标标题', async () => {
    makeEditorRoot()
    const { watcher } = setup({
      appearance: () => ({ uiStyle: 'glass', theme: 'dark', language: 'zh-TW' }),
      iconUrl: 'chrome-extension://test/icon.png',
      sourceLanguage: () => 'ja',
      targetLanguage: () => 'ko',
    })
    await watcher.translate()
    const host = document.querySelector<HTMLElement>('[data-wt-root]')!
    expect(host.dataset.style).toBe('glass')
    expect(host.dataset.theme).toBe('dark')
    expect(host.lang).toBe('zh-TW')
    expect(host.style.getPropertyValue('color-scheme')).toBe('dark')
    expect(host.style.getPropertyPriority('color-scheme')).toBe('important')

    const shadow = popoverShadow()!
    const panel = shadow.querySelector('.popover')!
    expect(panel.getAttribute('role')).toBe('dialog')
    expect(panel.getAttribute('aria-modal')).toBe('false')
    expect(panel.getAttribute('aria-labelledby')).toBe('wt-document-input-title')

    const logo = shadow.querySelector<HTMLImageElement>('.input-logo')!
    expect(logo).not.toBeNull()
    expect(logo.getAttribute('src')).toBe('chrome-extension://test/icon.png')
    expect(logo.getAttribute('alt')).toBe('')

    expect(shadow.getElementById('wt-document-input-title')?.textContent).toBe('wtInputTranslation · 日本語 → 한국어')
    watcher.dispose()
  })

  it('提示区分预览、已替换还原与不可替换', async () => {
    makeEditorRoot()
    const hint = (): string => popoverShadow()?.querySelector('.auto-hint')?.textContent ?? ''
    const { watcher } = setup()
    await watcher.translate()
    expect(statusText()).toBe('wtInputRestoreHint')
    expect(hint()).toBe('')
    watcher.dispose()

    makeEditorRoot()
    const unsupported = setup()
    unsupported.setRead({ status: 'ok', text: '源文本', canReplace: false })
    await unsupported.watcher.translate()
    expect(hint()).toBe('wtInputEditorUnsupported')
    unsupported.watcher.dispose()
  })

  it('旧预览的延迟复制完成不会在新预览显示已复制', async () => {
    const { editable } = makeEditorRoot()
    const { watcher, setRead } = setup()
    setRead({ status: 'ok', text: '源文本', canReplace: false })
    await watcher.translate()
    const copyButton = requireButton('copy')
    expect(copyButton.textContent).toBe('wtToolbarCopy')

    const pending = deferred<boolean>()
    const writeText = vi.fn(() => pending.promise)
    const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    try {
      trustedClick(copyButton)
      await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith('译文'))
      trustedInput(editable)
      expect(isPopoverOpen()).toBe(false)
      await watcher.translate()
      expect(isPopoverOpen()).toBe(true)
      expect(copyButton.textContent).toBe('wtToolbarCopy')
      pending.resolve(true)
      await Promise.resolve()
      await Promise.resolve()
      expect(copyButton.textContent).toBe('wtToolbarCopy')
    } finally {
      if (originalClipboard === undefined) {
        delete (navigator as unknown as { clipboard?: unknown }).clipboard
      } else {
        Object.defineProperty(navigator, 'clipboard', originalClipboard)
      }
      watcher.dispose()
    }
  })

  it('编辑器内的按键未派发 input 时复读内容：已变化则会话失效，旧替换不再可用', async () => {
    const { editable } = makeEditorRoot()
    const { watcher, editorCalls, setRead } = setup()
    await watcher.translate()
    expect(requireButton('restore').style.display).toBe('')
    setRead({ status: 'ok', text: '源文', canReplace: true })
    trustedKeydown(editable, { key: 'Backspace' })
    await vi.waitFor(() => expect(isPopoverOpen()).toBe(false))
    expect(editorCalls.filter((call) => call.action === 'read')).toHaveLength(2)
    expect(editorCalls.filter((call) => call.action === 'replace')).toHaveLength(1)
    watcher.dispose()
  })

  it('按键后内容未变则保留预览；修饰键、纯导航键与编辑器外的按键不触发复读', async () => {
    const { editable } = makeEditorRoot()
    const { watcher, editorCalls, setRead } = setup()
    const reads = (): number => editorCalls.filter((call) => call.action === 'read').length
    await watcher.translate()
    setRead({ status: 'ok', text: '译文', canReplace: true })
    trustedKeydown(editable, { key: 'a' })
    await vi.waitFor(() => expect(reads()).toBe(2))
    expect(isPopoverOpen()).toBe(true)
    expect(requireButton('restore').style.display).toBe('')
    for (const key of ['Shift', 'Control', 'Alt', 'Meta', 'F8']) trustedKeydown(editable, { key })
    for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown']) {
      trustedKeydown(editable, { key })
      trustedKeydown(editable, { key, shiftKey: true })
      trustedKeydown(editable, { key, altKey: true })
      trustedKeydown(editable, { key, ctrlKey: true })
    }
    trustedKeydown(document.body, { key: 'Backspace' })
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(reads()).toBe(2)
    expect(isPopoverOpen()).toBe(true)
    trustedKeydown(editable, { key: 'Delete' })
    await vi.waitFor(() => expect(reads()).toBe(3))
    trustedKeydown(editable, { key: 'Enter' })
    await vi.waitFor(() => expect(reads()).toBe(4))
    watcher.dispose()
  })

  it.each(['paste', 'cut', 'drop'])('替换后的 %s 经复读发现内容变化，旧的还原记录失效且不写回', async (type) => {
    const { editable } = makeEditorRoot()
    const { watcher, editorCalls, setRead } = setup()
    const reads = (): number => editorCalls.filter((call) => call.action === 'read').length
    await watcher.translate()
    await vi.waitFor(() => expect(requireButton('restore').style.display).toBe(''))
    setRead({ status: 'ok', text: '译文', canReplace: true })
    trustedEvent(editable, type)
    await vi.waitFor(() => expect(reads()).toBe(2))
    expect(requireButton('restore').style.display).toBe('')
    setRead({ status: 'ok', text: '译文已改', canReplace: true })
    trustedEvent(editable, type)
    await vi.waitFor(() => expect(isPopoverOpen()).toBe(false))
    expect(editorCalls.filter((call) => call.action === 'replace')).toHaveLength(1)
    watcher.dispose()
  })

  it('复读失败：焦点已离开编辑器时不下结论，焦点仍在编辑器时会话失效', async () => {
    const { editable } = makeEditorRoot()
    const { watcher, editorCalls, setRead } = setup()
    const reads = (): number => editorCalls.filter((call) => call.action === 'read').length
    await watcher.translate()
    setRead({ status: 'unsupported' })
    trustedKeydown(editable, { key: 'Backspace' })
    editable.blur()
    await vi.waitFor(() => expect(reads()).toBe(2))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(isPopoverOpen()).toBe(true)
    editable.focus()
    trustedKeydown(editable, { key: 'Backspace' })
    await vi.waitFor(() => expect(isPopoverOpen()).toBe(false))
    expect(reads()).toBe(3)
    watcher.dispose()
  })

  it('复读在途时发生了写入：过期的复读结果被丢弃，不误伤刚建立的还原记录', async () => {
    const { editable } = makeEditorRoot()
    const { watcher, editorCalls, setRead, setReplace } = setup()
    const reads = (): number => editorCalls.filter((call) => call.action === 'read').length
    await watcher.translate()
    const pending = deferred<DocumentEditorResult>()
    setRead(() => pending.promise)
    trustedKeydown(editable, { key: 'a' })
    await vi.waitFor(() => expect(reads()).toBe(2))
    const pendingWrite = deferred<DocumentEditorResult>()
    setReplace(() => pendingWrite.promise)
    trustedClick(requireButton('restore'))
    pending.resolve({ status: 'ok', text: '旧的读结果', canReplace: true })
    await new Promise((resolve) => setTimeout(resolve, 20))
    pendingWrite.resolve({ status: 'ok', text: '源文本', canReplace: true })
    await vi.waitFor(() => expect(isPopoverOpen()).toBe(false))
    expect(editorCalls.filter((call) => call.action === 'replace')).toHaveLength(2)
    watcher.dispose()
  })

  it('取得原文快照之前的按键在快照返回后补一次复读', async () => {
    const { editable } = makeEditorRoot()
    const { watcher, editorCalls, setRead } = setup()
    const first = deferred<DocumentEditorResult>()
    let calls = 0
    setRead(() => {
      calls += 1
      return calls === 1 ? first.promise : { status: 'ok', text: '源文本后来改了', canReplace: true }
    })
    const started = watcher.translate()
    await vi.waitFor(() => expect(editorCalls).toHaveLength(1))
    trustedKeydown(editable, { key: 'Backspace' })
    first.resolve({ status: 'ok', text: '源文本', canReplace: true })
    await started
    await vi.waitFor(() => expect(isPopoverOpen()).toBe(false))
    expect(calls).toBe(2)
    watcher.dispose()
  })

  it('译文就绪后再次触发：不重新翻译，焦点保持不变', async () => {
    const { editable } = makeEditorRoot()
    const { watcher, editorCalls, translateCalls } = setup()
    await watcher.translate()
    const keyHint = popoverShadow()?.querySelector<HTMLElement>('[data-action="key-hint"]')
    expect(keyHint?.textContent).toBe('')
    expect(popoverShadow()?.querySelector('.popover')?.getAttribute('aria-describedby')).toBe(keyHint?.id)
    await expect(watcher.translate()).resolves.toBe(true)
    expect(document.activeElement).toBe(editable)
    await expect(watcher.translate()).resolves.toBe(true)
    expect(isPopoverOpen()).toBe(true)
    expect(translateCalls).toHaveLength(1)
    expect(editorCalls).toHaveLength(2)
    expect(requireButton('restore').style.display).toBe('')
    watcher.dispose()
  })

  it('仅预览时再次触发不重复请求；出错状态下再次触发照常重新翻译', async () => {
    makeEditorRoot()
    const preview = setup()
    preview.setRead({ status: 'ok', text: '源文本', canReplace: false })
    await preview.watcher.translate()
    expect(popoverShadow()?.querySelector<HTMLElement>('[data-action="key-hint"]')?.textContent).toBe(
      'wtInputPanelKeyHint',
    )
    await expect(preview.watcher.translate()).resolves.toBe(true)
    expect(preview.translateCalls).toHaveLength(1)
    preview.watcher.dispose()

    document.body.innerHTML = ''
    const { editable } = makeEditorRoot()
    const failing = setup()
    failing.setReplace({ status: 'changed' })
    await failing.watcher.translate()
    await vi.waitFor(() => expect(statusText()).toBe('wtInputTextChanged'))
    expect(popoverShadow()?.querySelector<HTMLElement>('[data-action="key-hint"]')?.style.display).toBe('none')
    editable.focus()
    failing.setReplace({ status: 'ok', text: '译文', canReplace: true })
    await expect(failing.watcher.translate()).resolves.toBe(true)
    expect(failing.translateCalls).toHaveLength(2)
    failing.watcher.dispose()
  })

  it('替换返回 unsupported（未写入）时退回仅预览：保留译文与复制，不提示内容可能已改变', async () => {
    makeEditorRoot()
    const { watcher, setReplace } = setup()
    setReplace({ status: 'unsupported' })
    await watcher.translate()
    await vi.waitFor(() => expect(requireButton('replace').style.display).toBe('none'))
    const status = popoverShadow()?.querySelector('[role="status"]')
    expect(status?.textContent).toBe('译文')
    expect(status?.className).toBe('status')
    expect(requireButton('restore').style.display).toBe('none')
    expect(requireButton('copy').style.display).toBe('')
    expect(requireButton('copy-original').style.display).toBe('')
    expect(popoverShadow()?.querySelector('[data-action="hint"]')?.textContent).toBe('wtInputEditorUnsupported')
    watcher.dispose()
  })

  it('还原返回 unsupported 时仍给出可恢复原文的说明', async () => {
    makeEditorRoot()
    const { watcher, setReplace } = setup()
    await watcher.translate()
    await vi.waitFor(() => expect(requireButton('restore').style.display).toBe(''))
    setReplace({ status: 'unsupported' })
    trustedClick(requireButton('restore'))
    await vi.waitFor(() => expect(statusText()).toBe('wtInputReplacePartial'))
    expect(requireButton('copy-original').style.display).toBe('')
    watcher.dispose()
  })

  it('替换失败并显示恢复说明后，编辑器内的按键不再复读，也不会关掉带复制原文的面板', async () => {
    const { editable } = makeEditorRoot()
    const { watcher, editorCalls, setRead, setReplace } = setup()
    const reads = (): number => editorCalls.filter((call) => call.action === 'read').length
    setReplace({ status: 'failed' })
    await watcher.translate()
    await vi.waitFor(() => expect(statusText()).toBe('wtInputReplacePartial'))
    setRead({ status: 'ok', text: '部分写入的内容', canReplace: true })
    trustedKeydown(editable, { key: 'c', ctrlKey: true })
    trustedEvent(editable, 'paste')
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(reads()).toBe(1)
    expect(isPopoverOpen()).toBe(true)
    expect(statusText()).toBe('wtInputReplacePartial')
    expect(requireButton('copy-original').style.display).toBe('')
    watcher.dispose()
  })

  it('替换成功但不可还原时，复读按实际写入的文本比对', async () => {
    const { editable } = makeEditorRoot()
    const { watcher, editorCalls, setRead, setReplace } = setup()
    const reads = (): number => editorCalls.filter((call) => call.action === 'read').length
    setReplace({ status: 'ok', text: '实际写入', canReplace: false })
    await watcher.translate()
    await vi.waitFor(() => expect(requireButton('replace').style.display).toBe('none'))
    expect(requireButton('restore').style.display).toBe('none')
    setRead({ status: 'ok', text: '实际写入', canReplace: false })
    trustedKeydown(editable, { key: 'a' })
    await vi.waitFor(() => expect(reads()).toBe(2))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(isPopoverOpen()).toBe(true)
    setRead({ status: 'ok', text: '实际写入后又改了', canReplace: false })
    trustedKeydown(editable, { key: 'Backspace' })
    await vi.waitFor(() => expect(isPopoverOpen()).toBe(false))
    watcher.dispose()
  })

  it('旧会话仍在途的复读不阻塞新会话的复读，迟到后也不影响新会话', async () => {
    const { editable } = makeEditorRoot()
    const { watcher, editorCalls, setRead } = setup()
    const reads = (): number => editorCalls.filter((call) => call.action === 'read').length
    await watcher.translate()
    const stale = deferred<DocumentEditorResult>()
    setRead(() => stale.promise)
    trustedKeydown(editable, { key: 'a' })
    await vi.waitFor(() => expect(reads()).toBe(2))
    trustedInput(editable)
    expect(isPopoverOpen()).toBe(false)
    setRead({ status: 'ok', text: '源文本', canReplace: true })
    await watcher.translate()
    expect(isPopoverOpen()).toBe(true)
    setRead({ status: 'ok', text: '译文', canReplace: true })
    trustedKeydown(editable, { key: 'a' })
    await vi.waitFor(() => expect(reads()).toBe(4))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(isPopoverOpen()).toBe(true)
    stale.resolve({ status: 'ok', text: '旧会话读到的别的内容', canReplace: true })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(isPopoverOpen()).toBe(true)
    setRead({ status: 'ok', text: '源文本被改了', canReplace: true })
    trustedKeydown(editable, { key: 'Backspace' })
    await vi.waitFor(() => expect(isPopoverOpen()).toBe(false))
    watcher.dispose()
  })

  it('可信编辑停顿到期后自动读取并直接替换，不抢焦点；本地还原不发模型请求且清空关闭面板', async () => {
    vi.useFakeTimers()
    try {
      const { editable } = makeEditorRoot()
      vi.spyOn(document, 'hasFocus').mockReturnValue(true)
      const { watcher, editorCalls, translateCalls, setRead, setReplace } = setup()

      setRead({ status: 'ok', text: 'Pure English text', canReplace: true })
      trustedInput(editable)
      await vi.advanceTimersByTimeAsync(1000)
      await Promise.resolve()
      expect(translateCalls).toHaveLength(0)

      await expect(watcher.translate()).resolves.toBe(true)
      expect(translateCalls).toEqual([['Pure English text']])

      translateCalls.length = 0
      editorCalls.length = 0
      setRead({ status: 'ok', text: '需要自动替换的文档草稿', canReplace: true })
      setReplace({ status: 'ok', text: 'Auto replaced document draft', canReplace: true })

      trustedEvent(editable, 'compositionstart')
      trustedInput(editable)
      await vi.advanceTimersByTimeAsync(1000)
      expect(editorCalls).toHaveLength(0)

      trustedEvent(editable, 'compositionend')
      await vi.advanceTimersByTimeAsync(999)
      expect(editorCalls).toHaveLength(0)
      await vi.advanceTimersByTimeAsync(1)
      await Promise.resolve()
      await Promise.resolve()

      expect(translateCalls).toEqual([['需要自动替换的文档草稿']])
      expect(editorCalls.filter((call) => call.action === 'replace')).toEqual([
        expect.objectContaining({
          expectedText: '需要自动替换的文档草稿',
          text: '译文',
        }),
      ])
      expect(document.activeElement).toBe(editable)
      expect(requireButton('replace').style.display).toBe('none')
      expect(requireButton('restore').style.display).toBe('')
      expect(statusText()).toBe('wtInputRestoreHint')

      setReplace({ status: 'ok', text: '需要自动替换的文档草稿', canReplace: true })
      trustedClick(requireButton('restore'))
      await Promise.resolve()
      await Promise.resolve()
      expect(translateCalls).toHaveLength(1)
      expect(editorCalls.filter((call) => call.action === 'replace')).toHaveLength(2)
      expect(editorCalls.filter((call) => call.action === 'replace')[1]).toMatchObject({
        expectedText: 'Auto replaced document draft',
        text: '需要自动替换的文档草稿',
      })
      expect(isPopoverOpen()).toBe(false)
      expect(statusText()).toBe('')

      const undoEvent = new InputEvent('input', {
        bubbles: true,
        composed: true,
        inputType: 'historyUndo',
      })
      Object.defineProperty(undoEvent, 'isTrusted', { value: true, configurable: true })
      editable.dispatchEvent(undoEvent)
      await vi.advanceTimersByTimeAsync(1500)
      expect(translateCalls).toHaveLength(1)

      watcher.dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  it('自动替换倒计时期间继续编辑、切换目标、窗口失焦或主动关闭均取消替换；无快捷键触发', async () => {
    vi.useFakeTimers()
    try {
      const { editable } = makeEditorRoot()
      const outside = document.createElement('button')
      document.body.append(outside)
      vi.spyOn(document, 'hasFocus').mockReturnValue(true)
      const { watcher, editorCalls, translateCalls } = setup()

      trustedKeydown(editable, { key: 'Tab' })
      trustedKeydown(editable, { key: 'Enter', ctrlKey: true })
      expect(editorCalls).toHaveLength(0)

      trustedInput(editable)
      await vi.advanceTimersByTimeAsync(600)
      trustedInput(editable)
      await vi.advanceTimersByTimeAsync(600)
      expect(translateCalls).toHaveLength(0)
      await vi.advanceTimersByTimeAsync(400)
      await Promise.resolve()
      await Promise.resolve()
      expect(translateCalls).toHaveLength(1)
      expect(isPopoverOpen()).toBe(true)

      trustedClick(popoverShadow()!.querySelector<HTMLButtonElement>('button[data-action="close"]')!)
      expect(isPopoverOpen()).toBe(false)

      translateCalls.length = 0
      trustedInput(editable)
      await vi.advanceTimersByTimeAsync(500)
      outside.focus()
      trustedFocusIn(outside)
      await vi.advanceTimersByTimeAsync(600)
      expect(translateCalls).toHaveLength(0)

      editable.focus()
      trustedInput(editable)
      await vi.advanceTimersByTimeAsync(500)
      window.dispatchEvent(new Event('blur'))
      await vi.advanceTimersByTimeAsync(600)
      expect(translateCalls).toHaveLength(0)

      watcher.dispose()
    } finally {
      vi.useRealTimers()
    }
  })
})
