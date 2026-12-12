import { useState } from 'react'
import type { KeyboardEvent } from 'react'
import { ArrowDown, ArrowDownUp, ArrowUp, CalendarDays, Check, ChevronDown, CircleAlert, Columns3, Download, Filter, Grid2X2, Link2, Plus, Search, X } from 'lucide-react'
import { cellKey } from '../../shared/types.ts'
import type { Change, Column, RecordRow, Snapshot, Table } from '../../shared/types.ts'
import { displayValue, exportCsv, rawValue } from './api.ts'
import { Avatar, CellInput, inputValue, kindIcons } from './components.tsx'

export type Selection = { row: string; column: string }
const tones = ['fern', 'marine', 'mauve', 'sand', 'clay']
const badgeTone: Record<string, string> = { 'In progress': 'progress', Planned: 'planned', Completed: 'completed', 'On hold': 'hold' }
const seedTones: Record<string, string> = { maya: 'fern', james: 'marine', sofia: 'mauve', liam: 'sand', ava: 'clay' }

export function Grid({ snapshot, table, editable, pending, onCommit, onCreate, onColumn, onRecord, onFormula, selected, onSelect }: {
  snapshot: Snapshot; table: Table; editable: boolean; pending: boolean; selected: Selection | null
  onCommit: (change: Change, expected?: number, onConflict?: (revision: number) => void) => Promise<boolean>; onCreate: () => void; onColumn: () => void
  onRecord: (row: string) => void; onFormula: (column: Column) => void; onSelect: (value: Selection | null) => void
}) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState({ column: '', value: '' })
  const [sort, setSort] = useState({ column: '', descending: false })
  const [hidden, setHidden] = useState<string[]>([])
  const [menu, setMenu] = useState('')
  const [editing, setEditing] = useState<(Selection & { value: string; revision: number }) | null>(null)
  const columns = table.columns.filter(column => !hidden.includes(column.id))
  const options = table.columns.filter(column => column.kind === 'select')
  const selectedFilter = options.find(column => column.id === filter.column)
  const sortColumn = table.columns.find(column => column.id === sort.column)
  const normalizedQuery = query.trim().toLocaleLowerCase()
  const rows = table.rows.filter(row =>
    (!filter.column || !filter.value || row.cells[filter.column] === filter.value) &&
    (!normalizedQuery || table.columns.some(column => displayValue(snapshot, table, row, column).toLocaleLowerCase().includes(normalizedQuery))))
  if (sortColumn) rows.sort((a, b) => {
    const first = rawValue(snapshot, table, a, sortColumn)
    const second = rawValue(snapshot, table, b, sortColumn)
    const result = typeof first === 'number' && typeof second === 'number' ? first - second :
      displayValue(snapshot, table, a, sortColumn).localeCompare(displayValue(snapshot, table, b, sortColumn))
    return sort.descending ? -result : result
  })
  const toggle = (name: string) => setMenu(current => current === name ? '' : name)
  const startEdit = (row: RecordRow, column: Column) => {
    onSelect({ row: row.id, column: column.id })
    if (!editable || pending) return
    if (column.kind === 'formula') { onFormula(column); return }
    setEditing({ row: row.id, column: column.id, value: String(row.cells[column.id] ?? ''), revision: snapshot.revision })
  }
  async function save(row: RecordRow, column: Column, draft: NonNullable<typeof editing>) {
    const next = inputValue(draft.value, column)
    if (next === (row.cells[column.id] ?? null) || await onCommit({ type: 'cell', tableId: table.id, rowId: row.id, columnId: column.id, value: next }, draft.revision, revision => setEditing(current => current ? { ...current, revision } : null))) {
      setEditing(null)
      requestAnimationFrame(() => document.getElementById(`cell-${row.id}-${column.id}`)?.focus())
    }
  }
  function navigate(event: KeyboardEvent<HTMLButtonElement>, row: RecordRow, column: Column) {
    if (event.key === 'Enter' || event.key === 'F2') {
      event.preventDefault()
      startEdit(row, column)
      return
    }
    const movements: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }
    const movement = movements[event.key]
    if (!movement) return
    event.preventDefault()
    const nextRow = rows[rows.indexOf(row) + movement[0]]
    const nextColumn = columns[columns.indexOf(column) + movement[1]]
    if (nextRow && nextColumn) {
      onSelect({ row: nextRow.id, column: nextColumn.id })
      document.getElementById(`cell-${nextRow.id}-${nextColumn.id}`)?.focus()
    }
  }

  function renderValue(row: RecordRow, column: Column) {
    const issue = snapshot.errors[cellKey(table.id, row.id, column.id)]
    if (issue) return <span className="cell-error" title={issue}><CircleAlert size={13} /> #ERROR</span>
    const value = displayValue(snapshot, table, row, column)
    if (!value) return <span className="empty-cell">—</span>
    if (column.kind === 'select') return <span className={`status ${badgeTone[value] || 'planned'}`}><i />{value}</span>
    if (column.kind === 'relation') return column.id === 'owner' ?
      <span className="person"><Avatar name={value} variant={seedTones[String(row.cells[column.id])] || tones[value.length % tones.length]} />{value}</span> :
      <span className="linked-value"><Link2 size={13} />{value}</span>
    if (column.kind === 'date') return <span className="date-value"><CalendarDays size={13} />{value}</span>
    return value
  }

  return <section className="grid-frame" aria-label={`${table.name} spreadsheet`}>
    <div className="grid-toolbar">
      <div className="grid-view"><Grid2X2 size={16} /><span>Grid view</span></div>
      <div className="toolbar-tools">
        <div className="tool-wrap"><button className={`toolbar-button ${filter.value ? 'applied' : ''}`} onClick={() => toggle('filter')} aria-expanded={menu === 'filter'}><Filter size={15} /> Filter{filter.value && <span className="tool-count">1</span>}</button>
          {menu === 'filter' && <div className="popover"><strong>Filter by choice</strong>{options.length ? <>
            <select aria-label="Filter column" value={filter.column} onChange={event => setFilter({ column: event.target.value, value: '' })}><option value="">All records</option>{options.map(column => <option key={column.id} value={column.id}>{column.name}</option>)}</select>
            {selectedFilter && <select aria-label="Filter value" value={filter.value} onChange={event => setFilter({ ...filter, value: event.target.value })}><option value="">Any option</option>{selectedFilter.options?.map(option => <option key={option}>{option}</option>)}</select>}
          </> : <small>Add a single-select column to filter by choice.</small>}<button className="subtle" onClick={() => { setFilter({ column: '', value: '' }); setMenu('') }}>Clear filter</button></div>}
        </div>
        <div className="tool-wrap"><button className={`toolbar-button ${sort.column ? 'applied' : ''}`} onClick={() => toggle('sort')} aria-expanded={menu === 'sort'}><ArrowDownUp size={15} /> Sort</button>
          {menu === 'sort' && <div className="popover"><strong>Sort records</strong><select aria-label="Sort column" value={sort.column} onChange={event => setSort({ ...sort, column: event.target.value })}><option value="">Table order</option>{table.columns.map(column => <option key={column.id} value={column.id}>{column.name}</option>)}</select>
            <select aria-label="Sort direction" value={String(sort.descending)} onChange={event => setSort({ ...sort, descending: event.target.value === 'true' })}><option value="false">Ascending</option><option value="true">Descending</option></select></div>}
        </div>
        <div className="tool-wrap"><button className="toolbar-button" onClick={() => toggle('fields')} aria-expanded={menu === 'fields'}><Columns3 size={15} /> Fields</button>
          {menu === 'fields' && <div className="popover"><strong>Visible columns</strong>{table.columns.map((column, index) => <label className="field-toggle" key={column.id}><input type="checkbox" checked={!hidden.includes(column.id)} disabled={index === 0} onChange={() => setHidden(current => current.includes(column.id) ? current.filter(id => id !== column.id) : [...current, column.id])} />{column.name}</label>)}</div>}
        </div>
        <span className="toolbar-divider" />
        <label className="grid-search"><Search size={15} /><input id="grid-search" type="search" aria-label="Search records" placeholder="Search records" value={query} onChange={event => setQuery(event.target.value)} /></label>
        <button className="icon-button export-button" aria-label="Export visible records to CSV" title="Export CSV" onClick={() => exportCsv(snapshot, table, rows, columns)}><Download size={17} /></button>
      </div>
    </div>
    <div className="grid-scroll">
      <table className={`sheet ${table.id === 'projects' && columns.length === 7 ? 'project-sheet' : ''}`}>
        <thead><tr><th scope="col" className="index-col"><span aria-label="Record number">#</span></th>
          {columns.map(column => { const Icon = kindIcons[column.kind]; const Sort = sort.descending ? ArrowDown : ArrowUp; return <th key={column.id} scope="col" aria-sort={sort.column === column.id ? (sort.descending ? 'descending' : 'ascending') : undefined} className={`col-${column.kind}`}>
            <button className="column-heading" title={column.name} onClick={() => setSort(current => ({ column: column.id, descending: current.column === column.id ? !current.descending : false }))}>
              <Icon size={14} /><span>{column.name}</span>{sort.column === column.id ? <Sort className="head-arrow" size={12} /> : <ChevronDown className="head-arrow" size={12} />}
            </button>
          </th> })}
          {editable && <th scope="col" className="add-col"><button className="icon-button" aria-label="Add column" title="Add column" onClick={onColumn}><Plus size={16} /></button></th>}
        </tr></thead>
        <tbody>{rows.map((row, index) => <tr key={row.id}>
          <th scope="row" className="index-col"><button className="row-index" onClick={() => onRecord(row.id)} aria-label={`Open record ${index + 1}`} title="Open record">{index + 1}</button></th>
          {columns.map(column => {
            const active = selected?.row === row.id && selected.column === column.id
            const editor = editing?.row === row.id && editing.column === column.id ? editing : null
            return <td key={column.id} className={`${active ? 'selected ' : ''}${column.kind === 'formula' ? 'formula-cell ' : ''}${column === table.columns[0] ? 'primary-cell' : ''}`}>
              {editor ? <form className="inline-editor" onSubmit={event => { event.preventDefault(); void save(row, column, editor) }} onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setEditing(null) } }}>
                <CellInput column={column} snapshot={snapshot} value={editor.value} onChange={value => setEditing({ ...editor, value })} autoFocus />
                <button type="submit" disabled={pending} className="icon-button" aria-label="Save cell"><Check size={15} /></button>
                <button type="button" className="icon-button" aria-label="Cancel cell edit" onClick={() => setEditing(null)}><X size={13} /></button>
              </form> : <button id={`cell-${row.id}-${column.id}`} className="cell-button" onClick={() => onSelect({ row: row.id, column: column.id })}
                onDoubleClick={() => startEdit(row, column)} onKeyDown={event => navigate(event, row, column)}>{renderValue(row, column)}</button>}
            </td>
          })}
          {editable && <td className="add-col" />}
        </tr>)}
        {!rows.length && <tr><td className="table-empty" colSpan={columns.length + (editable ? 2 : 1)}>{table.rows.length ? 'No records match your filters.' : 'This table has no records yet.'}</td></tr>}
        {editable && <tr className="blank-row"><td colSpan={columns.length + 2}><button className="subtle" onClick={onCreate}><Plus size={15} /> New record</button></td></tr>}
        </tbody>
      </table>
    </div>
    <footer className="grid-footer"><span><span className="footer-dot" />{rows.length === table.rows.length ? rows.length : `${rows.length} of ${table.rows.length}`} {table.rows.length === 1 ? 'record' : 'records'}<span className="footer-separator">·</span>{columns.length} columns</span><span className="grid-tip">{editable ? <><kbd>↵</kbd> Edit selected cell</> : 'View-only access'}</span></footer>
  </section>
}
