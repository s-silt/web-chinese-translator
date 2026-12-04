import { expect, it, vi } from 'vitest'
import { createDomEngine } from '../../../src/translation/dom'

it.each(['https://colab.research.google.com', 'https://unrelated.example'])(
  'restricts the notebook pane translation to its exact aria-label on %s',
  async (origin) => {
    const happy = (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM
    const previous = document.location.href
    happy.setURL(origin + '/notebooks/intro.ipynb')
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'] })
    const engine = createDomEngine({
      fixedEnabled: () => true,
      autoEnabled: () => false,
      targetLanguage: () => 'zh-CN',
      translateFixed: (text) => (['left pane', 'Left pane'].includes(text) ? '左侧窗格' : undefined),
      onAutoBatch: () => {
        throw new Error('unexpected model request')
      },
    })
    try {
      document.body.innerHTML =
        '<colab-left-pane id="pane" role="complementary" aria-label="left pane" title="left pane">' +
        '<span id="inside" aria-label="left pane">left pane</span></colab-left-pane>' +
        '<colab-left-pane id="wrong-role" role="region" aria-label="left pane"></colab-left-pane>' +
        '<colab-left-pane id="wrong-case" role="complementary" aria-label="Left pane"></colab-left-pane>' +
        '<section id="wrong-tag" role="complementary" aria-label="left pane"></section>'
      engine.start()
      await vi.advanceTimersByTimeAsync(200)
      const pane = document.querySelector('#pane')!
      expect(pane.getAttribute('aria-label')).toBe(
        origin === 'https://colab.research.google.com' ? '左侧窗格' : 'left pane',
      )
      expect(pane.getAttribute('title')).toBe('left pane')
      expect(document.querySelector('#inside')!.textContent).toBe('left pane')
      for (const id of ['#inside', '#wrong-tag', '#wrong-role']) {
        expect(document.querySelector(id)!.getAttribute('aria-label')).toBe('left pane')
      }
      expect(document.querySelector('#wrong-case')!.getAttribute('aria-label')).toBe('Left pane')
      engine.restore()
      expect(pane.getAttribute('aria-label')).toBe('left pane')
    } finally {
      engine.dispose()
      document.body.replaceChildren()
      happy.setURL(previous)
      vi.useRealTimers()
    }
  },
)
