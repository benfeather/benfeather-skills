// Whether the process a record names has died: by its pid where this process can see it, and
// otherwise by the heartbeat it keeps.

import { observable } from './observable.ts'
import { alive } from './process-identity.ts'
import { staleHeartbeat } from './stale-heartbeat.ts'
import { staleOnSight } from './stale-on-sight.ts'

/**
 * Whether `holder` has died. One in a pid namespace this process can't see (a sandbox that died
 * with its command) is judged by the file `heartbeat` it touches as it holds, once watched stale
 * (staleHeartbeat), or, for a reader that looks only once (`glance`), also once stale at one look
 * (staleOnSight); a record with none, written before heartbeats were, never reads dead from there.
 * @param heartbeat - The holder's heartbeat file.
 * @param holder - The holder's pid, identity and namespace.
 * @param options - How the reader looks.
 * @param options.glance - Whether it looks only once.
 * @returns Whether the holder has died.
 */
export function holderGone(
  heartbeat: string,
  holder: Readonly<{ pid: number; identity: string; namespace?: string }>,
  { glance = false }: Readonly<{ glance?: boolean }> = {},
): boolean {
  if (observable(holder)) return !alive(holder.pid, holder.identity)
  // The watch runs on every look, so a reader that glances often is timed as a watcher too.
  const watched = staleHeartbeat(heartbeat)
  return watched || (glance && staleOnSight(heartbeat))
}
