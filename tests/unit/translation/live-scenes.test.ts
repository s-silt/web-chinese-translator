// @vitest-environment-options { "url": "https://x.com/i/spaces/room42" }
import { afterEach, expect, it } from 'vitest'
import { liveSite, observeLiveSource } from '../../../src/translation/live-source'
import { probeMediaScene } from '../../../src/translation/live-scene'
import { watchLiveRoute } from '../../../src/translation/live-route'
import { isExcludedElement } from '../../../src/translation/sites'
import { settleTime } from '../core/time-element'

afterEach(() => {
  document.body.replaceChildren()
})

it('starts a new session when the dock on the same X timeline points to another Space', async () => {
  const initial = location.href
  history.replaceState(null, '', '/home')
  document.body.innerHTML = '<div data-testid="audioSpacePlayer"><a href="/i/spaces/roomA">Listen</a></div>'
  const events: boolean[] = []
  const dispose = watchLiveRoute((changed) => events.push(changed === true))
  try {
    const link = document.querySelector('a')!
    link.href = '/i/spaces/roomA?s=20'
    await settleTime()
    expect(events).toEqual([])
    link.href = '/i/spaces/roomB'
    await settleTime()
    expect(events).toEqual([true])
  } finally {
    dispose()
    history.replaceState(null, '', initial)
  }
})

it('keeps a Space player, its speaker list and direct messages out of ordinary page translation', () => {
  document.body.innerHTML =
    '<article><p>Public timeline text.</p></article>' +
    '<section data-testid="audioSpacePlayer"><strong>Room sentinel</strong></section>' +
    '<div data-testid="SpaceParticipants"><strong>Participant sentinel</strong></div>' +
    '<aside data-testid="DMDrawer"><strong>Private message sentinel</strong></aside>'
  expect([...document.querySelectorAll('strong')].map((el) => isExcludedElement(el))).toEqual([true, true, true])
  expect(isExcludedElement(document.querySelector('article p')!)).toBe(false)
})

it('recognizes explicit audio rooms while leaving voice notes in text channels and posts alone', () => {
  document.body.innerHTML = '<audio controls src="/voice-note.mp3"></audio>'
  const channel = 'https://discord.com/channels/999/888'
  expect(probeMediaScene(document, channel)).toBeUndefined()
  expect(probeMediaScene(document, 'https://x.com/home')).toBeUndefined()
  expect(liveSite('https://twitter.com/i/spaces/abc', document)).toBe('spaces')
  expect(liveSite('https://x.com.attacker.example/i/spaces/abc')).toBeUndefined()
  const call = document.createElement('section')
  call.dataset.testid = 'voice-call'
  document.body.append(call)
  expect(liveSite(channel, document)).toBe('discord')
  expect(liveSite('https://podcasts.apple.com/us/podcast/episode/id123?i=345')).toBe('podcast')
})

it('reads only the playing segment from a podcast transcript that advances by aria-current', async () => {
  document.body.innerHTML =
    '<div data-podcast-transcript>' +
    '<p data-transcript-segment aria-current="true"><b data-caption-speaker>Ada</b><span data-caption-text>First.</span></p>' +
    '<p data-transcript-segment><b data-caption-speaker>Ben</b><span data-caption-text>Second.</span></p>' +
    '<aside role="toolbar"><span data-transcript-segment aria-current="true">Private control</span></aside></div>'
  const calls: string[][] = []
  const stop = observeLiveSource('podcast', (speaker, text) => calls.push([speaker, text]))
  try {
    expect(calls).toEqual([['Ada', 'First.']])
    const rows = document.querySelectorAll('p')
    rows[0]!.removeAttribute('aria-current')
    rows[1]!.setAttribute('aria-current', 'true')
    await settleTime()
    expect(calls).toEqual([
      ['Ada', 'First.'],
      ['Ben', 'Second.'],
    ])
  } finally {
    stop()
  }
})
