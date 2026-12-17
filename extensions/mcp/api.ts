/** MCP: call tools on configured MCP servers through their connected clients. */
import type { LlmContent } from '@earendil-works/pi-mcp'
import { defineApi } from '../../shared/extension-api.ts'

export type { LlmContent } from '@earendil-works/pi-mcp'

export type McpCallRequest = {
  server: string
  tool: string
  args?: Record<string, unknown>
}

export type McpCallResult = {
  output: LlmContent[]
  isError: boolean
}

export type McpService = {
  /**
   * Call `tool` on the configured MCP `server` with `args` through its connected client, redacting configured secrets
   * from responses and errors and reconnecting on a dropped transport. Returns `{ output, isError }` with the same
   * content and error hints as the `mcp` tool.
   */
  call(request: McpCallRequest, signal?: AbortSignal): Promise<McpCallResult>
}

/** Tool calls against configured MCP servers; `want` it, mcp is optional. */
export const McpApi = defineApi<McpService>()('mcp')
