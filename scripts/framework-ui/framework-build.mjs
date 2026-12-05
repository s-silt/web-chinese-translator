/** Build fixture assets with private framework dependencies, separate from the extension manifest.
 * bun scripts/framework-ui/framework-build.mjs <dependency-root> <asset-directory>
 * Each dependency-root/{react18,react19,vue,turbo} contains its own real version, see framework-cloud.py.
 */
import { build } from 'esbuild'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const [deps, output] = process.argv.slice(2).map((p) => resolve(p))
if (!deps || !output) throw new Error('Expected dependency root and asset directory')
await mkdir(output, { recursive: true })
const local = fileURLToPath(new URL('./', import.meta.url))
const views = await readFile(join(local, 'framework-views.mjs'), 'utf8')
const sources = views.replaceAll('export ', '')
const require = createRequire(import.meta.url)
async function fromText(folder, contents, name, server = false) {
  const outfile = join(output, name)
  await build({
    stdin: { contents: sources + '\n' + contents, resolveDir: join(deps, folder) },
    platform: server ? 'node' : 'browser',
    format: server ? 'cjs' : 'iife',
    outfile,
    bundle: true,
    define: {
      'process.env.NODE_ENV': '"development"',
      __VUE_OPTIONS_API__: 'true',
      __VUE_PROD_DEVTOOLS__: 'false',
      __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'true',
    },
  })
  return outfile
}
const manifest = {}
for (const family of ['react18', 'react19']) {
  manifest[family] = JSON.parse(await readFile(join(deps, family, 'node_modules/react/package.json'), 'utf8')).version
  const ssr = await fromText(
    family,
    `
    import React from 'react'
    import { renderToString } from 'react-dom/server'
    module.exports = suspense => renderToString(reactView(React,initialState,null,suspense))
  `,
    family + '.cjs',
    true,
  )
  for (const suspense of [false, true]) {
    await writeFile(join(output, family + (suspense ? '-suspense' : '') + '.html'), require(ssr)(suspense))
  }
  await fromText(
    family,
    `
    import React from 'react'
    import { hydrateRoot } from 'react-dom/client'
    import { createPortal, flushSync } from 'react-dom'
    window.mountFixture = async () => {
      let acknowledge
      const painted = new Promise(resolve => { acknowledge = resolve })
      // The independent slow-boundary test controls this promise. The original matrix never sets it.
      let hold = location.search === '?case=held-suspense'
      const untilReleased = hold && new Promise(resolve => {
        window.releaseBoundary = () => { hold = false; resolve() }
      })
      function Boundary({children}) {
        if (hold) throw untilReleased
        React.useLayoutEffect(() => { acknowledge() }, [])
        return children
      }
      function App({ state }) {
        React.useEffect(() => {
          const host = document.querySelector('react-app[data-ssr="true"]')
          if (host) requestAnimationFrame(() => requestIdleCallback(() => host.classList.add('loaded')))
        }, [])
        return reactView(React, state, child => createPortal(child,document.querySelector('#portal')), location.search.includes('suspense'), Boundary)
      }
      const app = state => React.createElement(App, {state})
      window.hydrationErrors = []
      const root = hydrateRoot(document.querySelector('#root'),app(initialState), {
        onRecoverableError: error => window.hydrationErrors.push(String(error)),
      })
      await painted
      return { render: s => flushSync(() => root.render(app(s))), unmount: () => root.unmount() }
    }
  `,
    family + '.js',
  )
}
manifest.vue = JSON.parse(await readFile(join(deps, 'vue/node_modules/vue/package.json'), 'utf8')).version
const vueSSR = await fromText(
  'vue',
  `
  import * as Vue from 'vue'
  import { renderToString } from 'vue/server-renderer'
  module.exports = async () => renderToString(await mountVue(Vue,'server'))
`,
  'vue.cjs',
  true,
)
await writeFile(join(output, 'vue.html'), await require(vueSSR)())
await fromText(
  'vue',
  `import * as Vue from 'vue'; window.mountFixture = async () => {
  const mounted = await mountVue(Vue,true)
  if (location.search.includes('translate-fence')) document.querySelector('#root').removeAttribute('translate')
  return mounted
}`,
  'vue.js',
)
await fromText('vue', `window.mountFixture = mountShadow`, 'shadow.js')
manifest.turbo = JSON.parse(
  await readFile(join(deps, 'turbo/node_modules/@hotwired/turbo/package.json'), 'utf8'),
).version
await fromText(
  'turbo',
  `
  import * as Turbo from '@hotwired/turbo'
  window.Turbo = Turbo
  window.mountFixture = async () => {
    const frame = document.querySelector('turbo-frame')
    let count=0
    return {
      render: async s => {
        frame.src = location.origin + '/fixture-frame?n=' + (++count) + '&s=' + encodeURIComponent(JSON.stringify(s))
        await frame.loaded
      },
      unmount: () => { frame.remove(); document.querySelector('#keeper').remove() },
    }
  }
`,
  'turbo.js',
)
await build({
  entryPoints: [join(local, 'framework-engine.ts')],
  outfile: join(output, 'engine.js'),
  platform: 'browser',
  format: 'iife',
  globalName: 'FrameworkVerification',
  bundle: true,
  minify: true,
})
await build({
  stdin: {
    contents: "import { installTurboBridge } from '../../src/core/turbo-bridge'; installTurboBridge(window)",
    resolveDir: local,
  },
  outfile: join(output, 'bridge.js'),
  platform: 'browser',
  bundle: true,
  minify: true,
})
await writeFile(join(output, 'versions.json'), JSON.stringify(manifest))
