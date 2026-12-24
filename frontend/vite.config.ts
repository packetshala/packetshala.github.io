/// <reference types="vitest/config" />
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig, type Plugin } from 'vite'

const file = (p: string) => new URL(p, import.meta.url)

/** `virtual:ai-prompt`: the instructions of the AI assistant, kept in one place (backend/app/assistant.py). */
function aiPrompt(): Plugin {
  return {
    name: 'packetshala-ai-prompt',
    resolveId: (id) => (id === 'virtual:ai-prompt' ? '\0ai-prompt' : undefined),
    load(id) {
      if (id !== '\0ai-prompt') return
      const m = /SYSTEM_PROMPT = """([\s\S]*?)"""/.exec(readFileSync(file('../backend/app/assistant.py'), 'utf8'))
      if (!m) throw new Error('SYSTEM_PROMPT not found in assistant.py')
      return `export default ${JSON.stringify(m[1])}`
    },
  }
}

/** Browser version (`npm run build:web`): can be installed and works offline after the first visit. */
function webApp(): Plugin {
  const icons = ['icon-192.png', 'icon-512.png', 'icon-maskable.png']
  return {
    name: 'packetshala-web-app',
    apply: (_, env) => env.mode === 'web',
    transformIndexHtml: (html) =>
      html
        .replace('<title>PacketShala - CCNA Practice &amp; Simulation</title>', '<title>PacketShala - CCNA labs in your browser</title>')
        .replace(
          '</head>',
          `  <meta name="description" content="Practise for the CCNA in your browser: build networks, configure routers and switches, do labs that check your work. Free, nothing to install." />
    <link rel="canonical" href="https://packetshala.github.io/app/" />
    <link rel="manifest" href="./manifest.webmanifest" />
    <link rel="apple-touch-icon" href="./icon-192.png" />
    <meta name="theme-color" content="#0b1220" />
  </head>`,
        )
        .replace('<div id="root"></div>', '<div id="root"></div>\n    <noscript>PacketShala needs JavaScript. Switch it on in the settings of your browser.</noscript>'),
    generateBundle(_, bundle) {
      for (const n of icons) this.emitFile({ type: 'asset', fileName: n, source: readFileSync(file(`web/${n}`)) })
      this.emitFile({
        type: 'asset',
        fileName: 'manifest.webmanifest',
        source: JSON.stringify(
          {
            name: 'PacketShala',
            short_name: 'PacketShala',
            description: 'CCNA practice: network simulator, labs, lessons and quizzes',
            start_url: './',
            scope: './',
            display: 'standalone',
            background_color: '#0b1220',
            theme_color: '#0b1220',
            icons: [
              { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
              { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
              { src: 'icon-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
            ],
          },
          null,
          1,
        ),
      })
      const files = ['./', './favicon.svg', './manifest.webmanifest', './icon-192.png', ...Object.keys(bundle).filter((f) => f.startsWith('assets/')).map((f) => `./${f}`)].sort()
      const hash = createHash('sha256').update(files.join('\n')).digest('hex').slice(0, 12)
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: readFileSync(file('web/sw.js'), 'utf8').replace("'%FILES%'", JSON.stringify(files)).replace('%HASH%', hash) })
    },
  }
}

// The FastAPI backend runs on port 8000; during development the Vite dev
// server proxies /api requests to it. `--mode web` makes the browser version
// (no backend) that is published at https://packetshala.github.io/app/.
export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss(), aiPrompt(), webApp()],
  base: mode === 'web' ? './' : '/',
  server: {
    port: 5173,
    proxy: { '/api': 'http://127.0.0.1:8000' },
  },
  build: { chunkSizeWarningLimit: 4000, ...(mode === 'web' ? { outDir: '../docs/app', emptyOutDir: true } : {}) },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
}))
