import {
  computed,
  effectScope,
  onScopeDispose,
  ref,
  shallowRef,
  type ComputedRef,
  type EffectScope,
  type Ref,
} from 'vue'
import { DEFAULT_SETTINGS, getSettings, updateSettings, watchSettings, type Settings } from '../shared/settings'

export interface UseSettings {
  /** 当前设置；存储变化时自动更新 */
  readonly settings: Readonly<Ref<Settings>>
  /** 已从存储读取 */
  readonly loaded: Readonly<Ref<boolean>>
  /** 读取失败 */
  readonly loadFailed: Readonly<Ref<boolean>>
  /** 已读取或读取失败；之前显示的是默认值 */
  readonly ready: ComputedRef<boolean>
  /** 写入部分设置；失败返回 false */
  update(patch: Partial<Settings>): Promise<boolean>
}

let writeChain: Promise<unknown> = Promise.resolve()

function createSettings(): UseSettings {
  const baseSettings = shallowRef<Settings>(DEFAULT_SETTINGS)
  const pending = shallowRef<Array<{ id: number; patch: Partial<Settings>; resolvedWatchSeq?: number }>>([])
  const settings = computed(() =>
    pending.value.reduce<Settings>((acc, item) => ({ ...acc, ...item.patch }), baseSettings.value),
  )
  const loaded = ref(false)
  const loadFailed = ref(false)
  const ready = computed(() => loaded.value || loadFailed.value)
  let changed = false
  let nextPendingId = 0
  let watchSeq = 0

  const stopWatch = watchSettings((next) => {
    changed = true
    watchSeq += 1
    baseSettings.value = next
    loaded.value = true
    loadFailed.value = false
    if (pending.value.some((item) => item.resolvedWatchSeq !== undefined && item.resolvedWatchSeq < watchSeq)) {
      pending.value = pending.value.filter(
        (item) => item.resolvedWatchSeq === undefined || item.resolvedWatchSeq >= watchSeq,
      )
    }
  })
  onScopeDispose(stopWatch)

  getSettings().then(
    (value) => {
      if (!changed) baseSettings.value = value
      loaded.value = true
      loadFailed.value = false
    },
    () => {
      if (!loaded.value) loadFailed.value = true
    },
  )

  function update(patch: Partial<Settings>): Promise<boolean> {
    const id = ++nextPendingId
    const run = writeChain.then(async () => {
      const seqBefore = watchSeq
      const next = await updateSettings(patch)
      return { next, watched: watchSeq !== seqBefore }
    })
    writeChain = run.then(
      () => undefined,
      () => undefined,
    )
    pending.value = [...pending.value, { id, patch }]
    return run.then(
      ({ next, watched }) => {
        changed = true
        const baseAlreadyHasNext = (Object.keys(patch) as (keyof Settings)[]).every(
          (k) => baseSettings.value[k] === next[k],
        )
        if (!watched) {
          baseSettings.value = next
          pending.value = pending.value.filter((item) => item.id !== id)
        } else if (baseAlreadyHasNext) {
          pending.value = pending.value.filter((item) => item.id !== id)
        } else {
          const settledAtSeq = watchSeq
          pending.value = pending.value.map((item) =>
            item.id === id ? { ...item, resolvedWatchSeq: settledAtSeq } : item,
          )
        }
        loaded.value = true
        loadFailed.value = false
        return true
      },
      () => {
        pending.value = pending.value.filter((item) => item.id !== id)
        return false
      },
    )
  }

  return { settings, loaded, loadFailed, ready, update }
}

interface SharedSettings {
  readonly store: UseSettings
  readonly scope: EffectScope
  users: number
}

/** 页面内共用的一份设置 */
let shared: SharedSettings | undefined

/**
 * 读写扩展设置。同一页面内各处共用一份：只读一次存储、只注册一个监听，写入排在同一队列，不互相覆盖。
 * 最后一个使用者的作用域结束时停止监听，下次调用重新读取。须在组件 setup 或 effectScope 内调用
 */
export function useSettings(): UseSettings {
  if (!shared) {
    const scope = effectScope(true)
    shared = { store: scope.run(createSettings)!, scope, users: 0 }
  }
  const current = shared
  current.users += 1
  onScopeDispose(() => {
    current.users -= 1
    if (current.users > 0) return
    current.scope.stop()
    if (shared === current) shared = undefined
  })
  return current.store
}
