// The file a running job's owner touches as it goes, so a process that can't see the owner's pid
// (another pid namespace) can still tell the owner has died.

import { join } from 'node:path'

/** A job's heartbeat, in its folder `directory`: its mtime is when the owner last showed life. */
export const jobHeartbeat = (directory: string): string => join(directory, 'heartbeat')
