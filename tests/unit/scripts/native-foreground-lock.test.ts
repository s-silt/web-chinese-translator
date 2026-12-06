import { existsSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { NATIVE_FOREGROUND_LOCK_PATH, withNativeForegroundLock } from '../../e2e/native-foreground-lock'

describe('Playwright Win32 前台文件互斥锁', () => {
  const tempLocks: string[] = []

  function nextLockPath(tag: string): string {
    const p = join(tmpdir(), `wct-fg-lock-test-${process.pid}-${Date.now()}-${tag}.lock`)
    tempLocks.push(p)
    return p
  }

  afterEach(() => {
    for (const p of tempLocks.splice(0)) {
      try {
        unlinkSync(p)
      } catch {
        /* ignore */
      }
    }
  })

  it('默认锁路径位于系统临时目录而非仓库目录，且支持同调用链可重入与并发串行化', async () => {
    expect(NATIVE_FOREGROUND_LOCK_PATH.startsWith(tmpdir())).toBe(true)
    const lockPath = nextLockPath('serial')
    const events: string[] = []

    await Promise.all([
      withNativeForegroundLock(async () => {
        events.push('a:start')
        expect(existsSync(lockPath)).toBe(true)
        await withNativeForegroundLock(async () => {
          events.push('a:nested')
        }, lockPath)
        await new Promise((r) => setTimeout(r, 60))
        events.push('a:end')
      }, lockPath),
      withNativeForegroundLock(async () => {
        events.push('b:start')
        await new Promise((r) => setTimeout(r, 20))
        events.push('b:end')
      }, lockPath),
    ])

    expect(events).toEqual(['a:start', 'a:nested', 'a:end', 'b:start', 'b:end'])
    expect(existsSync(lockPath)).toBe(false)
  })

  it('自动清理已退出 PID 或超过过期时限的陈旧死锁文件', async () => {
    const deadPidLock = nextLockPath('dead-pid')
    writeFileSync(
      deadPidLock,
      JSON.stringify({ pid: 999_999_999, createdAt: Date.now(), token: 'dead' }),
      'utf8',
    )
    const result1 = await withNativeForegroundLock(async () => 'recovered-dead-pid', {
      lockPath: deadPidLock,
      waitTimeoutMs: 2_000,
    })
    expect(result1).toBe('recovered-dead-pid')
    expect(existsSync(deadPidLock)).toBe(false)

    const expiredLock = nextLockPath('expired')
    writeFileSync(
      expiredLock,
      JSON.stringify({ pid: process.pid, createdAt: Date.now() - 120_000, token: 'old' }),
      'utf8',
    )
    const result2 = await withNativeForegroundLock(async () => 'recovered-expired', {
      lockPath: expiredLock,
      staleMs: 60_000,
      waitTimeoutMs: 2_000,
    })
    expect(result2).toBe('recovered-expired')
    expect(existsSync(expiredLock)).toBe(false)
  })
})
