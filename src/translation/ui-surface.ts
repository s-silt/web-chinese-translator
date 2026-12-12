import tokens from '../components/ui-tokens.css?inline'
import progress from '../components/progress.css?inline'
import type { UiLanguage } from '../shared/locale'
import type { ThemePreference, UiStyle } from '../shared/settings'

export interface SurfacePreferences {
  readonly uiStyle: UiStyle
  readonly theme: ThemePreference
  readonly language: UiLanguage
}

export const DEFAULT_SURFACE_PREFERENCES: SurfacePreferences = {
  uiStyle: 'classic',
  theme: 'auto',
  language: 'zh-CN',
}

const pendingExits = new WeakMap<HTMLElement, Set<() => void>>()

export function createSurfaceExit(element: HTMLElement, host: HTMLElement) {
  let pending: { timer?: ReturnType<typeof setTimeout>; finalize: () => void } | undefined

  function clear(): void {
    if (pending?.timer !== undefined) clearTimeout(pending.timer)
    pending = undefined
    pendingExits.get(host)?.delete(finish)
    element.removeAttribute('data-wt-closing')
    element.removeAttribute('aria-hidden')
    element.inert = false
    element.style.removeProperty('--wt-exit-opacity')
  }

  function finish(): void {
    const current = pending
    if (current === undefined) return
    clear()
    current.finalize()
  }

  return {
    show: clear,
    finish,
    isClosing: () => pending !== undefined,
    hide(finalize: () => void): void {
      if (pending !== undefined) return
      if (
        !element.isConnected ||
        document.hidden ||
        host.style.display === 'none' ||
        element.style.display === 'none' ||
        element.hidden ||
        typeof element.getAnimations !== 'function'
      ) {
        finalize()
        return
      }
      element.style.setProperty('--wt-exit-opacity', getComputedStyle(element).opacity)
      element.setAttribute('data-wt-closing', '')
      element.setAttribute('aria-hidden', 'true')
      element.inert = true
      const animations = element
        .getAnimations()
        .filter((animation) => 'animationName' in animation && animation.animationName === 'wt-surface-exit')
      const current: { timer?: ReturnType<typeof setTimeout>; finalize: () => void } = { finalize }
      pending = current
      if (animations.length === 0) {
        finish()
        return
      }
      const exits = pendingExits.get(host) ?? new Set<() => void>()
      exits.add(finish)
      pendingExits.set(host, exits)
      const duration = Number.parseFloat(getComputedStyle(element).getPropertyValue('--gcn-duration-exit'))
      current.timer = setTimeout(finish, Math.max(0, Math.min(Number.isFinite(duration) ? duration : 100, 1000)) + 50)
      void Promise.allSettled(animations.map((animation) => animation.finished)).then(() => {
        if (pending === current) finish()
      })
    },
  }
}

export function createProgressIndicator(): HTMLElement {
  const indicator = document.createElement('span')
  indicator.className = 'wt-progress'
  indicator.setAttribute('aria-hidden', 'true')
  indicator.append(document.createElement('span'))
  return indicator
}

export function syncSurfaceVisibility(host: HTMLElement): void {
  host.toggleAttribute('data-wt-page-hidden', document.hidden)
  if (document.hidden) for (const finish of pendingExits.get(host) ?? []) finish()
}

export function applySurfacePreferences(host: HTMLElement, preferences: Partial<SurfacePreferences>): void {
  if (preferences.uiStyle !== undefined) {
    if (preferences.uiStyle === 'classic') host.removeAttribute('data-style')
    else host.dataset.style = preferences.uiStyle
  }
  if (preferences.theme !== undefined) {
    if (preferences.theme === 'auto') host.removeAttribute('data-theme')
    else host.dataset.theme = preferences.theme
  }
  if (preferences.language !== undefined) host.lang = preferences.language
  const scheme =
    host.dataset.style === 'cyber'
      ? 'dark'
      : host.dataset.theme === 'dark'
        ? 'dark'
        : host.dataset.theme === 'light'
          ? 'light'
          : 'light dark'
  host.style.setProperty('color-scheme', scheme, 'important')
  host.style.setProperty('direction', 'ltr', 'important')
  syncSurfaceVisibility(host)
}

export function createCopyFeedbackTimer(durationMs = 1500) {
  let timer: ReturnType<typeof setTimeout> | undefined
  return {
    isActive: () => timer !== undefined,
    clear(): void {
      if (timer === undefined) return
      clearTimeout(timer)
      timer = undefined
    },
    flash(apply: () => void, reset: () => void): void {
      this.clear()
      apply()
      timer = setTimeout(() => {
        timer = undefined
        reset()
      }, durationMs)
    },
  }
}

export function createShadowHost(
  css: string,
  preferences: Partial<SurfacePreferences> = DEFAULT_SURFACE_PREFERENCES,
): { readonly host: HTMLElement; readonly shadow: ShadowRoot; readonly style: HTMLStyleElement } {
  const host = document.createElement('div')
  host.setAttribute('data-wt-root', '')
  host.style.cssText =
    'all: initial !important; position: fixed !important; left: 0 !important; top: 0 !important; width: 0 !important; height: 0 !important; z-index: 2147483647 !important; pointer-events: none !important; display: none !important; contain: style !important;'
  applySurfacePreferences(host, preferences)
  const shadow = host.attachShadow({ mode: 'closed' })
  const style = document.createElement('style')
  style.textContent = css
  return { host, shadow, style }
}

export const SURFACE_CSS =
  tokens +
  '\n' +
  progress +
  '\n' +
  `:host {
  --wt-surface: var(--gcn-surface);
  --wt-ink: var(--gcn-fg);
  --wt-muted: var(--gcn-fg-muted);
  --wt-border: var(--gcn-surface-border);
  --wt-accent: var(--gcn-accent);
}
:host([data-style='glass']) {
  --wt-surface: var(--gcn-overlay-bg);
}
button, input, summary { font-family: var(--gcn-font); }
:is(button, input, select, summary, a, [tabindex]):focus-visible {
  outline: 2px solid var(--gcn-focus); outline-offset: 2px;
}
:host([data-wt-page-hidden]) *, :host([data-wt-page-hidden]) *::before, :host([data-wt-page-hidden]) *::after { animation: none !important; transition: none !important; }
@keyframes wt-surface-enter { from { opacity: 0; } to { opacity: 1; } }
@keyframes wt-surface-exit { from { opacity: var(--wt-exit-opacity, 1); transform: translateY(0) scale(1); } to { opacity: 0; transform: translateY(2px) scale(0.985); } }
[data-wt-closing] { pointer-events: none !important; }
@media (prefers-reduced-motion: no-preference) {
  .panel, .hint, .selection-toolbar, .popover, .floating-menu:not([hidden]), .notice-speech {
    animation: wt-surface-enter var(--gcn-duration-base) var(--gcn-ease-out);
  }
  :is(.panel, .hint, .selection-toolbar, .popover, .floating-menu, .notice-speech)[data-wt-closing] { animation: wt-surface-exit var(--gcn-duration-exit) var(--gcn-ease-out) both; }
  button { transition: background-color var(--gcn-duration-fast) var(--gcn-ease), border-color var(--gcn-duration-fast) var(--gcn-ease), transform var(--gcn-duration-fast) var(--gcn-ease-out); }
  button:active:not(:disabled) { transform: scale(0.97); }
}
@media (prefers-reduced-motion: reduce) { *, *::before, *::after { animation: none !important; transition: none !important; } }
@media (prefers-reduced-transparency: reduce) {
  :host([data-style='glass']) { --gcn-surface: Canvas; --gcn-surface-blur: 0px; }
}
@media (forced-colors: active) {
  :host, :host([data-style]) {
    --gcn-fg: CanvasText; --gcn-fg-muted: CanvasText; --gcn-fg-disabled: GrayText;
    --gcn-bg: Canvas; --gcn-bg-muted: Canvas; --gcn-bg-disabled: Canvas;
    --gcn-surface: Canvas; --gcn-surface-border: ButtonText; --gcn-surface-blur: 0px;
    --gcn-border: ButtonText; --gcn-border-muted: ButtonText; --gcn-border-emphasis: Highlight;
    --gcn-accent: LinkText; --gcn-focus: Highlight; --gcn-danger-fg: CanvasText;
    --gcn-btn-fg: ButtonText; --gcn-btn-bg: ButtonFace; --gcn-btn-border: ButtonText;
    --gcn-btn-hover-bg: ButtonFace; --gcn-btn-active-bg: ButtonFace;
    --gcn-primary-fg: HighlightText; --gcn-primary-bg: Highlight; --gcn-primary-border: Highlight;
    --gcn-primary-hover-bg: Highlight; --gcn-primary-active-bg: Highlight;
    --gcn-primary-disabled-fg: GrayText; --gcn-primary-disabled-bg: Canvas;
    --gcn-switch-off: Canvas; --gcn-switch-on: Highlight; --gcn-knob: CanvasText;
    --gcn-shadow-overlay: none;
  }
  * { box-shadow: none !important; }
  .floating-primary, .actions button[data-action='replace'], .selection-toolbar button[data-action='translate'] { forced-color-adjust: none; }
}
`
