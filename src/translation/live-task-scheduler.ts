type Priority = 'user-visible' | 'background'

interface TaskScheduler {
  postTask<T>(callback: () => T | PromiseLike<T>, options: { priority: Priority; signal?: AbortSignal }): Promise<T>
  yield?(): Promise<void>
}

function nativeScheduler(): TaskScheduler | undefined {
  const scheduler = (globalThis as { scheduler?: TaskScheduler }).scheduler
  return typeof scheduler?.postTask === 'function' ? scheduler : undefined
}

export function postUiTask<T>(fn: () => T | PromiseLike<T>, signal?: AbortSignal): Promise<T> {
  if (signal?.aborted) return Promise.reject(signal.reason)
  const scheduler = nativeScheduler()
  if (scheduler) return scheduler.postTask(fn, { priority: 'user-visible', signal })
  return new Promise<T>((resolve, reject) => {
    const abort = (): void => {
      clearTimeout(timer)
      reject(signal?.reason)
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', abort)
      try {
        resolve(fn())
      } catch (error) {
        reject(error)
      }
    }, 0)
    signal?.addEventListener('abort', abort, { once: true })
  })
}

/** Each slice returns true only while work remains. A native yield inherits the posted task's priority. */
export function runTaskSlices(
  priority: Priority,
  slice: () => boolean,
  signal: AbortSignal,
  fallbackStart: 'timer' | 'microtask' | 'inline' = 'timer',
): void {
  if (signal.aborted) return
  const scheduler = nativeScheduler()
  if (scheduler) {
    const post = (): void => {
      void scheduler
        .postTask(
          async () => {
            while (!signal.aborted && slice() && !signal.aborted) {
              if (typeof scheduler.yield !== 'function') {
                post()
                return
              }
              await scheduler.yield()
            }
          },
          { priority, signal },
        )
        .catch((error) => {
          if (!signal.aborted) throw error
        })
    }
    post()
    return
  }

  // Only the first, bounded interactive slice may precede timers on legacy browsers.
  let timer: ReturnType<typeof setTimeout> | undefined
  const abort = (): void => clearTimeout(timer)
  const step = (): void => {
    timer = undefined
    try {
      if (!signal.aborted && slice() && !signal.aborted) timer = setTimeout(step, 0)
    } finally {
      if (timer === undefined) signal.removeEventListener('abort', abort)
    }
  }
  signal.addEventListener('abort', abort, { once: true })
  if (fallbackStart === 'inline') step()
  else if (fallbackStart === 'microtask') queueMicrotask(step)
  else timer = setTimeout(step, 0)
}

/** Give the renderer a presentation opportunity between geometry-changing transactions.
 * The frame only posts work: every actual read/write remains a measured user-visible task. */
export function runFrameWrites(
  slice: () => boolean,
  signal: AbortSignal,
  fallbackStart: 'inline' | 'timer' = 'timer',
): void {
  if (signal.aborted) return
  const scheduler = nativeScheduler()
  if (!scheduler || typeof requestAnimationFrame !== 'function') {
    runTaskSlices('user-visible', slice, signal, fallbackStart)
    return
  }
  let frame: number | undefined
  const abort = (): void => {
    if (frame !== undefined) cancelAnimationFrame(frame)
  }
  const post = (): void => {
    frame = undefined
    if (signal.aborted) return
    void scheduler
      .postTask(
        () => {
          if (!signal.aborted && slice() && !signal.aborted) frame = requestAnimationFrame(post)
          else signal.removeEventListener('abort', abort)
        },
        { priority: 'user-visible', signal },
      )
      .catch((error) => {
        signal.removeEventListener('abort', abort)
        if (!signal.aborted) throw error
      })
  }
  signal.addEventListener('abort', abort, { once: true })
  frame = requestAnimationFrame(post)
}

/** Visit live rendering records incrementally, without first copying a page-sized collection. */
export function visitUiItems<T>(
  items: Iterator<T>,
  visit: (item: T) => void,
  done: () => void,
  signal: AbortSignal,
): void {
  runTaskSlices(
    'user-visible',
    () => {
      const started = performance.now()
      for (let count = 0; count < 20 && !signal.aborted; count++) {
        const next = items.next()
        if (next.done) {
          done()
          return false
        }
        visit(next.value)
        if (performance.now() - started >= 4) break
      }
      return !signal.aborted
    },
    signal,
    'inline',
  )
}
