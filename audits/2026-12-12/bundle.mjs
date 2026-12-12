import { readdirSync, readFileSync } from 'node:fs'
import { deflateRawSync } from 'node:zlib'
import { join } from 'node:path'
const out = {}
for (const target of ['chrome', 'edge', 'firefox']) {
  const root = '.output/' + target + '-mv3'
  const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'))
  const info = (out[target] = {
    files: 0,
    bytes: 0,
    js: 0,
    deflate6: 0,
    dictionaries: 0,
    dictBytes: 0,
    hosts: manifest.host_permissions.length,
    main: {},
  })
  for (const f of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!f.isFile()) continue
    const b = readFileSync(join(f.parentPath, f.name))
    info.files++
    info.bytes += b.length
    info.deflate6 += deflateRawSync(b).length
    if (f.name.endsWith('.js')) info.js += b.length
    if (['web-translate.js', 'background.js', 'input-frame.js', 'content.js'].includes(f.name))
      info.main[f.name] = b.length
    if (f.parentPath.includes('dictionaries')) {
      info.dictionaries++
      info.dictBytes += b.length
    }
  }
}
process.stdout.write(JSON.stringify(out, null, 2))
