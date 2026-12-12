import { readFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'

const types: Record<string, string> = {
  js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', html: 'text/html; charset=utf-8',
  woff: 'font/woff', woff2: 'font/woff2',
}

export async function serveFrontend(dist = new URL('../dist/ledgerline/', import.meta.url), watch = false) {
  const html = new URL('index.html', dist)
  const index = watch ? undefined : await readFile(html)
  return async (req: IncomingMessage, res: ServerResponse) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.statusCode = 405; res.end(); return }
    const path = new URL(req.url ?? '/', 'http://localhost').pathname
    const asset = path.match(/^\/assets\/([\w.-]+\.(js|css|woff2?))$/)
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
    try {
      const body = asset ? await readFile(new URL(`assets/${asset[1]}`, dist)) : (path === '/' ? index ?? await readFile(html) : null)
      if (!body) { res.statusCode = 404; res.end(); return }
      res.setHeader('Content-Type', types[asset?.[2] ?? 'html'])
      res.setHeader('Cache-Control', asset ? 'public, max-age=31536000, immutable' : 'no-cache')
      res.end(req.method === 'HEAD' ? undefined : body)
    } catch {
      res.statusCode = 404
      res.end()
    }
  }
}
