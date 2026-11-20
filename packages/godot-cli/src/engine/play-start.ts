import { alive } from 'dev-runtime'

import type { Context } from '../core/operations.ts'
import { managedProcesses, stopProcess, type ManagedProcess } from '../editor/processes.ts'
import { startFailure } from './start-failure.ts'

// How long play watches a copy start: Godot fails its display within a second or two.
const START_WAIT_MS = 15_000

/**
 * Waits for a played copy to show its window: Godot naming its renderer, or the wait running out
 * with the copy still alive. A copy that opens no window, or exits as it starts, is stopped and
 * fails play rather than leave it reporting a game that isn't there.
 *
 * @param ctx - The checkout the copy plays in
 * @param started - The copy's process, as startProcess recorded it
 * @param env - The environment the copy was started with
 * @param waitMs - How long to watch before taking a still-live copy as running
 * @throws DISPLAY_UNAVAILABLE when Godot's display drivers all failed, PLAY_EXITED when it ended
 */
export async function playStarted(
  ctx: Context,
  started: ManagedProcess,
  env: Context['env'],
  waitMs = START_WAIT_MS,
): Promise<void> {
  try {
    const failure = await startFailure(
      {
        log: started.log,
        ended: () => !alive(started.pid, started.identity),
        outcome: () =>
          `state ${managedProcesses(ctx.ws).find((p) => p.name === started.name)?.state ?? 'unknown'}`,
        env,
      },
      waitMs,
    )
    if (failure !== null) throw failure
  } catch (error) {
    await stopProcess(ctx, started.name)
    throw error
  }
}
