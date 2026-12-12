import { isNativeField } from '../shared/editor-surface'
import { canTranslateFixedFormAttributes, createSurfaceCheck, isExcludedChild, isExcludedElement } from './sites'
import { runTaskSlices } from './live-task-scheduler'

export interface WalkerJob {
  root: Node
  walker: TreeWalker
  rootPending: boolean
  skipChildren: boolean
}

export interface DomScanner {
  queue(root: Node): void
  expedite(root: Element, immediate?: boolean): void
  cancel(): void
  readonly busy: boolean
}

const ROOT_CAP = 500
const NODES_PER_TASK = 200
const TASK_MS = 8
const WRITES_PER_TASK = 20

function isPrunedElement(element: Element): boolean {
  return isExcludedElement(element) && !canTranslateFixedFormAttributes(element)
}

export function createDomScanner(options: {
  /** 返回本轮安排的写入尝试数，包含交给 flushWrites 提交的暂存写入。 */
  visitText: (node: Text) => number
  visitElement?: (node: Element) => number
  onIdle?: () => void
  /** 每个扫描时间片结束时提交暂存写入，先于 onIdle。 */
  flushWrites?: () => void
  stepMs?: number
  nodesPerTask?: number
  writesPerTask?: number
}): DomScanner {
  const roots: WalkerJob[] = []
  const overlays: WalkerJob[] = []
  let queuedOverlays: Set<Element> | undefined
  let current: WalkerJob | undefined
  let tasks = new AbortController()
  const scheduled = new Set<'user-visible' | 'background'>()
  let draining = false
  let openParents = new WeakSet<Element>()
  let checkSurface = createSurfaceCheck()

  const stepMs = options.stepMs ?? TASK_MS
  const nodesPerTask = options.nodesPerTask ?? NODES_PER_TASK
  const writesPerTask = options.writesPerTask ?? WRITES_PER_TASK

  function filterNode(node: Node): number {
    const parent = node.parentElement
    if (node instanceof Element) {
      const excluded = parent && openParents.has(parent) ? isExcludedChild(node) : checkSurface(node)
      if (!excluded) openParents.add(node)
      else if (!isNativeField(node) || !canTranslateFixedFormAttributes(node)) return NodeFilter.FILTER_REJECT
    } else if (node instanceof Text) {
      if (!parent) return NodeFilter.FILTER_REJECT
      if (openParents.has(parent)) {
        if (node.assignedSlot && checkSurface(node.assignedSlot)) return NodeFilter.FILTER_REJECT
      } else if (checkSurface(parent, node)) return NodeFilter.FILTER_REJECT
    }
    return NodeFilter.FILTER_ACCEPT
  }

  function processNode(node: Node): number {
    if (node instanceof Text) return options.visitText(node)
    if (node instanceof Element) {
      // open shadow root：host 未被排除则另起一个扫描任务；closed 拿不到引用，静默跳过
      const shadow = node.shadowRoot
      if (shadow !== null && !isExcludedElement(node)) queueRoot(shadow)
      return options.visitElement?.(node) ?? 0
    }
    return 0
  }

  function makeJob(root: Node): WalkerJob {
    return {
      root,
      // Count rejected siblings against the slice budget too. A filtered nextNode() can
      // otherwise inspect an entire row of excluded subtrees before returning to the caller.
      walker: document.createTreeWalker(root, NodeFilter.SHOW_ALL),
      rootPending: true,
      skipChildren: false,
    }
  }

  function nextNode(job: WalkerJob): Node | null {
    if (job.rootPending) {
      job.rootPending = false
      return job.root
    }
    const { walker } = job
    if (!job.skipChildren) return walker.nextNode()
    while (walker.currentNode !== job.root) {
      const sibling = walker.nextSibling()
      if (sibling) return sibling
      if (!walker.parentNode()) break
    }
    return null
  }

  function drain(overlay: boolean, only?: WalkerJob): void {
    draining = true
    try {
      drainJobs(overlay, only)
    } finally {
      draining = false
    }
  }

  function drainJobs(overlay: boolean, only?: WalkerJob): void {
    const { signal } = tasks
    const started = performance.now()
    // A framework may reparent the cursor or take ownership between task slices.
    openParents = new WeakSet()
    checkSurface = createSurfaceCheck()
    let checked: WalkerJob | undefined
    let visited = 0
    let writes = 0
    while (
      !signal.aborted &&
      visited < nodesPerTask &&
      writes < writesPerTask &&
      (visited === 0 || performance.now() - started < stepMs)
    ) {
      const job = overlay ? overlays[0] : (current ??= roots.shift())
      if (!job || (only && job !== only)) break
      let node: Node | null = null
      if (
        job.root.isConnected &&
        (job === checked ||
          (filterNode(job.root) === NodeFilter.FILTER_ACCEPT &&
            !(job.root instanceof ShadowRoot && isExcludedElement(job.root.host))))
      ) {
        checked = job
        if (!job.root.contains(job.walker.currentNode)) {
          job.walker.currentNode = job.root
          job.rootPending = true
        }
        node = nextNode(job)
      }
      visited += 1
      if (node) {
        job.skipChildren = node !== job.root && filterNode(node) === NodeFilter.FILTER_REJECT
        if (!job.skipChildren) writes += processNode(node)
      } else if (overlay) {
        overlays.shift()
        queuedOverlays?.delete(job.root as Element)
      } else current = undefined
    }
    if (signal.aborted) return
    options.flushWrites?.()
    if (!signal.aborted && !current && !roots.length && !overlays.length) options.onIdle?.()
  }

  function schedule(priority: 'user-visible' | 'background'): void {
    if (scheduled.has(priority)) return
    const overlay = priority === 'user-visible'
    const hasWork = (): boolean => (overlay ? overlays.length > 0 : current !== undefined || roots.length > 0)
    if (!hasWork()) return
    const { signal } = tasks
    scheduled.add(priority)
    runTaskSlices(
      priority,
      () => {
        if (hasWork()) drain(overlay)
        if (signal.aborted) return false
        if (hasWork()) return true
        scheduled.delete(priority)
        return false
      },
      signal,
      overlay ? 'microtask' : 'timer',
    )
  }

  function expedite(root: Element, immediate = false): void {
    if (!root.isConnected || queuedOverlays?.has(root) || isPrunedElement(root)) return
    queuedOverlays ??= new Set()
    queuedOverlays.add(root)
    const job = makeJob(root)
    if (immediate && !draining) {
      overlays.unshift(job)
      drain(true, job)
    } else {
      overlays.push(job)
    }
    schedule('user-visible')
  }

  function queueRoot(root: Node): void {
    if (!root.isConnected || (root instanceof Element && isPrunedElement(root))) return
    if (root instanceof Text && (root.parentElement === null || isExcludedElement(root.parentElement, root))) return
    if (roots.some((job) => job.root.contains(root))) return
    for (let i = roots.length - 1; i >= 0; i--) {
      const job = roots[i]
      if (job !== undefined && root.contains(job.root)) roots.splice(i, 1)
    }
    if (current?.root === root && current.rootPending) return
    if (roots.some((job) => job.root === root)) return
    if (roots.length >= ROOT_CAP) {
      const tree = root.getRootNode()
      const wholeTree = tree === document ? (document.body ?? document.documentElement) : tree
      // A document walker cannot traverse shadow trees. Coalesce only jobs in the same tree.
      for (let i = roots.length - 1; i >= 0; i--) {
        if (roots[i]!.root.getRootNode() === tree) roots.splice(i, 1)
      }
      roots.push(makeJob(wholeTree))
    } else {
      roots.push(makeJob(root))
    }
    schedule('background')
  }

  return {
    expedite,
    queue(root: Node): void {
      queueRoot(root)
    },
    cancel() {
      tasks.abort()
      tasks = new AbortController()
      scheduled.clear()
      roots.length = 0
      overlays.length = 0
      queuedOverlays = undefined
      openParents = new WeakSet()
      checkSurface = createSurfaceCheck()
      current = undefined
    },
    get busy() {
      return current !== undefined || roots.length > 0 || overlays.length > 0
    },
  }
}
