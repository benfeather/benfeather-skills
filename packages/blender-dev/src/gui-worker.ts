// The GUI supervisor: `bun gui-worker.ts REQUEST MARKER` waits for a slot of the repository's pool,
// answers in the marker once Blender starts, and holds the slot until Blender quits.

import { atomicJson, cleanEnv, memoryScope, readJson, run, withSlots } from 'dev-runtime'

import { checkout } from './checkout.ts'
import { runLog } from './execute.ts'
import { guiMemory, type GuiRequest } from './gui.ts'
import { blenderPool } from './limits.ts'

/** How long GUI Blender may stay open: a week. */
const openMs = 7 * 24 * 3600 * 1000

/** Runs GUI Blender as `request` asks, holding a slot, and answers in `marker` once it starts. */
export async function superviseGui(request: Readonly<GuiRequest>, marker: string): Promise<number> {
  const ws = checkout(request.cwd)
  const env = cleanEnv()
  const memory = guiMemory(env)
  const command = memoryScope(
    [request.blender, ...(request.file === undefined ? [] : [request.file])],
    memory,
    env,
    true,
  )
  const result = await withSlots(
    ws,
    1,
    // Detached, it reports itself waiting through its marker, so it waits however long.
    { operation: 'blender-dev gui', env, pool: blenderPool(ws), waitMs: Number.POSITIVE_INFINITY },
    (slotEnv) => {
      atomicJson(marker, { version: 1, jobId: null, state: 'running', command })
      return run(command, {
        cwd: request.cwd,
        env: slotEnv,
        timeoutMs: openMs,
        log: runLog(ws, 'gui'),
      })
    },
  )
  return result.exitCode
}

if (import.meta.main) {
  const [request, marker] = process.argv.slice(2)
  if (request === undefined || marker === undefined)
    throw new Error('usage: gui-worker.ts REQUEST MARKER')
  process.exitCode = await superviseGui(readJson<GuiRequest>(request), marker)
}
