import { ApiError } from './errors.ts'

export const MODEL = 'nvidia/nemotron-3.5-lightning-30b-a3b'
const ENDPOINT = 'https://integrate.api.nvidia.com/v1/chat/completions'

export async function* suggestFormula(key: string, fields: string[], prompt: string, signal: AbortSignal, request = fetch) {
  const result = await request(ENDPOINT, {
    method: 'POST', signal,
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: MODEL, temperature: 1, top_p: 0.95, max_tokens: 16384, stream: true,
      chat_template_kwargs: { enable_thinking: true }, reasoning_budget: 16384,
      messages: [
        { role: 'system', content: 'Suggest one spreadsheet formula beginning with =. Output only the formula, with no markdown. Use field references [Field] and [Link.Field], arithmetic + - * /, and SUM, AVG, MIN, MAX, ABS, ROUND. Only reference the supplied fields.' },
        { role: 'user', content: JSON.stringify({ fields, request: prompt }) },
      ],
    }),
  })
  if (!result.ok || !result.body) throw new ApiError(502, 'NVIDIA could not generate a formula. Try again.')
  let buffer = ''
  let length = 0
  let complete = false
  const stream = result.body.pipeThrough(new TextDecoderStream())
  for await (const chunk of stream) {
    buffer += chunk
    if (buffer.length > 128_000) throw new ApiError(502, 'NVIDIA returned an oversized response.')
    let lineEnd = buffer.indexOf('\n')
    while (lineEnd !== -1) {
      const line = buffer.slice(0, lineEnd).trim()
      buffer = buffer.slice(lineEnd + 1)
      lineEnd = buffer.indexOf('\n')
      if (!line.startsWith('data:')) continue
      const data = line.slice(5).trim()
      if (data === '[DONE]') {
        complete = true
        break
      }
      const event = JSON.parse(data)
      if (event.error) throw new ApiError(502, 'NVIDIA could not generate a formula. Try again.')
      const content = event.choices?.[0]?.delta?.content
      if (typeof content !== 'string' || !content) continue
      length += content.length
      if (length > 1000) throw new ApiError(502, 'The suggestion exceeded the response limit.')
      yield content
    }
    if (complete) break
  }
  if (!complete || !length) throw new ApiError(502, 'NVIDIA returned an incomplete suggestion.')
}
