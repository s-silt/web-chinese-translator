import { storage } from 'wxt/utils/storage'
import { isPageLocale } from '../shared/locale'
import { siteScopeFields, type SiteScopePolicy } from './site-scope'

export interface GitHubDictionaryPolicy extends SiteScopePolicy {
  readonly targetAllowed: boolean
}

function isFirefox(): boolean {
  return import.meta.env.BROWSER === 'firefox' || String(import.meta.env.FIREFOX) === 'true'
}

function dictionaryPolicy(raw: unknown): GitHubDictionaryPolicy {
  const scope = siteScopeFields(raw)
  if (isFirefox()) return { ...scope, targetAllowed: true }
  const value = typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  return {
    ...scope,
    // Older profiles have no target preference. An explicit non-Chinese target bypasses these bundles.
    targetAllowed: value.targetLanguage === undefined || isPageLocale(value.targetLanguage),
  }
}

export async function readGitHubDictionaryPolicy(): Promise<GitHubDictionaryPolicy> {
  return dictionaryPolicy(await storage.getItem('local:translationConfig'))
}

export function watchGitHubDictionaryPolicy(callback: (policy: GitHubDictionaryPolicy) => void): () => void {
  return storage.watch('local:translationConfig', (value) => callback(dictionaryPolicy(value)))
}
