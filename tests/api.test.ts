import assert from 'node:assert/strict'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import pg from 'pg'
import { createHttp, DEMO_EMAIL, DEMO_PASSWORD, passwordHash } from '../server/http.ts'
import { openStore } from '../server/store.ts'
import type { Snapshot } from '../shared/types.ts'

let store: Awaited<ReturnType<typeof openStore>>
let server: ReturnType<typeof createHttp>
let origin: string
let owner: string
let external: pg.Pool | undefined
const schema = 'ledger_test_' + randomUUID().replaceAll('-', '')

async function api(path: string, { method = 'GET', body, cookie, extra }: {
  method?: string; body?: unknown; cookie?: string; extra?: Record<string, string>
} = {}) {
  const response = await fetch(origin + '/api' + path, {
    method, headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...extra },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const data = response.status === 204 ? null : await response.json()
  return { response, data, status: response.status }
}

async function login(email = DEMO_EMAIL, password = DEMO_PASSWORD) {
  const result = await api('/login', { method: 'POST', body: { email, password } })
  assert.equal(result.status, 200)
  const header = result.response.headers.get('set-cookie')!
  assert.match(header, /HttpOnly; SameSite=Strict/)
  return header.split(';')[0]
}

const edit = (revision: number, change: unknown, cookie = owner) => api('/changes', { method: 'POST', cookie, body: { revision, change } })
const snapshot = async (): Promise<Snapshot> => (await api('/workbook', { cookie: owner })).data

before(async () => {
  let url: string | undefined
  if (process.env.LEDGER_TEST_DATABASE_URL) {
    external = new pg.Pool({ connectionString: process.env.LEDGER_TEST_DATABASE_URL, connectionTimeoutMillis: 5000 })
    await external.query(`CREATE SCHEMA ${schema}`)
    const isolated = new URL(process.env.LEDGER_TEST_DATABASE_URL)
    isolated.searchParams.set('options', `-csearch_path=${schema}`)
    url = isolated.toString()
  }
  store = await openStore({ demo: true, url })
  await store.addMember({ role: 'owner', email: DEMO_EMAIL, name: 'Maya Chen' }, await passwordHash(DEMO_PASSWORD))
  server = createHttp(store, { demo: true })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  origin = `http://127.0.0.1:${address.port}`
  owner = await login()
})

after(async () => {
  if (server) await new Promise<void>(resolve => server.close(() => resolve()))
  await store?.close()
  if (external) {
    await external.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`)
    await external.end()
  }
})

test('AC1 reads records, reports health, and represents an unchanged revision with 204', async () => {
  assert.deepEqual((await api('/health')).data, { status: 'ok' })
  const state = await snapshot()
  assert.equal(state.tables[0].rows.length, 10)
  assert.equal((await api(`/workbook?since=${state.revision}`, { cookie: owner })).status, 204)
})

test('AC1 rejects invalid input atomically and retains audit consistency', async () => {
  const state = await snapshot()
  const attempted = await edit(state.revision, { type: 'row.add', tableId: 'projects', cells: { name: 'Invalid date project', due: '2027-02-30' } })
  assert.equal(attempted.status, 422)
  assert.match(attempted.data.error, /real date/)
  assert.equal((await snapshot()).revision, state.revision)
  assert.ok(!(await api('/activity', { cookie: owner })).data.some((item: { revision: number }) => item.revision === state.revision + 1))
})

test('AC3 rejects dangling and inbound link changes atomically', async () => {
  const state = await snapshot()
  assert.equal((await edit(state.revision, { type: 'row.delete', tableId: 'clients', rowId: 'atlas' })).status, 409)
  assert.equal((await edit(state.revision, { type: 'cell', tableId: 'projects', rowId: 'p1', columnId: 'client', value: 'missing' })).status, 422)
  assert.equal((await snapshot()).revision, state.revision)
})

test('AC1 AC2 AC5 concurrent edits preserve one winner, graph outputs and a single audit event', async () => {
  const state = await snapshot()
  const other = await login()
  const payload = { type: 'cell', tableId: 'projects', rowId: 'p1', columnId: 'budget' }
  const [left, right] = await Promise.all([
    edit(state.revision, { ...payload, value: 100 }, owner),
    edit(state.revision, { ...payload, value: 500 }, other),
  ])
  assert.deepEqual([left.status, right.status].sort(), [200, 409])
  const next = await snapshot()
  const winningBudget = left.status === 200 ? 100 : 500
  assert.equal(next.tables[0].rows[0].cells.budget, winningBudget)
  assert.equal(next.computed['projects/p1/fee'], winningBudget / 10)
  assert.equal(next.revision, state.revision + 1)
  assert.equal((await api('/activity', { cookie: owner })).data.filter((item: { revision: number }) => item.revision === next.revision).length, 1)
})

test('AC4 session, viewer, editor, owner, role changes and revocation', async () => {
  assert.equal((await api('/workbook')).status, 401)
  assert.equal((await api('/login', { method: 'POST', body: { email: DEMO_EMAIL, password: 'incorrect' } })).status, 401)
  assert.equal((await api('/demo', { method: 'POST', body: {}, extra: { Origin: 'https://unrelated.example' } })).status, 403)
  const account = { name: 'Test Collaborator', email: 'member@example.com', role: 'viewer', password: 'change-this-password' }
  const added = await api('/members', { method: 'POST', cookie: owner, body: account })
  assert.equal(added.status, 201)
  assert.ok(!('password_hash' in added.data))
  const viewer = await login(account.email, account.password)
  const state = await snapshot()
  const change = { type: 'row.add', tableId: 'projects', cells: { name: 'Permission check' } }
  assert.equal((await api('/workbook', { cookie: viewer })).status, 200)
  assert.equal((await edit(state.revision, change, viewer)).status, 403)
  assert.equal((await api('/members', { method: 'POST', cookie: viewer, body: account })).status, 403)
  assert.equal((await api(`/members/${added.data.id}`, { method: 'PATCH', cookie: owner, body: { role: 'editor' } })).status, 200)
  assert.equal((await api('/me', { cookie: viewer })).status, 401)
  const editor = await login(account.email, account.password)
  assert.equal((await edit(state.revision, change, editor)).status, 200)
  assert.equal((await api(`/members/${added.data.id}`, { method: 'DELETE', cookie: owner })).status, 204)
  assert.equal((await api('/me', { cookie: editor })).status, 401)
})

test('AC4 changes a password and revokes the previous session and credential', async () => {
  const account = { name: 'Password Tester', email: 'pw@example.com', role: 'editor', password: 'initial-test-password' }
  assert.equal((await api('/members', { method: 'POST', cookie: owner, body: account })).status, 201)
  const session = await login(account.email, account.password)
  const body = { currentPassword: account.password, password: 'replacement-password' }
  assert.equal((await api('/password', { method: 'POST', cookie: session, body })).status, 204)
  assert.equal((await api('/me', { cookie: session })).status, 401)
  assert.equal((await api('/login', { method: 'POST', body: { email: account.email, password: account.password } })).status, 401)
  assert.ok(await login(account.email, body.password))
})

test('AC6 gives a clear configuration error when formula assistance is disabled', async () => {
  const result = await api('/assistant', { method: 'POST', cookie: owner, body: { tableId: 'projects', prompt: 'Round budget.' } })
  assert.equal(result.status, 503)
  assert.match(result.data.error, /server NVIDIA API key/)
})


test('AC1 AC2 AC3 creates a typed table with a linked lookup and recalculates it after editing its source', async () => {
  const before = await snapshot()
  const tableChange = await edit(before.revision, { type: 'table.add', name: 'Forecast', description: 'Client projections' })
  assert.equal(tableChange.status, 200)
  const table = tableChange.data.tables.at(-1)
  assert.equal(table.description, 'Client projections')
  assert.equal((await edit(tableChange.data.revision, { type: 'table.add', name: 'forecast' })).status, 422)

  const linked = await edit(tableChange.data.revision, { type: 'column.add', tableId: table.id, name: 'Account', kind: 'relation', target: 'clients' })
  assert.equal(linked.status, 200)
  const linkId = linked.data.tables.at(-1).columns.at(-1).id
  const formula = await edit(linked.data.revision, { type: 'column.add', tableId: table.id, name: 'Allocation', kind: 'formula', formula: '=[Account.Budget] / 2' })
  assert.equal(formula.status, 200)
  const formulaId = formula.data.tables.at(-1).columns.at(-1).id
  const added = await edit(formula.data.revision, { type: 'row.add', tableId: table.id, cells: { [linkId]: 'atlas' } })
  assert.equal(added.status, 200)
  const rowId = added.data.tables.at(-1).rows[0].id
  const key = [table.id, rowId, formulaId].join('/')
  assert.equal(added.data.computed[key], 40000)
  const changed = await edit(added.data.revision, { type: 'cell', tableId: 'clients', rowId: 'atlas', columnId: 'budget', value: 120000 })
  assert.equal(changed.status, 200)
  assert.equal(changed.data.computed[key], 60000)
  const circular = await edit(changed.data.revision, { type: 'formula.update', tableId: table.id, columnId: formulaId, formula: '=[Allocation]' })
  assert.equal(circular.status, 422)
  assert.equal((await snapshot()).computed[key], 60000)
})
