import {
  computed,
  onScopeDispose,
  ref,
  shallowRef,
  toValue,
  watch,
  type ComputedRef,
  type MaybeRefOrGetter,
  type Ref,
} from 'vue'
import { browser } from 'wxt/browser'
import { downloadText } from '../../components/download'
import { createToastSource } from '../../components/toast'
import {
  BUILTIN_DICTIONARY_META,
  hostMatchPattern,
  type DictionaryCategory,
} from '../../translation/dictionaries/index'
import {
  LIMITS,
  getCustomDictionaries,
  newCustomDictionaryId,
  normalizeDictionaryHost,
  parseDictionaryHostInput,
  parseDictionaryJson,
  parseEntryLines,
  serializeDictionary,
  serializeEntryLines,
  setCustomDictionaries,
  stripInvalidEntryLines,
  watchCustomDictionaries,
  type CustomDictionary,
  type InvalidEntryLine,
} from '../../translation/custom-dictionaries'
import { watchTranslationConfig, type TranslationConfig } from '../../translation/config'
import type { TranslationConfigPatch } from '../../translation/messages'
import { sendTranslationMessage } from '../../translation/client'

export interface BuiltinRow {
  readonly id: string
  readonly label: string
  readonly hosts: string
  readonly category: DictionaryCategory
  readonly enabled: boolean
  /** 域名不在安装期权限里且尚未授权：打开开关时申请 */
  readonly needsAccess: boolean
}

export interface CustomRow {
  readonly id: string
  readonly label: string
  readonly hosts: string
  readonly entryCount: number
  readonly enabled: boolean
}

export interface UseCustomDictionaries {
  readonly ready: Readonly<Ref<boolean>>
  readonly busy: Readonly<Ref<boolean>>
  readonly loadFailed: Readonly<Ref<boolean>>
  readonly builtins: ComputedRef<BuiltinRow[]>
  readonly custom: Readonly<Ref<CustomDictionary[]>>
  readonly editing: Ref<string | 'new' | undefined>
  readonly draftLabel: Ref<string>
  readonly draftHosts: Ref<string>
  readonly draftEntries: Ref<string>
  readonly importedPendingSave: Readonly<Ref<boolean>>
  readonly invalidEntryLines: ComputedRef<readonly InvalidEntryLine[]>
  setBuiltin(id: string, enabled: boolean): Promise<void>
  setCustomEnabled(id: string, enabled: boolean): Promise<void>
  startNew(): void
  startEdit(dictionary: CustomDictionary): void
  cancelEdit(): void
  normalizeDraftHosts(): void
  stripInvalidLines(): void
  fillExampleEntries(exampleText: string): void
  saveDraft(): Promise<void>
  removeDictionary(id: string): Promise<void>
  exportDictionary(dictionary: CustomDictionary): void
  importFile(file: Blob & { readonly name?: string }): Promise<boolean>
}

const EXPORT_NAME = 'custom-dictionary.json'

async function requestOrigins(hosts: readonly string[]): Promise<boolean> {
  if (hosts.length === 0) return true
  try {
    return await browser.permissions.request({ origins: hosts.map(hostMatchPattern) })
  } catch {
    return false
  }
}

/** 尚未获得站点权限的 optionalHost 词典 id；已授「所有网站」时为空 */
async function optionalWithoutAccess(): Promise<ReadonlySet<string>> {
  const optional = BUILTIN_DICTIONARY_META.filter((d) => d.optionalHost === true)
  const granted = await Promise.all(
    optional.map(async (d) => {
      try {
        return await browser.permissions.contains({ origins: d.hosts.map(hostMatchPattern) })
      } catch {
        return false
      }
    }),
  )
  return new Set(optional.filter((_, index) => !granted[index]).map((d) => d.id))
}

export function useCustomDictionaries(active: MaybeRefOrGetter<boolean> = true): UseCustomDictionaries {
  const ready = ref(false)
  const busy = ref(false)
  const loadFailed = ref(false)
  const disabledBuiltins = ref<readonly string[]>([])
  const withoutAccess = shallowRef<ReadonlySet<string>>(new Set())
  const custom = shallowRef<CustomDictionary[]>([])
  const editing = ref<string | 'new' | undefined>()
  const draftLabel = ref('')
  const draftHosts = ref('')
  const draftEntries = ref('')
  const importedPendingSave = ref(false)
  const invalidEntryLines = computed<readonly InvalidEntryLine[]>(
    () => parseEntryLines(draftEntries.value).invalidLines,
  )
  const toast = createToastSource()
  let changed = false
  let configChanged = false
  let importSeq = 0
  let draftSeq = 0
  let draftBase:
    | { readonly id: string; readonly label: string; readonly hosts: readonly string[]; readonly entriesText: string }
    | undefined

  async function withDictLock<T>(task: () => Promise<T>): Promise<T> {
    const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined
    return typeof locks?.request === 'function' ? await locks.request('wt:custom-dictionaries', task) : task()
  }

  const readBaseDictionaries = async (): Promise<readonly CustomDictionary[] | undefined> => {
    try {
      const list = await getCustomDictionaries()
      loadFailed.value = false
      custom.value = list
      return list
    } catch {
      toast.show('danger', 'readFailed')
      return undefined
    }
  }

  const builtins = computed<BuiltinRow[]>(() =>
    BUILTIN_DICTIONARY_META.map((d) => {
      const needsAccess = withoutAccess.value.has(d.id)
      return {
        id: d.id,
        label: d.label,
        hosts: d.hosts.join(', '),
        category: d.category,
        enabled: !needsAccess && !disabledBuiltins.value.includes(d.id),
        needsAccess,
      }
    }),
  )

  const isActive = (): boolean => toValue(active)
  let accessSeq = 0
  let disposed = false

  // 权限可能在浏览器的扩展管理页里改动：分区可见且页面重新可见时再查一次
  const refreshAccess = (): void => {
    if (disposed || !isActive() || document.visibilityState === 'hidden') return
    const seq = ++accessSeq
    void optionalWithoutAccess().then((next) => {
      if (disposed || seq !== accessSeq) return
      withoutAccess.value = next
    })
  }
  const stopActiveWatch = watch(
    isActive,
    (visible) => {
      if (visible) refreshAccess()
    },
    { immediate: true },
  )
  document.addEventListener('visibilitychange', refreshAccess)

  const stopWatch = watchCustomDictionaries((next) => {
    changed = true
    loadFailed.value = false
    custom.value = next
  })
  const stopConfigWatch = watchTranslationConfig((next) => {
    configChanged = true
    disabledBuiltins.value = next.disabledDictionaries
  })
  onScopeDispose(() => {
    disposed = true
    accessSeq += 1
    stopActiveWatch()
    stopWatch()
    stopConfigWatch()
    document.removeEventListener('visibilitychange', refreshAccess)
  })

  Promise.all([
    sendTranslationMessage({ type: 'wt:get-config' }).catch(() => undefined),
    getCustomDictionaries().catch(() => undefined),
  ]).then(([reply, stored]) => {
    if (disposed) return
    if (reply?.ok && reply.config !== undefined) {
      if (!configChanged) disabledBuiltins.value = reply.config.disabledDictionaries
    }
    if (stored === undefined && !changed) loadFailed.value = true
    else if (stored !== undefined && !changed) custom.value = stored
    ready.value = true
  })

  async function saveConfigPatch(patch: TranslationConfigPatch): Promise<TranslationConfig | undefined> {
    const reply = await sendTranslationMessage({ type: 'wt:save-config', patch }).catch(() => undefined)
    return reply?.ok === true ? reply.config : undefined
  }

  async function setBuiltin(id: string, enabled: boolean): Promise<void> {
    if (busy.value) return
    const dictionary = BUILTIN_DICTIONARY_META.find((d) => d.id === id)
    if (dictionary === undefined) return
    busy.value = true
    try {
      if (enabled && !(await requestOrigins(dictionary.hosts))) {
        toast.show('danger', 'wtPermissionDenied')
        return
      }
      if (enabled && withoutAccess.value.has(id)) {
        accessSeq += 1
        const next = new Set(withoutAccess.value)
        next.delete(id)
        withoutAccess.value = next
      }
      await withDictLock(async () => {
        const latest = await sendTranslationMessage({ type: 'wt:get-config' }).catch(() => undefined)
        if (!latest?.ok || latest.config === undefined) {
          toast.show('danger', 'readFailed')
          return
        }
        const disabled = latest.config.disabledDictionaries.filter((x) => x !== id)
        const next = enabled ? disabled : [...disabled, id]
        const saved = await saveConfigPatch({ disabledDictionaries: next })
        if (saved === undefined) {
          toast.show('danger', 'saveFailed')
          return
        }
        disabledBuiltins.value = saved.disabledDictionaries
      })
    } finally {
      busy.value = false
    }
  }

  async function persist(next: readonly CustomDictionary[]): Promise<boolean> {
    try {
      const stored = await setCustomDictionaries(next)
      changed = true
      custom.value = stored
      loadFailed.value = false
      return true
    } catch {
      toast.show('danger', 'saveFailed')
      return false
    }
  }

  async function setCustomEnabled(id: string, enabled: boolean): Promise<void> {
    if (busy.value) return
    const dictionary = custom.value.find((d) => d.id === id)
    if (dictionary === undefined) return
    busy.value = true
    try {
      if (enabled && !(await requestOrigins(dictionary.hosts))) {
        toast.show('danger', 'wtPermissionDenied')
        return
      }
      await withDictLock(async () => {
        const latest = await readBaseDictionaries()
        if (latest === undefined) return
        const current = latest.find((d) => d.id === id)
        if (current === undefined) return
        if (
          enabled &&
          (current.hosts.length !== dictionary.hosts.length || current.hosts.some((h, i) => h !== dictionary.hosts[i]))
        ) {
          toast.show('danger', 'saveFailed')
          return
        }
        await persist(latest.map((d) => (d.id === id ? { ...d, enabled } : d)))
      })
    } finally {
      busy.value = false
    }
  }

  function startNew(): void {
    importSeq += 1
    draftSeq += 1
    draftBase = undefined
    importedPendingSave.value = false
    editing.value = 'new'
    draftLabel.value = ''
    draftHosts.value = ''
    draftEntries.value = ''
  }

  function startEdit(dictionary: CustomDictionary): void {
    importSeq += 1
    draftSeq += 1
    const entriesText = serializeEntryLines(dictionary.entries)
    draftBase = { id: dictionary.id, label: dictionary.label, hosts: [...dictionary.hosts], entriesText }
    importedPendingSave.value = false
    editing.value = dictionary.id
    draftLabel.value = dictionary.label
    draftHosts.value = dictionary.hosts.join(', ')
    draftEntries.value = entriesText
  }

  function clearDraft(): void {
    draftSeq += 1
    draftBase = undefined
    importedPendingSave.value = false
    editing.value = undefined
    draftLabel.value = ''
    draftHosts.value = ''
    draftEntries.value = ''
  }

  function cancelEdit(): void {
    importSeq += 1
    clearDraft()
  }

  function normalizeDraftHosts(): void {
    const tokens = draftHosts.value.split(/[\s,，、;；]+/).filter((t) => t !== '')
    if (tokens.length === 0) return
    if (tokens.every((token) => normalizeDictionaryHost(token) !== '')) {
      draftHosts.value = parseDictionaryHostInput(draftHosts.value).join(', ')
    }
  }

  function stripInvalidLines(): void {
    draftEntries.value = stripInvalidEntryLines(draftEntries.value)
  }

  function fillExampleEntries(exampleText: string): void {
    const trimmed = draftEntries.value.trim()
    draftEntries.value = trimmed === '' ? exampleText : `${draftEntries.value.replace(/\s+$/, '')}\n${exampleText}`
  }

  async function saveDraft(): Promise<void> {
    if (busy.value || editing.value === undefined) return
    const label = draftLabel.value.trim()
    const hosts = parseDictionaryHostInput(draftHosts.value)
    const { entries, invalid } = parseEntryLines(draftEntries.value)
    if (
      label === '' ||
      hosts.length === 0 ||
      hosts.length > LIMITS.hosts ||
      Object.keys(entries).length > LIMITS.entries
    ) {
      toast.show('danger', 'wtDictionaryLimit')
      return
    }
    if (invalid.length > 0) {
      toast.show('danger', 'wtDictionaryInvalidLines', { count: invalid.length })
      return
    }
    const targetId = editing.value
    const startSnap = { label: draftLabel.value, hosts: draftHosts.value, entries: draftEntries.value }
    const rawEntriesText = startSnap.entries
    const baseSnapshot = draftBase
    const startDraftSeq = draftSeq
    const existingBefore = custom.value.find((d) => d.id === targetId)
    if (existingBefore === undefined && custom.value.length >= LIMITS.dictionaries) {
      toast.show('danger', 'wtDictionaryLimit')
      return
    }
    busy.value = true
    try {
      if (!(await requestOrigins(hosts))) {
        toast.show('danger', 'wtPermissionDenied')
        return
      }
      await withDictLock(async () => {
        const latest = await readBaseDictionaries()
        if (latest === undefined) return
        const existing = targetId === 'new' ? undefined : latest.find((d) => d.id === targetId)
        if (targetId !== 'new' && existing === undefined) {
          toast.show('danger', 'saveFailed')
          return
        }
        if (existing === undefined && latest.length >= LIMITS.dictionaries) {
          toast.show('danger', 'wtDictionaryLimit')
          return
        }
        let nextLabel = label
        let nextHosts = hosts
        let nextEntries = entries
        if (existing !== undefined && baseSnapshot?.id === targetId) {
          const sameHosts = (a: readonly string[], b: readonly string[]) =>
            a.length === b.length && a.every((v, i) => v === b[i])
          if (label === baseSnapshot.label) nextLabel = existing.label
          else if (existing.label !== baseSnapshot.label) {
            toast.show('danger', 'saveFailed')
            return
          }
          if (sameHosts(hosts, baseSnapshot.hosts)) nextHosts = [...existing.hosts]
          else if (!sameHosts(existing.hosts, baseSnapshot.hosts)) {
            toast.show('danger', 'saveFailed')
            return
          }
          const latestEntriesText = serializeEntryLines(existing.entries)
          if (rawEntriesText === baseSnapshot.entriesText) nextEntries = existing.entries
          else if (latestEntriesText !== baseSnapshot.entriesText) {
            toast.show('danger', 'saveFailed')
            return
          }
        }
        const next: CustomDictionary = {
          id: existing?.id ?? newCustomDictionaryId(),
          label: nextLabel,
          hosts: nextHosts,
          entries: nextEntries,
          enabled: existing?.enabled ?? true,
        }
        const list = existing === undefined ? [...latest, next] : latest.map((d) => (d.id === existing.id ? next : d))
        if (list.length > LIMITS.dictionaries) {
          toast.show('danger', 'wtDictionaryLimit')
          return
        }
        if (await persist(list)) {
          if (editing.value === targetId && draftSeq === startDraftSeq) {
            if (
              draftLabel.value === startSnap.label &&
              draftHosts.value === startSnap.hosts &&
              draftEntries.value === startSnap.entries
            )
              clearDraft()
            else {
              editing.value = next.id
              draftBase = {
                id: next.id,
                label: next.label,
                hosts: [...next.hosts],
                entriesText: serializeEntryLines(next.entries),
              }
            }
          }
          toast.show('success', 'wtDictionarySaved')
        }
      })
    } finally {
      busy.value = false
    }
  }

  async function removeDictionary(id: string): Promise<void> {
    if (busy.value) return
    busy.value = true
    try {
      await withDictLock(async () => {
        const latest = await readBaseDictionaries()
        if (latest === undefined) return
        if (await persist(latest.filter((d) => d.id !== id))) {
          if (editing.value === id) clearDraft()
        }
      })
    } finally {
      busy.value = false
    }
  }

  function exportDictionary(dictionary: CustomDictionary): void {
    downloadText(EXPORT_NAME, serializeDictionary(dictionary))
  }

  async function importFile(file: Blob & { readonly name?: string }): Promise<boolean> {
    if (editing.value !== undefined) return false
    const seq = ++importSeq
    const snap = {
      editing: editing.value,
      seq: draftSeq,
      label: draftLabel.value,
      hosts: draftHosts.value,
      entries: draftEntries.value,
    }
    let text: string
    try {
      text = await file.text()
    } catch {
      if (seq === importSeq) toast.show('danger', 'invalidFormat')
      return false
    }
    if (
      seq !== importSeq ||
      draftSeq !== snap.seq ||
      editing.value !== snap.editing ||
      draftLabel.value !== snap.label ||
      draftHosts.value !== snap.hosts ||
      draftEntries.value !== snap.entries
    )
      return false
    const draft = parseDictionaryJson(text, typeof file.name === 'string' ? file.name : undefined)
    if (draft === undefined) {
      toast.show('danger', 'invalidFormat')
      return false
    }
    draftSeq += 1
    draftBase = undefined
    importedPendingSave.value = true
    editing.value = 'new'
    draftLabel.value = draft.label
    draftHosts.value = draft.hosts.join(', ')
    draftEntries.value = serializeEntryLines(draft.entries)
    return true
  }

  return {
    ready,
    busy,
    loadFailed,
    builtins,
    custom,
    editing,
    draftLabel,
    draftHosts,
    draftEntries,
    importedPendingSave,
    invalidEntryLines,
    setBuiltin,
    setCustomEnabled,
    startNew,
    startEdit,
    cancelEdit,
    normalizeDraftHosts,
    stripInvalidLines,
    fillExampleEntries,
    saveDraft,
    removeDictionary,
    exportDictionary,
    importFile,
  }
}
