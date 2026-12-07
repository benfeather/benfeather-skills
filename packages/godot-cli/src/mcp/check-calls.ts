import { ToolError } from '@benfeather-skills/engine-runtime'

import type { Call } from '../workers/mcp.ts'

/** A tool's name and its input's JSON Schema, as mcp catalog shows it. */
export type ToolInput = Readonly<{
  name: string
  properties?: Readonly<Record<string, unknown>>
  required?: readonly string[]
}>

/**
 * The prefix of the tools godot-dev's editor extension adds, such as
 * godot_dev_editor_clear_property.
 */
const extensionPrefix = 'godot_dev_'

const listed = (names: readonly string[]) => (names.length === 0 ? 'none' : names.join(', '))

// What is wrong with one call's argument keys, or null when the tool takes them.
function keyProblem(tool: ToolInput, given: readonly string[]): string | null {
  const takes = Object.keys(tool.properties ?? {})
  const unknown = given.filter((key) => !takes.includes(key))
  const missing = (tool.required ?? []).filter((key) => !given.includes(key))
  if (unknown.length === 0 && missing.length === 0) return null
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
 * @param tools - The pinned server's tools, with their input schemas as mcp catalog shows them.
 * @param calls - The calls mcp call was given.
 * @throws INVALID_ARGUMENT naming each unknown tool, unknown key or missing required key, and the
 *   keys the tool takes.
 */
export function checkCalls(tools: readonly ToolInput[], calls: readonly Call[]): void {
  const problems = calls.map((call) => {
    const tool = tools.find((candidate) => candidate.name === call.name)
    // godot-dev's own editor extension adds these tools at run time; the catalogue lacks them.
    if (tool === undefined && call.name.startsWith(extensionPrefix)) return null
    if (tool === undefined) return `No Godot MCP tool ${call.name}; mcp catalog lists them.`
    return keyProblem(tool, Object.keys(call.arguments))
  })
  const found = problems.filter((problem) => problem !== null)
  if (found.length > 0) throw new ToolError('INVALID_ARGUMENT', found.join(' '))
}
