// The file a running job's owner touches as it goes, so a process that can't see the owner's pid
// (another pid namespace) can still tell the owner has died.

import { join } from 'node:path'

/**
 * A job's heartbeat, in its folder `directory`: when the owner last showed life, by its stamp or
 * its mtime.
 */
export const jobHeartbeat = (directory: string): string => join(directory, 'heartbeat')
