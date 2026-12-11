// What a list of editor calls asks to write: the res:// paths their arguments name.
import type { Call } from '../workers/mcp.ts'

/**
 * Every res:// path in an argument, however deeply nested, as a path from the project's root.
 * @param value - The value.
 * @returns Every res:// path in an argument, however deeply nested, as a path from the project's
 *   root.
 */
function namedPaths(value: unknown): string[] {
  if (typeof value === 'string')
    return value.startsWith('res://') ? [value.slice('res://'.length).replace(/\/$/u, '')] : []
  if (typeof value !== 'object' || value === null) return []
  return Object.values(value).flatMap((item) => namedPaths(item))
}

/**
 * The paths the calls name, which their spill leaves out: each res:// argument, however nested.
 * @param calls - The calls.
 * @returns The paths the calls name, which their spill leaves out.
 */
export function callTargets(calls: readonly Call[]): string[] {
  return calls.flatMap((call) => namedPaths(call.arguments))
}
