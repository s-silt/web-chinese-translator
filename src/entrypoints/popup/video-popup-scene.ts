import { onMounted, onScopeDispose, ref, shallowRef } from 'vue'
import { browser } from 'wxt/browser'
import { sendTranslationMessage } from '../../translation/client'
import { postUiTask } from '../../translation/live-task-scheduler'
import type { TranslationReply } from '../../translation/messages'
import { STATUS_POLL_MS } from './usePopup'

export type PopupScene = Extract<TranslationReply<'wt:media-scene'>, { ok: true }>

export function usePopupScene() {
  const current = shallowRef<PopupScene>()
  const ready = ref(false)
  let disposed = false
  let revision = 0
  let reading = false
  let timer: ReturnType<typeof setInterval>
  const lifetime = new AbortController()

  async function refresh(): Promise<void> {
    const started = ++revision
    reading = true
    try {
      const reply = await postUiTask(() => sendTranslationMessage({ type: 'wt:media-scene' }), lifetime.signal)
      if (!disposed && started === revision) {
        current.value = reply.ok ? reply : undefined
        ready.value = true
      }
    } catch {
      if (!disposed && started === revision) {
        current.value = undefined
        ready.value = true
      }
    } finally {
      if (started === revision) reading = false
    }
  }
  function changed(): void {
    current.value = undefined
    ready.value = false
    void refresh()
  }
  function updated(_id: number, info: { url?: string; status?: string }, tab: { active?: boolean }): void {
    if (tab.active && (info.url !== undefined || info.status === 'loading')) changed()
    else if (tab.active && info.status === 'complete') void refresh()
  }
  onMounted(() => {
    void refresh()
    window.addEventListener('focus', refresh)
    browser.tabs.onActivated.addListener(changed)
    browser.tabs.onUpdated.addListener(updated)
    // A player or a voice room can open without navigating the tab.
    timer = setInterval(() => {
      if (!document.hidden && !reading) void refresh()
    }, STATUS_POLL_MS)
  })
  onScopeDispose(() => {
    disposed = true
    lifetime.abort()
    clearInterval(timer)
    window.removeEventListener('focus', refresh)
    browser.tabs.onActivated.removeListener(changed)
    browser.tabs.onUpdated.removeListener(updated)
  })
  return { current, ready, refresh }
}
