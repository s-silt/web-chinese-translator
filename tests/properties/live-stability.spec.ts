import fc from 'fast-check'
import { expect, it } from 'vitest'
import { createLiveDraft } from '../../src/translation/live-draft'
import { observeLiveSource } from '../../src/translation/live-source'
import { settleTime } from '../unit/core/time-element'

it('commits the latest revision of each alternating speaker once, in turn order', () => {
  fc.assert(
    fc.property(
      fc.array(fc.array(fc.integer({ min: 0, max: 9999 }), { minLength: 1, maxLength: 6 }), {
        minLength: 1,
        maxLength: 24,
      }),
      (turns) => {
        const m = createLiveDraft()
        const actual: string[] = [],
          expected: string[] = []
        let now = 0
        turns.forEach((revisions, i) => {
          const speaker = 'Speaker ' + (i % 3)
          revisions.forEach((v, j) => {
            const text = 'turn ' + i + ' public release number ' + v
            for (const u of m.observe(speaker, text, false, ++now))
              if (u.phase === 'commit') actual.push(u.speaker + '|' + u.text)
            if (j === revisions.length - 1) expected.push(speaker + '|' + text)
          })
        })
        for (const u of m.tick(now + 1200)) if (u.phase === 'commit') actual.push(u.speaker + '|' + u.text)
        expect(actual).toEqual(expected)
        expect(m.tick(now + 5000)).toEqual([])
      },
    ),
    { numRuns: 100 },
  )
})

const meetingLayouts = {
  meet: { region: 'jsname="dsyhDe"', row: 'class="nMcdL"', author: 'class="NWpY1d"', field: 'class="ygicle"' },
  teams: {
    region: 'data-tid="closed-captions-renderer"',
    row: 'data-tid="closed-caption-item"',
    author: 'data-tid="closed-caption-author"',
    field: 'data-tid="closed-caption-text"',
  },
} as const

const meetingTurn = fc.record({
  nested: fc.boolean(),
  replace: fc.boolean(),
  revisions: fc.array(
    fc.array(fc.constantFrom('publish', 'the', 'report', 'after', 'our', 'review', 'today'), {
      minLength: 2,
      maxLength: 5,
    }),
    { minLength: 2, maxLength: 3 },
  ),
})

it('observes virtualized meeting revisions without writing native captions, touching controls or publishing after disposal', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.constantFrom('teams' as const, 'meet' as const),
      fc.uniqueArray(fc.constantFrom('Ada', '陈明', 'Jo García', '김 선생', 'أمل'), { minLength: 2, maxLength: 4 }),
      fc.array(meetingTurn, { minLength: 3, maxLength: 5 }),
      async (site, speakers, turns) => {
        const layout = meetingLayouts[site],
          fixture = document.createElement('main')
        fixture.innerHTML =
          '<section ' +
          layout.region +
          '><div class="rows"></div>' +
          '<aside role="toolbar"><button>Native controls</button><span ' +
          layout.field +
          '>Toolbar decoy</span></aside>' +
          '<div data-tid="chat-pane"><textarea></textarea><span ' +
          layout.field +
          '>Chat decoy</span></div></section>'
        document.body.append(fixture)
        const rows = fixture.querySelector('.rows')!,
          chat = fixture.querySelector('textarea')!
        chat.value = 'Unsent meeting chat'
        chat.focus()
        chat.setSelectionRange(2, 5)
        let writes = 0,
          interactions = 0
        const audit = new MutationObserver((records) => {
          writes += records.length
        })
        audit.observe(fixture, { childList: true, characterData: true, subtree: true, attributes: true })
        for (const type of ['click', 'input', 'change', 'focusin', 'focusout'])
          fixture.addEventListener(type, () => {
            ++interactions
          })
        // Only discard mutations made synchronously by the fixture's own virtual renderer.
        function nativeRender(render: () => void) {
          writes += audit.takeRecords().length
          render()
          audit.takeRecords()
          return fixture.outerHTML
        }
        async function verifyNative(expected: string) {
          await settleTime()
          expect(writes + audit.takeRecords().length).toBe(0)
          expect(fixture.outerHTML).toBe(expected)
          expect([chat.value, chat.selectionStart, chat.selectionEnd]).toEqual(['Unsent meeting chat', 2, 5])
          expect(document.activeElement).toBe(chat)
          expect(interactions).toBe(0)
        }
        const actual: string[][] = [],
          expected: string[][] = []
        const before = fixture.outerHTML
        const dispose = observeLiveSource(site, (speaker, text) => actual.push([speaker, text]))
        try {
          await verifyNative(before)
          for (const [i, turn] of turns.entries()) {
            const speaker = speakers[i % speakers.length]!
            // Retain at most two physical rows; recycle the oldest one on every subsequent turn.
            let row = rows.children.length === 2 ? rows.firstElementChild! : document.createElement('div')
            for (const [j, tail] of turn.revisions.entries()) {
              const text = 'Agenda ' + i + ' revision ' + j + ' ' + tail.join(' ')
              const snapshot = nativeRender(() => {
                if (j && turn.replace) {
                  const next = document.createElement('div')
                  row.replaceWith(next)
                  row = next
                }
                const template = document.createElement('template')
                template.innerHTML =
                  '<div ' + layout.row + '><b ' + layout.author + '></b><span ' + layout.field + '></span></div>'
                const shape = template.content.firstElementChild!
                for (const attr of shape.attributes) row.setAttribute(attr.name, attr.value)
                row.setAttribute('data-utterance-id', String(i))
                const label = shape.querySelector('b')!,
                  body = shape.querySelector('span')!
                label.textContent = speaker
                if (turn.nested) body.append(label)
                body.append('[' + speaker + '] ' + text)
                row.replaceChildren(...Array.from(shape.childNodes))
                if (!j) rows.append(row)
              })
              expected.push([speaker, text])
              await verifyNative(snapshot)
              expect(actual).toEqual(expected)
            }
          }
          nativeRender(() => {
            rows.lastElementChild!.querySelector('span')!.append(' queued before disposal')
          })
          dispose()
          const after = nativeRender(() => {
            rows.lastElementChild!.querySelector('span')!.append(' after disposal')
          })
          await verifyNative(after)
          expect(actual).toEqual(expected)
        } finally {
          dispose()
          audit.disconnect()
          fixture.remove()
        }
      },
    ),
    { numRuns: 24 },
  )
}, 30_000)
