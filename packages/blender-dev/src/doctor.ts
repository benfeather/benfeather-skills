// doctor: what a Blender run here would get, and what holds the machine's engines now.

import {
  asToolError,
  availableBytes,
  gigabytes,
  gpuPool,
  listJobs,
  poolReport,
  scopeSupport,
  unsettled,
  type Workspace,
} from 'dev-runtime'

import { findBlender, pythonDir } from './blender.ts'
import type { Session } from './execute.ts'
import { guiMemory } from './gui.ts'
import { blenderFloor, blenderMemory, blenderPool } from './limits.ts'

/** Blender's path and version, or why there is none. */
function blenderFound(session: Readonly<Session>): unknown {
  try {
    return findBlender(session.env)
  } catch (error) {
    const failure = asToolError(error, false)
    return { error: failure.code, message: failure.message }
  }
}

/**
 * The checkout; Blender; the memory a run may hold, the floor under which runs fail LOW_MEMORY and
 * whether a systemd scope backs the limit; the repository's engine slot pool and the GPU lease with
 * their holders and waiters; and this checkout's running jobs. Read-only.
 */
export function doctor(session: Readonly<Session>, ws: Workspace): unknown {
  const limit = blenderMemory(session.env)
  const gui = guiMemory(session.env)
  return {
    checkout: ws,
    blender: blenderFound(session),
    python: pythonDir,
    memory: {
      availableGB: gigabytes(availableBytes()),
      floorGB: blenderFloor(session.env).floorGB,
      processLimitGB: limit ? gigabytes(limit.processBytes) : null,
      guiLimitGB: gui ? gigabytes(gui.processBytes) : null,
      scope: scopeSupport(session.env),
    },
    slots: poolReport(ws, blenderPool(ws)),
    gpu: poolReport(ws, gpuPool()),
    jobs: listJobs(ws)
      .filter((job) => unsettled(job))
      .map((job) => ({ id: job.id, operation: job.operation, state: job.state })),
  }
}
