import { ToolError } from '@benfeather-skills/engine-runtime'

import type { GodotArgs, GodotMode } from '../core/godot-args.ts'

/** Each mode engine run refuses: the operation that runs it, and what that operation holds for it. */
const managed: Readonly<Record<Exclude<GodotMode, 'run'>, { run: string; holds: string }>> = {
  editor: { run: 'godot-cli editor start', holds: "the editor's ports and its registry entry" },
  import: { run: 'godot-cli import', holds: "the checkout's import cache, refreshed in place" },
  export: {
    run: 'godot-cli export (--release for release builds)',
    holds: 'a scratch worktree of HEAD with private editor settings',
  },
}

/**
 * Refuses a Godot command line that starts the editor, an import or an export: each has its own
 * operation, which holds what that run needs.
 *
 * @param godot - Engine run's Godot command line, parsed.
 * @throws ToolError USE_MANAGED_OPERATION, naming the flag and the operation to run instead.
 */
export function refuseManagedMode(godot: GodotArgs): void {
  const { mode } = godot
  if (mode.kind === 'run') return
  const { run, holds } = managed[mode.kind]
  throw new ToolError(
    'USE_MANAGED_OPERATION',
    `engine run refuses ${mode.flag}: its own operation runs the ${mode.kind} with ${holds}, which engine run doesn't. Run ${run} instead.`,
  )
}
