import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDomEngine, type AutoBatchApply, type DomEngine } from '../../../src/translation/dom'
import { createDomScanner } from '../../../src/translation/dom-walker'
import { postUiTask, runFrameWrites, runTaskSlices } from '../../../src/translation/live-task-scheduler'

let engine: DomEngine | undefined

afterEach(() => {
  engine?.dispose()
  engine = undefined
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('cooperative DOM tasks', () => {
  it('returns UI task results and passes the priority and signal to the native scheduler', async () => {
    const postTask = vi.fn(async (fn: () => PromiseLike<string>) => await fn())
    vi.stubGlobal('scheduler', { postTask })
    const { signal } = new AbortController()
    await expect(postUiTask(() => Promise.resolve('applied'), signal)).resolves.toBe('applied')
    expect(postTask).toHaveBeenCalledWith(expect.any(Function), { priority: 'user-visible', signal })
  })

  it('yields inside the posted callback and cancels a suspended continuation', async () => {
    let start!: () => Promise<void>
    let resume!: () => void
    const postTask = vi.fn((fn: () => Promise<void>) => {
      start = fn
      return Promise.resolve()
    })
    const yieldSlice = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resume = resolve
        }),
    )
    vi.stubGlobal('scheduler', { postTask, yield: yieldSlice })
    const task = new AbortController()
    const slice = vi.fn(() => true)
    runTaskSlices('background', slice, task.signal)
    expect(slice).not.toHaveBeenCalled()
    expect(yieldSlice).not.toHaveBeenCalled()
    expect(postTask).toHaveBeenCalledWith(expect.any(Function), { priority: 'background', signal: task.signal })
    const done = start()
    expect(slice).toHaveBeenCalledTimes(1)
    expect(yieldSlice).toHaveBeenCalledTimes(1)
    task.abort()
    resume()
    await done
    expect(slice).toHaveBeenCalledTimes(1)
    expect(postTask).toHaveBeenCalledTimes(1)
  })

  it('presents at most one write slice per frame and never writes from a canceled task', () => {
    const frames = new Map<number, FrameRequestCallback>()
    const jobs: (() => void)[] = []
    let id = 0
    vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => {
      frames.set(++id, fn)
      return id
    })
    vi.stubGlobal('cancelAnimationFrame', (key: number) => frames.delete(key))
    vi.stubGlobal('scheduler', {
      postTask: (fn: () => void) => {
        jobs.push(fn)
        return Promise.resolve()
      },
    })
    const paint = () => {
      const ready = [...frames.values()]
      frames.clear()
      ready.forEach((fn) => fn(0))
    }
    const text = document.body.appendChild(document.createTextNode('source'))
    const task = new AbortController()
    runFrameWrites(() => {
      text.appendData('!')
      return true
    }, task.signal)
    paint()
    expect(text.data).toBe('source')
    jobs.shift()!()
    expect(text.data).toBe('source!')
    expect(jobs).toHaveLength(0)
    paint()
    task.abort()
    jobs.shift()!()
    expect(text.data).toBe('source!')
    const pending = new AbortController()
    runFrameWrites(() => {
      text.data = 'stale'
      return false
    }, pending.signal)
    pending.abort()
    expect(frames.size).toBe(0)
    paint()
    expect(text.data).toBe('source!')
  })

  it('posts overlays separately from ordinary roots even with only postTask available', async () => {
    vi.useFakeTimers({ toFake: ['performance'] })
    const jobs: { run: () => Promise<void>; priority: string }[] = []
    vi.stubGlobal('scheduler', {
      postTask(run: () => Promise<void>, options: { priority: string }) {
        jobs.push({ run, priority: options.priority })
        return Promise.resolve()
      },
    })
    document.body.innerHTML = '<main>ordinary</main><aside>first<b>second</b></aside>'
    const visited: string[] = []
    const scanner = createDomScanner({
      writesPerTask: 1,
      visitText(text) {
        visited.push(text.data)
        return 1
      },
    })
    scanner.queue(document.querySelector('main')!)
    scanner.expedite(document.querySelector('aside')!)
    expect(jobs.map((job) => job.priority)).toEqual(['background', 'user-visible'])
    await jobs[1]!.run()
    expect(visited).toEqual(['first'])
    expect(jobs[2]?.priority).toBe('user-visible')
    scanner.cancel()
    for (const job of jobs) await job.run()
    expect(visited).toEqual(['first'])
    expect(scanner.busy).toBe(false)
  })

  it('commits small child and characterData updates inside an open overlay before postTask runs', async () => {
    vi.spyOn(document, 'readyState', 'get').mockReturnValue('complete')
    const deferred: (() => Promise<void>)[] = []
    vi.stubGlobal('scheduler', {
      postTask(run: () => Promise<void>) {
        deferred.push(run)
        return Promise.resolve()
      },
    })
    engine = createDomEngine({
      fixedEnabled: () => true,
      autoEnabled: () => false,
      targetLanguage: () => 'zh-CN',
      translateFixed: (text) => (text === 'Cancel' ? '取消' : text === 'Close' ? '关闭' : undefined),
      onAutoBatch() {},
    })
    engine.start()
    for (const native of [true, false]) {
      const panel = document.createElement(native ? 'dialog' : 'div')
      if (native) panel.setAttribute('open', '')
      else {
        panel.setAttribute('role', 'dialog')
        panel.setAttribute('cmdk-root', '')
      }
      document.body.replaceChildren(panel)
      await Promise.resolve()
      const button = document.createElement('button')
      const label = document.createTextNode('Fixture skeleton')
      button.append(label)
      panel.append(button)
      await Promise.resolve()
      label.data = 'Close'
      await Promise.resolve()
      // Simulate requestAnimationFrame arriving before queued scheduler.postTask macrotasks execute.
      expect(label.data).toBe('关闭')
      expect(button.firstChild).toBe(label)
    }
  })

  it('counts excluded siblings against the ordinary scan budget', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('scheduler', undefined)
    document.body.innerHTML = '<code>excluded</code>'.repeat(12) + '<p>tail</p>'
    const visited: string[] = []
    const scanner = createDomScanner({
      nodesPerTask: 4,
      visitText(node) {
        visited.push(node.data)
        return 0
      },
    })
    scanner.queue(document.body)
    await vi.runOnlyPendingTimersAsync()
    expect(visited).toEqual([])
    await vi.runAllTimersAsync()
    expect(visited).toEqual(['tail'])
    expect(scanner.busy).toBe(false)
  })

  it('clears canceled fallback timers and propagates callback failures', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('scheduler', undefined)
    const task = new AbortController()
    const callback = vi.fn()
    const result = postUiTask(callback, task.signal)
    const error = new Error('canceled')
    task.abort(error)
    await expect(result).rejects.toBe(error)
    await expect(postUiTask(callback, task.signal)).rejects.toBe(error)
    expect(vi.getTimerCount()).toBe(0)
    expect(callback).not.toHaveBeenCalled()
    const failed = expect(
      postUiTask(() => {
        throw error
      }),
    ).rejects.toBe(error)
    await vi.runAllTimersAsync()
    await failed
  })
})

function page() {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'] })
  vi.stubGlobal('scheduler', undefined)
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  const box = new DOMRect(0, 0, 40, 20)
  vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([box] as unknown as DOMRectList)
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(box)
  const batches: { texts: string[]; apply: AutoBatchApply }[] = []
  engine = createDomEngine({
    fixedEnabled: () => false,
    autoEnabled: () => true,
    captionsEnabled: () => true,
    targetLanguage: () => 'zh-CN',
    autoBudget: 200,
    debounceMs: 5,
    onAutoBatch(texts, apply) {
      batches.push({ texts, apply })
    },
  })
  return { dom: engine, batches }
}

describe('document scan suspension', () => {
  it('cancels hydration idle work and ignores repeated starts while hidden', async () => {
    const { dom, batches } = page()
    vi.spyOn(document, 'readyState', 'get').mockReturnValue('complete')
    let frame!: FrameRequestCallback
    const requestFrame = vi.fn((fn: FrameRequestCallback) => {
      frame = fn
      return 1
    })
    const requestIdle = vi.fn(() => 9)
    const cancelIdle = vi.fn()
    vi.stubGlobal('requestAnimationFrame', requestFrame)
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    vi.stubGlobal('requestIdleCallback', requestIdle)
    vi.stubGlobal('cancelIdleCallback', cancelIdle)
    document.body.innerHTML = '<div id="root"><p>Server rendered text.</p></div><script type="module"></script>'
    dom.start()
    frame(0)
    frame(16)
    expect(requestIdle).toHaveBeenCalledOnce()
    dom.setDocumentHidden(true)
    expect(cancelIdle).toHaveBeenCalledWith(9)
    dom.start()
    await vi.advanceTimersByTimeAsync(1000)
    expect(requestFrame).toHaveBeenCalledTimes(2)
    expect(batches).toHaveLength(0)
  })

  it('settles an issued page batch while hidden, admits captions and rechecks ownership on return', async () => {
    const { dom, batches } = page()
    document.body.innerHTML = '<p>Original sentence.</p>'
    dom.start()
    await vi.advanceTimersByTimeAsync(50)
    const beforeHide = batches[0]!
    expect(beforeHide.texts).toEqual(['Original sentence.'])
    dom.setDocumentHidden(true)
    expect(dom.progress().spent).toBe('Original sentence.'.length)
    const settle = dom.reserveCaptionCharacters(12)!
    settle(8)
    document.querySelector('p')!.textContent = 'Changed while hidden.'
    dom.start()
    window.dispatchEvent(new Event('resize'))
    expect(beforeHide.apply(['过期译文'])).toBe('applied')
    expect(document.querySelector('p')!.textContent).toBe('Changed while hidden.')
    await vi.advanceTimersByTimeAsync(1000)
    expect(batches).toHaveLength(1)
    expect(dom.progress().spent).toBe('Original sentence.'.length + 8)
    dom.setDocumentHidden(false)
    await vi.advanceTimersByTimeAsync(50)
    expect(batches[1]?.texts).toEqual(['Changed while hidden.'])
  })

  it('resumes a paid, partially displayed batch once without resending or rebilling it', async () => {
    const { dom, batches } = page()
    const source = 'Read this paragraph.'
    document.body.innerHTML = ('<p>' + source + '</p>').repeat(25)
    dom.start()
    await vi.advanceTimersByTimeAsync(50)
    expect(batches[0]!.texts).toEqual([source])
    batches[0]!.apply(['阅读这段文字。'])
    const contents = () => Array.from(document.querySelectorAll('p'), (p) => p.textContent)
    const partial = contents()
    expect(new Set(partial)).toEqual(new Set([source, '阅读这段文字。']))
    dom.setDocumentHidden(true)
    await vi.advanceTimersByTimeAsync(100)
    expect(contents()).toEqual(partial)
    dom.setDocumentHidden(false)
    await vi.advanceTimersByTimeAsync(100)
    expect(new Set(contents())).toEqual(new Set(['阅读这段文字。']))
    expect(dom.progress().spent).toBe(source.length)
    expect(batches).toHaveLength(1)
  })

  it.each([
    'fit',
    'mixed',
    'singleton',
    'overflow',
    'author edit',
    'editor move',
    'hide',
    'invalidate',
    'no delivery',
  ] as const)('validates one paid group after native layout: %s', async (outcome) => {
    const { dom, batches } = page()
    const source = 'Read this paragraph.',
      translation = '阅读这段文字。'
    const tags: string[] =
      outcome === 'mixed' ? ['button', 'p', 'p'] : outcome === 'singleton' ? ['aside'] : Array(8).fill('p')
    document.body.innerHTML = tags.map((tag) => `<${tag} dir="rtl">${source}</${tag}>`).join('')
    dom.start()
    await vi.advanceTimersByTimeAsync(50)
    const targets = Array.from(document.querySelectorAll<HTMLElement>('body > p,body > aside,body > button'))
    const values = () => targets.map((el) => el.textContent)
    const jobs: (() => void | Promise<void>)[] = []
    const frames = new Map<number, FrameRequestCallback>()
    let id = 0,
      postWriteReads = 0,
      disconnects = 0
    let deliver!: () => void
    vi.stubGlobal('scheduler', {
      postTask: (job: () => void | Promise<void>) => {
        jobs.push(job)
        return Promise.resolve()
      },
    })
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      frames.set(++id, cb)
      return id
    })
    vi.stubGlobal('cancelAnimationFrame', (key: number) => frames.delete(key))
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: () => void) {
          deliver = cb
        }
        observe() {}
        disconnect() {
          disconnects++
        }
      },
    )
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) {
      if (this === document.documentElement && targets[0]!.textContent === translation) {
        postWriteReads++
        if (outcome === 'overflow') return 9999
      }
      return 10
    })
    const frame = async () => {
      const callbacks = Array.from(frames.values())
      frames.clear()
      for (const cb of callbacks) cb(0)
      while (jobs.length) await jobs.shift()!()
    }
    batches[0]!.apply([translation])
    await frame()
    expect(values()).toEqual(tags.map(() => translation))
    expect(dom.progress().translated).toBe(0)
    expect(postWriteReads).toBe(0)
    if (outcome === 'author edit') targets[0]!.firstChild!.nodeValue = 'Changed by the page.'
    let editor: HTMLElement | undefined
    if (outcome === 'editor move') {
      editor = document.body.appendChild(document.createElement('div'))
      editor.contentEditable = 'true'
      editor.appendChild(targets[0]!.firstChild!)
    }
    if (outcome === 'hide') dom.setDocumentHidden(true)
    if (outcome === 'invalidate') dom.invalidate()
    if (outcome === 'no delivery') {
      await frame()
      await frame()
    }
    deliver()
    expect(disconnects).toBe(1)
    if (outcome === 'fit' || outcome === 'mixed' || outcome === 'singleton') {
      expect(postWriteReads).toBe(1)
      expect(dom.progress().translated).toBe(tags.length)
    } else {
      expect(values()).toEqual([
        editor ? '' : outcome === 'author edit' ? 'Changed by the page.' : source,
        ...Array(7).fill(source),
      ])
      expect(targets.every((el) => el.dir === 'rtl')).toBe(true)
      if (editor) expect(editor.textContent).toBe(source)
      expect(dom.progress().translated).toBe(0)
    }
    if (outcome === 'hide') dom.setDocumentHidden(false)
    if (outcome === 'hide' || outcome === 'no delivery' || outcome === 'overflow') {
      for (let i = 0; i < 4; i++) await frame()
      expect(values()).toEqual([outcome === 'overflow' ? source : translation, ...Array(7).fill(translation)])
    }
    expect(batches).toHaveLength(1)
    expect(dom.progress().spent).toBe(source.length)
    if (outcome === 'author edit' || outcome === 'editor move') {
      for (let i = 0; i < 5; i++) {
        await frame()
        await vi.advanceTimersByTimeAsync(30)
      }
      expect(batches.slice(1).map((batch) => batch.texts)).toEqual(editor ? [] : [['Changed by the page.']])
    }
  })

  it('keeps a stopped or capture-only page dormant across visibility changes', async () => {
    const { dom, batches } = page()
    document.body.innerHTML = '<p>Untranslated sentence.</p>'
    dom.setDocumentHidden(true)
    const settle = dom.reserveCaptionCharacters(10)!
    settle(6)
    dom.start()
    dom.stop()
    dom.setDocumentHidden(false)
    await vi.advanceTimersByTimeAsync(100)
    expect(batches).toHaveLength(0)
    expect(dom.progress().spent).toBe(6)
  })
})
