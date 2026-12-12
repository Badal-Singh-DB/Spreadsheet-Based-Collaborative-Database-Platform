import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { InlineConfig } from 'vite'
import { createHttp, DEMO_EMAIL, DEMO_PASSWORD, password, passwordHash } from './http.ts'
import { openStore } from './store.ts'
import { serveFrontend } from './static.ts'

const production = process.env.NODE_ENV === 'production' || process.argv.includes('--production')
const apiOnly = process.argv.includes('--api-only')
const dev = process.argv.includes('--dev') && !production && !apiOnly
const origin = apiOnly ? undefined : process.env.LEDGER_ORIGIN
const url = process.env.LEDGER_DATABASE_URL
const demo = !production && !url
const host = process.env.LEDGER_HOST || '127.0.0.1'
const port = Number(process.env.LEDGER_PORT || '5173')

if (production && (!url || !origin || !/^https:\/\/[^/]+$/.test(origin))) {
  throw new Error('Production requires LEDGER_DATABASE_URL and an HTTPS LEDGER_ORIGIN.')
}
if (apiOnly && host !== '127.0.0.1') throw new Error('API-only mode requires the IPv4 loopback interface.')
if (demo && !['127.0.0.1', 'localhost', '::1'].includes(host)) throw new Error('Demo mode is limited to loopback.')
if (!Number.isInteger(port) || port < 0 || port > 65535 || (production && port === 0)) throw new Error('LEDGER_PORT is invalid.')

const directory = process.env.LEDGER_DATA_DIR ? resolve(process.env.LEDGER_DATA_DIR) :
  fileURLToPath(new URL('../.ledger-data/', import.meta.url))
if (demo && !apiOnly) await mkdir(directory, { recursive: true })
const store = await openStore({ url, directory: demo && !apiOnly ? directory : undefined, demo })
const dist = new URL(dev ? '../dist/ledger-dev/' : '../dist/ledgerline/', import.meta.url)
async function watchFrontend() {
  const settings: InlineConfig & { configLoader: 'runner' } = {
    configFile: fileURLToPath(new URL('../frontend/vite.config.mjs', import.meta.url)),
    configLoader: 'runner',
    build: { outDir: fileURLToPath(dist), watch: {}, emptyOutDir: false },
  }
  const { build } = await import('vite')
  const watcher = await build(settings)
  if (!('on' in watcher)) throw new Error('Vite did not start in watch mode.')
  try {
    await new Promise<void>((ready, reject) => {
      watcher.on('event', event => {
        if (event.code === 'END') ready()
        if (event.code === 'ERROR') {
          console.error(event.error.message)
          reject(event.error)
        }
      })
    })
  } catch (error) {
    await watcher.close()
    throw error
  }
  return watcher
}

try {
  if (!await store.hasOwner()) {
    const email = demo ? DEMO_EMAIL : process.env.LEDGER_OWNER_EMAIL?.trim().toLowerCase()
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Set LEDGER_OWNER_EMAIL to provision the workspace owner.')
    const secret = demo ? DEMO_PASSWORD : password(process.env.LEDGER_OWNER_PASSWORD)
    await store.addMember({ email, role: 'owner', name: demo ? 'Maya Chen' : (process.env.LEDGER_OWNER_NAME?.trim() || 'Workspace Owner').slice(0, 80) },
      await passwordHash(secret), true)
  }
  const watcher = dev ? await watchFrontend() : undefined
  const server = createHttp(store, {
    demo, origin, secure: production, key: process.env.NVIDIA_API_KEY?.trim(),
    workspaceName: process.env.LEDGER_WORKSPACE_NAME?.trim().slice(0, 80) || undefined,
    frontend: apiOnly ? undefined : await serveFrontend(dist, dev),
  })
  server.listen(port, host, () => {
    const address = server.address()
    const actualPort = typeof address === 'object' && address ? address.port : port
    console.log(`Ledgerline listening on http://${host}:${actualPort}${demo ? ' (local demo)' : ''}`)
  })
  const shutdown = () => {
    server.close(() => {
      void Promise.all([store.close(), watcher?.close()]).catch(() => { process.exitCode = 1 })
    })
  }
  process.once('SIGINT', shutdown)
  process.once('SIGTERM', shutdown)
} catch (error) {
  await store.close()
  throw error
}
