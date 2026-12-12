import type { Cell, Column, Table, Workbook } from '../shared/types.ts'

const rows = (ids: string[], columns: Column[], values: Cell[][]) =>
  ids.map((id, index) => ({
    id, cells: Object.fromEntries(values[index].map((value, position) => [columns[position].id, value])),
  }))

const teamColumns: Column[] = [
  { id: 'name', name: 'Name', kind: 'text' }, { id: 'role', name: 'Discipline', kind: 'text' },
  { id: 'location', name: 'Location', kind: 'text' },
]
const team: Table = {
  id: 'team', name: 'Team', description: 'The people behind each project.', columns: teamColumns,
  rows: rows(['maya', 'james', 'sofia', 'liam', 'ava'], teamColumns, [
    ['Maya Chen', 'Product Design', 'New York'], ['James Wilson', 'Engineering', 'London'],
    ['Sofia Patel', 'Product', 'Toronto'], ['Liam O’Connor', 'Operations', 'Dublin'],
    ['Ava Robinson', 'Research', 'Austin'],
  ]),
}
const clientColumns: Column[] = [
  { id: 'name', name: 'Client', kind: 'text' }, { id: 'industry', name: 'Industry', kind: 'text' },
  { id: 'budget', name: 'Budget', kind: 'number' },
]
const clients: Table = {
  id: 'clients', name: 'Clients', description: 'Organizations and their approved budgets.', columns: clientColumns,
  rows: rows(['atlas', 'form', 'kin', 'lumen'], clientColumns, [
    ['Atlas & Co.', 'Retail', 80000], ['Form Studio', 'Architecture', 60000],
    ['Kin Systems', 'Technology', 125000], ['Lumen Labs', 'Research', 95000],
  ]),
}
const projectColumns: Column[] = [
  { id: 'name', name: 'Project name', kind: 'text' },
  { id: 'status', name: 'Status', kind: 'select', options: ['In progress', 'Planned', 'Completed', 'On hold'] },
  { id: 'owner', name: 'Owner', kind: 'relation', target: 'team' },
  { id: 'client', name: 'Client', kind: 'relation', target: 'clients' },
  { id: 'due', name: 'Due date', kind: 'date' },
  { id: 'budget', name: 'Budget', kind: 'number' },
  { id: 'fee', name: 'Service fee', kind: 'formula', formula: '=ROUND([Budget] * 0.10, 2)' },
]
const projects: Table = {
  id: 'projects', name: 'Projects', description: 'Track delivery, ownership, and budgets across your project portfolio.', columns: projectColumns,
  rows: rows(['p1','p2','p3','p4','p5','p6','p7','p8','p9','p10'], projectColumns, [
    ['Brand identity refresh','In progress','maya','atlas','2027-01-15',32000],
    ['Partner onboarding','Planned','james','kin','2027-01-18',18000],
    ['Customer research sprint','Completed','ava','lumen','2026-12-08',12000],
    ['Design system v2','In progress','maya','form','2027-02-03',46000],
    ['Website migration','On hold','james','atlas','2027-02-12',27000],
    ['Quarterly business review','Planned','liam','kin','2027-02-19',8500],
    ['Billing workflow audit','Completed','sofia','lumen','2026-12-04',15000],
    ['Mobile app discovery','In progress','ava','form','2027-03-02',22000],
    ['Vendor portal rollout','Planned','liam','kin','2027-03-11',39000],
    ['Accessibility review','In progress','sofia','atlas','2027-03-16',9600],
  ]),
}
export const seed: Workbook = { tables: [projects, team, clients] }
export const blank: Workbook = {
  tables: [{ id: 'projects', name: 'Projects', description: '', columns: [{ id: 'name', name: 'Name', kind: 'text' }], rows: [] }],
}
