import { alive, type Workspace } from '@benfeather-skills/engine-runtime'

import { editorPids } from '../core/editors.ts'
import { editorName } from './name.ts'
import { managedProcesses } from './processes.ts'

/** Whether an editor has this checkout open: a Godot editor process on it, or godot-dev's launch. */
export function editorOpen(ws: Workspace): boolean {
  if (editorPids(ws).length > 0) return true
  const launched = managedProcesses(ws).find((process) => process.name === editorName)
  return launched !== undefined && alive(launched.pid, launched.identity)
}
