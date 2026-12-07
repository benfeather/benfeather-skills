// Dropping the watches of heartbeat files gone from a folder, so a long-lived process watching
// others' records (an MCP server's slot pool, a lease's queue) forgets those their owners removed.

import { dirname, join, normalize } from 'node:path'

import { heartbeatWatches } from './heartbeat-watches.ts'

/**
 * Forgets the watched heartbeats directly in `directory` that its listing `names` no longer has.
 * @param directory - The folder of the heartbeats.
 * @param names - The names its listing has now.
 */
export function forgetVanishedWatches(directory: string, names: readonly string[]): void {
  const folder = normalize(directory)
  const listed = new Set(names.map((name) => join(folder, name)))
  for (const path of heartbeatWatches.keys()) {
    if (dirname(path) === folder && !listed.has(path)) heartbeatWatches.delete(path)
  }
}
