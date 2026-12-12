import { translateMessage } from '../i18n/surface'
import { detectUiLanguage } from '../shared/locale'
import { isLanguageCode, LANGUAGE_CATALOG, LANGUAGE_CODES } from './language-catalog'
import type { HudAction, MediaHudLabels, MediaLanguageHooks } from './live-media'

export interface MediaHudOptions {
  readonly supportsLoop?: boolean
  readonly supportsVocab?: boolean
  readonly languageHooks?: MediaLanguageHooks
}

export const HUD_CSS = `
/* The unused portion of the HUD row must hit the underlying player, even inside the live panel. */
.live-surface:has(> .media-hud) { pointer-events: none; }
.live-surface > .live-card { pointer-events: auto; }
.media-hud {
  display: flex;
  align-items: flex-start;
  gap: 2px;
  box-sizing: border-box;
  inline-size: fit-content;
  max-inline-size: 100%;
  min-inline-size: 0;
  overflow-x: clip;
  pointer-events: none;
  font: 500 13px/1.3 var(--gcn-font, system-ui);
  unicode-bidi: plaintext;
}
.media-hud .media-hud-actions {
  display: flex;
  flex: 0 1 auto;
  flex-wrap: wrap;
  align-items: center;
  min-inline-size: 0;
  gap: 2px;
  border-radius: var(--gcn-radius, 6px);
  background: var(--gcn-overlay-bg, Canvas);
  opacity: 0;
  pointer-events: none;
}
.media-hud[data-open] {
  overflow-x: clip;
  pointer-events: auto;
}
.media-hud[data-open] .media-hud-actions { opacity: 1; pointer-events: auto; }
@media (prefers-reduced-motion: no-preference) {
  .media-hud-actions { transition: opacity var(--gcn-duration-fast, 140ms) var(--gcn-ease, ease); }
}
.media-hud button, .media-hud select {
  position: static;
  box-sizing: border-box;
  flex: none;
  max-inline-size: 100%;
  min-block-size: 26px;
  padding: 2px 6px;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  touch-action: manipulation;
  pointer-events: inherit;
  appearance: none;
  border: 0;
  border-radius: var(--gcn-radius, 6px);
  font: inherit;
  color: var(--gcn-btn-fg, ButtonText);
  background: var(--gcn-overlay-bg, ButtonFace);
  cursor: pointer;
  unicode-bidi: plaintext;
}
.media-hud button[hidden], .media-hud .media-hud-langs[hidden] { display: none; }
.media-hud button:disabled { opacity: .45; cursor: default; }
.media-hud button:is(:hover, :focus-visible), .media-hud select:is(:hover, :focus-visible) { background: var(--gcn-btn-hover-bg, ButtonFace); }
.media-hud button:focus-visible, .media-hud select:focus-visible { outline: 2px solid var(--gcn-focus, Highlight); outline-offset: -2px; }
.media-hud button[aria-pressed="true"], .media-hud button[data-saved="1"] { color: var(--gcn-accent, LinkText); font-weight: 600; }
.media-hud .media-hud-langs {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  min-inline-size: 0;
  gap: 2px;
}
.media-hud .media-hud-lang {
  font-size: 12px;
  padding-inline: 6px;
  border-radius: 999px;
}
.media-hud .media-hud-lang-select {
  font-size: 12px;
  max-inline-size: 7.5em;
  padding-inline: 5px;
}
.media-hud .media-hud-toggle, .media-hud .media-hud-disclosure {
  position: relative;
  inset: auto;
  inline-size: 28px;
  padding-inline: 0;
  pointer-events: auto;
}
.media-hud-toggle::before { content: 'CC'; }
.media-hud-toggle span {
  position: absolute;
  inline-size: 1px;
  block-size: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}
.media-hud .media-hud-mode { inline-size: 11em; }
@media (max-width: 480px) {
  .media-hud .media-hud-mode,.media-hud [data-action="transcript"] { inline-size:32px; font-size:0; }
  .media-hud .media-hud-mode::before { content:'文/A'; font:500 12px/1.3 system-ui; }
  .media-hud [data-action="transcript"]::before { content:'☰'; font:500 15px/1.3 system-ui; }
}
@media (any-pointer: coarse) {
  .media-hud button, .media-hud select { min-block-size: 34px; }
  .media-hud .media-hud-toggle, .media-hud .media-hud-disclosure { inline-size: 34px; }
}
`

let nextHudId = 0
const HOVER_DELAY = 120

export function createMediaHud(
  doc: Document,
  labels: MediaHudLabels,
  act: (cmd: HudAction) => unknown,
  hudOptions: MediaHudOptions = {},
) {
  const life = new AbortController()
  const listen = { signal: life.signal }
  const element = doc.createElement('div')
  element.className = 'media-hud'
  element.dir = 'auto'
  const actions = doc.createElement('div')
  actions.className = 'media-hud-actions'
  actions.id = `wt-media-actions-${++nextHudId}`
  actions.inert = true
  const triggers = new WeakSet<HTMLElement>()
  const hovered = new Set<HTMLElement>()
  let timer: ReturnType<typeof setTimeout> | undefined
  let savedTimer: ReturnType<typeof setTimeout> | undefined
  let currentEnabled = false

  function command(key: HudAction, text: string, label = text) {
    const button = doc.createElement('button')
    button.type = 'button'
    button.dir = 'auto'
    button.dataset.action = key
    button.textContent = text
    button.title = label
    button.setAttribute('aria-label', label)
    button.addEventListener(
      'click',
      (event) => {
        if (!event.isTrusted || button.hidden || button.disabled || (actions.contains(button) && actions.inert)) return
        event.stopPropagation()
        // In particular, keep the PiP request on the native click's activation stack.
        act(key)
      },
      listen,
    )
    return button
  }

  const toggle = command('toggle', '', labels.start)
  toggle.className = 'media-hud-toggle'
  const toggleLabel = doc.createElement('span')
  toggle.append(toggleLabel)
  const disclosure = doc.createElement('button')
  disclosure.type = 'button'
  disclosure.className = 'media-hud-disclosure'
  disclosure.textContent = '⋯'
  disclosure.setAttribute('aria-controls', actions.id)
  disclosure.setAttribute('aria-expanded', 'false')

  const mode = command('bilingual', '')
  mode.className = 'media-hud-mode'
  const smaller = command('font-decrease', 'A-', labels.smaller)
  const larger = command('font-increase', 'A+', labels.larger)
  smaller.dir = larger.dir = 'ltr'
  const abLoop = command('ab-loop', 'A-B', labels.loop)
  abLoop.dir = 'ltr'
  abLoop.hidden = true
  abLoop.setAttribute('aria-pressed', 'false')
  const vocabSave = command('vocab-save', '+★', labels.saveWord)
  vocabSave.dir = 'ltr'
  vocabSave.hidden = true
  const minutes = command('transcript', labels.minutes ?? '')
  const pip = command('pip', 'PiP', labels.pip)

  const langGroup = doc.createElement('div')
  langGroup.className = 'media-hud-langs'
  langGroup.setAttribute('role', 'group')
  langGroup.dataset.hudLangs = ''
  langGroup.hidden = true
  const langChipBox = doc.createElement('span')
  langChipBox.className = 'media-hud-langs'
  const langSelect = doc.createElement('select')
  langSelect.className = 'media-hud-lang-select'
  langSelect.dataset.action = 'lang-select'
  if (hudOptions.languageHooks) {
    for (const code of LANGUAGE_CODES) {
      const opt = doc.createElement('option')
      opt.value = code
      opt.lang = code
      opt.dir = 'auto'
      opt.textContent = LANGUAGE_CATALOG[code].autonym
      langSelect.append(opt)
    }
    langSelect.addEventListener(
      'change',
      (event) => {
        if (!event.isTrusted || actions.inert) return
        event.stopPropagation()
        const next = langSelect.value
        if (isLanguageCode(next)) hudOptions.languageHooks!.pick(next)
        syncLanguages()
      },
      listen,
    )
    langGroup.append(langChipBox, langSelect)
  }

  actions.append(langGroup, mode, abLoop, vocabSave, smaller, larger, minutes, pip)
  element.append(toggle, disclosure, actions)

  function uiLocale() {
    const tree = element.getRootNode() as Partial<ShadowRoot>
    return detectUiLanguage(tree.host?.getAttribute('lang') || doc.documentElement.lang)
  }

  function syncLanguages() {
    const hooks = hudOptions.languageHooks
    if (!hooks || life.signal.aborted) {
      langGroup.hidden = true
      return
    }
    const language = uiLocale()
    const groupLabel = translateMessage(language, 'wtTargetLanguage')
    langGroup.setAttribute('aria-label', groupLabel)
    langSelect.title = translateMessage(language, 'wtPickerMore')
    langSelect.setAttribute('aria-label', groupLabel)
    const current = hooks.current()
    langSelect.value = current
    langSelect.lang = current
    langChipBox.replaceChildren()
    for (const code of hooks.chips(current)) {
      const btn = doc.createElement('button')
      btn.type = 'button'
      btn.className = 'media-hud-lang'
      btn.dataset.lang = code
      btn.lang = code
      btn.dir = 'auto'
      btn.textContent = LANGUAGE_CATALOG[code].autonym
      btn.setAttribute('aria-pressed', String(code === current))
      btn.addEventListener(
        'click',
        (event) => {
          if (!event.isTrusted || actions.inert) return
          event.stopPropagation()
          hooks.pick(code)
          syncLanguages()
        },
        listen,
      )
      langChipBox.append(btn)
    }
    langGroup.hidden = !currentEnabled
  }

  const unsubscribeLangs = hudOptions.languageHooks?.subscribe?.(syncLanguages)

  function cancelDelay() {
    clearTimeout(timer)
    timer = undefined
  }

  function show(open: boolean) {
    cancelDelay()
    if (!open) element.scrollLeft = 0
    actions.inert = !open
    element.toggleAttribute('data-open', open)
    disclosure.setAttribute('aria-expanded', String(open))
  }

  function delayed(open: boolean) {
    cancelDelay()
    timer = setTimeout(() => {
      timer = undefined
      if (open || (!hovered.size && !element.matches(':focus-within'))) show(open)
    }, HOVER_DELAY)
  }

  function bind(trigger: HTMLElement) {
    if (life.signal.aborted || triggers.has(trigger)) return
    triggers.add(trigger)
    trigger.addEventListener(
      'pointerenter',
      (e) => {
        if (e.pointerType === 'touch') return
        const entering = !hovered.size
        hovered.add(trigger)
        if (entering && !e.buttons) delayed(true)
      },
      listen,
    )
    trigger.addEventListener(
      'pointerleave',
      (e) => {
        if (e.pointerType === 'touch') return
        hovered.delete(trigger)
        if (!hovered.size) delayed(false)
      },
      listen,
    )
    // Leave the original down/up target alone, even if a hover timer was pending.
    trigger.addEventListener('pointerdown', cancelDelay, { ...listen, passive: true })
    trigger.addEventListener(
      'pointerup',
      (e) => {
        if (e.pointerType !== 'touch' && hovered.has(trigger) && actions.inert) delayed(true)
      },
      { ...listen, passive: true },
    )
    trigger.addEventListener(
      'click',
      (e) => {
        if (e.isTrusted && e.pointerType === 'touch' && !e.composedPath().includes(element)) show(true)
      },
      listen,
    )
    trigger.addEventListener(
      'focusin',
      (e) => {
        if (e.target !== disclosure && (e.target as Element | null)?.matches(':focus-visible')) show(true)
      },
      listen,
    )
    trigger.addEventListener(
      'focusout',
      (e) => {
        if (!hovered.size && !trigger.contains(e.relatedTarget as Node | null)) delayed(false)
      },
      listen,
    )
  }

  disclosure.addEventListener(
    'click',
    (e) => {
      if (!e.isTrusted) return
      e.stopPropagation()
      show(actions.inert)
    },
    listen,
  )
  element.addEventListener(
    'keydown',
    (e) => {
      if (!e.isTrusted || e.key !== 'Escape' || actions.inert) return
      e.stopPropagation()
      disclosure.focus({ preventScroll: true })
      show(false)
    },
    listen,
  )

  function setState(enabled: boolean, bilingual: boolean, includesMinutes: boolean) {
    currentEnabled = enabled
    const language = uiLocale()
    disclosure.title = translateMessage(language, 'popupMoreControls')
    disclosure.setAttribute('aria-label', disclosure.title)
    pip.title = labels.pip ?? translateMessage(language, 'wtMediaPip')
    pip.setAttribute('aria-label', pip.title)
    smaller.title = labels.smaller ?? translateMessage(language, 'wtMediaSmaller')
    smaller.setAttribute('aria-label', smaller.title)
    larger.title = labels.larger ?? translateMessage(language, 'wtMediaLarger')
    larger.setAttribute('aria-label', larger.title)
    abLoop.title = labels.loop ?? translateMessage(language, 'wtMediaLoop')
    abLoop.setAttribute('aria-label', abLoop.title)
    abLoop.hidden = !enabled || !hudOptions.supportsLoop
    const saveText =
      vocabSave.dataset.saved === '1'
        ? (labels.savedWord ?? translateMessage(language, 'wtLearnSaved'))
        : (labels.saveWord ?? translateMessage(language, 'wtLearnSaveWord'))
    vocabSave.title = saveText
    vocabSave.setAttribute('aria-label', saveText)
    vocabSave.hidden = !enabled || !hudOptions.supportsVocab
    const label = enabled ? labels.stop : labels.start
    toggleLabel.textContent = toggle.title = label
    toggle.setAttribute('aria-label', label)
    toggle.setAttribute('aria-pressed', String(enabled))
    const modeLabel = (bilingual ? labels.translatedOnly : labels.bilingual) ?? ''
    mode.textContent = mode.title = modeLabel
    mode.setAttribute('aria-label', modeLabel)
    mode.setAttribute('aria-pressed', String(bilingual))
    mode.hidden = !enabled || !modeLabel
    minutes.textContent = minutes.title = labels.minutes ?? translateMessage(language, 'wtMediaMinutes')
    minutes.setAttribute('aria-label', minutes.title)
    minutes.hidden = !includesMinutes
    syncLanguages()
  }

  function setLoopState(active: boolean, available: boolean) {
    abLoop.setAttribute('aria-pressed', String(active))
    abLoop.disabled = !active && !available
  }

  function markVocabSaved() {
    clearTimeout(savedTimer)
    const language = uiLocale()
    const savedLabel = labels.savedWord ?? translateMessage(language, 'wtLearnSaved')
    vocabSave.dataset.saved = '1'
    vocabSave.textContent = '✓★'
    vocabSave.title = savedLabel
    vocabSave.setAttribute('aria-label', savedLabel)
    savedTimer = setTimeout(() => {
      savedTimer = undefined
      if (life.signal.aborted) return
      delete vocabSave.dataset.saved
      vocabSave.textContent = '+★'
      const idleLabel = labels.saveWord ?? translateMessage(language, 'wtLearnSaveWord')
      vocabSave.title = idleLabel
      vocabSave.setAttribute('aria-label', idleLabel)
    }, 1500)
  }

  setState(false, false, false)
  bind(element)
  return {
    element,
    bind,
    setState,
    setLoopState,
    markVocabSaved,
    syncLanguages,
    revealPip() {
      if (life.signal.aborted) return
      show(true)
      pip.focus({ preventScroll: true })
      // The actions strip can scroll independently in a narrow player.
      const box = element.getBoundingClientRect()
      const target = pip.getBoundingClientRect()
      if (target.right > box.right) element.scrollLeft += target.right - box.right
      else if (target.left < box.left) element.scrollLeft += target.left - box.left
    },
    dispose() {
      life.abort()
      unsubscribeLangs?.()
      cancelDelay()
      clearTimeout(savedTimer)
      hovered.clear()
      element.remove()
    },
  }
}
