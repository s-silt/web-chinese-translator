// @vitest-environment-options { "url": "https://www.youtube.com/watch?v=fixture" }
import { describe, expect, it, vi } from 'vitest'
import { parsePlayerTrack, playerTrackURL, readPlayerTrackFromPage } from '../../../src/translation/player-source'

describe('player source adapters', () => {
  const watch = 'https://www.youtube.com/watch?v=fixture'

  it('accepts a same-site timed-text endpoint and rejects credentials, foreign hosts and unrelated paths', () => {
    expect(playerTrackURL(watch, 'https://www.youtube.com/api/timedtext?v=fixture')?.pathname).toBe('/api/timedtext')
    for (const invalid of [
      'https://elsewhere.example/api/timedtext',
      'https://www.youtube.com.elsewhere.example/api/timedtext',
      'https://user:password@www.youtube.com/api/timedtext',
      'http://www.youtube.com/api/timedtext',
      'https://www.youtube.com/watch?v=fixture',
      'https://www.youtube.com/api/timedtext?lang=en',
      'https://www.youtube.com/api/timedtext?v=fixture&v=other',
      'https://www.youtube.com/api/timedtext?v=fixture&v=fixture',
      'data:text/plain,WEBVTT',
    ]) {
      expect(playerTrackURL(watch, invalid)).toBeUndefined()
    }
  })

  it('reads an English descriptor after holes in the MAIN-world caption list', () => {
    const target = 'https://www.youtube.com/api/timedtext?v=fixture'
    const tracks = new Array<unknown>(2)
    tracks[1] = { baseUrl: target, languageCode: 'en' }
    vi.stubGlobal('ytInitialPlayerResponse', {
      videoDetails: { videoId: 'fixture' },
      captions: { playerCaptionsTracklistRenderer: { captionTracks: tracks } },
    })
    try {
      expect(readPlayerTrackFromPage(watch)).toBe(target)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('keeps millisecond word anchors in json3 and converts BCC seconds exactly once', () => {
    const json3 = {
      events: [
        {
          tStartMs: 240,
          dDurationMs: 1250,
          segs: [
            { utf8: 'Hello', tOffsetMs: 0 },
            { utf8: ' world.', tOffsetMs: 280 },
          ],
        },
      ],
    }
    expect(parsePlayerTrack(json3, 'json3')).toMatchObject([
      { startMs: 240, endMs: 1490, text: 'Hello world.', wordOffsetsMs: [0, 280] },
    ])
    expect(parsePlayerTrack({ body: [{ from: 1.25, to: 2.75, content: 'Sample.' }] }, 'bcc')).toMatchObject([
      { startMs: 1250, endMs: 2750, text: 'Sample.' },
    ])
  })

  it('does not accept a stale page descriptor after navigation', () => {
    expect(readPlayerTrackFromPage('https://www.youtube.com/watch?v=old-video')).toBeNull()
  })
})
