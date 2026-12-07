// The heartbeats this process watches (staleHeartbeat), kept apart so that whatever removes a
// watched file (reapRecord, a lock's release or recovery) forgets its watch with it.

/**
 * Each heartbeat file being watched, by path: its mtime when last seen to change, and when
 * (performance.now).
 */
export const heartbeatWatches = new Map<string, Readonly<{ mtimeMs: number; since: number }>>()
