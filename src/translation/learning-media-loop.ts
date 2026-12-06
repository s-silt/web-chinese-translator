/**
 * 单句精听：对页面已有的 <video>/<audio> 做 [startMs, endMs] A-B 循环，可选慢放（默认 0.8x）。
 * 只调用媒体元素的公开属性与事件，不改 DOM；用户手动拖离区间时自动退出循环，stop() 仅在倍速未被动过时恢复原速。
 */
export interface MediaLoop {
  readonly media: HTMLMediaElement
  stop(): void
}

export interface MediaLoopOptions {
  readonly startMs: number
  readonly endMs: number
  /** 播放速度；默认 0.8 */
  readonly rate?: number
  /** 循环次数上限；默认无限 */
  readonly repeats?: number
}

const active = new WeakMap<HTMLMediaElement, MediaLoop>()

/** 页面中可用于精听的媒体：优先正在播放的，其次第一个 */
export function findLoopableMedia(doc: Document = document): HTMLMediaElement | undefined {
  const all = [...doc.querySelectorAll<HTMLMediaElement>('video, audio')]
  return all.find((m) => !m.paused) ?? all[0]
}

export function startMediaLoop(media: HTMLMediaElement, options: MediaLoopOptions): MediaLoop {
  const { startMs, endMs } = options
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs < 0 || endMs - startMs < 200) {
    throw new RangeError('invalid loop range')
  }
  active.get(media)?.stop()
  const start = startMs / 1000
  const end = endMs / 1000
  const previousRate = media.playbackRate
  const appliedRate = Math.min(4, Math.max(0.25, options.rate ?? 0.8))
  media.playbackRate = appliedRate
  let count = 0
  let stopped = false
  let rewinding = false

  const rewind = (): void => {
    rewinding = true
    try {
      media.currentTime = start
    } finally {
      rewinding = false
    }
  }

  const onTime = (): void => {
    if (stopped || media.currentTime < end) return
    count += 1
    if (options.repeats !== undefined && count >= options.repeats) {
      loop.stop()
      media.pause()
      return
    }
    rewind()
  }

  const onSeeking = (): void => {
    if (stopped || rewinding) return
    if (media.currentTime < start - 0.05 || media.currentTime > end + 0.25) {
      loop.stop()
    }
  }

  const loop: MediaLoop = {
    media,
    stop() {
      if (stopped) return
      stopped = true
      media.removeEventListener('timeupdate', onTime)
      media.removeEventListener('seeking', onSeeking)
      if (Math.abs(media.playbackRate - appliedRate) < 1e-3) {
        media.playbackRate = previousRate
      }
      if (active.get(media) === loop) active.delete(media)
    },
  }
  active.set(media, loop)
  media.addEventListener('timeupdate', onTime)
  media.addEventListener('seeking', onSeeking)
  rewind()
  void media.play().catch(() => undefined)
  return loop
}
