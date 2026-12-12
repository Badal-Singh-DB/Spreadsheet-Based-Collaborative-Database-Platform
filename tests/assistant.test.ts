import assert from 'node:assert/strict'
import test from 'node:test'
import { MODEL, suggestFormula } from '../server/assistant.ts'

test('AC6 streams public answer deltas while keeping reasoning and row values out of the interface', async () => {
  const signal = new AbortController().signal
  const request: typeof fetch = async (url, options) => {
    assert.equal(url, 'https://integrate.api.nvidia.com/v1/chat/completions')
    const body = JSON.parse(String(options?.body))
    assert.equal(body.model, 'nvidia/nemotron-3.5-lightning-30b-a3b')
    assert.equal(body.model, MODEL)
    assert.equal(body.stream, true)
    assert.equal(body.reasoning_budget, 16384)
    assert.deepEqual(JSON.parse(body.messages[1].content), { fields: ['Budget'], request: 'Half of budget' })
    const encoder = new TextEncoder()
    return new Response(new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of [
          'data: {"choices":[]}\n\n',
          'data: {"choices":[{"delta":{"reasoning_content":"internal"}}]}\n\n',
          'data: {"choices":[{"delta":{"content":"=[Bud',
          'get]"}}]}\r\n\r\ndata: {"choices":[{"delta":{"content":" / 2"}}]}\n',
          'data: [DONE]\n\n',
        ]) controller.enqueue(encoder.encode(chunk))
        controller.close()
      },
    }))
  }
  const content = []
  for await (const part of suggestFormula('test-key', ['Budget'], 'Half of budget', signal, request)) content.push(part)
  assert.deepEqual(content, ['=[Budget]', ' / 2'])
})

test('AC6 treats upstream rejection and partial responses as errors', async () => {
  const signal = new AbortController().signal
  const collect = async (transport: typeof fetch) => {
    for await (const part of suggestFormula('test-key', [], 'Try', signal, transport)) assert.equal(part, '=1')
  }
  await assert.rejects(collect(async () => new Response(null, { status: 429 })), /NVIDIA could not generate/)
  await assert.rejects(collect(async () => new Response('data: {"choices":[{"delta":{"content":"=1"}}]}\n')), /incomplete suggestion/)
})
