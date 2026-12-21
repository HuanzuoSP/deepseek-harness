// Real App Server, local Responses endpoint. Never accept or log non-fixture requests.
import { createServer } from 'node:http'
import { once } from 'node:events'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export async function codexModel(base) {
  const observations = []
  const server = createServer(async (req, res) => {
    if (req.method !== 'POST' || !req.url.endsWith('/responses')) return res.writeHead(404).end()
    try {
      let body = ''
      for await (const data of req) body += data
      const request = JSON.parse(body)
      const catalog = request.tools ?? request.input.find(x => x.type === 'additional_tools')?.tools
      const tool = catalog?.find(x => x.name === 'dsh')?.tools?.find(x => x.name === 'update_goal')
      const receipts = request.input.filter(x => x.type === 'function_call_output' && x.call_id === 'wait-1').length
      const n = observations.push({ waitTool: JSON.stringify(tool ?? {}).includes('wait_for'), receipts })
      if (n > 3 || !tool) return res.writeHead(400).end('unexpected request')
      const item = n === 1
        ? { type: 'function_call', namespace: 'dsh', name: 'update_goal', id: 'fc1', call_id: 'wait-1',
            arguments: readFileSync(join(base, 'wait.json'), 'utf8') }
        : { type: 'message', id: 'msg' + n, role: 'assistant', content: [{ type: 'output_text', text: 'ok' }] }
      const id = 'm2-' + n
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      for (const event of [
        { type: 'response.created', response: { id } },
        { type: 'response.output_item.done', output_index: 0, item },
        { type: 'response.completed', response: { id, status: 'completed', output: [item] } },
      ]) res.write('data: ' + JSON.stringify(event) + '\n\n')
      res.end()
    } catch { res.writeHead(400).end('invalid fixture request') }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  server.unref()
  writeFileSync(join(base, 'codex/config.toml'), `model_provider = "probe"
[model_providers.probe]
name = "probe"
base_url = "http://127.0.0.1:${server.address().port}/v1"
wire_api = "responses"
request_max_retries = 0
stream_max_retries = 0
`, { flag: 'wx' })
  return { observations, close: () => server.close() }
}
