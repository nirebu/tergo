import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { build } from 'esbuild'

// Fingerprint the bundle before inserting its own ID. No Git checkout required.
const marker = 'TERGO_BUILD_FINGERPRINT'
const { outputFiles: [bundle] } = await build({
  entryPoints: ['src/main.js'], bundle: true, format: 'iife', minify: true, write: false,
  define: { __BUILD_ID__: JSON.stringify(marker) },
})
const hash = createHash('sha256').update(bundle.contents)
for (const file of ['index.html', 'styles.css', 'tergo.svg']) hash.update(readFileSync(file))
writeFileSync('bundle.js', bundle.text.replace(marker, hash.digest('hex').slice(0, 12)))
