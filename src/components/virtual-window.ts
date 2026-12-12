export interface VirtualRange {
  readonly start: number
  readonly end: number
}
export type VirtualWindowItem<T> =
  | { readonly kind: 'row'; readonly index: number; readonly data: T }
  | { readonly kind: 'gap'; readonly key: symbol; readonly height: number }

const before = Symbol('before'),
  after = Symbol('after')
const beforePin = Symbol('before-pin'),
  afterPin = Symbol('after-pin')

export function virtualRange(
  count: number,
  scrollTop: number,
  viewport: number,
  height: number,
  overscan = 6,
): VirtualRange {
  const visible = Math.ceil(viewport / height) + 1
  const first = Math.min(Math.floor(Math.max(0, scrollTop) / height), Math.max(0, count - visible))
  return { start: Math.max(0, first - overscan), end: Math.min(count, first + visible + overscan) }
}

export function virtualItems<T>(
  source: readonly T[],
  range: VirtualRange,
  height: number,
  pin?: number,
): VirtualWindowItem<T>[] {
  const { start, end } = range
  const inside = Array.from({ length: end - start }, (_, i) => start + i)
  const outside =
    pin === undefined || (pin >= start && pin < end)
      ? []
      : [pin - 1, pin, pin + 1].filter((i) => i >= 0 && i < source.length && (i < start || i >= end))
  const indexes = pin !== undefined && pin < start ? [...outside, ...inside] : [...inside, ...outside]
  const middle = pin !== undefined && pin < start ? afterPin : beforePin
  const items: VirtualWindowItem<T>[] = []
  let next = 0
  for (const index of indexes) {
    if (index > next) items.push({ kind: 'gap', key: next === 0 ? before : middle, height: (index - next) * height })
    items.push({ kind: 'row', index, data: source[index]! })
    next = index + 1
  }
  if (source.length > next) items.push({ kind: 'gap', key: after, height: (source.length - next) * height })
  return items
}
