import { createServer } from 'node:http'
import { cp, mkdir, mkdtemp, writeFile, readFile, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { build } from 'esbuild'
import { chromium, test, expect, type BrowserContext } from '@playwright/test'
import { acceptOwnedPermission, sendOwnedBrowserAltShortcut } from './fixtures'
import { closePersistentContext } from './persistent-context'

test('an explicit browser action captures tab audio through the installed offscreen worklet', async () => {
  test.skip(process.platform !== 'win32', 'Uses the Windows owned-browser native action shortcut')
  test.setTimeout(100_000)
  const folder = await mkdtemp(join(tmpdir(), 'wct-audio-capture-'))
  const ext = join(folder, 'extension')
  const built = resolve(process.env.E2E_AUDIO_BUILD ?? '.output/chrome-mv3')
  const clips: { bytes: number; rate: number; channels: number; rms: number; hz: number }[] = []
  const server = createServer(async (req, res) => {
    if (req.method === 'POST' && req.url === '/v1/audio/transcriptions') {
      const chunks: Buffer[] = []
      for await (const chunk of req) chunks.push(Buffer.from(chunk))
      const form = await new Response(Uint8Array.from(Buffer.concat(chunks)), {
        headers: { 'Content-Type': req.headers['content-type'] ?? '' },
      }).formData()
      const file = form.get('file')
      if (!(file instanceof Blob) || form.get('model') !== 'whisper-1') {
        res.writeHead(400).end()
        return
      }
      const pcm = Buffer.from(await file.arrayBuffer())
      let energy = 0,
        crossings = 0,
        previous = 0
      for (let i = 44; i < pcm.length; i += 2) {
        const s = pcm.readInt16LE(i) / 32768
        if (s * previous < 0) crossings++
        energy += s * s
        previous = s || previous
      }
      const samples = (pcm.length - 44) / 2
      clips.push({
        bytes: pcm.length,
        rate: pcm.readUInt32LE(24),
        channels: pcm.readUInt16LE(22),
        rms: Math.sqrt(energy / samples),
        hz: (8000 * crossings) / samples,
      })
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ text: 'captured tone' }))
      return
    }
    res.writeHead(200, { 'content-type': 'text/html' }).end(`<title>WCT owned tab audio probe</title>
      <button onclick="const a=new AudioContext();window.probeContext=a;const s=a.createOscillator();s.frequency.value=440;s.connect(a.destination);s.start();a.resume()">Play calibration tone</button>`)
  })
  let context: BrowserContext | undefined
  try {
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    const address = server.address()
    if (!address || typeof address === 'string') throw Error('Missing local server')
    const base = 'http://127.0.0.1:' + address.port
    await mkdir(ext)
    for (const name of ['offscreen.html', 'assets', 'chunks'])
      await cp(join(built, name), join(ext, name), { recursive: true })
    const builtManifest = JSON.parse(await readFile(join(built, 'manifest.json'), 'utf8')) as {
      optional_permissions: string[]
    }
    await writeFile(
      join(ext, 'manifest.json'),
      JSON.stringify({
        manifest_version: 3,
        name: 'WCT audio test',
        version: '1.0',
        action: {},
        permissions: ['activeTab'],
        optional_permissions: builtManifest.optional_permissions,
        optional_host_permissions: ['http://127.0.0.1/*'],
        background: { service_worker: 'background.js' },
        commands: { _execute_action: { suggested_key: { default: 'Alt+Y' } } },
      }),
    )
    await writeFile(join(ext, 'grant.html'), '<button>Allow tab capture</button><script src="grant.js"></script>')
    await writeFile(
      join(ext, 'grant.js'),
      `document.querySelector('button').onclick=async()=>{
    const ok=await chrome.permissions.request({permissions:['tabCapture','offscreen'],origins:['http://127.0.0.1/*']})
    document.title=ok?'granted':'denied'
  }`,
    )
    await build({
      stdin: {
        contents: `
    import { createVideoAudioManager } from './src/translation/video-audio-manager'
    const manager=createVideoAudioManager({getConfig:async()=>({endpoint:${JSON.stringify(base + '/v1/audio/transcriptions')},model:'whisper-1'}),
      onText:async(id,url,text)=>{globalThis.probeText=text}, onStopped:()=>{globalThis.probeEnded=true}})
    manager.install();globalThis.probeInvoked=false
    chrome.action.onClicked.addListener(tab=>{globalThis.probeInvoked=true;manager.start(tab.id,tab.url)
      .then(()=>{globalThis.probeReady=true}).catch(e=>{globalThis.probeError=String(e)})})
  `,
        resolveDir: resolve('.'),
      },
      bundle: true,
      platform: 'browser',
      format: 'iife',
      outfile: join(ext, 'background.js'),
      define: { 'import.meta.env.BROWSER': '"chrome"' },
    })
    const channel = process.env.E2E_AUDIO_CHANNEL === 'msedge' ? 'msedge' : 'chromium'
    context = await chromium.launchPersistentContext(join(folder, 'profile'), {
      headless: false,
      channel,
      args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--lang=en-US'],
    })
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker', { timeout: 15_000 }))
    const grant = await context.newPage()
    await grant.goto(new URL('/grant.html', worker.url()).href)
    await grant.getByRole('button').click()
    await acceptOwnedPermission(grant, ['http://127.0.0.1/*'])
    await expect(grant).toHaveTitle('granted')
    const page = await context.newPage()
    await page.goto(base)
    await page.getByRole('button').click()
    const state = () =>
      worker.evaluate(() => {
        const w = globalThis as unknown as {
          probeInvoked: boolean
          probeError?: string
          probeReady?: boolean
          probeText?: string
          probeEnded?: boolean
        }
        return {
          invoked: w.probeInvoked,
          error: w.probeError,
          ready: w.probeReady,
          text: w.probeText,
          ended: w.probeEnded,
        }
      })
    const pressed = await sendOwnedBrowserAltShortcut(page, 'Y', async () => (await state()).invoked)
    test.skip(
      !pressed.sent && pressed.reason?.includes('FOREGROUND_MISMATCH') === true && !(await state()).invoked,
      'Windows 前台不属于测试窗口，未发送原生 Alt+Y',
    )
    expect(pressed.sent, pressed.reason).toBe(true)
    await expect
      .poll(async () => {
        const s = await state()
        return s.error ?? s.ready
      })
      .toBe(true)
    await expect.poll(async () => (await state()).text, { timeout: 20_000 }).toBe('captured tone')
    expect(clips[0]?.rate).toBe(16_000)
    expect(clips[0]?.channels).toBe(1)
    expect(clips[0]?.bytes).toBeGreaterThanOrEqual(64_044)
    expect(clips[0]?.bytes).toBeLessThanOrEqual(128_044)
    expect(clips[0]?.rms).toBeGreaterThan(0.01)
    expect(clips[0]?.hz).toBeGreaterThan(360)
    expect(clips[0]?.hz).toBeLessThan(500)
    await page.goto(base + '/new-document')
    await expect.poll(async () => (await state()).ended).toBe(true)
    const clear = await worker.evaluate(async () => {
      const api = (globalThis as unknown as { chrome: { runtime: { getContexts(q: object): Promise<unknown[]> } } })
        .chrome
      return (await api.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] })).length
    })
    expect(clear).toBe(0)
  } finally {
    try {
      if (context) await closePersistentContext(context)
    } finally {
      server.closeAllConnections()
      if (server.listening) await new Promise<void>((r) => server.close(() => r()))
      const owned = await realpath(folder)
      if (dirname(owned) === (await realpath(tmpdir())) && basename(owned).startsWith('wct-audio-capture-'))
        await rm(owned, { recursive: true, force: true, maxRetries: 4, retryDelay: 500 })
    }
  }
})
