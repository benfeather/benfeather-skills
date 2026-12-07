// The process spawner for admitted launches: it takes the Admission, so an engine process started
// outside one does not type-check, and runs it under the memory cap its engines declared, so no
// caller can start one uncapped by leaving an argument out.

import type { Admission } from './admission-types.ts'
import { admittedCommand, type CommandOptions } from './admitted-command.ts'
import { run, type ProcessOptions, type ProcessResult } from './process.ts'

/** What an admitted run takes beside its admission: run's options but its memory, and how it runs. */
export type AdmittedOptions = Omit<ProcessOptions, 'env' | 'memory' | 'available'> & CommandOptions

/**
 * Runs `command` as `run` does, as admittedCommand gives it: in `held`'s environment, so the
 * processes it starts take only what `held` lacks, under the memory cap of `held`'s engines (the
 * watchdog, reading `held`'s machine, and a systemd scope outermost where systemd gives one), or
 * none for a wrapper. Its result carries `held`'s waits and note.
 *
 * @throws ToolError INVALID_ARGUMENT for an admission whose launch has ended; else as `run` does.
 * @param held - The admission the command runs inside.
 * @param command - The command.
 * @param options - The process's folder, log, timeout and the rest.
 * @returns The process's result.
 */
export async function runAdmitted(
  held: Admission,
  command: readonly string[],
  options: AdmittedOptions,
): Promise<ProcessResult> {
  const { wrap, wrapper, env: extra, ...rest } = options
  const admitted = admittedCommand(held, command, { wrap, wrapper, env: extra })
  const { memory } = admitted
  const result = await run(admitted.command, {
    ...rest,
    env: admitted.env,
    ...(memory === undefined ? {} : { memory, available: admitted.available }),
  })
  return {
    ...result,
    ...(held.waitedMs > 0 ? { slotWaitMs: held.waitedMs } : {}),
    ...(held.note === undefined ? {} : { note: held.note }),
  }
}
