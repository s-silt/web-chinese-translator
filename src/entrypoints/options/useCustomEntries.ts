import { computed, onScopeDispose, ref, shallowRef, type ComputedRef, type Ref } from 'vue'
import { downloadText } from '../../components/download'
import { createToastSource } from '../../components/toast'
import type { MessageKey } from '../../i18n'
import {
  EXPORT_FILE_NAME,
  addEntry,
  editEntry,
  filterEntries,
  mergeEntries,
  normalizeEntry,
  parseCustomEntriesJson,
  previewImport,
  removeEntry,
  serializeEntries,
  type EntryEditResult,
  type EntryPair,
  type ImportPreview,
} from '../../shared/custom-entries'
import { getCustomEntries, setCustomEntries, watchCustomEntries, type CustomEntries } from '../../shared/settings'
import { sendToBackground } from '../../shared/tab-messages'

export interface UseCustomEntries {
  readonly entries: Readonly<Ref<CustomEntries>>
  /** 搜索词 */
  readonly query: Ref<string>
  /** 筛选后的词条，新添加的在前 */
  readonly rows: ComputedRef<EntryPair[]>
  readonly total: ComputedRef<number>
  /** 读取存储失败、之后也没收到词条：列表为空时显示加载失败 */
  readonly loadFailed: Readonly<Ref<boolean>>
  /** 列表行的键：改原文后沿用原来的键，同一行就地更新，焦点与同行未提交的输入都保留 */
  rowKey(source: string): number
  add(source: string, target: string): Promise<boolean>
  edit(original: string, source: string, target: string): Promise<boolean>
  remove(source: string): Promise<boolean>
  importText(text: string): Promise<boolean>
  importFile(file: Blob): Promise<boolean>
  /** 待确认导入的预览；没有待确认导入时为 undefined。随词条变化实时重算 */
  readonly importPreview: ComputedRef<ImportPreview | undefined>
  /** 确认导入：overwrite 为 false 时只写入新增词条 */
  confirmImport(overwrite: boolean): Promise<boolean>
  cancelImport(): void
  exportFile(): void
}

const RESULT_MESSAGE: Readonly<Record<'invalid' | 'exists', MessageKey>> = {
  invalid: 'invalidFormat',
  exists: 'exists',
}

/** 请后台通知已打开的 GitHub 页面重新读取词条；失败时这些页面刷新后才用上新词条 */
function notifySaved(): void {
  sendToBackground({ type: 'gcn:custom-entries-saved' }).catch(() => undefined)
}

/**
 * 自定义词条管理。操作结果（已导入、已存在、格式错误、保存失败、读取失败）在页面顶部提示。
 * 须在组件 setup 或 effectScope 内调用
 */
export function useCustomEntries(): UseCustomEntries {
  const entries = shallowRef<CustomEntries>({})
  const query = ref('')
  const loadFailed = ref(false)
  const toast = createToastSource()
  /** 已解析、待用户确认的导入内容 */
  const pending = shallowRef<CustomEntries>()
  let changed = false
  let loaded = false
  let initialSettled = false
  let watchVersion = 0
  let importSeq = 0

  const rowIds = new Map<string, number>()
  const activeRenames = new Set<string>()
  let nextRowId = 0
  let writeQueue: Promise<unknown> = Promise.resolve()

  async function withStorageLock<T>(task: () => Promise<T>): Promise<T> {
    const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined
    return typeof locks?.request === 'function' ? await locks.request('gcn:custom-entries', task) : task()
  }

  function pruneRowIds(next: CustomEntries): void {
    for (const key of rowIds.keys()) {
      if (!Object.hasOwn(next, key) && !activeRenames.has(key)) rowIds.delete(key)
    }
  }

  function enqueueWrite(task: () => Promise<boolean>): Promise<boolean> {
    const run = () => withStorageLock(task)
    const next = writeQueue.then(run, run)
    writeQueue = next
    return next
  }

  const stopWatch = watchCustomEntries((next) => {
    changed = true
    loaded = true
    initialSettled = true
    watchVersion += 1
    loadFailed.value = false
    entries.value = next
    pruneRowIds(next)
  })
  onScopeDispose(stopWatch)

  getCustomEntries().then(
    (value) => {
      if (initialSettled) return
      initialSettled = true
      loaded = true
      if (!changed) {
        entries.value = value
        pruneRowIds(value)
      }
    },
    () => {
      if (initialSettled) return
      initialSettled = true
      if (!changed) loadFailed.value = true
    },
  )

  const rows = computed(() => filterEntries(entries.value, query.value))
  const total = computed(() => Object.keys(entries.value).length)
  const importPreview = computed<ImportPreview | undefined>(() =>
    pending.value === undefined ? undefined : previewImport(entries.value, pending.value),
  )

  function rowKey(source: string): number {
    let id = rowIds.get(source)
    if (id === undefined) {
      id = nextRowId++
      rowIds.set(source, id)
    }
    return id
  }

  async function readBase(): Promise<CustomEntries | undefined> {
    try {
      const value = await getCustomEntries()
      loaded = true
      initialSettled = true
      loadFailed.value = false
      entries.value = value
      pruneRowIds(value)
      return value
    } catch {
      if (!loaded && loadFailed.value) return entries.value
      toast.show('danger', 'readFailed')
      return undefined
    }
  }

  async function save(next: CustomEntries): Promise<boolean> {
    try {
      const stored = await setCustomEntries(next)
      changed = true
      loaded = true
      initialSettled = true
      entries.value = stored
      pruneRowIds(stored)
      loadFailed.value = false
      notifySaved()
      return true
    } catch {
      toast.show('danger', 'saveFailed')
      return false
    }
  }

  async function apply(result: EntryEditResult): Promise<boolean> {
    if (!result.ok) {
      toast.show('danger', RESULT_MESSAGE[result.reason])
      return false
    }
    toast.clear()
    return save(result.entries)
  }

  function add(source: string, target: string): Promise<boolean> {
    return enqueueWrite(async () => {
      const base = await readBase()
      return base === undefined ? false : apply(addEntry(base, source, target))
    })
  }

  function edit(original: string, source: string, target: string): Promise<boolean> {
    return enqueueWrite(async () => {
      const base = await readBase()
      if (base === undefined) return false
      const result = editEntry(base, original, source, target)
      const renamed = result.ok ? normalizeEntry(source, target)?.[0] : undefined
      if (renamed === undefined || renamed === original) return apply(result)
      // 保存期间新旧原文共用一个键：保存前（列表仍是原文）、保存后（列表换成新原文）渲染的都是原来那一行
      activeRenames.add(original)
      activeRenames.add(renamed)
      rowIds.set(renamed, rowKey(original))
      try {
        const saved = await apply(result)
        rowIds.delete(saved ? original : renamed)
        return saved
      } finally {
        activeRenames.delete(original)
        activeRenames.delete(renamed)
        pruneRowIds(entries.value)
      }
    })
  }

  function remove(source: string): Promise<boolean> {
    return enqueueWrite(async () => {
      toast.clear()
      const base = await readBase()
      return base === undefined ? false : save(removeEntry(base, source))
    })
  }

  /** 解析导入文件：全部与现有相同时直接提示，否则进入待确认预览，不写存储 */
  async function importText(text: string): Promise<boolean> {
    const seq = ++importSeq
    // 开始处理新文件即作废上一轮预览
    pending.value = undefined
    const imported = parseCustomEntriesJson(text)
    if (!imported) {
      toast.show('danger', 'invalidFormat')
      return false
    }
    let preview = previewImport(entries.value, imported)
    if (preview.added.length === 0 && preview.changed.length === 0) {
      const verBefore = watchVersion
      let latest: CustomEntries | undefined
      try {
        latest = await getCustomEntries()
      } catch {
        if (seq !== importSeq) return false
        if (!loaded && loadFailed.value) latest = entries.value
        else {
          toast.show('danger', 'readFailed')
          return false
        }
      }
      if (seq !== importSeq) return false
      const currentBase = watchVersion === verBefore ? latest : entries.value
      preview = previewImport(currentBase, imported)
      if (preview.added.length === 0 && preview.changed.length === 0) {
        toast.show('success', 'importNothing', { count: preview.unchanged })
        return true
      }
      if (watchVersion === verBefore) {
        entries.value = currentBase
        pruneRowIds(currentBase)
      }
    }
    pending.value = imported
    toast.clear()
    return true
  }

  async function confirmImport(overwrite: boolean): Promise<boolean> {
    const current = pending.value
    if (current === undefined) return false
    const seq = importSeq
    return enqueueWrite(async () => {
      if (pending.value !== current) return false
      const base = await readBase()
      if (base === undefined || pending.value !== current) return false
      // 按确认这一刻的词条算条数：保存后 entries 已是合并结果，再算会全部相同
      const preview = previewImport(base, current)
      if (!(await save(mergeEntries(base, current, overwrite)))) return false
      if (pending.value === current) pending.value = undefined
      if (seq === importSeq) {
        toast.show('success', 'imported', {
          count: overwrite ? preview.added.length + preview.changed.length : preview.added.length,
        })
      }
      return true
    })
  }

  function cancelImport(): void {
    importSeq += 1
    pending.value = undefined
    toast.clear()
  }

  async function importFile(file: Blob): Promise<boolean> {
    const seq = ++importSeq
    pending.value = undefined
    let text: string
    try {
      text = await file.text()
    } catch {
      if (seq === importSeq) toast.show('danger', 'readFailed')
      return false
    }
    if (seq !== importSeq) return false
    return importText(text)
  }

  function exportFile(): void {
    downloadText(EXPORT_FILE_NAME, serializeEntries(entries.value))
  }

  return {
    entries,
    query,
    rows,
    total,
    loadFailed,
    rowKey,
    add,
    edit,
    remove,
    importText,
    importFile,
    importPreview,
    confirmImport,
    cancelImport,
    exportFile,
  }
}
