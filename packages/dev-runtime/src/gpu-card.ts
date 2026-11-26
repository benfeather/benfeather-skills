// The machine's graphics card as admission reads it: its memory, from nvidia-smi, probed once a
// process and bounded, so a hung driver costs a drawn run's admission seconds, not forever.

import { execFile } from 'node:child_process'

import { parseCardMemory } from './gpu-pool.ts'

/** A graphics card: its memory in bytes, undefined without one or where it can't be read. */
export type GpuCard = Readonly<{ memoryBytes: number | undefined }>

/** The probe that reads the first card's memory, MiB a line. */
const nvidiaSmi = ['nvidia-smi', '--query-gpu=memory.total', '--format=csv,noheader,nounits']

/**
 * The card `command` reports (nvidia-smi by default), killed with SIGKILL at `timeoutMs`, as a hung
 * probe may trap SIGTERM; a card of unknown memory when it fails or overruns.
 */
export function probeCard(
  command: readonly string[] = nvidiaSmi,
  timeoutMs = 5000,
): Promise<GpuCard> {
  const [program = '', ...args] = command
  return new Promise((resolve) => {
    execFile(program, args, { timeout: timeoutMs, killSignal: 'SIGKILL' }, (error, stdout) => {
      resolve({ memoryBytes: error === null ? parseCardMemory(stdout) : undefined })
    })
  })
}
