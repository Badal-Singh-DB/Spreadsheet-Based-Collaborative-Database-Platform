import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { promisify } from 'node:util'
import { ApiError, invalid, label, object } from './errors.ts'
import type { Store } from './store.ts'
import { suggestFormula } from './assistant.ts'
import type { Role } from '../shared/types.ts'

const derive = promisify(scrypt)
export const DEMO_EMAIL = 'maya@northstar.example'
export const DEMO_PASSWORD = 'ledger-demo-2026'
const hash = (text: string) => createHash('sha256').update(text).digest('hex')
const sessionPattern = /(?:^|;\s*)ledger_session=([\da-f]{64})(?:;|$)/
const memberIdPattern = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/
const cookieAge = 12 * 3600

const email = (input: unknown): string => {
  const value = label(input, 'Email', 254).toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) invalid('Enter a valid email address.')
  return value
}

export function password(input: unknown, minimum = 12): string {
  if (typeof input !== 'string' || input.length < minimum || input.length > 128 || !input.trim()) {
    return invalid(`Password must contain ${minimum} to 128 characters.`)
  }
  return input
}

export async function passwordHash(value: string) {
  const salt = randomBytes(16).toString('hex')
  return `${salt}:${(await derive(value, salt, 64) as Buffer).toString('hex')}`
}

async function matches(value: string, credential = `${'0'.repeat(32)}:${'0'.repeat(128)}`) {
  const [salt, digest] = credential.split(':')
  return timingSafeEqual(await derive(value, salt, 64) as Buffer, Buffer.from(digest, 'hex'))
}

function editableRole(value: unknown): Exclude<Role, 'owner'> {
  if (value === 'editor' || value === 'viewer') return value
  return invalid('Choose Editor or Viewer.')
}

function send(res: ServerResponse, status: number, payload?: unknown) {
  res.statusCode = status
  if (payload !== undefined) res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.end(payload === undefined ? undefined : JSON.stringify(payload))
}

async function payload(req: IncomingMessage) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') throw new ApiError(415, 'Use application/json.')
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    total += chunk.length
    if (total > 32_768) {
      req.resume()
      throw new ApiError(413, 'Request body is too large.')
    }
    chunks.push(chunk)
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new ApiError(400, 'Request body is not valid JSON.')
  }
  return object(parsed)
}

type Options = {
  demo: boolean; origin?: string; secure?: boolean; key?: string; workspaceName?: string
  frontend?: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>
}

export function createHttp(store: Store, options: Options) {
  const limits = new Map<string, { expires: number; hits: number }>()
  const activeSuggestions = new Set<string>()
  function limit(id: string, count: number) {
    const now = Date.now()
    const entry = limits.get(id)
    if (!entry || entry.expires < now) {
      if (limits.size >= 1000) {
        for (const [key, value] of limits) if (value.expires < now) limits.delete(key)
      }
      if (limits.size >= 1000 && !entry) throw new ApiError(429, 'Too many requests. Try again in a minute.')
      limits.set(id, { expires: now + 60_000, hits: 1 })
    } else if (++entry.hits > count) {
      throw new ApiError(429, 'Too many requests. Try again in a minute.')
    }
  }
  const cookie = (token: string, maxAge: number) =>
    `ledger_session=${token}; Max-Age=${maxAge}; Path=/; HttpOnly; SameSite=Strict${options.secure ? '; Secure' : ''}`

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://localhost')
    const path = url.pathname
    const method = req.method
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'same-origin')
    res.setHeader('X-Frame-Options', 'DENY')
    if (options.secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000')
    if (!path.startsWith('/api/')) {
      if (options.frontend) return options.frontend(req, res)
      return send(res, 404, { error: 'Page could not be found.' })
    }
    res.setHeader('Cache-Control', 'no-store')
    if (!['GET', 'HEAD'].includes(method ?? '')) {
      const origin = req.headers.origin
      if (origin && (options.origin ? origin !== options.origin : origin !== `http://${req.headers.host}`)) {
        throw new ApiError(403, 'Request origin does not match the workspace.')
      }
      if (req.headers['sec-fetch-site'] === 'cross-site') throw new ApiError(403, 'Cross-site requests are blocked.')
    }
    if (method === 'GET' && path === '/api/health') {
      await store.health()
      return send(res, 200, { status: 'ok' })
    }
    if (method === 'GET' && path === '/api/config') return send(res, 200, { demo: options.demo, assistant: Boolean(options.key), workspaceName: options.workspaceName ?? (options.demo ? 'Northstar Ops' : 'Operations') })
    const rawToken = req.headers.cookie?.match(sessionPattern)?.[1]
    const token = rawToken ? hash(rawToken) : ''
    if (method === 'POST' && (path === '/api/login' || path === '/api/demo')) {
      limit(`login:${req.socket.remoteAddress}`, 30)
      if (path === '/api/demo' && !options.demo) throw new ApiError(404, 'Demo access is disabled.')
      const input = await payload(req)
      const identity = path === '/api/demo' ? DEMO_EMAIL : email(input.email)
      const secret = path === '/api/demo' ? DEMO_PASSWORD : password(input.password, 1)
      const credentials = await store.credentials(identity)
      if (!await matches(secret, credentials?.password_hash) || !credentials) throw new ApiError(401, 'Check your email and password.')
      const { id, name, role } = credentials
      if (token) await store.revoke(token)
      const nextToken = randomBytes(32).toString('hex')
      await store.saveSession(hash(nextToken), id)
      res.setHeader('Set-Cookie', cookie(nextToken, cookieAge))
      return send(res, 200, { id, name, email: identity, role })
    }
    if (method === 'POST' && path === '/api/logout') {
      if (token) await store.revoke(token)
      res.setHeader('Set-Cookie', cookie('', 0))
      return send(res, 204)
    }
    const member = token ? await store.session(token) : undefined
    if (!member) throw new ApiError(401, 'Sign in to access this workspace.')
    if (method === 'GET' && path === '/api/me') return send(res, 200, member)
    if (method === 'GET' && path === '/api/workbook') {
      const since = url.searchParams.get('since')
      const snapshot = await store.getSnapshot(since === null ? undefined : Number(since))
      return snapshot ? send(res, 200, snapshot) : send(res, 204)
    }
    if (method === 'GET' && path === '/api/activity') return send(res, 200, await store.activity())
    if (method === 'GET' && path === '/api/members') {
      const members = await store.members()
      return send(res, 200, member.role === 'owner' ? members : members.map(user => ({ ...user, email: user.id === member.id ? user.email : '' })))
    }
    if (method === 'POST' && path === '/api/password') {
      if (options.demo && member.email === DEMO_EMAIL) throw new ApiError(403, 'The demo password is fixed.')
      limit(`password:${member.id}`, 8)
      const input = await payload(req)
      const previous = await store.credentials(member.email)
      if (!await matches(password(input.currentPassword, 1), previous?.password_hash) || !previous) throw new ApiError(401, 'Check your current password.')
      await store.setPassword(member.id, previous.password_hash, await passwordHash(password(input.password)))
      res.setHeader('Set-Cookie', cookie('', 0))
      return send(res, 204)
    }
    if (method === 'POST' && path === '/api/changes') {
      if (member.role === 'viewer') throw new ApiError(403, 'Your Viewer role can read records.')
      const input = await payload(req)
      if (typeof input.revision !== 'number' || !Number.isSafeInteger(input.revision) || input.revision < 0) invalid('Provide a valid workspace revision.')
      return send(res, 200, await store.change(input.revision as number, input.change, member))
    }
    if ((method === 'POST' && path === '/api/members') || (path.startsWith('/api/members/') && ['PATCH', 'DELETE'].includes(method ?? ''))) {
      if (member.role !== 'owner') throw new ApiError(403, 'Only the workspace owner can manage members.')
      if (method === 'POST') {
        limit(`members:${member.id}`, 12)
        const input = await payload(req)
        return send(res, 201, await store.addMember({
          email: email(input.email), name: label(input.name, 'Name'), role: editableRole(input.role),
        }, await passwordHash(password(input.password))))
      }
      const id = path.slice('/api/members/'.length)
      if (!memberIdPattern.test(id)) throw new ApiError(404, 'Member could not be found.')
      if (method === 'PATCH') return send(res, 200, await store.setRole(id, editableRole((await payload(req)).role)))
      await store.removeMember(id)
      return send(res, 204)
    }
    if (method === 'POST' && path === '/api/assistant') {
      if (member.role === 'viewer') throw new ApiError(403, 'Formula assistance requires edit access.')
      if (!options.key) throw new ApiError(503, 'Formula assistance requires a server NVIDIA API key.')
      limit(`assistant:${member.id}`, 6)
      const input = await payload(req)
      const prompt = label(input.prompt, 'Request', 600)
      const snapshot = await store.getSnapshot()
      const table = snapshot?.tables.find(item => item.id === input.tableId)
      if (!table) throw new ApiError(404, 'Table could not be found.')
      const numeric = (kind: string) => kind === 'number' || kind === 'formula'
      const fields = table.columns.flatMap(column => {
        if (numeric(column.kind)) return [column.name]
        if (column.kind !== 'relation') return []
        return (snapshot?.tables.find(item => item.id === column.target)?.columns ?? [])
          .filter(item => numeric(item.kind)).map(item => `${column.name}.${item.name}`)
      })
      if (activeSuggestions.has(member.id) || activeSuggestions.size >= 8) throw new ApiError(429, 'Formula assistance is busy. Try again shortly.')
      activeSuggestions.add(member.id)
      const abort = new AbortController()
      const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(75_000)])
      res.on('close', () => abort.abort())
      res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8')
      res.setHeader('X-Accel-Buffering', 'no')
      res.flushHeaders()
      try {
        for await (const chunk of suggestFormula(options.key, fields, prompt, signal)) {
          res.write(JSON.stringify({ chunk }) + '\n')
        }
        res.end(JSON.stringify({ done: true }) + '\n')
      } catch (error) {
        if (!res.destroyed) res.end(JSON.stringify({ error: error instanceof ApiError ? error.message : 'NVIDIA did not return a usable response.' }) + '\n')
      } finally {
        activeSuggestions.delete(member.id)
      }
      return
    }
    return send(res, 404, { error: 'Endpoint could not be found.' })
  }

  return createServer({ requestTimeout: 30_000, headersTimeout: 10_000 }, (req, res) => {
    void handle(req, res).catch(error => {
      if (res.headersSent) { res.end(); return }
      if (error instanceof ApiError) {
        if (error.status === 429) res.setHeader('Retry-After', '60')
        send(res, error.status, { error: error.message })
      } else {
        console.error('Ledgerline request failed:', error instanceof Error ? error.name : 'Unknown error')
        send(res, 500, { error: 'The workspace could not complete this request.' })
      }
    })
  })
}
