import type { Workspace } from 'dev-runtime'

import { loadExtensions } from './extensions.ts'
import { stagedExtensionScope } from './staged-extension-scope.ts'

/** Loads a snapshot's project extensions in an invocation-local registry for its gate. */
export async function withStagedExtensions<T>(ws: Workspace, run: () => Promise<T>): Promise<T> {
  await loadExtensions(ws, { bundledOnly: true })
  return stagedExtensionScope.run(
    { operations: new Map(), aliases: new Map(), steps: new Map() },
    async () => {
      await loadExtensions(ws, { staged: true })
      return run()
    },
  )
}
