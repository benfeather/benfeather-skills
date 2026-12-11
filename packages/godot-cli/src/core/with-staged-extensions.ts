import type { Workspace } from '@benfeather-skills/engine-runtime'

import { loadExtensions } from './extensions.ts'
import { stagedExtensionRegistry } from './staged-extension-registry.ts'
import { stagedExtensionScope } from './staged-extension-scope.ts'

/**
 * Loads a snapshot's project extensions in an invocation-local registry for its gate.
 * @param ws - The checkout.
 * @param run - The run.
 * @returns The t.
 */
export async function withStagedExtensions<T>(ws: Workspace, run: () => Promise<T>): Promise<T> {
  await loadExtensions(ws, { bundledOnly: true })
  const scope = { operations: new Map(), steps: new Map() }
  stagedExtensionRegistry.set(ws.root, scope)
  try {
    return await stagedExtensionScope.run(scope, async () => {
      await loadExtensions(ws, { staged: true })
      return run()
    })
  } finally {
    stagedExtensionRegistry.delete(ws.root)
  }
}
