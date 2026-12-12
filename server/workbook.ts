import { randomUUID } from 'node:crypto'
import type { Cell, Column, Kind, Table, Workbook } from '../shared/types.ts'
import { ApiError, invalid, label, object } from './errors.ts'

const kinds = new Set<Kind>(['text', 'number', 'date', 'select', 'relation', 'formula'])
const titles = (value: unknown, name: string) => {
  const text = label(value, name)
  if (/[.\[\]]/.test(text)) invalid(`${name} cannot contain periods or square brackets.`)
  return text
}

function cell(value: unknown, column: Column, workbook: Workbook): Cell {
  if (column.kind === 'formula') return invalid('Edit the formula in column settings.')
  if (value === null || value === '') return null
  switch (column.kind) {
    case 'text':
      if (typeof value === 'string' && value.length <= 1000 && !value.includes('\0')) return value
      return invalid(`${column.name} accepts text up to 1000 characters.`)
    case 'number':
      if (typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 1e12) return value
      return invalid(`${column.name} accepts numbers between -1 trillion and 1 trillion.`)
    case 'date':
      if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
        const date = new Date(value)
        if (Number.isFinite(+date) && date.toISOString().slice(0, 10) === value) return value
      }
      return invalid(`${column.name} requires a real date in YYYY-MM-DD format.`)
    case 'select':
      if (typeof value === 'string' && column.options?.includes(value)) return value
      return invalid(`Choose an available option for ${column.name}.`)
    case 'relation':
      if (typeof value === 'string' && workbook.tables.find(table => table.id === column.target)?.rows.some(row => row.id === value)) return value
      return invalid(`Select an existing record for ${column.name}.`)
  }
}

const exists = <T extends { id: string }>(items: T[], id: unknown, name: string): T => {
  const entry = items.find(item => item.id === id)
  if (!entry) throw new ApiError(404, `${name} could not be found.`)
  return entry
}

function addColumn(table: Table, workbook: Workbook, input: Record<string, unknown>): Column {
  if (table.columns.length >= 30) invalid('A table can have up to 30 columns.')
  const name = titles(input.name, 'Column name')
  if (table.columns.some(column => column.name.toLowerCase() === name.toLowerCase())) invalid('That column name is already in use.')
  const kind = input.kind as Kind
  if (!kinds.has(kind)) invalid('Choose an available column type.')
  const column: Column = { id: randomUUID(), name, kind }
  switch (kind) {
    case 'formula': column.formula = label(input.formula, 'Formula', 500); break
    case 'relation': column.target = exists(workbook.tables, input.target, 'Linked table').id; break
    case 'select': {
      const choices = input.options
      if (!Array.isArray(choices) || !choices.length || choices.length > 20) return invalid('Provide 1 to 20 choices.')
      const options = choices.map(choice => label(choice, 'Option'))
      if (new Set(options.map(option => option.toLowerCase())).size !== options.length) invalid('Select options must be distinct.')
      column.options = options
      break
    }
  }
  table.columns.push(column)
  return column
}

export function applyChange(workbook: Workbook, raw: unknown): string {
  const change = object(raw)
  if (change.type === 'table.add') {
    if (workbook.tables.length >= 12) invalid('A workspace can have up to 12 tables.')
    const name = titles(change.name, 'Table name')
    if (workbook.tables.some(table => table.name.toLowerCase() === name.toLowerCase())) invalid('That table name is already in use.')
    workbook.tables.push({ id: randomUUID(), name, description: label(change.description ?? '', 'Description', 200, false),
      columns: [{ id: randomUUID(), name: 'Name', kind: 'text' }], rows: [] })
    return `Created the ${name} table`
  }
  const table = exists(workbook.tables, change.tableId, 'Table')
  switch (change.type) {
    case 'cell': {
      const column = exists(table.columns, change.columnId, 'Column')
      const row = exists(table.rows, change.rowId, 'Record')
      row.cells[column.id] = cell(change.value, column, workbook)
      return `Edited ${column.name} in ${table.name}`
    }
    case 'row.add': {
      if (table.rows.length >= 250) invalid('A table can have up to 250 records.')
      const input = object(change.cells)
      const cells = Object.fromEntries(Object.entries(input).map(([id, value]) => [id, cell(value, exists(table.columns, id, 'Column'), workbook)]))
      table.rows.push({ id: randomUUID(), cells })
      return `Added a record to ${table.name}`
    }
    case 'row.delete': {
      const row = exists(table.rows, change.rowId, 'Record')
      const linked = workbook.tables.some(source => source.columns.some(column => column.target === table.id &&
        source.rows.some(record => record !== row && record.cells[column.id] === row.id)))
      if (linked) throw new ApiError(409, 'Clear the incoming record links before deleting this record.')
      table.rows.splice(table.rows.indexOf(row), 1)
      return `Deleted a record from ${table.name}`
    }
    case 'column.add': return `Added ${addColumn(table, workbook, change).name} to ${table.name}`
    case 'formula.update': {
      const column = exists(table.columns, change.columnId, 'Column')
      if (column.kind !== 'formula') invalid('Choose a formula column.')
      column.formula = label(change.formula, 'Formula', 500)
      return `Updated the ${column.name} formula in ${table.name}`
    }
    default: return invalid('Unknown edit type.')
  }
}
