export type Role = 'owner' | 'editor' | 'viewer'
export type Member = { id: string; name: string; email: string; role: Role }
export type Kind = 'text' | 'number' | 'date' | 'select' | 'relation' | 'formula'
export type Cell = string | number | null
export type Column = { id: string; name: string; kind: Kind; options?: string[]; target?: string; formula?: string }
export type RecordRow = { id: string; cells: Record<string, Cell> }
export type Table = { id: string; name: string; description: string; columns: Column[]; rows: RecordRow[] }
export type Workbook = { tables: Table[] }
export type Edge = { from: string; to: string }
export type Snapshot = Workbook & { revision: number; computed: Record<string, Cell>; errors: Record<string, string>; edges: Edge[] }
export type Activity = { revision: number; actor: string; action: string; created_at: string }
export type Change =
  | { type: 'cell'; tableId: string; rowId: string; columnId: string; value: Cell }
  | { type: 'row.add'; tableId: string; cells: Record<string, Cell> }
  | { type: 'row.delete'; tableId: string; rowId: string }
  | { type: 'table.add'; name: string; description: string }
  | { type: 'column.add'; tableId: string; name: string; kind: Kind; target?: string; options?: string[]; formula?: string }
  | { type: 'formula.update'; tableId: string; columnId: string; formula: string }

export const cellKey = (table: string, row: string, column: string) => [table, row, column].join('/')
export const columnKey = (table: string, column: string) => [table, column].join('/')
