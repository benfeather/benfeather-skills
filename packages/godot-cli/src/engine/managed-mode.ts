import { ToolError } from 'dev-runtime'

import type { GodotArgs } from '../core/godot-args.ts'

/** The operation that runs each mode engine run refuses, as the agent should call it. */
const managed = {
  editor: 'godot-dev editor start',
  import: 'godot-dev import',
  export: 'godot-dev export (--release for release builds)',
} as const

/**
 * Refuses a Godot command line that starts the editor, an import or an export: each has its own
 * operation, which holds the editor's ports, the import cache or a scratch worktree for it.
 *
 * @param godot - engine run's Godot command line, parsed.
 * @throws ToolError USE_MANAGED_OPERATION, naming the flag and the operation to call instead.
 */
export function refuseManagedMode(godot: GodotArgs): void {
  const { kind, flag } = godot.mode
  if (kind === 'run') return
  throw new ToolError(
    'USE_MANAGED_OPERATION',
    `engine run refuses ${flag ?? kind}: an ${kind === 'editor' ? 'editor' : kind} run outside its operation skips what that operation holds for it (the editor's ports, the import cache, a scratch worktree of HEAD). Run ${managed[kind]} instead.`,
  )
}
