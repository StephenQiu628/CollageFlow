import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

// Each suite gets a fresh process, browser profile, downloads and IndexedDB.
const suites = [
  'library', 'pdf-import', 'pdf-export', 'pdf-svg-geometry', 'tiff-import',
  'vector',
  'desktop',
  'rows',
  'editor', 'export', 'edge', 'recovery', 'splits', 'print', 'insets',
  'replace', 'labels', 'svg', 'typeset', 'project', 'preset', 'inset-text',
  'photos', 'tiff', 'text-review', 'journal', 'annotations', 'paper-checks', 'editing-notes', 'scale',
]
for (const name of suites) {
  console.log('\n--- ' + name)
  const file = fileURLToPath(new URL(name + '.mjs', import.meta.url))
  const result = spawnSync(process.execPath, [file], { stdio: 'inherit' })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status || 1)
}
console.log('\nPASS · all ' + suites.length + ' browser suites')
