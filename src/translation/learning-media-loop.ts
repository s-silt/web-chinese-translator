/**
 * 单句精听：对页面已有的 <video>/<audio> 做 [startMs, endMs] A-B 循环，可选慢放（默认 0.8x）。
 * 只调用媒体元素的公开属性与事件，不改 DOM；stop() 恢复原播放速度。供视频模块挂载。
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
  media.playbackRate = Math.min(4, Math.max(0.25, options.rate ?? 0.8))
  let count = 0
  const onTime = (): void => {
    if (media.currentTime < end) return
    count += 1
    if (options.repeats !== undefined && count >= options.repeats) {
      loop.stop()
      media.pause()
      return
    }
    media.currentTime = start
  }
  const loop: MediaLoop = {
    media,
    stop() {
      media.removeEventListener('timeupdate', onTime)
      media.playbackRate = previousRate
      if (active.get(media) === loop) active.delete(media)
    },
  }
  active.set(media, loop)
  media.addEventListener('timeupdate', onTime)
  media.currentTime = start
  void media.play().catch(() => undefined)
  return loop
}
