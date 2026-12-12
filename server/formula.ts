import { cellKey, columnKey } from '../shared/types.ts'
import type { Cell, Column, Edge, RecordRow, Table, Workbook } from '../shared/types.ts'
import { invalid } from './errors.ts'

type Operator = '+' | '-' | '*' | '/'
type Expression =
  | { type: 'number'; value: number }
  | { type: 'reference'; name: string }
  | { type: 'negate'; operand: Expression }
  | { type: 'operation'; operator: Operator; left: Expression; right: Expression }
  | { type: 'function'; name: string; args: Expression[] }

const functions = new Map<string, (args: number[]) => number>([
  ['SUM', args => args.reduce((sum, value) => sum + value, 0)],
  ['AVG', args => args.reduce((sum, value) => sum + value, 0) / args.length],
  ['MIN', args => Math.min(...args)], ['MAX', args => Math.max(...args)],
  ['ABS', ([value]) => Math.abs(value)],
  ['ROUND', ([value, digits = 0]) => {
    if (!Number.isInteger(digits) || digits < 0 || digits > 10) throw new Error('ROUND precision must be an integer between 0 and 10.')
    return Number(value.toFixed(digits))
  }],
])

export function parse(source: string): Expression {
  if (!source.startsWith('=') || source.length > 500) return invalid('Start the formula with = and use at most 500 characters.')
  const tokens = source.slice(1).match(/\[[^\[\]]+\]|\d+(?:\.\d+)?|\.\d+|[A-Za-z]+|[^\s]/g) ?? []
  if (tokens.length > 128) return invalid('The formula contains too many terms.')
  let cursor = 0
  const take = () => tokens[cursor++]
  const close = () => { if (take() !== ')') invalid('Expected a closing parenthesis.') }
  function term(): Expression {
    const token = take()
    if (token === '-') return { type: 'negate', operand: term() }
    if (token === '(') {
      const value = expression(0)
      close()
      return value
    }
    if (token?.startsWith('[') && token.endsWith(']')) return { type: 'reference', name: token.slice(1, -1) }
    if (token && /^(?:\d+(?:\.\d+)?|\.\d+)$/.test(token)) return { type: 'number', value: Number(token) }
    const name = token?.toUpperCase()
    if (!name || !functions.has(name) || take() !== '(') return invalid('Expected a number, column reference, or supported function.')
    const args = [expression(0)]
    while (tokens[cursor] === ',') {
      take()
      args.push(expression(0))
    }
    close()
    if ((name === 'ABS' && args.length !== 1) || (name === 'ROUND' && args.length > 2)) return invalid(`Invalid argument count for ${name}.`)
    return { type: 'function', name, args }
  }
  function expression(min: number): Expression {
    let left = term()
    for (;;) {
      const token = tokens[cursor]
      const precedence = token === '+' || token === '-' ? 1 : token === '*' || token === '/' ? 2 : 0
      if (precedence <= min) return left
      take()
      left = { type: 'operation', operator: token as Operator, left, right: expression(precedence) }
    }
  }
  const value = expression(0)
  if (cursor !== tokens.length) return invalid('Unexpected text after the formula.')
  return value
}

function visit(expression: Expression, found: (name: string) => void): void {
  switch (expression.type) {
    case 'reference': found(expression.name); break
    case 'negate': visit(expression.operand, found); break
    case 'operation': visit(expression.left, found); visit(expression.right, found); break
    case 'function': expression.args.forEach(arg => visit(arg, found)); break
    case 'number': break
  }
}

function evaluate(expression: Expression, reference: (name: string) => number): number {
  switch (expression.type) {
    case 'number': return expression.value
    case 'reference': return reference(expression.name)
    case 'negate': return -evaluate(expression.operand, reference)
    case 'function': return functions.get(expression.name)!(expression.args.map(arg => evaluate(arg, reference)))
    case 'operation': {
      const left = evaluate(expression.left, reference)
      const right = evaluate(expression.right, reference)
      switch (expression.operator) {
        case '+': return left + right
        case '-': return left - right
        case '*': return left * right
        case '/':
          if (right === 0) throw new Error('Division by zero.')
          return left / right
      }
    }
  }
}

export function calculate(workbook: Workbook) {
  const tables = new Map(workbook.tables.map(table => [table.id, table]))
  const records = new Map(workbook.tables.map(table => [table.id, new Map(table.rows.map(row => [row.id, row]))]))
  type Reference = { table: Table; column: Column; link?: Column }
  type Compiled = { ast: Expression; references: Map<string, Reference>; dependencies: Set<string> }
  const compiled = new Map<string, Compiled>()
  const edges: Edge[] = []

  for (const table of workbook.tables) {
    for (const column of table.columns) {
      if (column.kind !== 'formula') continue
      const key = columnKey(table.id, column.id)
      const ast = parse(column.formula ?? '')
      const references = new Map<string, Reference>()
      const dependencies = new Set<string>()
      visit(ast, name => {
        const [field, lookup, ...extra] = name.split('.').map(part => part.trim().toLowerCase())
        const base = table.columns.find(item => item.name.toLowerCase() === field)
        const target = lookup && base?.target ? tables.get(base.target) : table
        const result = lookup ? target?.columns.find(item => item.name.toLowerCase() === lookup) : base
        if (!base || !target || !result || extra.length || (name.includes('.') && !lookup) || (lookup && base.kind !== 'relation')) {
          return invalid(`Unknown column reference [${name}].`)
        }
        if (result.kind !== 'number' && result.kind !== 'formula') return invalid(`[${name}] must reference a numeric or formula column.`)
        if (lookup) dependencies.add(columnKey(table.id, base.id))
        references.set(name, { table: target, column: result, link: lookup ? base : undefined })
        dependencies.add(columnKey(target.id, result.id))
      })
      compiled.set(key, { ast, references, dependencies })
      dependencies.forEach(from => edges.push({ from, to: key }))
    }
  }

  const visiting = new Set<string>()
  const visited = new Set<string>()
  function checkCycle(key: string): void {
    if (visiting.has(key)) invalid('This formula creates a circular dependency.')
    if (visited.has(key)) return
    visiting.add(key)
    compiled.get(key)?.dependencies.forEach(checkCycle)
    visiting.delete(key)
    visited.add(key)
  }
  compiled.forEach((_, key) => checkCycle(key))

  const computed: Record<string, Cell> = {}
  const errors: Record<string, string> = {}
  function value(table: Table, row: RecordRow, column: Column): number {
    const formula = compiled.get(columnKey(table.id, column.id))
    if (!formula) return Number(row.cells[column.id] ?? 0)
    const key = cellKey(table.id, row.id, column.id)
    if (key in errors) throw new Error(errors[key])
    if (typeof computed[key] === 'number') return computed[key]
    try {
      const result = evaluate(formula.ast, name => {
        const ref = formula.references.get(name)!
        const linked = ref.link ? records.get(ref.table.id)?.get(String(row.cells[ref.link.id])) : row
        return linked ? value(ref.table, linked, ref.column) : 0
      })
      if (!Number.isFinite(result)) throw new Error('Result is outside the numeric range.')
      computed[key] = result
      return result
    } catch (error) {
      errors[key] = error instanceof Error ? error.message : 'Calculation failed.'
      computed[key] = null
      throw error
    }
  }

  workbook.tables.forEach(table => table.rows.forEach(row => table.columns.forEach(column => {
    if (column.kind !== 'formula') return
    const key = cellKey(table.id, row.id, column.id)
    if (key in computed) return
    try { value(table, row, column) }
    catch (error) { if (!(key in errors)) throw error }
  })))
  return { computed, errors, edges }
}
