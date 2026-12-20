import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import basicSsl from '@vitejs/plugin-basic-ssl'
import { loadEnv, type Plugin } from 'vite'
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

export default defineConfig({
  plugins: [react(), basicSsl(), googleTokenDev()],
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
