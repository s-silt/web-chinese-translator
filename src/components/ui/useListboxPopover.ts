import { computed, nextTick, onBeforeUnmount, ref, watch, type Ref } from 'vue'
import type { UiSelectOption } from './types'

export interface ListboxPopoverOptions {
  readonly root: Ref<HTMLElement | null | undefined>
  readonly anchor: Ref<HTMLElement | null | undefined>
  readonly list: Ref<HTMLElement | null | undefined>
  readonly open: Ref<boolean>
  readonly active: Ref<number>
  readonly disabled: () => boolean | undefined
  readonly onHide: () => void
  readonly ignoreOutside?: (target: EventTarget) => boolean
  readonly gap?: number
  readonly edge?: number
  readonly minHeight?: number
  readonly maxHeightCap?: number
  readonly minBelowForDown?: number
  readonly closeOnResize?: boolean
}

export function resolveListboxLabel(
  rawAttrs: Record<string, unknown>,
  trigger: { readonly labels?: NodeListOf<HTMLLabelElement> | null } | null | undefined,
  fallbackId: string,
): Record<string, string> {
  const { 'aria-labelledby': labelledBy, 'aria-label': label } = rawAttrs
  if (typeof labelledBy === 'string') return { 'aria-labelledby': labelledBy }
  if (typeof label === 'string') return { 'aria-label': label }
  const text = trigger?.labels?.[0]?.textContent?.trim()
  return text ? { 'aria-label': text } : { 'aria-labelledby': fallbackId }
}

export function findOptionByPrefix(
  options: readonly UiSelectOption[],
  activeIndex: number,
  prefix: string,
): number | undefined {
  for (let step = 1; step <= options.length; step++) {
    const idx = (activeIndex + step) % options.length
    if (options[idx]?.label.toLocaleLowerCase().startsWith(prefix)) return idx
  }
  return undefined
}

export function useListboxPopover(options: ListboxPopoverOptions) {
  const above = ref(false)
  const alignEnd = ref(false)
  const maxHeight = ref<string | undefined>(
    options.maxHeightCap !== undefined ? `${options.maxHeightCap}px` : undefined,
  )
  const gap = options.gap ?? 4
  const edge = options.edge ?? 8
  const minHeight = options.minHeight ?? 80

  function reveal(index = options.active.value): void {
    const child = options.list.value?.children[index] as HTMLElement | undefined
    child?.scrollIntoView?.({ block: 'nearest' })
  }

  function place(): void {
    const anchorEl = options.anchor.value
    const listEl = options.list.value
    if (!options.open.value || !anchorEl) return
    const rect = anchorEl.getBoundingClientRect()
    const below = window.innerHeight - rect.bottom - gap - edge
    const upper = rect.top - gap - edge
    if (options.minBelowForDown !== undefined) {
      above.value = below < options.minBelowForDown && upper > below
    } else if (listEl) {
      const needed = listEl.scrollHeight + listEl.offsetHeight - listEl.clientHeight
      above.value = needed > below && upper > below
    }
    const available = above.value ? upper : below
    const capped = options.maxHeightCap !== undefined ? Math.min(options.maxHeightCap, available) : available
    maxHeight.value = `${Math.max(minHeight, capped)}px`
    if (listEl) alignEnd.value = rect.left + listEl.offsetWidth > window.innerWidth - edge
    if (options.minBelowForDown === undefined) reveal()
  }

  function onOutside(event: Event): void {
    const target = event.target
    if (!(target instanceof Node) || options.root.value?.contains(target)) return
    if (options.ignoreOutside?.(target)) {
      event.preventDefault()
      return
    }
    options.onHide()
  }

  function syncListeners(active: boolean): void {
    const method = active ? 'addEventListener' : 'removeEventListener'
    document[method]('pointerdown', onOutside, true)
    if (options.closeOnResize) window[method]('resize', options.onHide)
  }

  watch(options.disabled, (disabled) => {
    if (disabled) options.onHide()
  })

  onBeforeUnmount(() => {
    syncListeners(false)
  })

  return { above, alignEnd, maxHeight, place, reveal, syncListeners }
}

export function useSelectCombobox(options: {
  readonly root: Ref<HTMLElement | undefined>
  readonly trigger: Ref<HTMLButtonElement | undefined>
  readonly list: Ref<HTMLElement | undefined>
  readonly props: {
    readonly modelValue?: string
    readonly options: readonly UiSelectOption[]
    readonly disabled?: boolean
  }
  readonly onSelect: (value: string) => void
}) {
  const open = ref(false)
  const active = ref(0)
  const keyboard = ref(false)
  const selectedIndex = computed(() => options.props.options.findIndex((o) => o.value === options.props.modelValue))
  let typed = ''
  let timer: ReturnType<typeof setTimeout> | undefined
  const clamp = (i: number) => Math.min(Math.max(i, 0), options.props.options.length - 1)

  const popover = useListboxPopover({
    root: options.root,
    anchor: options.trigger,
    list: options.list,
    open,
    active,
    disabled: () => options.props.disabled,
    onHide: hide,
    ignoreOutside: (target) => target instanceof Element && target.closest('label')?.control === options.trigger.value,
  })

  function show(index: number, byKey: boolean): void {
    if (open.value || options.props.disabled || options.props.options.length === 0) return
    open.value = true
    active.value = clamp(index)
    keyboard.value = byKey
    options.trigger.value?.focus({ preventScroll: true })
    popover.syncListeners(true)
    void nextTick(popover.place)
  }

  function hide(): void {
    if (!open.value) return
    open.value = false
    popover.syncListeners(false)
  }

  function choose(index: number): void {
    const opt = options.props.options[index]
    hide()
    if (opt && opt.value !== options.props.modelValue) options.onSelect(opt.value)
  }

  function activate(index: number, byKey: boolean): void {
    active.value = clamp(index)
    keyboard.value = byKey
    if (byKey) void nextTick(() => popover.reveal())
  }

  function onKeydown(e: KeyboardEvent): void {
    if (e.isComposing) return
    const { key, altKey, ctrlKey, metaKey } = e
    const last = options.props.options.length - 1
    if (key.length === 1 && key !== ' ' && !altKey && !ctrlKey && !metaKey) {
      e.preventDefault()
      show(selectedIndex.value, true)
      clearTimeout(timer)
      timer = setTimeout(() => {
        typed = ''
      }, 500)
      typed += key.toLocaleLowerCase()
      const c0 = typed.charAt(0)
      const hit =
        findOptionByPrefix(options.props.options, active.value, typed) ??
        ([...typed].every((c) => c === c0) ? findOptionByPrefix(options.props.options, active.value, c0) : undefined)
      if (hit === undefined) typed = ''
      else activate(hit, true)
    } else if (!open.value) {
      const idx =
        key === 'Home'
          ? 0
          : key === 'End'
            ? last
            : ['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(key)
              ? selectedIndex.value
              : undefined
      if (idx !== undefined) {
        e.preventDefault()
        show(idx, true)
      }
    } else if (key === 'Tab') {
      choose(active.value)
    } else if (key === 'Escape') {
      e.stopPropagation()
      e.preventDefault()
      hide()
    } else if (key === 'Enter' || key === ' ' || (key === 'ArrowUp' && altKey)) {
      e.preventDefault()
      choose(active.value)
    } else {
      const a = active.value
      const moves: Record<string, number> = {
        ArrowDown: a + 1,
        ArrowUp: a - 1,
        PageDown: a + 10,
        PageUp: a - 10,
        Home: 0,
        End: last,
      }
      if (key in moves) {
        e.preventDefault()
        activate(moves[key]!, true)
      }
    }
  }

  onBeforeUnmount(() => clearTimeout(timer))

  return {
    open,
    active,
    keyboard,
    selectedIndex,
    above: popover.above,
    alignEnd: popover.alignEnd,
    maxHeight: popover.maxHeight,
    show,
    hide,
    choose,
    activate,
    onKeydown,
  }
}
