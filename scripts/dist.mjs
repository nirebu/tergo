import { copyFileSync, mkdirSync, rmSync } from 'node:fs'

const output = new URL('../dist/', import.meta.url)
rmSync(output, { recursive: true, force: true })
mkdirSync(output)
for (const file of ['index.html', 'styles.css', 'tergo.svg', 'bundle.js']) {
  copyFileSync(new URL(`../${file}`, import.meta.url), new URL(file, output))
}
