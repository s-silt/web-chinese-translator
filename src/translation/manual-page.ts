import { browser } from 'wxt/browser'
import { normalizeOrigin } from './config'
import { pageIdentity } from './page-lifecycle'
import { isSensitivePage, pageModelPolicy } from './page-policy'

export interface ManualPageGrant {
  readonly id: string
  readonly tabId: number
  readonly documentId: string
  readonly url: string
}

interface StoredManualPageGrant extends ManualPageGrant {
  readonly active?: boolean
  readonly restored?: boolean
}

export function sameManualPage(left: string, right: string): boolean {
  return normalizeOrigin(left) !== '' && normalizeOrigin(right) !== '' && pageIdentity(left) === pageIdentity(right)
}

export function sameManualOrigin(left: string, right: string): boolean {
  const origin = normalizeOrigin(left)
  return origin !== '' && origin === normalizeOrigin(right)
}

export function canContinueManualRoute(url: string): boolean {
  return normalizeOrigin(url) !== '' && !isSensitivePage(url) && pageModelPolicy(url) !== 'selection-only'
}

const KEY = 'wt:manual-pages:v1'
const MAX_GRANTS = 32
const MAX_TAB_GRANTS = 8
let queue: Promise<void> = Promise.resolve()

function exclusive<T>(work: () => Promise<T>): Promise<T> {
  const next = queue.then(work)
  queue = next.then(
    () => undefined,
    () => undefined,
  )
  return next
}

function validGrant(value: unknown): value is StoredManualPageGrant {
  if (typeof value !== 'object' || value === null) return false
  const item = value as Record<string, unknown>
  return (
    typeof item.id === 'string' &&
    item.id.length > 0 &&
    item.id.length <= 128 &&
    typeof item.tabId === 'number' &&
    Number.isSafeInteger(item.tabId) &&
    item.tabId >= 0 &&
    typeof item.documentId === 'string' &&
    item.documentId.length > 0 &&
    item.documentId.length <= 128 &&
    typeof item.url === 'string' &&
    item.url.length <= 8192 &&
    normalizeOrigin(item.url) !== '' &&
    (item.active === undefined || typeof item.active === 'boolean') &&
    (item.restored === undefined || typeof item.restored === 'boolean')
  )
}

function toPublicGrant(grant: StoredManualPageGrant): ManualPageGrant {
  return { id: grant.id, tabId: grant.tabId, documentId: grant.documentId, url: grant.url }
}

async function readGrants(): Promise<StoredManualPageGrant[]> {
  const stored = await browser.storage.session.get(KEY)
  const value: unknown = stored[KEY]
  return Array.isArray(value) ? value.filter(validGrant).slice(-MAX_GRANTS) : []
}

function retainTabHistory(
  grants: readonly StoredManualPageGrant[],
  tabId: number,
  excludeDocumentId: string,
): StoredManualPageGrant[] {
  const others = grants.filter((item) => item.tabId !== tabId)
  const history = grants
    .filter((item) => item.tabId === tabId && item.documentId !== excludeDocumentId && item.restored !== true)
    .slice(-(MAX_TAB_GRANTS - 1))
    .map((item) => (item.active === false ? item : { ...item, active: false }))
  return [...others, ...history]
}

export function getManualPageGrant(
  tabId: number,
  documentId: string,
  url: string,
): Promise<ManualPageGrant | undefined> {
  return exclusive(async () => {
    const grants = await readGrants()
    for (let i = grants.length - 1; i >= 0; i -= 1) {
      const grant = grants[i]!
      if (grant.tabId !== tabId || grant.documentId !== documentId) continue
      if (!sameManualPage(grant.url, url)) continue
      if (grant.restored !== true && grant.active === false && canContinueManualRoute(url)) {
        const next = grants.map((item, idx) =>
          idx === i
            ? { ...item, active: true }
            : item.tabId === tabId && item.active !== false
              ? { ...item, active: false }
              : item,
        )
        await browser.storage.session.set({ [KEY]: next })
      }
      return toPublicGrant(grant)
    }
    return undefined
  })
}

export function hasActiveManualDocumentSession(tabId: number, documentId: string, url: string): Promise<boolean> {
  return exclusive(async () => {
    if (!canContinueManualRoute(url)) return false
    const grants = await readGrants()
    return grants.some(
      (grant) =>
        grant.tabId === tabId &&
        grant.documentId === documentId &&
        grant.active !== false &&
        grant.restored !== true &&
        sameManualOrigin(grant.url, url),
    )
  })
}

export function hasActiveManualOriginSession(tabId: number, url: string): Promise<boolean> {
  return exclusive(async () => {
    if (!canContinueManualRoute(url)) return false
    const grants = await readGrants()
    return grants.some(
      (grant) =>
        grant.tabId === tabId &&
        grant.restored !== true &&
        ((grant.active !== false && sameManualOrigin(grant.url, url)) || sameManualPage(grant.url, url)),
    )
  })
}

export function extendManualOriginGrant(
  tabId: number,
  documentId: string,
  url: string,
): Promise<ManualPageGrant | undefined> {
  return exclusive(async () => {
    if (!canContinueManualRoute(url)) return undefined
    const grants = await readGrants()
    for (let i = grants.length - 1; i >= 0; i -= 1) {
      const existing = grants[i]!
      if (existing.tabId !== tabId || existing.documentId !== documentId) continue
      if (existing.restored === true) {
        if (!sameManualPage(existing.url, url)) {
          await browser.storage.session.set({ [KEY]: grants.filter((_, idx) => idx !== i) })
        }
        return undefined
      }
      if (sameManualPage(existing.url, url) || (existing.active !== false && sameManualOrigin(existing.url, url))) {
        const nextUrl = sameManualPage(existing.url, url) ? existing.url : url
        const updated: StoredManualPageGrant = { ...existing, url: nextUrl, active: true, restored: false }
        const next = grants.map((item, idx) =>
          idx === i ? updated : item.tabId === tabId && item.active !== false ? { ...item, active: false } : item,
        )
        await browser.storage.session.set({ [KEY]: next })
        return toPublicGrant(updated)
      }
    }
    const eligible = grants.some(
      (grant) =>
        grant.tabId === tabId &&
        grant.restored !== true &&
        ((grant.active !== false && sameManualOrigin(grant.url, url)) || sameManualPage(grant.url, url)),
    )
    if (!eligible) return undefined
    const created: StoredManualPageGrant = {
      id: crypto.randomUUID(),
      tabId,
      documentId,
      url,
      active: true,
      restored: false,
    }
    const base = retainTabHistory(grants, tabId, documentId)
    await browser.storage.session.set({ [KEY]: [...base, created].slice(-MAX_GRANTS) })
    return toPublicGrant(created)
  })
}

export function putManualPageGrant(grant: ManualPageGrant): Promise<void> {
  return exclusive(async () => {
    if (!validGrant(grant)) throw new Error('本页翻译授权无效')
    const base = retainTabHistory(await readGrants(), grant.tabId, grant.documentId)
    const entry: StoredManualPageGrant = {
      id: grant.id,
      tabId: grant.tabId,
      documentId: grant.documentId,
      url: grant.url,
      active: canContinueManualRoute(grant.url),
      restored: false,
    }
    await browser.storage.session.set({ [KEY]: [...base, entry].slice(-MAX_GRANTS) })
  })
}

export function pauseManualPageSession(tabId: number): Promise<void> {
  return exclusive(async () => {
    const current = await readGrants()
    let changed = false
    const next = current.map((grant) => {
      if (grant.tabId !== tabId || (grant.active === false && grant.restored === true)) return grant
      changed = true
      return { ...grant, active: false, restored: true }
    })
    if (changed) await browser.storage.session.set({ [KEY]: next })
  })
}

export function resumeManualPageSession(tabId: number, documentId?: string, url?: string): Promise<void> {
  return exclusive(async () => {
    const current = await readGrants()
    let targetIndex = -1
    for (let i = current.length - 1; i >= 0; i -= 1) {
      const grant = current[i]!
      if (grant.tabId !== tabId) continue
      if (documentId !== undefined && grant.documentId !== documentId) continue
      if (url !== undefined && !sameManualPage(grant.url, url) && !sameManualOrigin(grant.url, url)) continue
      targetIndex = i
      break
    }
    if (targetIndex < 0) return
    let changed = false
    const next = current.map((grant, idx) => {
      if (grant.tabId !== tabId) return grant
      if (idx !== targetIndex) {
        if (grant.active === false) return grant
        changed = true
        return { ...grant, active: false }
      }
      const targetUrl = url ?? grant.url
      const nextUrl = sameManualPage(grant.url, targetUrl) ? grant.url : targetUrl
      const nextActive = canContinueManualRoute(targetUrl)
      if (grant.url === nextUrl && grant.active === nextActive && grant.restored === false) return grant
      changed = true
      return {
        ...grant,
        url: nextUrl,
        active: nextActive,
        restored: false,
      }
    })
    if (changed) await browser.storage.session.set({ [KEY]: next })
  })
}

function removeGrants(predicate: (grant: StoredManualPageGrant) => boolean): Promise<void> {
  return exclusive(async () => {
    const current = await readGrants()
    const next = current.filter((grant) => !predicate(grant))
    if (next.length !== current.length) await browser.storage.session.set({ [KEY]: next })
  })
}

export function revokeManualPageGrant(tabId: number, expectedId?: string): Promise<void> {
  return removeGrants((grant) => grant.tabId === tabId && (expectedId === undefined || grant.id === expectedId))
}

export function expireNavigatedManualPage(tabId: number, url: string): Promise<void> {
  return exclusive(async () => {
    const current = await readGrants()
    let changed = false
    const next: StoredManualPageGrant[] = []
    for (const grant of current) {
      if (grant.tabId !== tabId) {
        next.push(grant)
        continue
      }
      if (grant.restored === true && !sameManualPage(grant.url, url)) {
        changed = true
        continue
      }
      if (sameManualOrigin(grant.url, url)) {
        next.push(grant)
        continue
      }
      if (grant.active === false) {
        next.push(grant)
        continue
      }
      changed = true
      next.push({ ...grant, active: false })
    }
    if (changed) await browser.storage.session.set({ [KEY]: next })
  })
}

export function clearManualPages(): Promise<void> {
  return exclusive(() => browser.storage.session.remove(KEY))
}
