import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import type { LocaleBundle } from '../../src/core/types'
import { useSettings } from '../../src/components/useSettings'
import { useCustomEntries } from '../../src/entrypoints/options/useCustomEntries'
import { useExcludedPaths } from '../../src/entrypoints/options/useExcludedPaths'
import { registerLocale, takeLocale } from '../../src/shared/locale-loader'
import { s2tw } from '../../src/shared/s2tw'
import { sentenceKey, SLOT } from '../../src/core/inline-key'
import { createInstanceMark } from '../../src/core/instance-mark'
import { createNavigationWatcher } from '../../src/core/location'
import { createMatcher } from '../../src/core/matcher'
import { CONTESTED, createRecordStore, FIGHT_LIMIT } from '../../src/core/records'
import { createRegExpLookup } from '../../src/core/regexp-index'
import {
  attributeMatches,
  compileIgnoreIndex,
  elementMatches,
  selectorKeys,
  splitSelectorList,
} from '../../src/core/selectors'
import { inputFrameUrl, readInputFrameSnapshot } from '../../src/translation/input-frame'
import { isChatPlainEditor } from '../../src/translation/chat-input-detect'
import { createTranslator } from '../../src/core/translator'
import { createInputTranslation, isHiddenOrDisabled, isSensitiveField } from '../../src/translation/input-translation'
import { isSupportedChatUrl } from '../../src/translation/chat-input'
import { createHoverTranslator } from '../../src/translation/hover-translate'
import { DEFAULT_SETTINGS, getCustomEntries, isPathExcluded, settingsItem } from '../../src/shared/settings'
import { sanitizeCustomDictionaries } from '../../src/translation/custom-dictionaries'
import { writeApiKey } from '../../src/translation/secrets'
import { requestCompletionStream } from '../../src/translation/transport'
import { withScope } from './ui/helpers'

const stops: Array<() => void> = []

function track<T>(factory: () => T): T {
  const scope = withScope(factory)
  stops.push(scope.stop)
  return scope.result
}

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('Wave 7 dual-review regressions', () => {
  beforeEach(() => {
    fakeBrowser.reset()
  })

  afterEach(() => {
    while (stops.length > 0) stops.pop()!()
    takeLocale('zh-CN')
    vi.restoreAllMocks()
  })

  it('s2tw preserves astral surrogate pairs around Simplified Chinese text', () => {
    expect(s2tw('🚀发布 𝕏软件')).toBe('🚀發布 𝕏軟體')
  })

  it('globToRegExp matches /**/ across zero intermediate segments', () => {
    expect(isPathExcluded('/foo/bar', ['/foo/**/bar'])).toBe(true)
    expect(isPathExcluded('/foo/a/b/bar', ['/foo/**/bar'])).toBe(true)
    expect(isPathExcluded('/other/bar', ['/foo/**/bar'])).toBe(false)
  })

  it('sanitizeCustomDictionaries guards against __proto__ keys without prototype pollution', () => {
    const raw = [
      {
        id: 'custom:safe-dict',
        label: 'Safe Dict',
        hosts: ['example.com'],
        entries: JSON.parse('{"__proto__":"原型","Open":"打开"}'),
        enabled: true,
      },
    ]
    const clean = sanitizeCustomDictionaries(raw)
    expect(clean).toHaveLength(1)
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
    expect(clean[0]!.entries.Open).toBe('打开')
    expect(Object.getOwnPropertyDescriptor(clean[0]!.entries, '__proto__')?.value).toBe('原型')
  })

  it('writeApiKey rejects asynchronously on invalid API key or insecure HTTP baseUrl', async () => {
    const p1 = writeApiKey('', 'https://api.example.com/v1')
    const p2 = writeApiKey('sk-valid-key', 'http://remote.example.com/v1')
    await expect(p1).rejects.toThrow()
    await expect(p2).rejects.toThrow()
  })

  it('requestCompletionStream buffers multi-line SSE data frames separated by blank lines', async () => {
    const encoder = new TextEncoder()
    const response = new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(
            encoder.encode(
              'data: {"type":"response.output_text.delta",\n' +
                'data: "delta":"你好"}\n\n' +
                'data: {"type":"response.completed"}\n\n',
            ),
          )
          controller.close()
        },
      }),
      { headers: { 'content-type': 'text/event-stream' } },
    )
    const deltas: string[] = []
    const out = await requestCompletionStream(
      {
        baseUrl: 'https://stream.example/v1',
        model: 'fixture',
        apiType: 'responses',
        temperature: null,
        requestParams: {},
      },
      'sys',
      'hello',
      '',
      (delta) => deltas.push(delta),
      undefined,
      async () => response,
    )
    expect(out).toBe('你好')
    expect(deltas).toEqual(['你好'])
  })

  it('takeLocale preserves other registered bundles while listed in preserve set', () => {
    const cnBundle: LocaleBundle = [['common', { static: { Open: '打开' } }]]
    const twBundle: LocaleBundle = [['common', { static: { Open: '開啟' } }]]
    registerLocale('zh-CN', cnBundle)
    registerLocale('zh-TW', twBundle)
    expect(takeLocale('zh-CN', new Set(['zh-TW']))).toBe(cnBundle)
    expect(takeLocale('zh-TW')).toBe(twBundle)
    expect(takeLocale('zh-TW')).toBeUndefined()
  })

  it('useSettings rolls back only failed optimistic patch when overlapping updates race', async () => {
    await settingsItem.setValue({ ...DEFAULT_SETTINGS })
    const state = track(() => useSettings())
    const origSet = fakeBrowser.storage.sync.set.bind(fakeBrowser.storage.sync)
    const d1 = deferred<void>()
    const d2 = deferred<void>()
    let call = 0
    vi.spyOn(fakeBrowser.storage.sync, 'set').mockImplementation(async (items) => {
      const idx = ++call
      if (idx === 1) await d1.promise
      else await d2.promise
      return origSet(items)
    })

    const p1 = state.update({ translateTime: false })
    const p2 = state.update({ translateTitle: false })
    expect(state.settings.value.translateTime).toBe(false)
    expect(state.settings.value.translateTitle).toBe(false)

    d1.reject(new Error('disk full'))
    d2.resolve()
    await expect(p1).resolves.toBe(false)
    await expect(p2).resolves.toBe(true)
    expect(state.settings.value.translateTime).toBe(true)
    expect(state.settings.value.translateTitle).toBe(false)
  })

  it('useExcludedPaths preserves keystrokes typed while save is in flight', async () => {
    await settingsItem.setValue({ ...DEFAULT_SETTINGS, excludedPaths: ['/init'] })
    const excluded = track(() => useExcludedPaths())
    excluded.text.value = '/foo'
    excluded.markDirty()

    const origSet = fakeBrowser.storage.sync.set.bind(fakeBrowser.storage.sync)
    const dSave = deferred<void>()
    vi.spyOn(fakeBrowser.storage.sync, 'set').mockImplementationOnce(async (items) => {
      await dSave.promise
      return origSet(items)
    })

    const pending = excluded.save()
    excluded.text.value = '/foo\n/bar'
    excluded.markDirty()
    dSave.resolve()
    await pending

    expect(excluded.text.value).toBe('/foo\n/bar')
    await excluded.save()
    const saved = await settingsItem.getValue()
    expect(saved.excludedPaths).toEqual(['/foo', '/bar'])
  })

  it('useCustomEntries serializes concurrent writes and prunes deleted rowKeys', async () => {
    const ce = track(() => useCustomEntries())
    const kOpen = ce.rowKey('Open')
    const p1 = ce.add('Open', '打开')
    const p2 = ce.add('Close', '关闭')
    await expect(Promise.all([p1, p2])).resolves.toEqual([true, true])
    expect(await getCustomEntries()).toEqual({ Open: '打开', Close: '关闭' })

    await expect(ce.remove('Open')).resolves.toBe(true)
    expect(await getCustomEntries()).toEqual({ Close: '关闭' })
    expect(ce.rowKey('Open')).not.toBe(kOpen)
  })

  it('s2tw preserves uncorrupted phrase semantics for 保存, 语言, 黑名单, 老版本, 打开', () => {
    expect(s2tw('保存')).toBe('儲存')
    expect(s2tw('语言')).toBe('語言')
    expect(s2tw('黑名单')).toBe('黑名單')
    expect(s2tw('老版本')).toBe('老版本')
    expect(s2tw('打开')).toBe('打開')
  })

  it('selectors.ts resists named form input parentElement/classList DOM clobbering without infinite loop', () => {
    document.body.innerHTML =
      '<div class="ignored-box"><form id="f"><input name="parentElement" id="clobber-p"><input name="classList"><span id="leaf">text</span></form></div>'
    const form = document.getElementById('f')!
    const clobberParent = document.getElementById('clobber-p')!
    const leaf = document.getElementById('leaf')!
    // Happy-DOM does not expose named form controls over Node.prototype.parentElement, so simulate browser clobbering explicitly
    Object.defineProperty(form, 'parentElement', { value: clobberParent, configurable: true })
    Object.defineProperty(clobberParent, 'parentElement', { value: form, configurable: true })
    expect(form.parentElement).toBeInstanceOf(HTMLInputElement)
    const index = compileIgnoreIndex(['.ignored-box #leaf', '.ignored-box span'], leaf)
    expect(attributeMatches(index, leaf, 'id', 'leaf')).toBe(true)
    expect(elementMatches(index, leaf)).toBe(true)
  })

  it('lookupInline evaluates higher-priority page rules before lower-priority page strings', () => {
    const matcher = createMatcher([
      ['common', { inline: [['Open {}', '全局打开 {}']] }],
      ['issues', { inline: [[/^Open \{\}$/, '议题开启 {}']] }],
    ])
    expect(matcher.translateInline(sentenceKey(['Open ', ''], [SLOT]), ['common', 'issues'])).toBe('议题开启 {}')
  })

  it('regexp-index falls back on out-of-range template groups', () => {
    const lookup = createRegExpLookup([[/^alpha(beta)$/, 'X$2Y']])
    expect(lookup.match('alphabeta')).toBe('X$2Y')
  })

  it('records.reconcileMutations claims latest tail transition and restoreAll survives detaching nodes', () => {
    const p = document.createElement('p')
    const n1 = document.createTextNode('Open')
    const n2 = document.createTextNode('Close')
    const victim = document.createElement('span')
    p.append(victim, n1, n2)
    document.body.append(p)

    const store = createRecordStore(
      () => 1000,
      () => true,
    )
    store.writeText(n1, 'Open', '打开')
    store.writeText(n2, 'Close', '关闭')
    store.writeAttribute(victim, 'title', 'Tip', 'Tip', '提示')

    const m0 = { type: 'characterData', target: n1, oldValue: 'Open' } as unknown as MutationRecord
    const m1 = { type: 'characterData', target: n1, oldValue: '打开' } as unknown as MutationRecord
    n1.data = '打开'
    const m2 = { type: 'characterData', target: n1, oldValue: 'Open' } as unknown as MutationRecord
    const rec = store.reconcileMutations([m0, m1, m2])
    expect(rec.own.has(m0)).toBe(true)
    expect(rec.lastOwnTextIndex.get(n1)).toBe(0)

    store.restoreAll(p)
    expect(n1.data).toBe('Open')
    expect(n2.data).toBe('Close')
    expect(victim.getAttribute('title')).toBe('Tip')
  })

  it('location watcher ignores same-URL replaceState changes and instance-mark heals across html swap', async () => {
    const nav = new EventTarget() as EventTarget & { currentEntry: { id: string; key: string } }
    nav.currentEntry = { id: 'e1', key: 'k1' }
    const onChange = vi.fn()
    const watcher = createNavigationWatcher(
      {
        document,
        location,
        MutationObserver,
        navigation: nav,
        addEventListener: window.addEventListener.bind(window),
        removeEventListener: window.removeEventListener.bind(window),
      } as never,
      onChange,
    )
    watcher.start()
    nav.currentEntry = { id: 'e2', key: 'k1' }
    nav.dispatchEvent(new Event('currententrychange'))
    expect(onChange).not.toHaveBeenCalled()
    watcher.stop()

    const doc = document.implementation.createHTMLDocument('swap')
    const mark = createInstanceMark(doc, 'test123')
    mark.setHidden(false)
    mark.update(true)
    expect(doc.documentElement.getAttribute(mark.name)).toBe('')
    const newHtml = doc.createElement('html')
    doc.removeChild(doc.documentElement)
    doc.appendChild(newHtml)
    await Promise.resolve()
    await Promise.resolve()
    expect(newHtml.getAttribute(mark.name)).toBe('')
    mark.setHidden(true)
    const parkedRoot = doc.createElement('html')
    doc.removeChild(newHtml)
    doc.appendChild(parkedRoot)
    await Promise.resolve()
    expect(parkedRoot.hasAttribute(mark.name)).toBe(false)
    mark.setHidden(false)
    expect(parkedRoot.getAttribute(mark.name)).toBe('')
    mark.disconnect()
  })

  it('readInputFrameSnapshot serializes cleanly via Function.toString without outer helper references', () => {
    const fn = new Function('return (' + readInputFrameSnapshot.toString() + ')()')
    const snap = fn() as { url: string; topUrl: string }
    expect(typeof snap).toBe('object')
    expect(snap.url).toBe(location.href)
  })

  it('hover-translate replace mode retains record after synchronous text write and restores on Alt+click', async () => {
    vi.useFakeTimers()
    document.body.innerHTML = '<p id="hp">Original paragraph for hover translation.</p>'
    const p = document.getElementById('hp')!
    const hover = createHoverTranslator({
      isEnabled: () => true,
      displayMode: () => 'replace',
      translateText: async () => '悬停翻译结果',
    })
    const move = new MouseEvent('mousemove', { bubbles: true, altKey: true })
    Object.defineProperty(move, 'isTrusted', { value: true })
    p.dispatchEvent(move)
    await vi.advanceTimersByTimeAsync(200)
    await Promise.resolve()
    await Promise.resolve()
    expect(p.textContent).toBe('悬停翻译结果')
    const click = new MouseEvent('click', { bubbles: true, cancelable: true, altKey: true })
    Object.defineProperty(click, 'isTrusted', { value: true })
    p.dispatchEvent(click)
    expect(p.textContent).toBe('Original paragraph for hover translation.')
    hover.dispose()
    vi.useRealTimers()
  })

  it('selectors handle clobbered forms, SVG raw attrs, CSS comments, non-ASCII tags, and NBSP', () => {
    document.body.innerHTML =
      '<form><input name="localName"><input name="attributes"><input name="matches"></form>' +
      '<svg><text viewBox="0 0 10 10">T</text></svg><x-étiquette class="ok">E</x-étiquette>'
    const form = document.querySelector('form')!
    const svgText = document.querySelector('svg text')!
    svgText.parentElement!.setAttribute('viewBox', '0 0 10 10')
    const customEl = document.querySelector('x-étiquette')!
    const idx = compileIgnoreIndex(['form', 'svg[viewBox]', 'svg[viewBox] > text', 'x-étiquette'], form)
    expect(elementMatches(idx, form)).toBe(true)
    expect(attributeMatches(idx, svgText.parentElement!, 'viewBox', '0 0 10 10')).toBe(true)
    expect(elementMatches(idx, svgText)).toBe(true)
    expect(elementMatches(idx, customEl)).toBe(true)
    expect(splitSelectorList('section/*,*/ > p , .keep\u00A0')).toEqual(['section/*,*/ > p', '.keep\u00A0'])
  })

  it('keeps translating distinct live status updates and restores the latest status', () => {
    const el = document.createElement('button')
    const text = el.appendChild(document.createTextNode('Status 0'))
    el.title = text.data
    let now = 0
    const store = createRecordStore(() => now)
    for (let i = 1; i <= FIGHT_LIMIT + 3; i++) {
      const current = `Status ${i - 1}`
      store.writeText(text, current, `状态 ${i - 1}`)
      store.writeAttribute(el, 'title', current, current, `状态 ${i - 1}`)
      now += 10
      const next = `Status ${i}`
      text.data = el.title = next
      expect(store.textSource(text)).toBe(next)
      expect(store.attributeSource(el, 'title', el.title)).toBe(next)
    }
    const latest = text.data
    store.writeText(text, latest, '最终状态')
    store.writeAttribute(el, 'title', el.title, latest, '最终状态')
    store.restoreAll(el)
    expect(text.data).toBe(latest)
    expect(el.title).toBe(latest)
  })

  it('records trip alternating-write fight limit and restore across clobbered getAttribute forms', () => {
    document.body.innerHTML = '<form><input name="getAttribute"><span>Open</span></form>'
    const form = document.querySelector('form')!
    const t = form.querySelector('span')!.firstChild as Text
    let now = 100
    const store = createRecordStore(
      () => now,
      () => true,
    )
    for (let i = 0; i <= FIGHT_LIMIT; i++) {
      now += 10
      const src = i % 2 === 0 ? 'Open' : 'Close'
      store.writeText(t, src, src === 'Open' ? '打开' : '关闭')
      store.writeAttribute(form, 'title', form.title, src, src === 'Open' ? '打开' : '关闭')
      t.data = src === 'Open' ? '关闭' : '打开' // alternating host overwrite to another value
      form.title = t.data
      const nextSrc = store.textSource(t)
      const nextTitle = store.attributeSource(form, 'title', form.title)
      if (i === FIGHT_LIMIT) {
        expect(nextSrc).toBe(CONTESTED)
        expect(nextTitle).toBe(CONTESTED)
      } else {
        expect(nextSrc).not.toBe(CONTESTED)
        expect(nextTitle).not.toBe(CONTESTED)
      }
    }
    t.data = form.title = 'Pending'
    expect(store.textSource(t)).toBe('Pending')
    expect(store.attributeSource(form, 'title', form.title)).toBe('Pending')
    store.writeText(t, 'Open', '打开')
    store.writeAttribute(form, 'title', 'Tip', 'Tip', '提示')
    store.restoreAll(form)
    expect(t.data).toBe('Open')
    expect(Element.prototype.getAttribute.call(form, 'title')).toBe('Tip')
  })

  it('matcher rejects inline backreference probe misses and regexp-index handles frozen RegExp and custom exec', () => {
    const bundle: LocaleBundle = [['common', { inline: [[`/^(${SLOT}) before (\\1)$/`, '$2 $1']] }]]
    const matcher = createMatcher(bundle)
    expect(matcher.translateInline(`${SLOT} before ${SLOT}`, ['common'])).toBeUndefined()
    class SubRegExp extends RegExp {}
    const frozen = Object.freeze(new SubRegExp('^hello (\\w+)$'))
    const customExec = Object.assign(/custom/, {
      exec: () => Object.assign(['custom', 'world'], { index: 0, input: 'custom' }) as RegExpExecArray,
    })
    const lookup = createRegExpLookup([
      [frozen, '你好 $1'],
      [customExec, 'ok $1'],
    ])
    expect(lookup.match('hello dev')).toBe('你好 dev')
    expect(lookup.match('custom')).toBe('ok world')
  })

  it('hover isolation, about:blank#sec inputFrameUrl, Quill placeholder, and camelCase sensitive field hold', async () => {
    vi.useFakeTimers()
    document.body.innerHTML =
      '<blockquote id="outer"><p id="inner">Inner text long enough</p>Outside text</blockquote>' +
      '<div class="ql-editor" contenteditable="true" data-placeholder="Type here"><p><br></p></div>' +
      '<input id="seed" name="walletSeedPhrase">'
    expect(inputFrameUrl('https://example.com/chat', 'about:blank#sec')).toBe('https://example.com/chat')
    const happy = (window as Window & { happyDOM?: { setURL(next: string): void } }).happyDOM
    const prevUrl = location.href
    happy?.setURL('https://chatgpt.com/c/1')
    try {
      expect(isChatPlainEditor(document.querySelector('.ql-editor')!)).toBe(true)
    } finally {
      happy?.setURL(prevUrl)
    }
    expect(isSensitiveField(document.getElementById('seed')!)).toBe(true)
    const translateText = vi.fn(async () => '内层译文')
    const hover = createHoverTranslator({ isEnabled: () => true, displayMode: () => 'replace', translateText })
    const dispatchMove = (el: Element) => {
      const ev = new MouseEvent('mousemove', { bubbles: true, altKey: true })
      Object.defineProperty(ev, 'isTrusted', { value: true })
      el.dispatchEvent(ev)
    }
    dispatchMove(document.getElementById('outer')!)
    await vi.advanceTimersByTimeAsync(200)
    expect(translateText).not.toHaveBeenCalled()
    dispatchMove(document.getElementById('inner')!)
    await vi.advanceTimersByTimeAsync(200)
    await Promise.resolve()
    await Promise.resolve()
    expect(translateText).toHaveBeenCalledWith('Inner text long enough', expect.any(AbortSignal))
    expect(document.getElementById('inner')!.textContent).toBe('内层译文')
    expect(document.getElementById('outer')!.lastChild!.textContent).toBe('Outside text')
    hover.dispose()
    vi.useRealTimers()
  })

  it('round-4: self-terminated selectors, regexp assertion guards, global custom exec, password CE, seedPhraseInput, percent-encoded chat paths', async () => {
    document.body.innerHTML =
      '<div class="foo">F</div><form><input name="contains"><input name="ownerDocument"><span>Open</span></form>' +
      '<input id="pwce" type="password" contenteditable="true" value="secret123">' +
      '<textarea id="seedin" name="seedPhraseInput"></textarea>'
    const foo = document.querySelector('.foo')!
    const idx = compileIgnoreIndex([':not(.a', 'div /*', '[title="x', '.a\\', '.foo'], foo)
    expect(idx.invalid).toEqual([':not(.a', 'div /*', '[title="x', '.a\\'])
    expect(foo.closest(idx.selector)).toBe(foo)

    const outer = /x/g
    const inner = /x/g
    outer.exec = inner.exec.bind(inner)
    const lookup = createRegExpLookup([
      [/^(?:ab(?=z)z|cd)$/, 'Hit'],
      [/^ab(?:(?=z))$/, 'Miss'],
      [outer, '译'],
    ])
    expect(lookup.match('ab')).toBeUndefined()
    expect(lookup.match('aby')).toBeUndefined()
    expect(lookup.match('abz')).toBe('Hit')
    expect(lookup.match('xx')).toBe('译译')

    const t = document.querySelector('form span')!.firstChild as Text
    const store = createRecordStore(
      () => 100,
      () => false,
    )
    store.writeText(t, 'Open', '打开')
    store.restoreAll(document.querySelector('form')!)
    expect(t.data).toBe('Open')

    expect(isSensitiveField(document.getElementById('seedin')!)).toBe(true)
    const translateSpy = vi.fn(async () => ({ ok: true as const, texts: ['x'] }))
    const watcher = createInputTranslation({ translate: translateSpy, cancel: () => {}, t: (k) => k })
    const pwce = document.getElementById('pwce') as HTMLInputElement
    pwce.focus()
    expect(await watcher.translateAndReplace()).toBe(false)
    expect(translateSpy).not.toHaveBeenCalled()
    watcher.dispose()

    expect(isSupportedChatUrl('https://chatgpt.com/%73ettings/profile')).toBe(false)
  })

  it('round-5: NBSP/forgiving selectors, frozen RegExp, notranslate removal, form= override, clobbered hidden, visibility:visible child', () => {
    document.body.innerHTML =
      '<div data-label="\u00A0draft"><span id="nb">F</span></div><div id="keep" class="keep"></div>' +
      '<main id="nt" class="notranslate">Open</main>' +
      '<form id="aux"></form>' +
      '<form id="pwform"><input type="password"><input id="ans" name="answer" form="aux"></form>' +
      '<form><input type="hidden" name="hidden"><input id="okvis" type="text"></form>' +
      '<div style="visibility:hidden"><textarea id="vvis" style="visibility:visible"></textarea></div>'

    expect(selectorKeys('[data-label=\u00A0draft]')).toEqual([
      { kind: 'attribute', condition: { name: 'data-label', operator: '=', value: '\u00A0draft' } },
    ])
    const idx = compileIgnoreIndex(
      ['[data-label="\u00A0draft"] > span', ':is(.keep, .other)', ':is([a)'],
      document.body,
    )
    expect(idx.invalid).toEqual([':is([a)'])
    expect(elementMatches(idx, document.getElementById('nb')!)).toBe(true)
    expect(elementMatches(idx, document.getElementById('keep')!)).toBe(true)

    const frozenLookup = createRegExpLookup([[Object.freeze(/^Open$/), '打开']])
    expect(frozenLookup.match('Open')).toBe('打开')

    const tr = createTranslator({
      matcher: createMatcher([['common', { static: { Open: '打开' } }]]),
    })
    tr.start()
    const main = document.getElementById('nt')!
    expect(main.textContent).toBe('Open')
    main.classList.remove('notranslate')
    tr.flush()
    expect(main.textContent).toBe('打开')
    tr.stop()

    expect(isSensitiveField(document.getElementById('ans')!)).toBe(true)
    expect(isHiddenOrDisabled(document.getElementById('okvis')!)).toBe(false)
    expect(isHiddenOrDisabled(document.getElementById('vvis')!)).toBe(false)

    document.body.insertAdjacentHTML(
      'beforeend',
      '<input id="pw1c" name="password1_confirm" type="text"><input id="wsec" type="text" style="-webkit-text-security: disc"><div id="pm-clob" class="ProseMirror" contenteditable="true"><p>Hi</p></div>',
    )
    const pmClob = document.getElementById('pm-clob')!
    Object.defineProperty(pmClob, 'shadowRoot', { value: {} })
    expect(isSensitiveField(document.getElementById('pw1c')!)).toBe(true)
    expect(isSensitiveField(document.getElementById('wsec')!)).toBe(true)
    const happy = (window as Window & { happyDOM?: { setURL(next: string): void } }).happyDOM
    const prevUrl = location.href
    happy?.setURL('https://chatgpt.com/c/1')
    try {
      expect(isChatPlainEditor(pmClob)).toBe(true)
    } finally {
      happy?.setURL(prevUrl)
    }
    const manyAlts = `:is(${Array.from({ length: 130_000 }, (_, i) => `.k${i}`).join(',')})`
    expect(selectorKeys(manyAlts)?.length).toBe(130_000)
  })
})
