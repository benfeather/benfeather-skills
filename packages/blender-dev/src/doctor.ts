// doctor: what a Blender run here would get, and what holds the machine's engines now.

import {
  asToolError,
  availableBytes,
  gigabytes,
  gpuPool,
  listJobs,
  poolReport,
  memoryPool,
  scopeSupport,
  unsettled,
  type Workspace,
} from '@benfeather-skills/engine-runtime'

import { findBlender, pythonDir } from './blender.ts'
import type { Session } from './execute.ts'
import { ownedAll, ownedOn } from './gui-owned.ts'
import { blenderFloor, blenderMemory, blenderPool, guiEngine } from './limits.ts'
import { probe } from './mcp.ts'

/**
 * Blender's path and version, or why there is none.
 * @param session - The caller's environment, which finds Blender.
 * @returns Blender's path and version, or the error that finding it gave.
 */
function blenderFound(session: Readonly<Session>): unknown {
  try {
    return findBlender(session.env)
  } catch (error) {
    const failure = asToolError(error, false)
    return { error: failure.code, message: failure.message }
  }
}

/**
 * Whether a GUI Blender's MCP add-on answers on `port`, whose it is, and the ones blender-dev runs.
 * @param session - The caller's environment, which keys the GUI records.
 * @param port - The port the add-on is asked on.
 * @returns The add-on's answer, and each GUI Blender blender-dev started.
 */
async function guiReport(session: Readonly<Session>, port: number): Promise<unknown> {
  const answer = await probe(port)
  const owned = ownedOn(session.env, port)
  const started = ownedAll(session.env).map((gui) => ({
    port: gui.port,
    pid: gui.pid ?? null,
    checkout: gui.checkout,
  }))
  if (answer.kind === 'session')
    return {
      port,
      reachable: true,
      ...answer.session,
      owned: owned?.pid === answer.session.pid,
      started,
    }
  return {
    port,
    reachable: false,
    reason:
      answer.kind === 'none'
        ? `nothing listens on port ${port}: blender-dev gui --port ${port} starts a session`
        : `port ${port} doesn't answer as the MCP add-on: ${answer.reason}`,
    started,
  }
}

/**
 * The checkout; Blender; the memory a run may hold, the floor under which runs fail LOW_MEMORY and
 * whether a systemd scope backs the limit; the repository's engine slot pool and the GPU lease with
 * their holders and waiters; this checkout's running jobs; and whether a GUI session answers on
 * `port`. It changes nothing but the records of GUI Blenders blender-dev started that have since
 * exited, which it forgets.
 * @param session - The caller's folder and environment.
 * @param ws - The checkout the report is for.
 * @param port - The port the GUI add-on is asked on.
 * @returns The report.
 */
export async function doctor(
  session: Readonly<Session>,
  ws: Workspace,
  port: number,
): Promise<Readonly<Record<string, unknown> & { gui: unknown }>> {
  const limit = blenderMemory(session.env)
  return {
    checkout: ws,
    blender: blenderFound(session),
    python: pythonDir,
    memory: {
      availableGB: gigabytes(availableBytes()),
      floorGB: blenderFloor(session.env).floorGB,
      processLimitGB: limit ? gigabytes(limit.processBytes) : null,
      guiClaimGB: gigabytes(guiEngine(session.env).memory.claimBytes),
      scope: scopeSupport(session.env),
    },
    slots: poolReport(ws, blenderPool(ws)),
    gpu: poolReport(ws, gpuPool()),
    engineMemory: poolReport(ws, memoryPool()),
    jobs: listJobs(ws)
      .filter((job) => unsettled(job))
      .map((job) => ({ id: job.id, operation: job.operation, state: job.state })),
    gui: await guiReport(session, port),
  }
}
