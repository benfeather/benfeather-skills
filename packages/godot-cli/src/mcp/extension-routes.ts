// The editor calls godot-dev's toolkit extension takes over from the toolkit's own tools, where
// those answer wrongly: a resource_write that sets properties, a node_set_property of null, and
// every other node_set_property.
import type { ProbeCall } from '../mcp-extension/protocol-matches.ts'
import type { Call } from '../workers/mcp.ts'
import { nodeClearRoute } from './node-clear-route.ts'
import { nodeSetRoute } from './node-set-route.ts'
import { resourceWriteRoute } from './resource-write-route.ts'

/**
 * Routes each call the extension takes over to its command.
 *
 * @param calls - The calls mcp call was given.
 * @param exists - Whether a res:// path names a file in the checkout.
 * @returns The calls to make, and the extension calls to check a newer installed copy against: none
 *   when no call goes to the extension, which then needn't be installed.
 */
export function extensionRoutes(
  calls: readonly Call[],
  exists: (path: string) => boolean,
): { readonly calls: readonly Call[]; readonly probes: readonly ProbeCall[] } {
  const cleared = nodeClearRoute(calls)
  const set = nodeSetRoute(cleared.calls)
  const written = resourceWriteRoute(set.calls, exists)
  return { calls: written.calls, probes: [...cleared.probes, ...set.probes, ...written.probes] }
}
