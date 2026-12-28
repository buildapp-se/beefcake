import { defineConfig } from 'vite'
import preact from '@preact/preset-vite'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  base: '/beefcake/',
  // Byggversionen i felrapporterna (reportClientError): commit i CI, 'dev' lokalt
  define: { 'import.meta.env.VITE_BUILD': JSON.stringify((process.env.GITHUB_SHA ?? 'dev').slice(0, 7)) },
  plugins: [
    preact(),
    VitePWA({
      // 'prompt': en ny version väntar tills användaren trycker Ladda om (UpdateBanner), aldrig mitt i ett pass
      registerType: 'prompt',
      includeAssets: ['icons/favicon.svg', 'icons/favicon-32.png', 'icons/apple-touch-icon.png'],
      manifest: {
        name: 'Beefcake träningslogg',
        short_name: 'Beefcake',
        description: 'Logga set med en hand och se vad du lyfte förra gången.',
        lang: 'sv',
        theme_color: '#1b2634',
        background_color: '#1b2634',
        display: 'standalone',
        orientation: 'portrait-primary',
        scope: '/beefcake/',
        start_url: '/beefcake/',
        screenshots: [
          { src: 'icons/screenshot-log.png', sizes: '390x844', type: 'image/png', form_factor: 'narrow', label: 'Logga pass' },
          { src: 'icons/screenshot-home.png', sizes: '390x844', type: 'image/png', form_factor: 'narrow', label: 'Hem' }
        ],
        icons: [
          {
            src: 'icons/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any'
          },
          {
            src: 'icons/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any'
          },
          {
            src: 'icons/icon-maskable-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'maskable'
          },
          {
            src: 'icons/icon-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable'
          }
        ]
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,jpg,svg,woff2}'],
        // Behövs aldrig offline: og-bilden läses av delningstjänster, skärmbilderna bara vid installation,
        // och pwa-*.png, apple-touch-icon.png och favicon.ico i roten är äldre Cartman-ikoner som inget länkar till
        globIgnores: ['og-image-*.png', 'icons/screenshot-*.png', 'pwa-*.png', 'apple-touch-icon.png', 'favicon.ico'],
        // Firebase-SDK:n laddas från gstatic vid start; utan cache startar appen inte offline
        runtimeCaching: [{
          urlPattern: /^https:\/\/www\.gstatic\.com\/firebasejs\//,
          handler: 'CacheFirst',
          options: { cacheName: 'firebase-sdk', expiration: { maxEntries: 8, maxAgeSeconds: 60 * 60 * 24 * 90 } }
        }, {
          // Övningsdatabasens bilder (jsDelivr, låst commit, och egna miniatyrer): sedda bilder finns kvar offline
          urlPattern: /^https:\/\/cdn\.jsdelivr\.net\/gh\/yuhonas\/free-exercise-db@|\/beefcake\/exdb\//,
          handler: 'CacheFirst',
          options: { cacheName: 'exercise-images', expiration: { maxEntries: 400, maxAgeSeconds: 60 * 60 * 24 * 180 }, cacheableResponse: { statuses: [0, 200] } }
        }]
      }
    })
  ],
  build: {
    // Övningsdatabasen är en egen chunk på 770 kB (150 kB gzip) som bara laddas på /ovningar
    chunkSizeWarningLimit: 800,
    target: 'es2020',
    minify: 'esbuild'
  }
})
