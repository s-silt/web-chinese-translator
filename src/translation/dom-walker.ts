import { isNativeField } from '../shared/editor-surface'
import { canTranslateFixedFormAttributes, createSurfaceCheck, isExcludedChild, isExcludedElement } from './sites'

export interface WalkerJob {
  root: Node
  walker: TreeWalker
  rootPending: boolean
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
  let timer: ReturnType<typeof setTimeout> | undefined
  let pendingMicrotask: object | undefined
  let ordinaryTurn = false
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
      walker: document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, filterNode),
      rootPending: true,
    }
  }

  function drain(early: boolean, only?: WalkerJob): void {
    draining = true
    try {
      drainJobs(early, only)
    } finally {
      draining = false
    }
  }

  function drainJobs(early: boolean, only?: WalkerJob): void {
    const started = performance.now()
    // A framework may reparent the cursor or take ownership between task slices.
    openParents = new WeakSet()
    checkSurface = createSurfaceCheck()
    let checked: WalkerJob | undefined
    let visited = 0
    let writes = 0
    const preferOverlay = early || !ordinaryTurn
    if (!early) ordinaryTurn = !ordinaryTurn
    while (visited < nodesPerTask && writes < writesPerTask && performance.now() - started < stepMs) {
      const priority = overlays.length > 0 && (preferOverlay || (!current && roots.length === 0))
      const job = priority ? overlays[0] : early ? undefined : (current ??= roots.shift())
      if (!job || (only && job !== only)) break
      let node: Node | null = null
      if (job.root.isConnected && (job === checked || (filterNode(job.root) === NodeFilter.FILTER_ACCEPT &&
          !(job.root instanceof ShadowRoot && isExcludedElement(job.root.host))))) {
        checked = job
        if (!job.root.contains(job.walker.currentNode)) {
          job.walker.currentNode = job.root
          job.rootPending = true
        }
        node = job.rootPending ? job.root : job.walker.nextNode()
        job.rootPending = false
      }
      visited += 1
      if (node) writes += processNode(node)
      else if (priority) {
        overlays.shift()
        queuedOverlays?.delete(job.root as Element)
      }
      else current = undefined
    }
    options.flushWrites?.()
    if (!current && !roots.length && !overlays.length) {
      options.onIdle?.()
      return
    }
    if (timer === undefined) timer = setTimeout(step, 0)
  }

  function step(): void {
    timer = undefined
    drain(false)
  }

  function expedite(root: Element, immediate = false): void {
    if (!root.isConnected || queuedOverlays?.has(root) || isPrunedElement(root)) return
    queuedOverlays ??= new Set()
    queuedOverlays.add(root)
    const job = makeJob(root)
    if (immediate && !draining) {
      overlays.unshift(job)
      drain(true, job)
      return
    }
    overlays.push(job)
    if (pendingMicrotask) return
    const ticket = pendingMicrotask = {}
    queueMicrotask(() => {
      if (pendingMicrotask !== ticket) return
      pendingMicrotask = undefined
      drain(true)
    })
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
        const wholeTree = tree === document ? document.body ?? document.documentElement : tree
        // A document walker cannot traverse shadow trees. Coalesce only jobs in the same tree.
        for (let i = roots.length - 1; i >= 0; i--) {
          if (roots[i]!.root.getRootNode() === tree) roots.splice(i, 1)
        }
        roots.push(makeJob(wholeTree))
      } else {
        roots.push(makeJob(root))
      }
      if (timer === undefined) timer = setTimeout(step, 0)
  }

  return {
    expedite,
    queue(root: Node): void {
      queueRoot(root)
    },
    cancel() {
      if (timer !== undefined) {
        clearTimeout(timer)
        timer = undefined
      }
      roots.length = 0
      overlays.length = 0
      queuedOverlays = undefined
      openParents = new WeakSet()
      checkSurface = createSurfaceCheck()
      pendingMicrotask = undefined
      current = undefined
    },
    get busy() {
      return timer !== undefined || current !== undefined || roots.length > 0 || overlays.length > 0
    },
  }
}
