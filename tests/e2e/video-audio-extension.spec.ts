import { createServer } from 'node:http'
import { execFileSync } from 'node:child_process'
import { cp, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { chromium, expect, test, type BrowserContext, type CDPSession, type Page } from '@playwright/test'
import {
  acceptOwnedPermission,
  inspectClosedShadowPage,
  sendOwnedBrowserAltShortcut,
  NATIVE_ACCESSIBILITY_ARGS,
} from './fixtures'
import { startMock } from './mock-server'
import { closePersistentContext } from './persistent-context'

type ExtensionApi = typeof import('wxt/browser').browser
const transcript = 'This is the captured audio.'
const translated = '音频字幕已译出。'
const site = 'https://reader.fixture.test/watch'
const action = '[data-test="wt-video-audio-action"]'

// Chromium labels toolbar popups as "other". Send trusted mouse input to the popup target
// itself; opening popup.html in a tab changes Chrome's activeTab capability.
async function popupRemote(session: CDPSession, targetId: string) {
  const { sessionId } = await session.send('Target.attachToTarget', { targetId, flatten: false })
  let seq = 0
  function send<R>(method: string, params: object): Promise<R> {
    const id = ++seq
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        cleanup()
        reject(Error('Popup CDP timed out: ' + method))
      }, 5000)
      function cleanup() {
        clearTimeout(timer)
        session.off('Target.receivedMessageFromTarget', onMessage)
      }
      function onMessage(event: { sessionId: string; message: string }) {
        if (event.sessionId !== sessionId) return
        const msg = JSON.parse(event.message)
        if (msg.id !== id) return
        cleanup()
        if (msg.error) reject(Error(msg.error.message))
        else resolve(msg.result as R)
      }
      session.on('Target.receivedMessageFromTarget', onMessage)
      void session
        .send('Target.sendMessageToTarget', { sessionId, message: JSON.stringify({ id, method, params }) })
        .catch((error) => {
          cleanup()
          reject(error)
        })
    })
  }
  async function evaluate<R>(expression: string): Promise<R> {
    const result = await send<{ result: { value: R }; exceptionDetails?: object }>('Runtime.evaluate', {
      expression,
      returnByValue: true,
    })
    if (result.exceptionDetails) throw Error(JSON.stringify(result.exceptionDetails))
    return result.result.value
  }
  async function clickAudio() {
    let position: { x: number; y: number } | undefined
    await expect
      .poll(async () => {
        const hit = await evaluate<{ x: number; y: number } | null>(`(() => {
        const el = document.querySelector('${action}:enabled'); if (!el) return null;
        el.scrollIntoView({block:'center',behavior:'instant'});
        const rect=el.getBoundingClientRect(), x=rect.x+rect.width/2, y=rect.y+rect.height/2;
        return el.contains(document.elementFromPoint(x,y)) ? {x,y} : null;
      })()`)
        if (hit) position = hit
        return hit !== null
      })
      .toBe(true)
    for (const type of ['mousePressed', 'mouseReleased'])
      await send('Input.dispatchMouseEvent', { type, ...position, button: 'left', clickCount: 1 })
  }
  return { evaluate, clickAudio }
}

async function ownPopup(page: Page, session: CDPSession, url: string) {
  const target = async () => (await session.send('Target.getTargets')).targetInfos.find((info) => info.url === url)
  let popup = await target()
  if (!popup) {
    if (process.platform === 'linux') {
      try {
        execFileSync('xdotool', ['--version'], { stdio: 'ignore' })
      } catch {
        test.skip(true, 'Requires xdotool on Linux to trigger native browser action shortcut')
      }
      await page.bringToFront()
      const { processInfo } = await session.send('SystemInfo.getProcessInfo')
      const pid = processInfo.find((p) => p.type === 'browser')?.id
      if (!pid) throw Error('Missing owned Chromium process')
      const id = execFileSync(
        'xdotool',
        ['search', '--onlyvisible', '--all', '--pid', String(pid), '--name', await page.title()],
        { encoding: 'utf8' },
      )
        .trim()
        .split(/\s+/)[0]
      if (!id || !/^\d+$/.test(id)) throw Error('Missing owned Chromium window')
      execFileSync('xdotool', ['windowactivate', '--sync', id, 'key', '--clearmodifiers', 'alt+y'], { timeout: 7000 })
      await expect.poll(async () => Boolean(await target())).toBe(true)
    } else {
      const pressed = await sendOwnedBrowserAltShortcut(page, 'Y', async () => Boolean(await target()))
      test.skip(
        !pressed.sent && pressed.reason?.includes('FOREGROUND_MISMATCH') === true && !(await target()),
        'Windows 前台不属于测试窗口，未发送原生 Alt+Y',
      )
      expect(pressed.sent, pressed.reason).toBe(true)
    }
    popup = await target()
  }
  if (!popup) throw Error('Toolbar popup closed')
  const remote = await popupRemote(session, popup.targetId)
  try {
    await expect.poll(() => remote.evaluate<boolean>(`!!document.querySelector('${action}:enabled')`)).toBe(true)
  } catch (cause) {
    const ui = await remote.evaluate<string>(
      'document.querySelector(".video-controls")?.innerText ?? document.body.innerText',
    )
    throw Error('Toolbar control is unavailable: ' + ui, { cause })
  }
  return remote
}

test('complete extension starts and stops real tab audio subtitles from its toolbar popup with page auto-translation off', async () => {
  test.skip(!['linux', 'win32'].includes(process.platform), 'Requires a native toolbar shortcut')
  test.setTimeout(120_000)
  const folder = await mkdtemp(join(tmpdir(), 'wct-audio-extension-'))
  const model = await startMock()
  model.setTextTranslator(() => translated)
  const clips: Array<{ bytes: number; rate: number; channels: number; energy: number }> = []
  const recognition = createServer(async (req, res) => {
    if (
      req.method !== 'POST' ||
      req.url !== '/v1/audio/transcriptions' ||
      req.headers.authorization !== 'Bearer fake-recognition-key'
    ) {
      res.writeHead(403).end()
      return
    }
    try {
      const chunks: Buffer[] = []
      for await (const chunk of req) chunks.push(Buffer.from(chunk))
      const form = await new Response(Uint8Array.from(Buffer.concat(chunks)), {
        headers: { 'content-type': req.headers['content-type'] ?? '' },
      }).formData()
      const file = form.get('file')
      if (!(file instanceof Blob) || form.get('model') !== 'whisper-1') throw Error('Invalid clip')
      const pcm = Buffer.from(await file.arrayBuffer())
      let energy = 0
      for (let off = 44; off < pcm.length; off += 2) energy += (pcm.readInt16LE(off) / 32768) ** 2
      clips.push({ bytes: pcm.length, rate: pcm.readUInt32LE(24), channels: pcm.readUInt16LE(22), energy })
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ text: transcript }))
    } catch {
      res.writeHead(400).end()
    }
  })
  let context: BrowserContext | undefined
  try {
    await new Promise<void>((r) => recognition.listen(0, '127.0.0.1', r))
    const port = recognition.address()
    if (!port || typeof port === 'string') throw Error('Missing recognition fixture')
    const asrBaseUrl = 'http://127.0.0.1:' + port.port + '/v1'
    const extension = join(folder, 'extension')
    await cp(resolve('.output/chrome-mv3'), extension, { recursive: true })
    const manifestPath = join(extension, 'manifest.json')
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
    expect(manifest.action.default_popup).toBe('popup.html')
    expect(manifest.background.service_worker).toBe('background.js')
    manifest.commands._execute_action = { suggested_key: { default: 'Alt+Y' } }
    await writeFile(manifestPath, JSON.stringify(manifest))
    context = await chromium.launchPersistentContext(join(folder, 'profile'), {
      channel: 'chromium',
      headless: false,
      args: [
        ...NATIVE_ACCESSIBILITY_ARGS,
        `--disable-extensions-except=${extension}`,
        `--load-extension=${extension}`,
        '--lang=en-US',
        '--no-sandbox',
      ],
    })
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
    const options = await context.newPage()
    await options.goto(new URL('/options.html', worker.url()).href)
    await options.evaluate(() => {
      const { chrome } = globalThis as unknown as { chrome: ExtensionApi }
      // Configure the two loopback endpoints; the genuine popup must request the tab and capture permissions.
      document.body.addEventListener(
        'click',
        () => {
          void chrome.permissions.request({ origins: ['http://127.0.0.1/*'] })
        },
        { once: true, capture: true },
      )
    })
    await options.mouse.click(2, 2)
    await acceptOwnedPermission(options, ['http://127.0.0.1/*'])
    const saved = await options.evaluate(
      async ({ baseUrl, asrBaseUrl }) => {
        const { chrome } = globalThis as unknown as { chrome: ExtensionApi }
        const reply = await chrome.runtime.sendMessage({
          type: 'wt:save-config',
          patch: {
            baseUrl,
            model: 'fixture',
            asrBaseUrl,
            asrModel: 'whisper-1',
            videoSubtitleEnabled: true,
            displayMode: 'bilingual',
          },
          apiKey: 'fake-translation-key',
          asrApiKey: 'fake-recognition-key',
        })
        return { ok: reply?.ok, error: reply?.error, auto: reply?.config?.autoOrigins }
      },
      { baseUrl: model.url, asrBaseUrl },
    )
    expect(saved).toEqual({ ok: true, error: undefined, auto: [] })
    let page = await context.newPage()
    await context.route(site, (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: `<title>Owned audio subtitle fixture</title>
      <h1>Untouched page heading</h1><button onclick="const a=new AudioContext();window.fixtureAudio=a;
      const s=a.createOscillator();s.frequency.value=440;s.connect(a.destination);s.start();a.resume()">Play local tone</button>`,
      }),
    )
    await page.goto(site)
    await page.getByRole('button').click()
    const session = await context.browser()!.newBrowserCDPSession()
    const popupUrl = new URL('/popup.html', worker.url()).href
    await worker.evaluate(() => {
      const scope = globalThis as unknown as { chrome: ExtensionApi; audioEvents: string[] }
      scope.audioEvents = []
      const views = new Set<string>()
      scope.chrome.runtime.onMessage.addListener((msg, sender) => {
        if (msg.type !== 'wt:video-audio') return
        if (msg.viewId) views.add(msg.viewId)
        scope.audioEvents.push([msg.action, views.size, Boolean(sender.tab), Boolean(sender.documentId)].join('/'))
      })
      scope.chrome.runtime.onConnect.addListener((port) => {
        if (port.name !== 'wt:offscreen-audio') return
        scope.audioEvents.push('offscreen')
        port.onMessage.addListener((msg) => {
          if (msg.type === 'failed' || msg.type === 'ready') scope.audioEvents.push(msg.type)
        })
      })
    })
    let popup = await ownPopup(page, session, popupUrl)
    expect(
      await popup.evaluate<string>(
        `document.querySelector('[data-test="wt-auto"] [role="switch"]').getAttribute('aria-checked')`,
      ),
    ).toBe('false')
    await popup.clickAudio()
    await acceptOwnedPermission(options, ['https://reader.fixture.test/*'])
    const firstUseClosedPopup = !(await session.send('Target.getTargets')).targetInfos.some((t) => t.url === popupUrl)
    // Chrome caches the per-tab permissions from the first toolbar invocation.
    if (firstUseClosedPopup) popup = await ownPopup(page, session, popupUrl)
    const offscreenCount = () =>
      worker.evaluate(async () => {
        const { chrome } = globalThis as unknown as { chrome: ExtensionApi }
        return (await chrome.runtime.getContexts({ contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT] }))
          .length
      })
    const status = () => popup.evaluate<string>('document.querySelector("#wt-video-state")?.innerText ?? ""')
    await expect.poll(status).toMatch(/new tab|interpretation is on/i)
    if (/new tab/i.test(await status())) {
      await expect.poll(offscreenCount).toBe(0)
      expect(clips).toHaveLength(0)
      // The old document stays open. A fresh tab requires another explicit Start.
      page = await context.newPage()
      await page.goto(site)
      await page.getByRole('button').click()
      popup = await ownPopup(page, session, popupUrl)
      expect(await status()).toMatch(/interpretation is off/i)
      expect(clips).toHaveLength(0)
      await popup.clickAudio()
    }
    try {
      await expect.poll(offscreenCount).toBe(1)
      await expect.poll(() => clips.length, { timeout: 16_000 }).toBeGreaterThan(0)
    } catch (cause) {
      const ui = await popup
        .evaluate<string>('document.querySelector(".video-controls")?.innerText')
        .catch(() => 'popup closed')
      const events = await worker.evaluate(() => (globalThis as unknown as { audioEvents: string[] }).audioEvents)
      throw Error('Capture did not start: ' + JSON.stringify({ ui, firstUseClosedPopup, events }), { cause })
    }
    const clip = clips[0]!
    expect(clip).toMatchObject({ rate: 16000, channels: 1 })
    expect(clip.bytes).toBeGreaterThanOrEqual(64044)
    expect(clip.bytes).toBeLessThanOrEqual(128044)
    expect(clip.energy).toBeGreaterThan(1)
    await expect
      .poll(() => model.calls.filter((call) => call.kind === 'texts').map((call) => call.payload.texts))
      .toContainEqual([transcript])
    expect(model.calls.find((call) => call.kind === 'texts')?.auth).toBe('Bearer fake-translation-key')
    await inspectClosedShadowPage(page)
    const line = page.locator('[data-wt-root] .live-lines li[data-phase="commit"]')
    await expect(line.first()).toContainText(translated)
    await page.locator('[data-wt-root] .live-face').click()
    const minute = page.locator('[data-wt-root] .minutes:not([hidden]) li[data-phase="commit"]').first()
    await expect(minute).toContainText(transcript)
    await expect(minute).toContainText(translated)
    popup = await ownPopup(page, session, popupUrl)
    await popup.clickAudio()
    await expect.poll(offscreenCount).toBe(0)
    await expect(line).toHaveCount(0)
    await expect(page.locator('h1')).toHaveText('Untouched page heading')
    expect(
      model.calls
        .filter((call) => call.kind === 'texts')
        .every((call) => Array.isArray(call.payload.texts) && call.payload.texts.every((text) => text === transcript)),
    ).toBe(true)
  } finally {
    try {
      if (context) await closePersistentContext(context)
    } finally {
      await model.close()
      recognition.closeAllConnections()
      if (recognition.listening) await new Promise<void>((r) => recognition.close(() => r()))
      const owned = await realpath(folder)
      if (dirname(owned) === (await realpath(tmpdir())) && basename(owned).startsWith('wct-audio-extension-'))
        await rm(owned, { recursive: true, force: true, maxRetries: 4, retryDelay: 500 })
    }
  }
})
