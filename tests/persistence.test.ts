import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { openStore } from '../server/store.ts'

test('AC1 AC5 local storage rejects a second writer and reopens with saved edits', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ledgerline-data-'))
  const options = { demo: true, directory }
  try {
    const first = await openStore(options)
    try {
      await assert.rejects(() => openStore(options), /local demo is already open/)
      const member = await first.addMember({ email: 'local@example.com', name: 'Local Test', role: 'owner' }, 'unused')
      await first.change(0, { type: 'cell', tableId: 'projects', rowId: 'p1', columnId: 'budget', value: 987 }, member)
    } finally {
      await first.close()
    }

    const second = await openStore(options)
    try {
      const state = await second.getSnapshot()
      assert.equal(state?.revision, 1)
      assert.equal(state?.computed['projects/p1/fee'], 98.7)
      assert.equal((await second.activity())[0]?.actor, 'Local Test')
    } finally {
      await second.close()
    }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
