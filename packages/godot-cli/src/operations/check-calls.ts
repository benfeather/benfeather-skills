import { ToolError } from 'dev-runtime'

import { z } from '../core/operations.ts'
import type { Call } from '../workers/mcp.ts'

/** A tool as the pinned server's catalogue defines it: its name and its arguments' schemas. */
type CatalogTool = Readonly<{ name: string; inputSchema: z.ZodRawShape }>

const listed = (names: readonly string[]) => (names.length === 0 ? 'none' : names.join(', '))

// What is wrong with one call's argument keys, or undefined when the tool takes them.
function keyProblem(tool: CatalogTool, given: readonly string[]): string | undefined {
  const takes = Object.keys(tool.inputSchema)
  const unknown = given.filter((key) => !takes.includes(key))
  // A key the schema accepts as undefined is optional or has a default.
  const missing = takes.filter(
    (key) => !given.includes(key) && !z.safeParse(tool.inputSchema[key], undefined).success,
  )
  if (unknown.length === 0 && missing.length === 0) return undefined
  const problems = [
    unknown.length > 0 && `has no argument ${listed(unknown)}`,
    missing.length > 0 && `needs ${listed(missing)}`,
  ].filter((problem) => problem !== false)
  return `${tool.name} ${problems.join(' and ')}: ${tool.name} takes ${listed(takes)} (see mcp catalog ${tool.name}).`
}

/**
 * Checks each call against the catalogue before a bridge starts, as the server would refuse it only
 * after the editor session is up.
 *
 * @param tools - The pinned server's tools, as godotCatalog lists them.
 * @param calls - The calls mcp call was given.
 * @throws INVALID_ARGUMENT naming each unknown tool, unknown key or missing required key, and the
 *   keys the tool takes.
 */
export function checkCalls(tools: readonly CatalogTool[], calls: readonly Call[]): void {
  const problems = calls.map((call) => {
    const tool = tools.find((candidate) => candidate.name === call.name)
    if (tool === undefined) return `No Godot MCP tool ${call.name}; mcp catalog lists them.`
    return keyProblem(tool, Object.keys(call.arguments))
  })
  const found = problems.filter((problem) => problem !== undefined)
  if (found.length > 0) throw new ToolError('INVALID_ARGUMENT', found.join(' '))
}
