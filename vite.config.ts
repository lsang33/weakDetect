import { defineConfig } from 'vite'
import { version } from './package.json'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { copyFileSync, readFileSync } from 'fs'
import type { Plugin } from 'vite'
import { resolve } from 'path'

// Same-origin worker, language packs and the three LSTM variants used by Tesseract 7.
// Use package-lock versions in dev and production. No client-side CDN fallback.
function offlineOcr(): Plugin {
  const resources = new Map<string,string>([
    ['libheif-bundle.js', 'libheif-js/libheif-wasm/libheif-bundle.js'],
    ['LICENSE-heif.txt', 'libheif-js/libheif-wasm/LICENSE'],
    ['LICENSE-heif-js.txt', 'libheif-js/LICENSE'],
    ['worker.min.js', 'tesseract.js/dist/worker.min.js'],
    ['worker.min.js.LICENSE.txt', 'tesseract.js/dist/worker.min.js.LICENSE.txt'],
    ['LICENSE.txt', 'tesseract.js/LICENSE.md'],
    ['LICENSE-core.txt', 'tesseract.js-core/LICENSE'],
  ])
  for (const variant of ['', '-simd', '-relaxedsimd']) {
    const name = `tesseract-core${variant}-lstm.wasm.js`
    resources.set(name, 'tesseract.js-core/' + name)
  }
  for (const language of ['chi_sim','eng']) {
    const name = language + '.traineddata.gz'
    resources.set(name, `@tesseract.js-data/${language}/4.0.0_best_int/${name}`)
  }
  const load = (path: string) => readFileSync(resolve(__dirname, 'node_modules', path))
  return {
    name: 'offline-ocr',
    configureServer(server) {
      server.middlewares.use((req,res,next) => {
        const filename = req.url?.split('?')[0].match(/^\/(?:weakDetect\/)?ocr\/([^/]+)$/)?.[1]
        const asset = filename && resources.get(filename)
        if (!asset) return next()
        res.setHeader('Content-Type', filename.endsWith('.js') ? 'application/javascript' : 'application/octet-stream')
        res.end(load(asset))
      })
    },
    generateBundle() {
      for (const [name, path] of resources) {
        this.emitFile({ type:'asset', fileName:'ocr/'+name, source:load(path) })
      }
    },
  }
}

export default defineConfig({
  base: '/weakDetect/',
  server: { port: 5173, strictPort: true },
  define: {
    __BUILD_TIME__: JSON.stringify(new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })),
  },
  plugins: [
    react(),
    offlineOcr(),
    {
      name: 'build-extras',
      transformIndexHtml() {
        return [{ tag: 'meta', attrs: { name: 'weakdetect-version', content: version }, injectTo: 'head' }]
      },
      writeBundle(options) {
        const dir = options.dir ?? resolve(__dirname, 'dist')
        copyFileSync(resolve(dir, 'index.html'), resolve(dir, '404.html'))
      },
    },
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'icon-192.svg', 'icon-512.svg'],
      manifest: {
        name: '错题集',
        short_name: '错题集',
        description: '公务员考试错题分析工具，追踪薄弱点，精准复习',
        theme_color: '#F7F5F0',
        background_color: '#F7F5F0',
        display: 'standalone',
        orientation: 'portrait',
        start_url: '/weakDetect/',
        share_target: {
          action: '/weakDetect/receive', method: 'POST', enctype: 'multipart/form-data',
          params: { files: [{ name: 'images', accept: ['image/*'] }] },
        },
        icons: [
          {
            src: 'icon-192.png',
            sizes: '192x192',
            type: 'image/png',
          },
          {
            src: 'icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable',
          },
        ],
      },
      workbox: {
        importScripts: ['share-inbox.js'],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        globPatterns: ['**/*.{js,mjs,css,html,svg,png,woff2}', 'ocr/*.traineddata.gz'],
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'google-fonts-cache',
              expiration: { maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 365 },
            },
          },
        ],
      },
    }),
  ],
})
