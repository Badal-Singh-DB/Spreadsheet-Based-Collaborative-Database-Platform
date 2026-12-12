import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import pg from 'pg'
import { lock } from 'proper-lockfile'
import { PGlite } from '@electric-sql/pglite'
import type { Activity, Member, Snapshot, Workbook } from '../shared/types.ts'
import { ApiError } from './errors.ts'
import { calculate } from './formula.ts'
import { applyChange } from './workbook.ts'
import { blank, seed } from './seed.ts'

type Result<T> = { rows: T[] }
type Query = <T>(sql: string, parameters?: unknown[]) => Promise<Result<T>>
type Driver = { query: Query; exec: (sql: string) => Promise<unknown>; close: () => Promise<void> }
type Stored = { revision: number; document: Workbook }
type Credential = Member & { password_hash: string }

async function openDatabase(url?: string, directory?: string): Promise<Driver> {
  if (url) {
    const pool = new pg.Pool({ connectionString: url, max: 10, connectionTimeoutMillis: 5000, statement_timeout: 10000 })
    pool.on('error', error => console.error('Idle PostgreSQL connection lost:', error.name))
    return {
      query: async <T>(sql: string, parameters: unknown[] = []) => ({ rows: (await pool.query(sql, parameters)).rows as T[] }),
      exec: async sql => pool.query(sql), close: () => pool.end(),
    }
  }
  const release = directory ? await lock(directory, { stale: 30_000, update: 10_000 }).catch(error => {
    if (error?.code === 'ELOCKED') throw new Error('The local demo is already open. Stop its server or choose a separate LEDGER_DATA_DIR.')
    throw error
  }) : undefined
  try {
    const db = await PGlite.create({ dataDir: directory, startParams: PGlite.defaultStartParams.filter(param => param !== '-F') })
    return {
      query: <T>(sql: string, parameters: unknown[] = []) => db.query<T>(sql, parameters),
      exec: sql => db.exec(sql),
      close: async () => { try { await db.close() } finally { await release?.() } },
    }
  } catch (error) {
    await release?.()
    throw error
  }
}

export async function openStore(options: { url?: string; directory?: string; demo: boolean }) {
  const database = await openDatabase(options.url, options.directory)
  const { query } = database
  try {
    await database.exec((await readFile(new URL('./schema.sql', import.meta.url), 'utf8')).trimStart())
    await query('INSERT INTO ledger_workbook (id, document) VALUES (1, $1) ON CONFLICT (id) DO NOTHING',
      [JSON.stringify(options.demo ? seed : blank)])
  } catch (error) {
    await database.close()
    throw error
  }
  const read = async () => (await query<Stored>('SELECT revision, document FROM ledger_workbook WHERE id = 1')).rows[0]
  const snapshot = ({ revision, document }: Stored): Snapshot => ({ revision, ...document, ...calculate(document) })
  let cached: Snapshot | undefined

  return {
    close: database.close,
    health: async () => { await query('SELECT 1') },
    getSnapshot: async (since?: number) => {
      if (since !== undefined && (await query<{ revision: number }>('SELECT revision FROM ledger_workbook WHERE id = 1')).rows[0].revision === since) return null
      const state = await read()
      if (cached?.revision === state.revision) return cached
      cached = snapshot(state)
      return cached
    },
    change: async (revision: number, edit: unknown, member: Member) => {
      const state = await read()
      const stale = () => new ApiError(409, 'A teammate changed this workspace. Review the latest data and try again.')
      if (revision !== state.revision) throw stale()
      const action = applyChange(state.document, edit)
      const document = JSON.stringify(state.document)
      if (Buffer.byteLength(document, 'utf8') > 2_000_000) throw new ApiError(422, 'This workspace has reached its total storage limit.')
      const next = snapshot({ ...state, revision: state.revision + 1 })
      const result = await query<{ revision: number }>(`
        WITH updated AS (
          UPDATE ledger_workbook SET document = $1, revision = revision + 1
          WHERE id = 1 AND revision = $2
            AND EXISTS (SELECT 1 FROM ledger_members WHERE id = $3 AND role IN ('owner','editor'))
          RETURNING revision
        )
        INSERT INTO ledger_activity (revision, actor, action)
        SELECT revision, $4, $5 FROM updated RETURNING revision
      `, [document, revision, member.id, member.name, action])
      if (!result.rows.length) throw stale()
      cached = next
      return next
    },
    activity: async () => (await query<Activity>('SELECT * FROM ledger_activity ORDER BY revision DESC LIMIT 50')).rows,
    credentials: async (email: string) => (await query<Credential>('SELECT * FROM ledger_members WHERE email = $1', [email])).rows[0],
    hasOwner: async () => Boolean((await query('SELECT 1 FROM ledger_members WHERE role = $1', ['owner'])).rows.length),
    members: async () => (await query<Member>('SELECT id, email, name, role FROM ledger_members ORDER BY role = \'owner\' DESC, name, email')).rows,
    addMember: async (member: Omit<Member, 'id'>, hash: string, bootstrap = false) => {
      const result = await query<Member>(`
        INSERT INTO ledger_members (id, email, name, role, password_hash)
        VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING RETURNING id, email, name, role
      `, [randomUUID(), member.email, member.name, member.role, hash])
      if (!result.rows[0] && !bootstrap) throw new ApiError(409, 'A member already uses that email address.')
      return result.rows[0]
    },
    setRole: async (id: string, role: string) => {
      const result = await query<Member>(`
        WITH updated AS (
          UPDATE ledger_members SET role = $2 WHERE id = $1 AND role <> 'owner'
          RETURNING id, email, name, role
        ), revoked AS (DELETE FROM ledger_sessions WHERE member_id IN (SELECT id FROM updated))
        SELECT * FROM updated
      `, [id, role])
      if (!result.rows.length) throw new ApiError(404, 'An editable member could not be found.')
      return result.rows[0]
    },
    removeMember: async (id: string) => {
      const result = await query('DELETE FROM ledger_members WHERE id = $1 AND role <> $2 RETURNING id', [id, 'owner'])
      if (!result.rows.length) throw new ApiError(404, 'A removable member could not be found.')
    },
    setPassword: async (memberId: string, previousHash: string, nextHash: string) => {
      const result = await query(`
        WITH updated AS (
          UPDATE ledger_members SET password_hash = $3 WHERE id = $1 AND password_hash = $2 RETURNING id
        ), revoked AS (DELETE FROM ledger_sessions WHERE member_id IN (SELECT id FROM updated))
        SELECT id FROM updated
      `, [memberId, previousHash, nextHash])
      if (!result.rows.length) throw new ApiError(409, 'Your password changed. Sign in again.')
    },
    saveSession: async (token: string, id: string) => {
      await query('DELETE FROM ledger_sessions WHERE expires_at <= now()')
      await query("INSERT INTO ledger_sessions VALUES ($1, $2, now() + interval '12 hours')", [token, id])
    },
    session: async (token: string) => (await query<Member>(`
      SELECT m.id, m.email, m.name, m.role FROM ledger_sessions s
      JOIN ledger_members m ON m.id = s.member_id WHERE s.token = $1 AND s.expires_at > now()
    `, [token])).rows[0],
    revoke: async (token: string) => { await query('DELETE FROM ledger_sessions WHERE token = $1', [token]) },
  }
}

export type Store = Awaited<ReturnType<typeof openStore>>
