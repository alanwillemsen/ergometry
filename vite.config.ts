import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import basicSsl from '@vitejs/plugin-basic-ssl'
import { loadEnv, type Plugin } from 'vite'
import { readFileSync } from 'node:fs'
import { exchangeGoogleToken } from './api/google-token.js'

// In production /api/google-token is a Vercel function. The dev server has no
// functions, so it answers the same address with the same code, reading
// GOOGLE_CLIENT_SECRET from .env.local.
function googleTokenDev(): Plugin {
  return {
    name: 'google-token-dev',
    configureServer(server) {
      const env = loadEnv(server.config.mode, process.cwd(), '')
      server.middlewares.use('/api/google-token', (req, res) => {
        const send = (status: number, json: unknown) => {
          res.statusCode = status
          res.setHeader('Content-Type', 'application/json')
          res.setHeader('Cache-Control', 'no-store')
          res.end(JSON.stringify(json))
        }
        if (req.method !== 'POST') return send(405, { error: 'method_not_allowed' })
        let raw = ''
        req.on('data', (chunk) => { raw += chunk })
        req.on('end', () => {
          let body: unknown = null
          try { body = JSON.parse(raw) } catch { /* reported as invalid_request */ }
          exchangeGoogleToken(body, env).then((out) => send(out.status, out.json))
        })
      })
    },
  }
}

// The guide to the app and its plan format (src/model/planGuide.md), for a
// reader that does not run the app: a search engine, a link preview, or an AI
// assistant asked to write a plan. It is served as /llms.txt, and written into
// index.html, so that fetching the site's address finds it. Without it such a
// reader gets an empty page, since everything else is drawn by JavaScript.
function planGuide(): Plugin {
  const read = () => readFileSync(new URL('./src/model/planGuide.md', import.meta.url), 'utf8').trim() + '\n'
  const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  return {
    name: 'plan-guide',
    configureServer(server) {
      server.middlewares.use('/llms.txt', (_req, res) => {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8')
        res.end(read())
      })
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'llms.txt', source: read() })
    },
    transformIndexHtml: (html) => html.replace('<!-- plan-guide -->', () => escapeHtml(read())),
  }
}

export default defineConfig({
  plugins: [react(), basicSsl(), googleTokenDev(), planGuide()],
  server: {
    host: true,
    port: 5174,
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test-setup.ts'],
  },
})
