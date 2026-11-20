import { alive, type Workspace } from 'dev-runtime'

import { editorName } from './editor-name.ts'
import { openEditors } from './editor.ts'
import { managedProcesses } from './processes.ts'

/** Whether an editor has this checkout open: a Godot editor process on it, or godot-dev's launch. */
export function editorOpen(ws: Workspace): boolean {
  if (openEditors(ws).length > 0) return true
  const launched = managedProcesses(ws).find((process) => process.name === editorName)
  return launched !== undefined && alive(launched.pid, launched.identity)
}
