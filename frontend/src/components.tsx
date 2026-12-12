import { createContext, useContext, useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { Asterisk, CalendarDays, ChevronDown, CircleDot, Hash, Link2, Type, X } from 'lucide-react'
import type { Cell, Column, Snapshot } from '../../shared/types.ts'
import { initials, recordLabel } from './api.ts'

export const kindIcons = { text: Type, select: CircleDot, relation: Link2, date: CalendarDays, number: Hash, formula: Asterisk }
export const kindLabels = { text: 'Text', select: 'Single select', relation: 'Linked record', date: 'Date', number: 'Number', formula: 'Formula' }

export function Brand() {
  return <div className="brand"><span className="brand-mark" aria-hidden="true"><i /><i /><i /></span><span>Ledgerline<span className="brand-period">.</span></span></div>
}

export function Avatar({ name, variant = '', size = '' }: { name: string; variant?: string; size?: string }) {
  return <span className={`avatar ${variant} ${size}`} aria-hidden="true">{initials(name)}</span>
}

export const DialogError = createContext('')

export function Dialog({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const issue = useContext(DialogError)
  useEffect(() => {
    const dialog = ref.current
    const focused = document.activeElement instanceof HTMLElement ? document.activeElement : null
    dialog?.showModal()
    return () => {
      dialog?.close()
      if (focused?.isConnected) focused.focus()
    }
  }, [])
  return <dialog ref={ref} className="dialog" aria-labelledby="dialog-title"
    onCancel={event => { event.preventDefault(); onClose() }}
    onClick={event => { if (event.target === event.currentTarget) onClose() }}>
    <div className="dialog-inner">
      <div className="dialog-head"><h2 id="dialog-title">{title}</h2><button type="button" className="icon-button" aria-label="Close dialog" onClick={onClose}><X size={19} /></button></div>
      {issue && <p className="form-error dialog-error" role="alert">{issue}</p>}
      {children}
    </div>
  </dialog>
}

export function CellInput({ column, value, snapshot, onChange, autoFocus = false }: {
  column: Column; value: string; snapshot: Snapshot; onChange: (value: string) => void; autoFocus?: boolean
}) {
  const shared = { value, onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => onChange(event.target.value), autoFocus, 'aria-label': column.name }
  if (column.kind === 'select' || column.kind === 'relation') {
    const target = snapshot.tables.find(table => table.id === column.target)
    const options = column.kind === 'select' ? column.options?.map(option => ({ value: option, label: option })) :
      target?.rows.map(row => ({ value: row.id, label: recordLabel(target, row) }))
    return <span className="native-select"><select {...shared}><option value="">Empty</option>{options?.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select><ChevronDown size={13} /></span>
  }
  return <input {...shared} type={column.kind === 'date' ? 'date' : column.kind === 'number' ? 'number' : 'text'}
    maxLength={1000} step={column.kind === 'number' ? 'any' : undefined} />
}

export function inputValue(value: string, column: Column): Cell {
  if (value.length === 0) return null
  return column.kind === 'number' ? Number(value) : value
}
