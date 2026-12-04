import { describe, expect, it } from 'vitest'
import { Window } from 'happy-dom'
import { allow } from '../../scripts/framework-ui/disambiguation-rule'
describe('offline short-word prototype', () => {
  it('keeps unlisted text outside the classifier and distinguishes UI/paragraph/alert ancestry', async () => {
    const win = new Window()
    win.document.body.innerHTML =
      '<button><span>Open</span></button><p><em>Open</em></p><div role="alert"><span>Run</span></div>'
    const [control, prose, error] = [
      ...win.document.querySelectorAll('button span,p em,div span'),
    ] as unknown as Element[]
    const w = [0, 3, -2, -2, 0, 0]
    expect(allow('Open', control!, w)).toBe(true)
    expect(allow('Open', prose!, w)).toBe(false)
    expect(allow('Run', error!, w)).toBe(false)
    expect(allow('Please Open the notebook.', prose!, w)).toBe(true)
    expect(allow('open', prose!, w)).toBe(true)
    await win.happyDOM.close()
  })
})
