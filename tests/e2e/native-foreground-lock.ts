import { AsyncLocalStorage } from 'node:async_hooks'
import { closeSync, linkSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const NATIVE_FOREGROUND_LOCK_PATH = join(tmpdir(), 'wct-playwright-win32-fg.lock')
export const NATIVE_FOREGROUND_LOCK_STALE_MS = 60_000
export const NATIVE_FOREGROUND_LOCK_WAIT_MS = 90_000

export interface NativeLockOptions {
  readonly lockPath?: string
  readonly staleMs?: number
  readonly waitTimeoutMs?: number
}

interface NativeLockMetadata {
  readonly pid?: number
  readonly createdAt?: number
  readonly token?: string
}

function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException)?.code === 'EPERM'
  }
}

function evictVerifiedStaleLock(lockPath: string, expectedRaw: string, expectedMtimeMs: number): void {
  const claimPath = `${lockPath}.stale.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}`
  try {
    renameSync(lockPath, claimPath)
  } catch {
    return
  }
  try {
    const claimedRaw = readFileSync(claimPath, 'utf8').trim()
    const claimedStat = statSync(claimPath)
    const sameSnapshot =
      claimedRaw === expectedRaw &&
      (expectedRaw !== '' || Math.abs(claimedStat.mtimeMs - expectedMtimeMs) < 50)
    if (!sameSnapshot) {
      // 若并发窗口内误移走了其他进程刚创建的新锁，立即原子硬链接恢复原位
      try {
        linkSync(claimPath, lockPath)
      } catch {
        /* 原位已有更新锁，安全丢弃临时硬链接 */
      }
    }
  } finally {
    try {
      unlinkSync(claimPath)
    } catch {
      /* 已被移除 */
    }
  }
}

function tryCleanStaleNativeLock(lockPath: string, now: number, staleMs: number): void {
  try {
    const stat = statSync(lockPath)
    const raw = readFileSync(lockPath, 'utf8').trim()
    if (raw === '') {
      if (now - stat.mtimeMs > 2_000) evictVerifiedStaleLock(lockPath, '', stat.mtimeMs)
      return
    }
    const parsed = JSON.parse(raw) as NativeLockMetadata
    const createdAt =
      typeof parsed.createdAt === 'number' && Number.isFinite(parsed.createdAt) ? parsed.createdAt : stat.mtimeMs
    const expired = now - createdAt > staleMs
    const deadOwner = typeof parsed.pid === 'number' && !isProcessAlive(parsed.pid)
    if (expired || deadOwner) {
      evictVerifiedStaleLock(lockPath, raw, stat.mtimeMs)
    }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code
    if (code === 'ENOENT' || code === 'EPERM' || code === 'EACCES' || code === 'EBUSY') return
    try {
      const stat = statSync(lockPath)
      const raw = readFileSync(lockPath, 'utf8').trim()
      if (now - stat.mtimeMs > 2_000) evictVerifiedStaleLock(lockPath, raw, stat.mtimeMs)
    } catch {
      /* 锁文件已被其他进程清理或仍在写入 */
    }
  }
}

const nativeLockContext = new AsyncLocalStorage<Set<string>>()
const inProcessLockTails = new Map<string, Promise<void>>()

/**
 * 跨 worker / 跨进程文件互斥锁（默认位于 os.tmpdir()），确保任意时刻最多只有一个浏览器实例执行原生前台操作。
 */
export async function withNativeForegroundLock<T>(
  task: () => Promise<T>,
  options: NativeLockOptions | string = {},
): Promise<T> {
  const resolved = typeof options === 'string' ? { lockPath: options } : options
  const lockPath = resolved.lockPath ?? NATIVE_FOREGROUND_LOCK_PATH
  const staleMs = resolved.staleMs ?? NATIVE_FOREGROUND_LOCK_STALE_MS
  const waitTimeoutMs = resolved.waitTimeoutMs ?? NATIVE_FOREGROUND_LOCK_WAIT_MS

  const heldSet = nativeLockContext.getStore()
  if (heldSet?.has(lockPath)) {
    return task()
  }

  const previous = inProcessLockTails.get(lockPath) ?? Promise.resolve()
  let releaseInProcess!: () => void
  const currentTail = new Promise<void>((resolveLock) => {
    releaseInProcess = resolveLock
  })
  inProcessLockTails.set(lockPath, currentTail)
  await previous

  const token = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`
  const deadline = Date.now() + waitTimeoutMs
  let acquired = false
  try {
    while (!acquired) {
      const now = Date.now()
      try {
        const fd = openSync(lockPath, 'wx')
        try {
          writeFileSync(fd, JSON.stringify({ pid: process.pid, createdAt: now, token }), 'utf8')
        } finally {
          closeSync(fd)
        }
        acquired = true
        break
      } catch (error) {
        const code = (error as NodeJS.ErrnoException)?.code
        if (code !== 'EEXIST' && code !== 'EACCES' && code !== 'EPERM') {
          throw error
        }
        tryCleanStaleNativeLock(lockPath, now, staleMs)
        if (Date.now() >= deadline) {
          throw new Error(`等待原生前台文件互斥锁超时: ${lockPath}`, { cause: error })
        }
        await new Promise((r) => setTimeout(r, 40 + Math.floor(Math.random() * 35)))
      }
    }
    const nextHeld = new Set(heldSet)
    nextHeld.add(lockPath)
    return await nativeLockContext.run(nextHeld, task)
  } finally {
    if (acquired) {
      try {
        const raw = readFileSync(lockPath, 'utf8').trim()
        const parsed = raw === '' ? undefined : (JSON.parse(raw) as NativeLockMetadata)
        if (parsed === undefined || parsed.token === token) {
          unlinkSync(lockPath)
        }
      } catch {
        /* 锁文件已释放 */
      }
    }
    if (inProcessLockTails.get(lockPath) === currentTail) {
      inProcessLockTails.delete(lockPath)
    }
    releaseInProcess()
  }
}
