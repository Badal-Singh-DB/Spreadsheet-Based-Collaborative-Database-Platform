import { useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowDownToLine, ArrowRight, Check, ChevronDown, ChevronRight, CircleAlert, CircleHelp, Clock3, Command, Database, GitBranch, Link2, Menu, PanelTop, Plus, Search, Table2, Users, X } from 'lucide-react'
import type { Change, Column, Kind, Member, Snapshot, Table } from '../../shared/types.ts'
import { cellKey } from '../../shared/types.ts'
import { displayValue, message, request, RequestError, roleName } from './api.ts'
import { Avatar, Brand, Dialog, DialogError, kindIcons } from './components.tsx'
import { Grid } from './grid.tsx'
import type { Selection } from './grid.tsx'
import { Account, ActivityPanel, ColumnDialog, Formulas, Members, NewTable, RecordDialog, Relations } from './panels.tsx'
import './styles.css'

type Config = { demo: boolean; assistant: boolean; workspaceName: string }
type Page = 'grid' | 'relations' | 'formulas' | 'activity' | 'members'
type Modal = { type: 'table' | 'help' | 'account' } |
  { type: 'record'; rowId?: string } |
  { type: 'column'; table: Table; column?: Column; defaultKind?: Kind }

const safePages = [
  { id: 'relations', label: 'Relationships', Icon: Link2 },
  { id: 'formulas', label: 'Formulas', Icon: GitBranch },
  { id: 'activity', label: 'Activity log', Icon: Clock3 },
  { id: 'members', label: 'Members', Icon: Users },
] as const

function Login({ config, issue, onLogin, waiting }: { config: Config; issue: string; onLogin: (data: Record<string, unknown>, demo?: boolean) => void; waiting: boolean }) {
  return <main className="entry">
    <section className="entry-panel"><Brand /><div className="entry-content"><h1>Sign in to your workspace</h1><p>Manage project records, linked tables, and team access.</p>
      <form className="stack" onSubmit={event => { event.preventDefault(); onLogin(Object.fromEntries(new FormData(event.currentTarget))) }}>
        <label>Email<input type="email" name="email" required autoComplete="username" /></label>
        <label>Password<input type="password" name="password" required autoComplete="current-password" /></label>
        {issue && <p role="alert" className="form-error">{issue}</p>}
        <button className="button primary" disabled={waiting}>Sign in <ArrowRight size={16} /></button>
        {config.demo && <button type="button" className="button" disabled={waiting} onClick={() => onLogin({}, true)}>Open demo workspace</button>}
      </form>
    </div></section>
    <div className="entry-art" aria-hidden="true"><div /><div /><div /><div /><div /><div /></div>
  </main>
}

function App() {
  const [config, setConfig] = useState<Config>({ demo: false, assistant: false, workspaceName: 'Operations' })
  const [user, setUser] = useState<Member | null>(null)
  const [members, setMembers] = useState<Member[]>([])
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const [tableId, setTable] = useState('projects')
  const [page, setPage] = useState<Page>('grid')
  const [selected, setSelected] = useState<Selection | null>(null)
  const [modal, setModal] = useState<Modal | null>(null)
  const [issue, setIssue] = useState('')
  const [offline, setOffline] = useState(false)
  const [loading, setLoading] = useState(true)
  const [waiting, setWaiting] = useState(false)
  const [pending, setPending] = useState(false)
  const [navOpen, setNavOpen] = useState(false)
  const revision = useRef(-1)
  const locked = useRef(false)
  const modalRevision = useRef<number | undefined>(undefined)

  const sync = useCallback((next: Snapshot) => {
    if (next.revision < revision.current) return
    revision.current = next.revision
    setSnapshot(next)
  }, [])
  const clearSession = useCallback(() => {
    setUser(null)
    setSnapshot(null)
    setMembers([])
    setModal(null)
    modalRevision.current = undefined
    setSelected(null)
    revision.current = -1
  }, [])
  useEffect(() => {
    let live = true
    async function boot() {
      try {
        const nextConfig = await request<Config>('/config')
        if (!live) return
        setConfig(nextConfig)
        let member = await request<Member>('/me').catch(error => {
          if (error instanceof RequestError && error.status === 401) return null
          throw error
        })
        if (!member && nextConfig.demo && !sessionStorage.getItem('ledger-signed-out')) member = await request<Member>('/demo', 'POST', {})
        if (live) setUser(member)
      } catch (error) {
        if (live) setIssue(message(error))
      } finally {
        if (live) setLoading(false)
      }
    }
    void boot()
    return () => { live = false }
  }, [])

  useEffect(() => {
    if (!user) return
    let live = true
    let refreshing = false
    async function refresh() {
      if (refreshing || locked.current) return
      refreshing = true
      try {
        const next = await request<Snapshot>(revision.current < 0 ? '/workbook' : `/workbook?since=${revision.current}`)
        if (!live) return
        if (next) sync(next)
        setOffline(false)
      } catch (error) {
        if (!live) return
        if (error instanceof RequestError && error.status === 401) {
          clearSession()
          setIssue('Your session ended. Sign in again.')
        } else setOffline(true)
      } finally { refreshing = false }
    }
    void refresh()
    void request<Member[]>('/members').then(next => { if (live) setMembers(next) }, () => undefined)
    const poll = setInterval(() => void refresh(), 3500)
    return () => { live = false; clearInterval(poll) }
  }, [user, sync, clearSession])

  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' && user && !modal) {
        event.preventDefault()
        setPage('grid')
        requestAnimationFrame(() => document.getElementById('grid-search')?.focus())
      }
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [user, modal])

  const table = snapshot?.tables.find(item => item.id === tableId) ?? snapshot?.tables[0]
  const editable = user?.role === 'owner' || user?.role === 'editor'
  const backdrop = () => { setModal(null); modalRevision.current = undefined; setIssue('') }
  const open = (next: Modal) => { setIssue(''); modalRevision.current = revision.current; setModal(next) }
  function navigate(next: Page, newTable?: string) {
    if (newTable) setTable(newTable)
    setSelected(null)
    setIssue('')
    setNavOpen(false)
    setPage(next)
  }
  async function login(payload: Record<string, unknown>, demo = false) {
    setWaiting(true)
    setIssue('')
    try {
      const next = await request<Member>(demo ? '/demo' : '/login', 'POST', payload)
      sessionStorage.removeItem('ledger-signed-out')
      setUser(next)
      navigate('grid', 'projects')
    } catch (error) { setIssue(message(error)) }
    finally { setWaiting(false) }
  }
  async function logout() {
    try {
      await request('/logout', 'POST')
      sessionStorage.setItem('ledger-signed-out', '1')
      clearSession()
      setIssue('')
    } catch (error) { setIssue(message(error)) }
  }
  async function commit(change: Change, expected?: number, onConflict?: (newRevision: number) => void) {
    if (locked.current) return false
    locked.current = true
    setPending(true)
    setIssue('')
    try {
      const next = await request<Snapshot>('/changes', 'POST', { revision: expected ?? modalRevision.current ?? revision.current, change })
      sync(next)
      if (change.type === 'table.add') navigate('grid', next.tables.at(-1)?.id)
      setOffline(false)
      return true
    } catch (error) {
      setIssue(message(error))
      if (error instanceof RequestError && error.status === 409) {
        try {
          const latest = await request<Snapshot>('/workbook')
          sync(latest)
          if (expected === undefined) modalRevision.current = latest.revision
          onConflict?.(latest.revision)
        } catch { setOffline(true) }
      }
      return false
    } finally {
      locked.current = false
      setPending(false)
    }
  }

  if (loading) return <main className="boot"><Brand /><p>Opening workspace…</p></main>
  if (!user) return <Login config={config} issue={issue} onLogin={(data, demo) => void login(data, demo)} waiting={waiting} />
  const currentRow = table?.rows.find(row => row.id === selected?.row)
  const currentColumn = table?.columns.find(column => column.id === selected?.column)
  const activeValue = table && currentRow && currentColumn ?
    currentColumn.kind === 'formula' ? currentColumn.formula : displayValue(snapshot!, table, currentRow, currentColumn) : ''
  const selectedProblem = table && currentRow && currentColumn ? snapshot?.errors[cellKey(table.id, currentRow.id, currentColumn.id)] : undefined
  const navItem = safePages.find(item => item.id === page)
  const title = page === 'grid' ? table?.name ?? 'Workspace' : navItem?.label
  const HeadingIcon = navItem?.Icon ?? Table2
  const columnTotal = table?.columns.length ?? 0
  const relations = table?.columns.filter(column => column.kind === 'relation').length ?? 0
  const formulas = table?.columns.filter(column => column.kind === 'formula').length ?? 0
  const openColumn = (active: Table, column?: Column, defaultKind?: Kind) => open({ type: 'column', table: active, column, defaultKind })
  const selectedKindIcon = currentColumn && kindIcons[currentColumn.kind]
  const SelectedIcon = selectedKindIcon ?? PanelTop

  return <DialogError.Provider value={issue}><div className="app-shell">
    {navOpen && <button className="nav-overlay" aria-label="Close navigation" onClick={() => setNavOpen(false)} />}
    <aside className={`sidebar ${navOpen ? 'sidebar-open' : ''}`} aria-label="Workspace navigation">
      <div className="sidebar-head"><Brand /><button className="icon-button only-mobile" aria-label="Close navigation" onClick={() => setNavOpen(false)}><X size={20} /></button></div>
      <div className="workspace-chip"><span className="workspace-icon"><Database size={17} /></span><span><strong>{config.workspaceName}</strong><small>Operations workspace</small></span></div>
      <button className="sidebar-search" onClick={() => { navigate('grid'); requestAnimationFrame(() => document.getElementById('grid-search')?.focus()) }}><Search size={15} /><span>Find records</span><kbd><Command size={10} /> K</kbd></button>
      <nav>
        <div className="nav-section"><div className="nav-label">Tables{editable && <button className="icon-button" aria-label="New table" title="New table" onClick={() => open({ type: 'table' })}><Plus size={16} /></button>}</div>
          {snapshot?.tables.map(item => <button key={item.id} className={`nav-link ${page === 'grid' && table?.id === item.id ? 'active' : ''}`} aria-current={page === 'grid' && table?.id === item.id ? 'page' : undefined} onClick={() => navigate('grid', item.id)}>
            {item.id === 'team' ? <Users size={16} /> : item.id === 'clients' ? <Database size={16} /> : <Table2 size={16} />}<span>{item.name}</span>{page === 'grid' && table?.id === item.id && <span className="nav-indicator" />}
          </button>)}
        </div>
        <div className="nav-section"><div className="nav-label">Workspace</div>
          {safePages.map(({ id, label, Icon }) => <button key={id} className={`nav-link ${page === id ? 'active' : ''}`} aria-current={page === id ? 'page' : undefined} onClick={() => navigate(id)}><Icon size={16} /><span>{label}</span>{page === id && <span className="nav-indicator" />}</button>)}
        </div>
      </nav>
      <div className="sidebar-bottom"><button className="nav-link help-link" onClick={() => open({ type: 'help' })}><CircleHelp size={16} /><span>Help & shortcuts</span></button>
        <button className="account-button" onClick={() => open({ type: 'account' })}><Avatar name={user.name} variant="fern" size="large" /><span><strong>{user.name}</strong><small>{roleName(user.role)}</small></span><ChevronDown size={14} /></button></div>
    </aside>

    <div className="workspace">
      <header className="topbar"><div className="breadcrumbs"><button className="icon-button only-mobile" aria-label="Open navigation" onClick={() => setNavOpen(true)}><Menu size={21} /></button>
        <span>{config.workspaceName}</span><ChevronRight size={13} /><strong>{title}</strong></div>
        <div className="top-actions">
          <span className={`sync-caption ${offline ? 'offline' : ''}`} role="status">{offline ? <CircleAlert size={14} /> : <Check size={14} />}{offline ? 'Reconnecting' : pending ? 'Saving…' : snapshot ? 'All changes saved' : 'Connecting'}</span>
          <span className="top-divider" /><button className="share-button button" onClick={() => navigate('members')}>
            <Avatar name={members[0]?.name ?? user.name} variant="fern" /><span>Members</span><ChevronRight size={13} />
          </button>
        </div>
      </header>
      <main className="workspace-content">
        <div className="page-heading">
          <div className="heading-main"><span className="page-icon"><HeadingIcon size={23} strokeWidth={1.7} /></span><div><h1>{title}</h1>
            {page === 'grid' && table?.description && <p>{table.description}</p>}</div></div>
          {page === 'grid' && snapshot && editable && <button className="button primary new-record" onClick={() => open({ type: 'record' })}><Plus size={17} /> New record</button>}
        </div>
        {issue && !modal && <div className="notice" role="alert"><CircleAlert size={17} /><span>{issue}</span><button className="icon-button" aria-label="Dismiss message" onClick={() => setIssue('')}><X size={15} /></button></div>}
        {!snapshot || !table ? <p className="loading-content">{offline ? 'Waiting for the workspace connection.' : 'Loading records…'}</p> : <>
          {page === 'grid' && <>
            <div className="table-summary"><div><Table2 size={15} /><strong>{table.rows.length}</strong> records</div><div><PanelTop size={15} /><strong>{columnTotal}</strong> fields</div>
              <button onClick={() => navigate('relations')}><Link2 size={15} /><strong>{relations}</strong> linked fields<ChevronRight size={13} /></button>
              <button onClick={() => navigate('formulas')}><GitBranch size={15} /><strong>{formulas}</strong> {formulas === 1 ? 'formula' : 'formulas'}<ChevronRight size={13} /></button></div>
            <div className="formula-bar"><span><SelectedIcon size={15} />{currentColumn?.name ?? 'Cell'}</span><code title={selectedProblem ?? activeValue}>{selectedProblem || activeValue || 'Select a cell to inspect its value'}</code>
              {currentColumn?.kind === 'formula' && editable && <button className="subtle" onClick={() => openColumn(table, currentColumn)}>Edit formula</button>}</div>
            <Grid key={table.id} snapshot={snapshot} table={table} editable={editable} pending={pending} onCommit={commit} selected={selected} onSelect={setSelected}
              onCreate={() => open({ type: 'record' })} onColumn={() => openColumn(table)} onRecord={rowId => open({ type: 'record', rowId })} onFormula={column => openColumn(table, column)} />
          </>}
          {page === 'relations' && <Relations snapshot={snapshot} open={id => navigate('grid', id)} add={editable ? () => openColumn(table, undefined, 'relation') : undefined} />}
          {page === 'formulas' && <Formulas snapshot={snapshot} editable={editable} edit={openColumn} add={() => openColumn(table, undefined, 'formula')} />}
          {page === 'activity' && <ActivityPanel revision={snapshot.revision} />}
          {page === 'members' && <Members user={user} onUpdate={setMembers} />}
          {modal?.type === 'table' && <NewTable close={backdrop} commit={commit} pending={pending} />}
          {modal?.type === 'record' && (!modal.rowId || table.rows.some(row => row.id === modal.rowId)) && <RecordDialog key={`${table.id}-${modal.rowId}`} snapshot={snapshot} table={table} row={table.rows.find(row => row.id === modal.rowId)}
            editable={editable} pending={pending} close={backdrop} commit={commit} follow={(id, rowId) => { navigate('grid', id); open({ type: 'record', rowId }) }} />}
          {modal?.type === 'column' && <ColumnDialog snapshot={snapshot} table={modal.table} column={modal.column} defaultKind={modal.defaultKind} assistant={config.assistant} pending={pending} close={backdrop} commit={commit} />}
        </>}
        <footer className="workspace-footer"><span>Ledgerline</span><span>{config.demo ? 'Local demo workspace' : 'Operations workspace'}</span></footer>
      </main>
    </div>
    {modal?.type === 'help' && <Dialog title="Working with the grid" onClose={backdrop}><ul className="help-list">
      <li><kbd>Ctrl / ⌘ K</kbd> Focus record search</li><li><kbd>↑ ↓ ← →</kbd> Move between cells</li><li><kbd>Enter / F2</kbd> Edit the focused cell</li><li><kbd>Esc</kbd> Cancel an edit or close a dialog</li>
      <li><ArrowDownToLine size={16} /> Export the current view to CSV</li></ul></Dialog>}
    {modal?.type === 'account' && <Account close={backdrop} logout={() => void logout()} demo={config.demo && user.email === 'maya@northstar.example'} />}
  </div></DialogError.Provider>
}

createRoot(document.getElementById('root')!).render(<App />)
