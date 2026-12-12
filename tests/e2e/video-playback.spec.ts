import { expect, test, type Page } from '@playwright/test'
import { inspectClosedShadowPage, installClosedShadowInspection } from './closed-shadow'
import { createTranslationModuleUrls } from './translation-module-fixture'
import { test as extensionTest, waitForSiteContentReady, waitForSiteScriptRegistration } from './fixtures'

interface PlaybackFixture extends Window {
  playbackFixture: {
    calls: { texts: readonly string[]; signal: AbortSignal; resolve: (value: string[]) => void }[]
    mediaTime: number
    nativeMutations: number
    dispose(): void
  }
}

test('reclassifies an existing YouTube watch route when the live player mounts or returns to VOD', async ({ page }) => {
  await page.route('https://www.youtube.com/watch?*', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><main></main>' }),
  )
  await page.goto('https://www.youtube.com/watch?v=fixture')
  const url = (await createTranslationModuleUrls(page, ['live-route.ts']))['./live-route']!
  const probe = await page.evaluateHandle(async (src) => {
    const { watchLiveRoute } = (await import(src)) as typeof import('../../src/translation/live-route')
    URL.revokeObjectURL(src)
    let changes = 0
    const dispose = watchLiveRoute(() => ++changes)
    return { count: () => changes, dispose }
  }, url)
  await page.locator('main').evaluate((el) => {
    el.innerHTML = '<div id="movie_player"><video></video></div>'
  })
  await expect.poll(() => probe.evaluate((p) => p.count())).toBe(1)
  await page.locator('#movie_player').evaluate((el) => el.classList.add('ytp-live'))
  await expect.poll(() => probe.evaluate((p) => p.count())).toBe(2)
  await page.locator('#movie_player').evaluate((el) => el.classList.remove('ytp-live'))
  await expect.poll(() => probe.evaluate((p) => p.count())).toBe(3)
  await page.locator('main').evaluate((el) => el.replaceChildren())
  await expect.poll(() => probe.evaluate((p) => p.count())).toBe(4)
  await probe.evaluate((p) => p.dispose())
  await page.locator('main').evaluate((el) => el.append(document.createElement('video')))
  expect(await probe.evaluate((p) => p.count())).toBe(4)
  await probe.dispose()
})

async function playCanvas(page: Page) {
  await page.evaluate(async () => {
    const video = document.querySelector('video')!
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d')!
    const stream = canvas.captureStream(10)
    video.srcObject = stream
    const timer = setInterval(() => context.fillRect(0, 0, 40, 40), 70)
    video.addEventListener(
      'pause',
      () => {
        clearInterval(timer)
        stream.getTracks().forEach((t) => t.stop())
      },
      { once: true },
    )
    await video.play()
  })
}

test('opt-in player renders the current translation and drops late replies after seeking', async ({ page }) => {
  await installClosedShadowInspection(page.context())
  await page.route('https://www.youtube.com/watch?*', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><style>video{display:block;width:640px;height:360px}</style>
      <div id="movie_player"><video muted></video>
      <div class="ytp-caption-window-container"><span>Original caption remains.</span></div></div>`,
    }),
  )
  await page.goto('https://www.youtube.com/watch?v=fixture')
  await playCanvas(page)
  const url = (await createTranslationModuleUrls(page, ['video-playback.ts']))['./video-playback']!
  await page.evaluate(async (src) => {
    const { createVideoPlayback } = (await import(src)) as typeof import('../../src/translation/video-playback')
    URL.revokeObjectURL(src)
    const video = document.querySelector('video')!
    const state: PlaybackFixture['playbackFixture'] = { calls: [], mediaTime: 0.25, nativeMutations: 0, dispose() {} }
    // The media stream supplies actual playing/visibility state. Control the cue clock explicitly.
    Object.defineProperty(video, 'currentTime', { configurable: true, get: () => state.mediaTime })
    const track = video.addTextTrack('subtitles', 'English', 'en')
    track.mode = 'hidden'
    track.addCue(new VTTCue(0, 10, 'Original first sentence.'))
    track.addCue(new VTTCue(52, 56, 'Within the lookahead.'))
    track.addCue(new VTTCue(125, 140, 'After the seek.'))
    const native = document.querySelector('.ytp-caption-window-container')!
    const observer = new MutationObserver((records) => {
      state.nativeMutations += records.length
    })
    observer.observe(native, { childList: true, attributes: true, characterData: true, subtree: true })
    const player = createVideoPlayback({
      labels: { start: 'Start captions', stop: 'Stop captions' },
      readTrack: async () => undefined,
      translate: (texts, signal) => new Promise((resolve) => state.calls.push({ texts, signal, resolve })),
    })
    state.dispose = () => {
      player.dispose()
      observer.disconnect()
      video.pause()
    }
    ;(window as unknown as PlaybackFixture).playbackFixture = state
    video.dispatchEvent(new Event('playing'))
  }, url)
  await inspectClosedShadowPage(page)
  const start = page.getByRole('button', { name: 'Start captions' })
  await expect(start).toBeVisible()
  expect(await page.evaluate(() => (window as unknown as PlaybackFixture).playbackFixture.calls.length)).toBe(0)
  await start.click()
  await expect
    .poll(() => page.evaluate(() => (window as unknown as PlaybackFixture).playbackFixture.calls.length))
    .toBe(1)
  expect(await page.evaluate(() => (window as unknown as PlaybackFixture).playbackFixture.calls[0]!.texts)).toEqual([
    'Original first sentence.',
    'Within the lookahead.',
  ])
  await page.evaluate(() => {
    const state = (window as unknown as PlaybackFixture).playbackFixture
    state.mediaTime = 126
    const video = document.querySelector('video')!
    for (const name of ['seeking', 'seeked', 'timeupdate']) video.dispatchEvent(new Event(name))
  })
  await expect
    .poll(() => page.evaluate(() => (window as unknown as PlaybackFixture).playbackFixture.calls[0]?.signal.aborted))
    .toBe(true)
  await page.evaluate(() => {
    const old = (window as unknown as PlaybackFixture).playbackFixture.calls[0]!
    old.resolve(old.texts.map(() => '过期字幕'))
  })
  await expect
    .poll(() => page.evaluate(() => (window as unknown as PlaybackFixture).playbackFixture.calls.length))
    .toBe(2)
  await page.evaluate(() => {
    const fresh = (window as unknown as PlaybackFixture).playbackFixture.calls[1]!
    fresh.resolve(fresh.texts.map(() => '当前字幕'))
  })
  await expect(page.getByText('当前字幕', { exact: false })).toBeVisible()
  await expect(page.getByText('过期字幕', { exact: false })).toHaveCount(0)
  await page.getByRole('button', { name: 'Stop captions' }).click()
  await expect(start).toBeVisible()
  await expect(page.getByText('当前字幕', { exact: false })).toBeHidden()
  await page.evaluate(() => (window as unknown as PlaybackFixture).playbackFixture.dispose())
  await expect(start).toHaveCount(0)
  expect(await page.evaluate(() => (window as unknown as PlaybackFixture).playbackFixture.nativeMutations)).toBe(0)
  await expect(page.locator('.ytp-caption-window-container')).toHaveText('Original caption remains.')
})

test('a same-track, same-length active cue revision invalidates the source snapshot', async ({ page }) => {
  await page.route('https://captions.example.test/watch', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<video muted width="640" height="360"></video>',
    }),
  )
  await page.goto('https://captions.example.test/watch')
  await playCanvas(page)
  const url = (await createTranslationModuleUrls(page, ['player-source.ts']))['./player-source']!
  const source = await page.evaluateHandle(async (src) => {
    const { readPlayerCues, watchPlayerSource } = (await import(
      src
    )) as typeof import('../../src/translation/player-source')
    URL.revokeObjectURL(src)
    const video = document.querySelector('video')!
    const track = video.addTextTrack('subtitles', 'English', 'en')
    track.mode = 'hidden'
    const cue = new VTTCue(0, 90, 'First version.')
    track.addCue(cue)
    const read = () => readPlayerCues(video, async () => undefined, new AbortController().signal)
    const first = await read()
    const changes: boolean[] = []
    const stop = watchPlayerSource(video, (replaced) => changes.push(Boolean(replaced)))
    return { video, cue, track, first, read, changes, stop }
  }, url)
  expect(await source.evaluate((s) => s.first.map((c) => c.text))).toEqual(['First version.'])
  await expect.poll(() => source.evaluate((s) => s.track.activeCues?.[0] === s.cue)).toBe(true)
  await source.evaluate((s) => {
    s.cue.text = 'Other version.'
    s.track.dispatchEvent(new Event('cuechange'))
  })
  await expect.poll(() => source.evaluate((s) => s.changes.includes(true))).toBe(true)
  expect(await source.evaluate(async (s) => (await s.read()).map((c) => c.text))).toEqual(['Other version.'])
  await source.evaluate((s) => {
    s.stop()
    s.video.pause()
  })
  await source.dispose()
})

test('Netflix-style native line replacement with a shared first word commits each sentence once', async ({ page }) => {
  await installClosedShadowInspection(page.context())
  await page.route('https://www.netflix.com/watch/101', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<div class="watch-video"><video muted style="width:640px;height:360px"></video><div class="player-timedtext"><span>The cat.</span></div></div>',
    }),
  )
  await page.goto('https://www.netflix.com/watch/101')
  await playCanvas(page)
  const url = (await createTranslationModuleUrls(page, ['video-playback.ts']))['./video-playback']!
  const fixture = await page.evaluateHandle(async (src) => {
    const { createVideoPlayback } = (await import(src)) as typeof import('../../src/translation/video-playback')
    URL.revokeObjectURL(src)
    const calls: string[] = []
    const player = createVideoPlayback({
      labels: { start: 'Start', stop: 'Stop' },
      readTrack: async () => undefined,
      translate: async (texts) => {
        calls.push(...texts)
        return texts.map((t) => (t === 'The cat.' ? '这只猫。' : '这只狗。'))
      },
    })
    return { calls, player }
  }, url)
  await inspectClosedShadowPage(page)
  await page.getByRole('button', { name: 'Start' }).click()
  await expect(page.getByText('这只猫。', { exact: false })).toBeVisible()
  await page.locator('.player-timedtext span').evaluate((el) => {
    el.textContent = 'The dog.'
  })
  await expect(page.getByText('这只狗。', { exact: false })).toBeVisible()
  expect(await fixture.evaluate((s) => s.calls)).toEqual(['The cat.', 'The dog.'])
  await expect(page.locator('.player-timedtext')).toHaveText('The dog.')
  await fixture.evaluate((s) => s.player.dispose())
  await fixture.dispose()
})

extensionTest(
  'installed extension sends an opted-in native cue through its background provider',
  async ({ context, extension }) => {
    const origin = 'https://app.devin.ai'
    const url = origin + '/video-caption-fixture'
    const endpoint = 'https://fixture-metrics.devin.ai/v1'
    const source = 'Hear the original caption.'
    const translations: string[][] = []
    await context.route('https://**/*', async (route) => {
      if (route.request().url() === url)
        return route.fulfill({
          contentType: 'text/html; charset=utf-8',
          headers: {
            'Content-Security-Policy':
              "default-src 'none'; style-src 'none'; script-src 'none'; connect-src 'self'; media-src 'self' blob:",
          },
          body: '<!doctype html><html lang="en"><body><video muted width="640" height="360"><track kind="subtitles" srclang="en" src="/fixture.vtt"></video></body></html>',
        })
      if (route.request().url() === origin + '/fixture.vtt')
        return route.fulfill({
          contentType: 'text/vtt',
          body: `WEBVTT\n\n00:00:00.000 --> 00:01:30.000\n${source}\n`,
        })
      if (route.request().url() !== endpoint + '/chat/completions') return route.abort()
      const messages = route.request().postDataJSON().messages as { content: string }[]
      const packet = JSON.parse(messages[1]!.content) as string[] | { texts: string[] }
      const texts = Array.isArray(packet) ? packet : packet.texts
      translations.push(texts)
      return route.fulfill({
        json: { choices: [{ message: { content: JSON.stringify(texts.map(() => '真实扩展字幕')) } }] },
      })
    })
    await extension.setSettings({ uiLanguage: 'zh-CN' })
    await extension.setTranslationConfig({
      baseUrl: endpoint,
      model: 'fixture',
      autoOrigins: [origin],
      floatingButtonEnabled: false,
      targetLanguage: 'zh-CN',
    })
    await waitForSiteScriptRegistration(extension.page, { url, autoOrigin: origin })
    const page = await context.newPage()
    await page.goto(url)
    await waitForSiteContentReady(extension.page, page, { auto: true })
    await playCanvas(page)
    await inspectClosedShadowPage(page)
    const start = page.getByRole('button', { name: '开启双语字幕' })
    await expect(start).toBeVisible()
    expect(translations.flat()).not.toContain(source)
    await start.click()
    await expect(page.getByText('真实扩展字幕', { exact: false })).toBeVisible()
    expect(translations.filter((packet) => packet.includes(source))).toEqual([[source]])
    await page.getByRole('button', { name: '关闭双语字幕' }).click()
    await expect(page.getByText('真实扩展字幕', { exact: false })).toBeHidden()
    expect(await page.locator('track').evaluate((el) => (el as HTMLTrackElement).track.mode)).toBe('disabled')
  },
)
