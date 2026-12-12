import { useEffect, useState } from 'react'
import { ArrowRight, Check, ChevronRight, GitBranch, History, Link2, Plus, ShieldCheck, Sparkles, Trash2 } from 'lucide-react'
import { columnKey } from '../../shared/types.ts'
import type { Activity, Cell, Change, Column, Kind, Member, RecordRow, Snapshot, Table } from '../../shared/types.ts'
import { displayValue, message, recordLabel, request, roleName, streamSuggestion } from './api.ts'
import { Avatar, CellInput, Dialog, inputValue, kindIcons, kindLabels } from './components.tsx'

type Commit = (change: Change) => Promise<boolean>

export function NewTable({ close, commit, pending }: { close: () => void; commit: Commit; pending: boolean }) {
  return <Dialog title="New table" onClose={close}><form className="stack" onSubmit={async event => {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    if (await commit({ type: 'table.add', name: String(data.get('name')), description: String(data.get('description')) })) close()
  }}>
    <label>Table name<input name="name" required autoFocus maxLength={80} placeholder="e.g. Deliverables" /></label>
    <label>Description<input name="description" maxLength={200} placeholder="Optional" /></label>
    <div className="dialog-actions"><button type="button" className="button" onClick={close}>Cancel</button><button className="button primary" disabled={pending}>Create table</button></div>
  </form></Dialog>
}

export function RecordDialog({ snapshot, table, row, editable, pending, close, commit, follow }: {
  snapshot: Snapshot; table: Table; row?: RecordRow; editable: boolean; pending: boolean
  close: () => void; commit: Commit; follow: (table: string, row: string) => void
}) {
  const [values, setValues] = useState<Record<string, string>>({})
  const [confirm, setConfirm] = useState(false)
  const title = row ? recordLabel(table, row) : 'New record'
  return <Dialog title={title} onClose={close}>
    <form className="stack" onSubmit={async event => {
      event.preventDefault()
      if (row || !editable) return
      const cells: Record<string, Cell> = Object.fromEntries(table.columns.filter(column => column.kind !== 'formula')
        .map(column => [column.id, inputValue(values[column.id] ?? '', column)]))
      if (await commit({ type: 'row.add', tableId: table.id, cells })) close()
    }}>
      {table.columns.map(column => {
        const Icon = kindIcons[column.kind]
        const related = row && column.kind === 'relation' && column.target && row.cells[column.id]
        return <div className="record-field" key={column.id}><span><Icon size={15} />{column.name}</span>
          {row ? related ? <button type="button" className="relation-button" onClick={() => follow(column.target!, String(related))}>{displayValue(snapshot, table, row, column)}<ArrowRight size={15} /></button> :
            <span>{displayValue(snapshot, table, row, column) || '—'}</span> :
            column.kind !== 'formula' ? <CellInput column={column} value={values[column.id] ?? ''} snapshot={snapshot} onChange={value => setValues(current => ({ ...current, [column.id]: value }))} autoFocus={column === table.columns[0]} /> : <span>Calculated after saving</span>}
        </div>
      })}
      {confirm && <p className="panel-hint">Delete this record permanently? Clear any incoming links first.</p>}
      <div className="dialog-actions">
        {row && editable && <button type="button" className="button danger" disabled={pending} onClick={async () => {
          if (!confirm) { setConfirm(true); return }
          if (await commit({ type: 'row.delete', tableId: table.id, rowId: row.id })) close()
        }}><Trash2 size={15} />{confirm ? 'Confirm deletion' : 'Delete record'}</button>}
        <button type="button" className="button" onClick={close}>{row ? 'Close' : 'Cancel'}</button>
        {!row && editable && <button className="button primary" disabled={pending}>Add record</button>}
      </div>
    </form>
  </Dialog>
}

export function ColumnDialog({ snapshot, table, column, defaultKind = 'text', assistant, pending, close, commit }: {
  snapshot: Snapshot; table: Table; column?: Column; defaultKind?: Kind; assistant: boolean
  pending: boolean; close: () => void; commit: Commit
}) {
  const [kind, setKind] = useState<Kind>(column?.kind ?? defaultKind)
  const [formula, setFormula] = useState(column?.formula ?? '')
  const [prompt, setPrompt] = useState('')
  const [suggestion, setSuggestion] = useState('')
  const [generating, setGenerating] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!generating) return
    const abort = new AbortController()
    void streamSuggestion(table.id, prompt, chunk => setSuggestion(current => current + chunk), abort.signal)
      .catch(error => { if (!abort.signal.aborted) setError(message(error)) })
      .finally(() => { if (!abort.signal.aborted) setGenerating(false) })
    return () => abort.abort()
  }, [generating, prompt, table.id])

  return <Dialog title={column ? `Edit ${column.name} formula` : 'Add column'} onClose={close}>
    <form className="stack" onSubmit={async event => {
      event.preventDefault()
      const data = new FormData(event.currentTarget)
      const change: Change = column ? { type: 'formula.update', tableId: table.id, columnId: column.id, formula } : {
        type: 'column.add', tableId: table.id, name: String(data.get('name')), kind, formula,
        target: String(data.get('target') || ''), options: String(data.get('options') || '').split(',').map(value => value.trim()),
      }
      if (await commit(change)) close()
    }}>
      {!column && <><label>Column name<input name="name" required maxLength={80} placeholder="e.g. Estimated cost" autoFocus /></label>
        <label>Type<select value={kind} onChange={event => setKind(event.target.value as Kind)}>{Object.entries(kindLabels).map(([key, value]) => <option key={key} value={key}>{value}</option>)}</select></label></>}
      {kind === 'select' && <label>Choices<input name="options" required placeholder="Planned, In progress, Completed" /><small>Separate choices with commas.</small></label>}
      {kind === 'relation' && <label>Linked table<select name="target">{snapshot.tables.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
      {kind === 'formula' && <>
        <label>Formula<textarea required maxLength={500} className="code" value={formula} onChange={event => setFormula(event.target.value)} placeholder="=ROUND([Budget] * 0.10, 2)" autoFocus={Boolean(column)} /></label>
        <p className="panel-hint">Use <code>[Column]</code> or <code>[Link.Column]</code> with arithmetic, SUM, AVG, MIN, MAX, ABS, and ROUND.</p>
        {assistant && <div className="ai-box">
          <label>Ask NVIDIA Nemotron<input value={prompt} maxLength={600} disabled={generating} onChange={event => setPrompt(event.target.value)} placeholder="Calculate 10% of the budget" /></label>
          <small>Sends your request and numeric field names to NVIDIA.</small>
          <div className="inline-actions"><button type="button" className="button" disabled={!prompt.trim() || generating} onClick={() => { setSuggestion(''); setError(''); setGenerating(true) }}><Sparkles size={15} />{generating ? 'Generating…' : 'Suggest formula'}</button>
            {suggestion && !generating && !error && <button type="button" className="button" onClick={() => setFormula(suggestion.trim())}><Check size={15} />Use suggestion</button>}</div>
          {suggestion && <output className="code" aria-live="polite">{suggestion}</output>}
          {error && <small role="alert" className="form-error">{error}</small>}
        </div>}
      </>}
      <div className="dialog-actions"><button type="button" className="button" onClick={close}>Cancel</button><button className="button primary" disabled={pending}>{column ? 'Save formula' : 'Add column'}</button></div>
    </form>
  </Dialog>
}

export function Formulas({ snapshot, editable, edit, add }: {
  snapshot: Snapshot; editable: boolean; edit: (table: Table, column: Column) => void; add: () => void
}) {
  const [focus, setFocus] = useState('')
  const all = snapshot.tables.flatMap(table => table.columns.map(column => ({ table, column, key: columnKey(table.id, column.id) })))
  const formulas = all.filter(item => item.column.kind === 'formula')
  const active = formulas.find(item => item.key === focus) ?? formulas[0]
  const nodes = new Map(all.map(item => [item.key, item]))
  const sources = snapshot.edges.filter(edge => edge.to === active?.key).map(edge => nodes.get(edge.from)!)
  const downstream = snapshot.edges.filter(edge => edge.from === active?.key).map(edge => nodes.get(edge.to)!)
  return <section className="surface"><div className="surface-heading"><div><h2>Dependency graph</h2><p>Select a formula to see what it reads and what it updates.</p></div>{editable && <button className="button primary" onClick={add}><Plus size={16} /> Formula column</button>}</div>
    {!active ? <p className="surface-empty"><GitBranch size={20} /> No formula columns yet.</p> : <div className="graph-layout">
      <div className="formula-list">{formulas.map(item => <button key={item.key} className={item.key === active.key ? 'current' : ''} onClick={() => setFocus(item.key)}><span>{item.column.name}<small>{item.table.name}</small></span><ChevronRight size={15} /></button>)}</div>
      <div className="graph-content">
        <div className="graph-chain">
          <div className="graph-group"><h3>Inputs</h3>{sources.length ? sources.map(item => <div className="graph-node" key={item.key}>{item.column.name}<small>{item.table.name}</small></div>) : <span className="panel-hint">Constant formula</span>}</div>
          <ArrowRight className="graph-arrow" size={20} />
          <div className="graph-group"><h3>Formula</h3><div className="graph-node graph-active">{active.column.name}<small>{active.table.name}</small></div></div>
          <ArrowRight className="graph-arrow" size={20} />
          <div className="graph-group"><h3>Used by</h3>{downstream.length ? downstream.map(item => <div className="graph-node" key={item.key}>{item.column.name}<small>{item.table.name}</small></div>) : <span className="panel-hint">No dependent columns</span>}</div>
        </div>
        <div className="formula-expression"><code>{active.column.formula}</code>{editable && <button className="button" onClick={() => edit(active.table, active.column)}>Edit formula</button>}</div>
      </div>
    </div>}
  </section>
}

export function Relations({ snapshot, open, add }: { snapshot: Snapshot; open: (table: string) => void; add?: () => void }) {
  const links = snapshot.tables.flatMap(table => table.columns.filter(column => column.kind === 'relation')
    .map(column => ({ table, column, target: snapshot.tables.find(item => item.id === column.target)! })))
  return <section className="surface"><div className="surface-heading"><div><h2>Linked tables</h2><p>Follow a relation to see the records it connects.</p></div>{add && <button className="button primary" onClick={add}><Plus size={16} /> Linked column</button>}</div>
    {links.length ? <ul className="surface-list">{links.map(({ table, column, target }) => <li key={columnKey(table.id, column.id)}>
      <div className="surface-symbol"><Link2 size={18} /></div><div className="list-main"><strong>{table.name} <span className="arrow-inline">/</span> {column.name}</strong><small>{table.rows.filter(row => row.cells[column.id] != null).length} linked records</small></div>
      <ArrowRight size={16} className="muted" /><button className="button" onClick={() => open(target.id)}>{target.name}<ChevronRight size={15} /></button>
    </li>)}</ul> : <p className="surface-empty">There are no linked columns in this workspace.</p>}
  </section>
}

export function ActivityPanel({ revision }: { revision: number }) {
  const [state, setState] = useState<{ items?: Activity[]; error?: string }>({})
  useEffect(() => {
    let mounted = true
    void request<Activity[]>('/activity').then(items => { if (mounted) setState({ items }) }, error => { if (mounted) setState({ error: message(error) }) })
    return () => { mounted = false }
  }, [revision])
  return <section className="surface"><div className="surface-heading"><div><h2>Activity log</h2><p>Recent edits across the workspace.</p></div></div>
    {state.error ? <p role="alert" className="surface-empty">{state.error}</p> : state.items?.length ? <ul className="surface-list">{state.items.map(item => <li key={item.revision}>
      <div className="surface-symbol"><History size={17} /></div><div className="list-main"><strong>{item.action}</strong><small>{item.actor} · Revision {item.revision}</small></div><time dateTime={item.created_at}>{new Date(item.created_at).toLocaleString()}</time>
    </li>)}</ul> : <p className="surface-empty">{state.items ? 'Workspace edits will appear here.' : 'Loading activity…'}</p>}
  </section>
}

export function Members({ user, onUpdate }: { user: Member; onUpdate: (members: Member[]) => void }) {
  const [members, setMembers] = useState<Member[]>([])
  const [loaded, setLoaded] = useState(false)
  const [invite, setInvite] = useState(false)
  const [remove, setRemove] = useState<Member | null>(null)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  useEffect(() => {
    let mounted = true
    void request<Member[]>('/members').then(users => { if (mounted) { setMembers(users); setLoaded(true) } }, error => { if (mounted) setError(message(error)) })
    return () => { mounted = false }
  }, [])
  async function update(action: () => Promise<unknown>) {
    if (pending) return
    setPending(true)
    setError('')
    try {
      await action()
      const next = await request<Member[]>('/members')
      setMembers(next)
      onUpdate(next)
      setInvite(false)
      setRemove(null)
    } catch (error) { setError(message(error)) }
    finally { setPending(false) }
  }

  return <section className="surface"><div className="surface-heading"><div><h2>Workspace members</h2><p>Owners manage access. Editors can change data. Viewers can read and export.</p></div>
    {user.role === 'owner' && <button className="button primary" onClick={() => { setError(''); setInvite(true) }}><Plus size={16} /> Add member</button>}</div>
    {error && !invite && !remove && <p className="surface-empty form-error" role="alert">{error}</p>}
    {!loaded && !error && <p className="surface-empty">Loading members…</p>}
    <ul className="surface-list">{members.map(member => <li key={member.id}>
      <Avatar name={member.name} variant="fern" size="large" /><div className="list-main"><strong>{member.name}{member.id === user.id ? ' (you)' : ''}</strong>{member.email && <small>{member.email}</small>}</div>
      {user.role === 'owner' && member.role !== 'owner' ? <><select aria-label={`${member.name} role`} value={member.role} disabled={pending} onChange={event => {
        const role = event.target.value
        void update(() => request(`/members/${member.id}`, 'PATCH', { role }))
      }}><option value="editor">Editor</option><option value="viewer">Viewer</option></select><button className="icon-button" aria-label={`Remove ${member.name}`} onClick={() => { setError(''); setRemove(member) }}><Trash2 size={16} /></button></> :
        <span className="member-role"><ShieldCheck size={15} />{roleName(member.role)}</span>}
    </li>)}</ul>
    {invite && <Dialog title="Add workspace member" onClose={() => setInvite(false)}><form className="stack" onSubmit={event => {
      event.preventDefault()
      const data = Object.fromEntries(new FormData(event.currentTarget))
      void update(() => request('/members', 'POST', data))
    }}>
      <label>Name<input name="name" required maxLength={80} autoFocus /></label><label>Email<input name="email" required type="email" maxLength={254} /></label>
      <label>Initial password<input name="password" type="password" autoComplete="new-password" minLength={12} maxLength={128} required /></label>
      <label>Role<select name="role"><option value="viewer">Viewer</option><option value="editor">Editor</option></select></label>
      {error && <p role="alert" className="form-error">{error}</p>}
      <div className="dialog-actions"><button type="button" className="button" onClick={() => setInvite(false)}>Cancel</button><button className="button primary" disabled={pending}>Create member</button></div>
    </form></Dialog>}
    {remove && <Dialog title={`Remove ${remove.name}?`} onClose={() => setRemove(null)}><p className="panel-hint">Their workspace access and active sessions will be revoked.</p>
      {error && <p className="form-error" role="alert">{error}</p>}<div className="dialog-actions"><button className="button" onClick={() => setRemove(null)}>Cancel</button><button className="button danger" disabled={pending} onClick={() => void update(() => request(`/members/${remove.id}`, 'DELETE'))}>Remove member</button></div>
    </Dialog>}
  </section>
}

export function Account({ close, logout, demo }: { close: () => void; logout: () => void; demo: boolean }) {
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  return <Dialog title="Account" onClose={close}><form className="stack" onSubmit={async event => {
    event.preventDefault()
    setPending(true)
    setError('')
    try { await request('/password', 'POST', Object.fromEntries(new FormData(event.currentTarget))); logout() }
    catch (error) { setError(message(error)) }
    finally { setPending(false) }
  }}>
    {demo ? <p className="panel-hint">This is a shared local demo account.</p> : <>
      <label>Current password<input type="password" name="currentPassword" required maxLength={128} autoComplete="current-password" /></label>
      <label>New password<input type="password" name="password" required minLength={12} maxLength={128} autoComplete="new-password" /></label>
      {error && <p role="alert" className="form-error">{error}</p>}
    </>}
    <div className="dialog-actions"><button className="button" type="button" onClick={logout}>Sign out</button>{!demo && <button className="button primary" disabled={pending}>Change password</button>}</div>
  </form></Dialog>
}
