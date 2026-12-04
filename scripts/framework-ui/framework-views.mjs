/** Shared by server rendering and both production React DOM renderers. */
export const initialState = { ids: [1, 2, 3], toggle: false, label: 'Settings', portal: false }

export function reactView(React, state, portal, suspense, boundary) {
  const h = React.createElement
  const content = h(
    'section',
    null,
    h('p', { id: 'description' }, 'This framework owns the paragraph and its original text node.'),
    h('button', { id: 'keeper', title: 'Settings' }, 'Settings'),
    h('button', { id: 'variable', title: state.label }, state.label),
    h(
      'div',
      { id: 'list' },
      state.ids.map((id) => h('button', { key: id, 'data-key': id }, id % 2 ? 'Issues' : 'Settings')),
    ),
    state.toggle ? h('b', null, 'Settings') : h('i', null, 'Issues'),
    state.portal && portal ? portal(h('button', { id: 'portal-label' }, 'Settings')) : null,
  )
  const resolved = boundary ? h(boundary, null, content) : content
  return suspense ? h(React.Suspense, { fallback: h('span', null, 'Loading') }, resolved) : resolved
}

export async function mountVue(Vue, hydrate) {
  const { createApp, createSSRApp, Teleport, shallowRef, h, nextTick } = Vue
  const state = shallowRef(initialState)
  const components = ['i', 'b'].map((tag) => ({ render: () => h(tag, tag === 'i' ? 'Issues' : 'Settings') }))
  const App = {
    render() {
      const s = state.value
      return h('section', [
        h('button', { id: 'keeper', title: 'Settings' }, 'Settings'),
        h('button', { id: 'variable', title: s.label }, s.label),
        h(
          'div',
          { id: 'list' },
          s.ids.map((id) => h('button', { key: id, 'data-key': id }, id % 2 ? 'Issues' : 'Settings')),
        ),
        h(components[Number(s.toggle)]),
        s.portal ? h(Teleport, { to: '#portal' }, h('button', { id: 'portal-label' }, 'Settings')) : null,
      ])
    },
  }
  if (hydrate === 'server') return createSSRApp(App)
  const app = hydrate ? createSSRApp(App) : createApp(App)
  app.mount('#root')
  await nextTick()
  return {
    render: async (s) => {
      state.value = s
      await nextTick()
    },
    unmount: () => app.unmount(),
  }
}

export function mountShadow() {
  class FixtureToolbar extends HTMLElement {
    constructor() {
      super()
      const shadow = this.attachShadow({ mode: 'open' })
      shadow.innerHTML =
        '<button id="keeper" title="Settings">Settings</button><button id="variable" title="Settings">Settings</button><slot name="commands"></slot><span id="switch"></span>'
      this.previousLabel = 'Settings'
    }
    render(state) {
      const variable = this.shadowRoot.querySelector('#variable')
      if (state.label !== this.previousLabel) {
        variable.firstChild.data = variable.title = state.label
        this.previousLabel = state.label
      }
      const byKey = new Map(Array.from(this.children, (el) => [Number(el.dataset.key), el]))
      for (const [index, id] of state.ids.entries()) {
        let item = byKey.get(id)
        if (!item) {
          item = document.createElement('button')
          item.dataset.key = String(id)
          item.slot = 'commands'
          item.textContent = id % 2 ? 'Issues' : 'Settings'
        }
        byKey.delete(id)
        if (this.children[index] !== item) this.insertBefore(item, this.children[index] ?? null)
      }
      for (const el of byKey.values()) el.remove()
      this.shadowRoot.querySelector('#switch').hidden = !state.toggle
      const portal = document.querySelector('#portal')
      if (state.portal && !portal.firstChild) {
        const button = document.createElement('button')
        button.id = 'portal-label'
        button.textContent = 'Settings'
        portal.append(button)
      } else if (!state.portal) portal.replaceChildren()
    }
  }
  customElements.define('framework-toolbar', FixtureToolbar)
  const host = new FixtureToolbar()
  document.querySelector('#root').append(host)
  host.render(initialState)
  return {
    render: (s) => host.render(s),
    unmount: () => {
      host.remove()
      document.querySelector('#portal').replaceChildren()
    },
  }
}
