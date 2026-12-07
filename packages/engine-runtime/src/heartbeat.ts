// The rhythm of heartbeats: how a process whose pid others can't see (another pid namespace) shows
// it still runs, by touching a file its records keep.

/** How often a holder touches its heartbeat, and how long one may go untouched before it is dead. */
export const heartbeatTiming: Readonly<{ beatMs: number; staleMs: number }> = {
  beatMs: 5_000,
  // Several beats, so a busy event loop isn't taken for a death.
  staleMs: 30_000,
}
