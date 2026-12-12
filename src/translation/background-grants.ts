import { browser } from 'wxt/browser'
import { isFirefoxBuild } from '../shared/extension'
import { matchesBrowserUrl } from './page-lifecycle'
import type { MessageSender } from './background-sender'
import type { ManualSelectionSnapshot } from './selection'

export interface SelectionDocument {
  readonly frameId: number
  readonly documentId: string
  readonly url: string
}

export interface ManualGrant {
  readonly id: string
  readonly top: SelectionDocument
  readonly source: SelectionDocument
  readonly text: string
  readonly expires: number
  claimedBy?: string
}

export interface RawInjectionSnapshot {
  readonly frameId: number
  readonly documentId: string
  readonly snapshot: ManualSelectionSnapshot
}

export const manualGrants = new Map<number, ManualGrant>()
export const MANUAL_GRANT_MS = 15000
export const MANUAL_GRANT_MAX = 32

export function pruneManualGrants(): void {
  const now = Date.now()
  for (const [tabId, grant] of manualGrants) {
    if (grant.claimedBy === undefined && grant.expires <= now) manualGrants.delete(tabId)
  }
}

export function clearManualGrants(): void {
  manualGrants.clear()
}

export function isManualSelectionSnapshot(value: unknown): value is ManualSelectionSnapshot {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  return (
    typeof record.url === 'string' &&
    typeof record.focused === 'boolean' &&
    typeof record.text === 'string' &&
    typeof record.frameFocused === 'boolean'
  )
}

export function parseInjectionSnapshots(results: unknown): RawInjectionSnapshot[] {
  if (!Array.isArray(results)) return []
  const parsed: RawInjectionSnapshot[] = []
  for (const item of results) {
    if (typeof item !== 'object' || item === null) continue
    const entry = item as { frameId?: unknown; documentId?: unknown; result?: unknown }
    const firefoxDocId =
      isFirefoxBuild() &&
      typeof entry.frameId === 'number' &&
      entry.documentId === undefined &&
      isManualSelectionSnapshot(entry.result)
        ? `ff:${entry.frameId}`
        : undefined
    const docId = typeof entry.documentId === 'string' && entry.documentId !== '' ? entry.documentId : firefoxDocId
    if (typeof entry.frameId === 'number' && docId !== undefined && isManualSelectionSnapshot(entry.result)) {
      parsed.push({
        frameId: entry.frameId,
        documentId: docId,
        snapshot: entry.result,
      })
    }
  }
  return parsed
}

export function readDocumentHref(): string {
  return location.href
}

export async function verifySelectionDocuments(tabId: number, grant: ManualGrant): Promise<boolean> {
  const scripting = browser.scripting
  if (typeof scripting?.executeScript !== 'function') return false
  const ffFallback = isFirefoxBuild() && grant.top.documentId.startsWith('ff:')
  const documentIds =
    grant.top.documentId === grant.source.documentId
      ? [grant.top.documentId]
      : [grant.top.documentId, grant.source.documentId]
  const frameIds =
    grant.top.frameId === grant.source.frameId ? [grant.top.frameId] : [grant.top.frameId, grant.source.frameId]
  try {
    const results = await scripting.executeScript({
      target: ffFallback ? { tabId, frameIds } : { tabId, documentIds },
      func: readDocumentHref,
    })
    const expectedCount = ffFallback ? frameIds.length : documentIds.length
    if (!Array.isArray(results) || results.length !== expectedCount) return false
    const matchesDoc = (expected: SelectionDocument): boolean =>
      results.some(
        (item) =>
          typeof item === 'object' &&
          item !== null &&
          (item as { frameId?: unknown }).frameId === expected.frameId &&
          (ffFallback || (item as { documentId?: unknown }).documentId === expected.documentId) &&
          typeof (item as { result?: unknown }).result === 'string' &&
          matchesBrowserUrl((item as { result: string }).result, expected.url),
      )
    return matchesDoc(grant.top) && matchesDoc(grant.source)
  } catch {
    return false
  }
}

export function activeGrantForTicket(
  tabId: number,
  ticketId: string,
  text: string,
  sender?: MessageSender,
  requestKey?: string,
): ManualGrant | undefined {
  pruneManualGrants()
  const grant = manualGrants.get(tabId)
  if (grant === undefined || grant.id !== ticketId || grant.text !== text) return undefined
  if (grant.claimedBy !== undefined && grant.claimedBy !== requestKey) return undefined
  const leased = requestKey !== undefined && grant.claimedBy === requestKey
  if (!leased && Date.now() >= grant.expires) {
    manualGrants.delete(tabId)
    return undefined
  }
  if (Date.now() >= grant.expires && leased) {
    // Allow already-claimed in-flight ticket only up to double lease bound if needed, else enforce absolute 2x expiry
    if (Date.now() >= grant.expires + MANUAL_GRANT_MS) {
      manualGrants.delete(tabId)
      return undefined
    }
  }
  if (sender !== undefined) {
    const ffFallback = isFirefoxBuild() && grant.top.documentId.startsWith('ff:')
    const senderDocId = (sender as { documentId?: unknown }).documentId
    if (
      sender.tab?.id !== tabId ||
      sender.frameId !== 0 ||
      (!ffFallback && senderDocId !== grant.top.documentId) ||
      typeof sender.url !== 'string' ||
      !matchesBrowserUrl(sender.url, grant.top.url)
    ) {
      return undefined
    }
  }
  return grant
}

export async function verifyManualTicket(
  sender: MessageSender,
  text: string,
  ticketId: string,
  requestKey?: string,
): Promise<ManualGrant | undefined> {
  const tabId = sender.tab?.id
  if (typeof tabId !== 'number') return undefined
  const grant = activeGrantForTicket(tabId, ticketId, text, sender, requestKey)
  if (grant === undefined) return undefined
  const alive = await verifySelectionDocuments(tabId, grant)
  if (!alive) {
    if (manualGrants.get(tabId)?.id === ticketId) manualGrants.delete(tabId)
    return undefined
  }
  return activeGrantForTicket(tabId, ticketId, text, sender, requestKey)
}
