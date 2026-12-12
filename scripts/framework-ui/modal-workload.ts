/** Invoked inside a real Chromium document with one of the two full translation engines installed. */
export async function measureMount(shape: 'dialog' | 'command', backlog: number, expected: Record<string, string>) {
  const section = document.createElement('section')
  document.body.append(section)
  const background = document.createElement('div')
  const actions = Array.from({ length: backlog }, () => {
    const button = document.createElement('button')
    button.textContent = 'Cancel'
    background.append(button)
    return button
  })
  const overlay = document.createElement(shape === 'dialog' ? 'dialog' : 'div')
  if (shape === 'command') {
    overlay.setAttribute('cmdk-root', '')
    overlay.setAttribute('role', 'dialog')
  }
  const controls = ['Cancel', 'Close', 'Cancel', 'Close'].map((source) => {
    const button = document.createElement('button')
    const text = document.createTextNode(source)
    button.append(text)
    overlay.append(button)
    return { button, text, source }
  })
  const code = document.createElement('code')
  code.textContent = 'Cancel'
  overlay.append(code)
  // Translate the actual node in place. Browser writes through either DOM accessor are timed
  // at the setter, independently of when the observer or a subsequent animation frame runs.
  const targets = new Map(controls.map((row) => [row.text as Node, expected[row.source]]))
  let readyAt: number | undefined
  const changed = new Set<Node>()
  const hooks: (() => void)[] = []
  for (const [proto, key] of [
    [Node.prototype, 'nodeValue'],
    [CharacterData.prototype, 'data'],
  ] as const) {
    const descriptor = Object.getOwnPropertyDescriptor(proto, key)!
    const write = descriptor.set!
    Object.defineProperty(proto, key, {
      ...descriptor,
      set(this: Node, value: string) {
        write.call(this, value)
        if (targets.has(this) && targets.get(this) === value) {
          changed.add(this)
          if (readyAt === undefined && changed.size === targets.size) readyAt = performance.now()
        }
      },
    })
    hooks.push(() => Object.defineProperty(proto, key, descriptor))
  }
  try {
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    const start = performance.now()
    section.append(background, overlay)
    if (overlay instanceof HTMLDialogElement) overlay.showModal()
    const firstFrame = await new Promise<{ ms: number; translated: boolean }>((resolve) =>
      requestAnimationFrame(() =>
        resolve({
          ms: performance.now() - start,
          translated: controls.every((row) => row.text.data === expected[row.source]),
        }),
      ),
    )
    const max = start + 20_000
    while (readyAt === undefined || actions.some((button) => button.textContent !== expected.Cancel)) {
      if (performance.now() > max)
        throw new Error(
          'Untranslated overlay or background in ' +
            shape +
            ': ' +
            JSON.stringify({
              changed: changed.size,
              texts: controls.map((c) => c.text.data),
              background: actions.filter((b) => b.textContent === expected.Cancel).length,
              expected,
            }),
        )
      await new Promise((resolve) => setTimeout(resolve, 15))
    }
    if (!controls.every((row) => row.button.firstChild === row.text) || code.textContent !== 'Cancel') {
      throw new Error('Overlay text identity or protected code changed')
    }
    return {
      readyMs: readyAt - start,
      firstFrameMs: firstFrame.ms,
      translatedAtFirstFrame: firstFrame.translated,
      backgroundTranslated: actions.length,
      controlsTranslated: controls.length,
    }
  } finally {
    for (const restore of hooks) restore()
    section.remove()
  }
}
