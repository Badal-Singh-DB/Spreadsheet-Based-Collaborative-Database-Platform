import assert from 'node:assert/strict'
import test from 'node:test'
import { calculate, parse } from '../server/formula.ts'
import type { Workbook } from '../shared/types.ts'

const workbook = (formula: string, base = 8): Workbook => ({ tables: [{
  id: 'projects', name: 'Projects', description: '', columns: [
    { id: 'base', name: 'Budget', kind: 'number' },
    { id: 'total', name: 'Total', kind: 'formula', formula },
    { id: 'second', name: 'Second', kind: 'formula', formula: '=[Total] * 3' },
  ], rows: [{ id: 'row', cells: { base } }],
}] })

test('AC2 respects precedence, unary minus, nested aggregates and repeated dependencies', () => {
  const evaluated = calculate(workbook('=ROUND(AVG([Budget], -2) * (3 + ABS(-1)) / 5, 2)'))
  assert.equal(evaluated.computed['projects/row/total'], 2.4)
  assert.ok(Math.abs(Number(evaluated.computed['projects/row/second']) - 7.2) < 1e-10)
  assert.deepEqual(evaluated.edges, [{ from: 'projects/base', to: 'projects/total' }, { from: 'projects/total', to: 'projects/second' }])
})

test('AC2 checks a property over 201 generated budgets', () => {
  for (let budget = -100; budget <= 100; budget++) {
    const result = calculate(workbook('=([Budget] + 9) * 2 - [Budget]', budget))
    assert.equal(result.computed['projects/row/total'], budget + 18)
    assert.equal(result.computed['projects/row/second'], (budget + 18) * 3)
  }
})

test('AC2 flags runtime errors on dependent cells while leaving inputs intact', () => {
  const input = workbook('=4 / ([Budget] - 8)')
  const output = calculate(input)
  assert.equal(output.computed['projects/row/second'], null)
  assert.equal(output.errors['projects/row/total'], 'Division by zero.')
  assert.equal(output.errors['projects/row/second'], 'Division by zero.')
  assert.equal(input.tables[0].rows[0].cells.base, 8)
})

test('AC2 rejects circular, malformed, unknown and oversized expressions', () => {
  assert.throws(() => calculate(workbook('=[Second]')), /circular dependency/)
  assert.throws(() => calculate(workbook('=[Missing]')), /Unknown column/)
  assert.throws(() => parse('=1 + '), /Expected a number/)
  assert.throws(() => parse('=ABS(1, 2)'), /Invalid argument count/)
  assert.throws(() => parse('=' + '6'.repeat(500)), /at most 500/)
})

test('AC3 calculates linked numeric data from a different table and detects cross-table cycles', () => {
  const input = workbook('=[Client.Rate] + 5')
  input.tables[0].columns.push({ id: 'relation', name: 'Client', kind: 'relation', target: 'clients' })
  input.tables[0].rows[0].cells.relation = 'client'
  input.tables.push({
    id: 'clients', name: 'Clients', description: '',
    columns: [{ id: 'rate', name: 'Rate', kind: 'number' }, { id: 'link', name: 'Project', kind: 'relation', target: 'projects' }],
    rows: [{ id: 'client', cells: { rate: 54, link: 'row' } }],
  })
  const graph = calculate(input)
  assert.equal(graph.computed['projects/row/total'], 59)
  assert.ok(graph.edges.some(edge => edge.from === 'clients/rate' && edge.to === 'projects/total'))
  input.tables[1].columns[0] = { id: 'rate', name: 'Rate', kind: 'formula', formula: '=[Project.Total]' }
  assert.throws(() => calculate(input), /circular dependency/)
})
