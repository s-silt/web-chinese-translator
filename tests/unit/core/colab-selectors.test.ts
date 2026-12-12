import { describe, expect, it } from 'vitest'
import { isColabContent } from '../../../src/core/selectors'
import { closestComposed } from '../../../src/translation/sites'
import { Window } from 'happy-dom'

describe('Colab notebook boundaries', () => {
  it('identical class names on other hosts stay available; the renderer and editor leave adjacent controls available', () => {
    for (const hostname of ['colab.research.google.com', 'other.example']) {
      const win = new Window({ url: `https://${hostname}/notebooks/example.ipynb` })
      const doc = win.document as unknown as Document
      doc.body.innerHTML =
        '<div class="notebook-cell"><button id="run"></button><div class="editor"><span id="source"></span></div>' +
        '<div class="output"><div class="output-header"><button id="clear"></button></div>' +
        '<div class="output-iframe-container"><div id="log"></div></div></div></div>'
      const protectedOnThisSite = hostname === 'colab.research.google.com'
      for (const id of ['source', 'log'])
        expect(isColabContent(doc.getElementById(id)!, closestComposed)).toBe(protectedOnThisSite)
      for (const id of ['run', 'clear']) expect(isColabContent(doc.getElementById(id)!, closestComposed)).toBe(false)
      void win.happyDOM.close()
    }
  })
})
