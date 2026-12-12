import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createLiveCaptions } from '../../../src/translation/live-captions'
import type { LiveLabels } from '../../../src/translation/live-surface'

vi.mock('../../../src/translation/live-surface', () => ({
  createLiveSurface: () => ({
    setEnabled: vi.fn(),
    setDormant: vi.fn(),
    render: vi.fn(),
    dispose: vi.fn(),
    status: vi.fn(),
    action: vi.fn(),
  }),
}))

const prefix = 'We need to review this'
function begin(translator: ReturnType<typeof createLiveCaptions>) {
  translator.ingest('Ada', prefix + ' report with everyone now today')
  translator.ingest('Ada', prefix + ' report again later this week')
}

describe('native preview and remote final captions', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it.each([false, true])('refines a final phrase remotely after a draft, local available=%s', async (available) => {
    const local = vi.fn(async () => (available ? ['本地草稿'] : undefined))
    const remote = vi.fn(async () => ['远端译文'])
    const captions = createLiveCaptions({
      labels: {} as LiveLabels,
      translate: remote,
      translateDraft: local,
      scene: 'meeting',
      enabled: true,
      observeNative: false,
    })
    try {
      begin(captions)
      await vi.advanceTimersByTimeAsync(1)
      expect(local).toHaveBeenCalledWith([prefix], expect.anything())
      expect(remote).toHaveBeenCalledTimes(available ? 0 : 1)
      captions.ingest('Ada', prefix, true)
      await vi.advanceTimersByTimeAsync(1)
      expect(remote).toHaveBeenCalledTimes(available ? 1 : 2)
      expect(remote).toHaveBeenLastCalledWith([prefix], expect.anything())
    } finally {
      captions.dispose()
    }
  })

  it('does not issue a remote fallback for an abandoned local preview', async () => {
    let finish!: (r: undefined) => void
    const local = vi.fn(
      () =>
        new Promise<undefined>((resolve) => {
          finish = resolve
        }),
    )
    const remote = vi.fn(async () => ['远端译文'])
    const captions = createLiveCaptions({
      labels: {} as LiveLabels,
      translate: remote,
      translateDraft: local,
      enabled: true,
      observeNative: false,
      scene: 'meeting',
    })
    try {
      begin(captions)
      await vi.advanceTimersByTimeAsync(1)
      captions.setDormant(true)
      finish(undefined)
      await vi.advanceTimersByTimeAsync(1)
      expect(remote).not.toHaveBeenCalled()
    } finally {
      captions.dispose()
    }
  })
})
