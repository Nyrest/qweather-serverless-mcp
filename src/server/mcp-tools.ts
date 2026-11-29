import { ProtocolError, ProtocolErrorCode } from '@modelcontextprotocol/server'
import type { Server } from '@modelcontextprotocol/server'
import { RequestValidationError, tools } from '../shared/catalog'
import { utf8 } from './crypto'

const TOOLS_PER_PAGE = 16
const definitions = tools.map(({ category: _category, ...tool }) => tool)

export type WeatherToolOptions = {
  allowedTools: readonly string[] | null
  callTool: (name: string, args: Record<string, unknown>, signal: AbortSignal) => Promise<Record<string, unknown>>
}

export class McpToolError extends Error {}

async function listTools(tools: typeof definitions, cursor: string | undefined, modern: boolean) {
  if (!modern || tools.length <= TOOLS_PER_PAGE) {
    if (cursor !== undefined) throw new ProtocolError(ProtocolErrorCode.InvalidParams, 'Invalid cursor for this list')
    return { tools }
  }

  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', utf8.encode(JSON.stringify(tools))))
  const fingerprint = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('')
  let start = 0
  if (cursor !== undefined) {
    const parts = /^([a-f0-9]{64})\.([1-9]\d*)$/.exec(cursor)
    start = Number(parts?.[2])
    if (parts?.[1] !== fingerprint || !Number.isSafeInteger(start) || start % TOOLS_PER_PAGE !== 0 || start >= tools.length) {
      throw new ProtocolError(ProtocolErrorCode.InvalidParams, 'Invalid or expired tool cursor')
    }
  }
  const end = start + TOOLS_PER_PAGE
  return {
    tools: tools.slice(start, end),
    nextCursor: end < tools.length ? `${fingerprint}.${end}` : undefined,
  }
}

export function registerWeatherTools(server: Server, { allowedTools, callTool }: WeatherToolOptions, modern: boolean) {
  const visible = allowedTools ? definitions.filter(tool => allowedTools.includes(tool.name)) : definitions
  server.registerCapabilities({ tools: {} })
  server.setRequestHandler('tools/list', ({ params }) => listTools(visible, params?.cursor, modern))
  // The shared resolver validates and normalizes QWeather arguments for MCP and the HTTP proxy.
  server.setRequestHandler('tools/call', async ({ params }, { http, mcpReq }) => {
    const tool = visible.find(tool => tool.name === params.name)
    if (!tool) throw new ProtocolError(ProtocolErrorCode.InvalidParams, 'Unknown or unavailable tool. Use tools/list to see the tools this token can access.')
    try {
      const signal = http?.req ? AbortSignal.any([mcpReq.signal, http.req.signal]) : mcpReq.signal
      const data = await callTool(tool.name, params.arguments ?? {}, signal)
      return server.projectCallToolResult({
        structuredContent: data, content: [{ type: 'text', text: JSON.stringify(data) }], isError: false,
      }, tool.outputSchema)
    } catch (error) {
      if (error instanceof McpToolError || error instanceof RequestValidationError) {
        return { content: [{ type: 'text', text: error.message }], isError: true }
      }
      throw new ProtocolError(ProtocolErrorCode.InternalError, 'Internal error')
    }
  })
}
