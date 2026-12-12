import type { BrowserContext } from '@playwright/test'

/** Close only this test's persistent Chromium profile and wait for transport shutdown before reusing it. */
export async function closePersistentContext(context: BrowserContext): Promise<void> {
  const browser = context.browser()
  if (process.platform !== 'win32' || !browser) {
    await context.close()
    return
  }
  if (!browser.isConnected()) return
  const disconnected = new Promise<void>((resolve) => browser.once('disconnected', () => resolve()))
  try {
    // On Windows, closing the last window can terminate Chromium before context.close() replies.
    try {
      await Promise.all(context.pages().map((page) => page.close()))
    } finally {
      if (!context.isClosed()) await context.close()
    }
  } catch (error) {
    if (!(error instanceof Error) || !error.message.includes('Target page, context or browser has been closed'))
      throw error
  }
  await disconnected
}
