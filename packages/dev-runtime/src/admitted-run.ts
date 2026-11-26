// The process spawner for admitted launches: it takes the Admission, so an engine process started
// outside one does not type-check, and runs it under the memory cap its engines declared, so no
// caller can start one uncapped by leaving an argument out. Its processes inherit what the
// admission holds.

import { admissionVariable } from './admission-record.ts'
import { heldEntry } from './admission-scope.ts'
import type { Admission, Engine, Env } from './admission-types.ts'
import { memoryScope, type MemoryFloor, type MemoryLimit } from './memory.ts'
import { run, type ProcessOptions, type ProcessResult } from './process.ts'

/**
 * What an admitted run takes beside its admission: run's options but its memory, which the
 * admission sets, with environment extra to it; `wrap`, what the command runs inside within its
 * memory scope (godot-dev's private network); and `soft`, a scope that slows the run at its cap
 * before it kills it (a GUI's).
 */
export type AdmittedOptions = Omit<ProcessOptions, 'env' | 'memory'> &
  Readonly<{
    env?: Env | undefined
    wrap?: ((command: readonly string[]) => readonly string[]) | undefined
    soft?: boolean | undefined
  }>

/**
 * The cap of a process running `engines`: each held to the largest engine's limit, all to their
 * sum, claiming their claims; undefined for none, or when one has no cap (its tool's setting is
 * 0).
 */
function capOf(
  engines: readonly Engine[],
  names: Readonly<{ owner: string; floor: MemoryFloor }>,
): MemoryLimit | undefined {
  const [first] = engines
  if (first === undefined) return undefined
  const limits = engines.map(({ memory }) => memory.limitBytes)
  if (!limits.every((limit) => limit !== undefined)) return undefined
  return {
    processBytes: Math.max(...limits),
    totalBytes: limits.reduce((sum, limit) => sum + limit, 0),
    claimBytes: engines.reduce((sum, { memory }) => sum + memory.claimBytes, 0),
    setting: first.memory.setting,
    owner: names.owner,
    floor: names.floor,
  }
}

/**
 * Runs `command` as `run` does, in `held`'s environment with `options.env` on top, its admission
 * kept, so the processes it starts admit inside `held` and take only what it lacks. It runs under
 * the memory cap of `held`'s engines (the watchdog, and a systemd scope outermost where systemd
 * gives one), and its result carries `held`'s waits and note.
 *
 * @throws ToolError INVALID_ARGUMENT for an admission whose launch has ended; else as `run` does.
 */
export async function runAdmitted(
  held: Admission,
  command: readonly string[],
  options: AdmittedOptions,
): Promise<ProcessResult> {
  const { caller, engines } = heldEntry(held)
  const { wrap, soft, env: extra, ...rest } = options
  const env = { ...held.env, ...extra, [admissionVariable]: held.env[admissionVariable] }
  const memory = capOf(engines, caller)
  const inner = wrap === undefined ? command : wrap(command)
  const result = await run(memoryScope(inner, memory, env, soft === true), {
    ...rest,
    env,
    ...(memory === undefined ? {} : { memory }),
  })
  return {
    ...result,
    ...(held.waitedMs > 0 ? { slotWaitMs: held.waitedMs } : {}),
    ...(held.note === undefined ? {} : { note: held.note }),
  }
}
