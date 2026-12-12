import { describe, expect, it } from 'vitest'
import { createLiveDraft } from '../../../src/translation/live-draft'
import { liveSite } from '../../../src/translation/live-source'

describe('live turns', () => {
  it('keeps five revised tail words out of a draft and commits final text on speaker change', () => {
    const m = createLiveDraft()
    m.observe('Ada', 'We need to review this report with everyone now today', false, 0)
    const draft = m.observe('Ada', 'We need to review this report again later this week', false, 90)
    expect(draft.map((d) => [d.phase, d.text])).toEqual([['draft', 'We need to review this']])
    const saved = m.observe('Ben', 'Different speaker', false, 100)
    expect(saved[0]).toMatchObject({
      id: draft[0]!.id,
      speaker: 'Ada',
      phase: 'commit',
      text: 'We need to review this report again later this week',
    })
    expect(m.tick(1200)[0]).toMatchObject({ speaker: 'Ben', phase: 'commit', text: 'Different speaker' })
  })
  it('ignores replay of a virtualized committed row and resets drafts on navigation', () => {
    const m = createLiveDraft()
    m.observe('A', 'First', true, 0)
    m.observe('B', 'Second', false, 10)
    expect(m.observe('A', 'First', true, 20)).toEqual([])
    m.reset()
    expect(m.tick(5000)).toEqual([])
    expect(m.observe('A', 'First', true, 5000)[0]?.text).toBe('First')
  })
  it('commits each same-speaker utterance even if utterances repeat the same words', () => {
    const m = createLiveDraft()
    expect(m.observe('Ada', 'Yes', false, 0, '1')).toEqual([])
    const first = m.observe('Ada', 'Yes', false, 100, '2')
    expect(first).toMatchObject([{ speaker: 'Ada', text: 'Yes', phase: 'commit' }])
    expect(m.observe('Ada', 'Yes', false, 120, '1')).toEqual([])
    const second = m.tick(1200)
    expect(second).toMatchObject([{ speaker: 'Ada', text: 'Yes', phase: 'commit' }])
    expect(second[0]!.id).not.toBe(first[0]!.id)
  })
  it('uses supported HTTPS routes and keeps ordinary recorded-video pages in the VOD player', () => {
    expect(liveSite('https://meet.google.com/abc-defg-hij')).toBe('meet')
    expect(liveSite('https://meet.google.com.example/abc-defg-hij')).toBeUndefined()
    expect(liveSite('https://www.youtube.com/live/test')).toBe('youtube')
    expect(liveSite('https://www.youtube.com/watch?v=test')).toBeUndefined()
    expect(liveSite('https://www.twitch.tv/videos/123')).toBeUndefined()
    expect(liveSite('https://teams.microsoft.com/_#/meet')).toBe('teams')
    expect(liveSite('https://teams.microsoft.com/_#/l/meetup-join/a')).toBe('teams')
    expect(liveSite('https://teams.microsoft.com/_#/conversations/abc')).toBeUndefined()
    expect(liveSite('https://example.com/_#/meet')).toBeUndefined()
  })
})
