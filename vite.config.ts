import { readFileSync } from 'node:fs'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

/** Inline this one-page application so researchers can also double-click the build offline.
 * Fail visibly if a future change introduces another independently loaded asset.
 */
function portablePage(): Plugin {
  return {
    name: 'collageflow-portable-page',
    apply: 'build',
    enforce: 'post',
    generateBundle: {
      order: 'post',
      handler(_, bundle) {
        const page = bundle['index.html']
        if (!page || page.type !== 'asset') this.error('Missing index.html')
        let html = String(page.source)
        const icon = readFileSync(new URL('./public/mark.svg', import.meta.url), 'utf8')
        html = html.replace('./mark.svg', 'data:image/svg+xml,' + encodeURIComponent(icon))
        for (const [path, resource] of Object.entries(bundle)) {
          if (path === 'index.html') continue
          if (resource.type === 'chunk' && resource.isEntry && html.includes(path)) {
            const js = resource.code.replace(/<\/script/gi, '<\\/script')
            html = html.replace(/<script[^>]*src="[^"]+\.js"[^>]*><\/script>/, () => '<script type="module">' + js + '</script>')
          } else if (resource.type === 'asset' && path.endsWith('.css') && html.includes(path)) {
            html = html.replace(/<link[^>]+href="[^"]+\.css"[^>]*>/, () => '<style>' + resource.source + '</style>')
          } else {
            this.error('Unexpected external resource: ' + path)
          }
          delete bundle[path]
        }
        if (/<script[^>]+src=|<link[^>]+stylesheet/i.test(html)) this.error('Build still needs external files')
        page.source = html
      },
    },
  }
}

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss(), portablePage()],
  build: {
    copyPublicDir: false,
    modulePreload: false,
    cssCodeSplit: false,
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
})
