import type { Cell, Column, RecordRow, Snapshot, Table } from '../../shared/types.ts'
import { cellKey } from '../../shared/types.ts'

export class RequestError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export async function request<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch('/api' + path, {
    method, ...(body !== undefined ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  })
  if (response.status === 204) return undefined as T
  const data = await response.json().catch(() => ({ error: 'The workspace API returned an unreadable response.' }))
  if (!response.ok) throw new RequestError(response.status, data.error || 'The request failed.')
  return data
}

export async function streamSuggestion(tableId: string, prompt: string, output: (chunk: string) => void, signal: AbortSignal) {
  const res = await fetch('/api/assistant', {
    method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tableId, prompt }),
  })
  if (!res.ok || !res.body) {
    const error = await res.json().catch(() => ({}))
    throw new RequestError(res.status, error.error || 'Formula assistance is unavailable.')
  }
  let buffer = ''
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
  try {
    for (;;) {
      const part = await reader.read()
      if (part.done) throw new Error('The formula stream ended early.')
      buffer += part.value
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const line of lines.filter(Boolean)) {
        const event = JSON.parse(line)
        if (event.error) throw new Error(event.error)
        if (event.done) return
        if (typeof event.chunk === 'string') output(event.chunk)
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}

export function rawValue(snapshot: Snapshot, table: Table, row: RecordRow, column: Column): Cell {
  return column.kind === 'formula' ? snapshot.computed[cellKey(table.id, row.id, column.id)] ?? null : row.cells[column.id] ?? null
}

export function recordLabel(table: Table, row: RecordRow) {
  return String(row.cells[table.columns[0].id] || 'Untitled record')
}

export function displayValue(snapshot: Snapshot, table: Table, row: RecordRow, column: Column) {
  const value = rawValue(snapshot, table, row, column)
  if (value === null) return ''
  if (column.kind === 'relation') {
    const target = snapshot.tables.find(item => item.id === column.target)
    const related = target?.rows.find(item => item.id === value)
    return target && related ? recordLabel(target, related) : ''
  }
  if (column.kind === 'date') {
    return new Intl.DateTimeFormat('en-US', { month: 'short', day: '2-digit', year: 'numeric', timeZone: 'UTC' }).format(new Date(String(value)))
  }
  if (typeof value === 'number') {
    const currency = ['Budget', 'Service fee'].includes(column.name)
    return new Intl.NumberFormat('en-US', currency ? { style: 'currency', currency: 'USD', maximumFractionDigits: 2, minimumFractionDigits: 0 } : { maximumFractionDigits: 6 }).format(value)
  }
  return value
}

export const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map(part => part[0]?.toUpperCase()).join('')
export const roleName = (role: string) => role.charAt(0).toUpperCase() + role.slice(1)
export const message = (error: unknown) => error instanceof Error ? error.message : 'Something went wrong.'

export function exportCsv(snapshot: Snapshot, table: Table, rows: RecordRow[], columns: Column[]) {
  const cell = (input: Cell) => {
    const text = String(input ?? '')
    const safe = typeof input === 'string' && /^\s*[=+@-]|^[\t\r\n]/.test(text) ? "'" + text : text
    return '"' + safe.replaceAll('"', '""') + '"'
  }
  const content = [
    columns.map(column => cell(column.name)).join(','),
    ...rows.map(row => columns.map(column => cell(column.kind === 'relation' ?
      displayValue(snapshot, table, row, column) : rawValue(snapshot, table, row, column))).join(',')),
  ].join('\r\n')
  const url = URL.createObjectURL(new Blob(['\ufeff', content], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = (table.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'records') + '.csv'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
