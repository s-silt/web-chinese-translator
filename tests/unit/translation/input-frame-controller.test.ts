import { existsSync, readFileSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import ts from 'typescript'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import { DEFAULT_SETTINGS, settingsItem } from '../../../src/shared/settings'
import { DEFAULT_TRANSLATION_CONFIG, translationConfigItem } from '../../../src/translation/config'
import { startInputFrameTranslation } from '../../../src/translation/input-frame-controller'
import { DEFAULT_LANGUAGE_PREFERENCES, languagePreferencesItem } from '../../../src/translation/language-preferences'
import { DEFAULT_LEARNING_SETTINGS, learningSettingsItem } from '../../../src/translation/learning-settings'
import { getCapturedShadowRoot, installShadowRootCapture } from '../shared/shadow-roots'

const SINGLETON_KEY = Symbol.for('webTranslate.instance')
const ROOT = resolve(import.meta.dirname, '../../..')

vi.mock('../../../src/translation/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/translation/client')>()
  return {
    ...actual,
    sendTranslationMessage: vi.fn(),
    closePageSession: vi.fn(),
  }
})

function collectReachableRuntimeModules(entryPath: string): Set<string> {
  const visited = new Set<string>()
  function resolveLocal(fromFile: string, specifier: string): string | undefined {
    if (!specifier.startsWith('.')) return undefined
    const base = resolve(dirname(fromFile), specifier)
    for (const candidate of [base, `${base}.ts`, `${base}.tsx`, resolve(base, 'index.ts')]) {
      if (existsSync(candidate) && !candidate.endsWith('.d.ts')) return candidate
    }
    return undefined
  }
  function visit(filePath: string): void {
    const rel = relative(ROOT, filePath).replaceAll('\\', '/')
    if (visited.has(rel)) return
    visited.add(rel)
    const source = ts.createSourceFile(filePath, readFileSync(filePath, 'utf8'), ts.ScriptTarget.Latest, true)
    for (const stmt of source.statements) {
      if (
        ts.isImportDeclaration(stmt) &&
        !stmt.importClause?.isTypeOnly &&
        ts.isStringLiteralLike(stmt.moduleSpecifier)
      ) {
        const clause = stmt.importClause
        const onlyTypes =
          clause !== undefined &&
          clause.name === undefined &&
          clause.namedBindings !== undefined &&
          ts.isNamedImports(clause.namedBindings) &&
          clause.namedBindings.elements.length > 0 &&
          clause.namedBindings.elements.every((el) => el.isTypeOnly)
        if (onlyTypes) continue
        const target = resolveLocal(filePath, stmt.moduleSpecifier.text)
        if (target !== undefined) visit(target)
      } else if (
        ts.isExportDeclaration(stmt) &&
        !stmt.isTypeOnly &&
        stmt.moduleSpecifier &&
        ts.isStringLiteralLike(stmt.moduleSpecifier)
      ) {
        const target = resolveLocal(filePath, stmt.moduleSpecifier.text)
        if (target !== undefined) visit(target)
      }
    }
  }
  visit(entryPath)
  return visited
}

describe('input-frame 拆包依赖边界与功能一致性', () => {
  let restoreShadowCapture: (() => void) | undefined
  let topDescriptor: PropertyDescriptor | undefined
  const originalRuntimeId = fakeBrowser.runtime.id

  beforeEach(async () => {
    const { sendTranslationMessage } = await import('../../../src/translation/client')
    vi.mocked(sendTranslationMessage).mockReset()
    fakeBrowser.reset()
    ;(fakeBrowser.runtime as { id: string | undefined }).id = originalRuntimeId
    vi.useFakeTimers()
    document.body.innerHTML = ''
    restoreShadowCapture = installShadowRootCapture()
    await settingsItem.setValue({ ...DEFAULT_SETTINGS, uiLanguage: 'zh-CN' })
    await translationConfigItem.setValue({
      ...DEFAULT_TRANSLATION_CONFIG,
      baseUrl: 'https://api.example.com/v1',
      model: 'm',
      inputTranslationEnabled: true,
      inputTargetLanguage: 'en',
      inputAutoReplaceDelayMs: 500,
    })
    await learningSettingsItem.setValue(DEFAULT_LEARNING_SETTINGS)
    await languagePreferencesItem.setValue(DEFAULT_LANGUAGE_PREFERENCES)
    topDescriptor = Object.getOwnPropertyDescriptor(window, 'top')
    vi.stubGlobal('location', new URL('https://www.youtube.com/live_chat?v=fixture'))
    Object.defineProperty(window, 'top', {
      configurable: true,
      value: { location: { href: 'https://www.youtube.com/watch?v=fixture' } },
    })
  })

  afterEach(() => {
    const scope = globalThis as Record<symbol, { dispose(): void } | undefined>
    scope[SINGLETON_KEY]?.dispose()
    if (topDescriptor !== undefined) Object.defineProperty(window, 'top', topDescriptor)
    ;(fakeBrowser.runtime as { id: string | undefined }).id = originalRuntimeId
    restoreShadowCapture?.()
    restoreShadowCapture = undefined
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  async function settle(ms = 100): Promise<void> {
    await vi.advanceTimersByTimeAsync(ms)
    await Promise.resolve()
  }

  it('input-frame 入口彻底断开对重型整页扫描、媒体字幕、划词面板与生词库的静态依赖', () => {
    const graph = collectReachableRuntimeModules(resolve(ROOT, 'src/entrypoints/input-frame.ts'))
    expect(graph.has('src/translation/input-frame-controller.ts')).toBe(true)
    for (const forbidden of [
      'src/translation/controller.ts',
      'src/translation/dom.ts',
      'src/translation/video-playback.ts',
      'src/translation/live-captions.ts',
      'src/translation/live-hud.ts',
      'src/translation/live-pip.ts',
      'src/translation/panel.ts',
      'src/translation/floating.ts',
      'src/translation/hover-translate.ts',
      'src/translation/assistance.ts',
      'src/translation/selection.ts',
      'src/translation/learning-content.ts',
      'src/translation/learning-gloss.ts',
      'src/translation/learning-vault-highlight.ts',
      'src/translation/vocab-vault.ts',
    ]) {
      expect(graph.has(forbidden), `unexpected runtime dependency: ${forbidden}`).toBe(false)
    }
  })

  it('在同源子框架内支持站点输入语言记忆、胶囊切换、写作点拨与扩展失效自动销毁', async () => {
    const { sendTranslationMessage } = await import('../../../src/translation/client')
    const translateCalls: Array<{ texts?: string[]; inputTargetLanguage?: string }> = []
    const learningCalls: Array<{ type: string; code?: string }> = []
    vi.mocked(sendTranslationMessage).mockImplementation((async (message: {
      type: string
      texts?: string[]
      inputTargetLanguage?: string
    }) => {
      if (message.type === 'wt:page-modes') {
        return {
          ok: true,
          modes: { enabled: true, fixed: false, auto: false, selection: false, smart: false, input: true },
        }
      }
      if (message.type === 'wt:translate') {
        translateCalls.push({ texts: message.texts, inputTargetLanguage: message.inputTargetLanguage })
        const lang = message.inputTargetLanguage ?? 'en'
        return { ok: true, texts: (message.texts ?? []).map((t) => `[${lang}] ${t}`) }
      }
      return { ok: true }
    }) as never)

    vi.spyOn(fakeBrowser.runtime, 'sendMessage').mockImplementation((async (raw: unknown) => {
      const message = raw as { type?: string; code?: string }
      if (message?.type === 'wt:learn-coach') {
        learningCalls.push({ type: message.type })
        return { ok: true, tip: 'check → double-check' }
      }
      if (message?.type === 'wt:learn-lang-use') {
        learningCalls.push({ type: message.type, code: message.code })
        return {
          ok: true,
          prefs: { recent: [message.code], pinned: [], sites: {} },
        }
      }
      return undefined
    }) as never)

    await learningSettingsItem.setValue({ ...DEFAULT_LEARNING_SETTINGS, coach: true })
    await languagePreferencesItem.setValue({
      recent: ['fr'],
      pinned: ['de'],
      sites: { 'www.youtube.com': { input: 'ja', at: 1 } },
    })

    document.body.innerHTML = '<textarea id="chat"></textarea>'
    const instance = await startInputFrameTranslation()
    expect(instance?.healthy()).toBe(true)
    await settle(150)

    const chat = document.querySelector<HTMLTextAreaElement>('#chat')!
    chat.value = '请帮我核对草稿'
    chat.focus()
    vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    chat.dispatchEvent(Object.assign(new InputEvent('input', { bubbles: true }), { isTrusted: true }))
    await settle(1200)

    expect(chat.value).toBe('[ja] 请帮我核对草稿')
    expect(translateCalls[0]?.inputTargetLanguage).toBe('ja')

    const shadow = getCapturedShadowRoot(document.documentElement.querySelector('[data-wt-root]'))
    expect(shadow?.querySelector('[data-action="coach-tip"]')?.textContent).toContain('check → double-check')

    const deChip = shadow?.querySelector<HTMLButtonElement>('button.chip[data-lang="de"]')
    expect(deChip).not.toBeNull()
    deChip!.dispatchEvent(Object.assign(new MouseEvent('click', { bubbles: true }), { isTrusted: true }))
    await settle(200)

    expect(learningCalls).toContainEqual({ type: 'wt:learn-lang-use', code: 'de' })
    expect(chat.value).toBe('[de] 请帮我核对草稿')

    // runtime.id 失效后自动销毁
    ;(fakeBrowser.runtime as { id: string | undefined }).id = undefined
    await settle(3000)
    expect(instance?.healthy()).toBe(false)
    expect((globalThis as Record<symbol, unknown>)[SINGLETON_KEY]).toBeUndefined()
  })
})
