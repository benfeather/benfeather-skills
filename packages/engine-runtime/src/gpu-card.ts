// The machine's graphics card as admission reads it: its memory, from nvidia-smi, bounded and
// killed with SIGKILL at the bound, as a hung probe may trap SIGTERM, so a hung driver costs a
// drawn run's admission seconds, not forever.

import { execFile, spawnSync } from 'node:child_process'

/** A graphics card: its memory in bytes, undefined without one or where it can't be read. */
export type GpuCard = Readonly<{
  memoryBytes: number | undefined
  driverMismatch?: string
}>

/** A probe's command line: its program, then its arguments. */
export type ProbeCommand = readonly [program: string, ...args: string[]]

/** The probe that reads the first card's memory, MiB a line. */
const nvidiaSmi: ProbeCommand = [
  'nvidia-smi',
  '--query-gpu=memory.total',
  '--format=csv,noheader,nounits',
]

/** How long the probe may run before it is killed. */
const probeTimeoutMs = 5000

/**
 * The first card's total memory in bytes from `nvidia-smi --query-gpu=memory.total
 * --format=csv,noheader,nounits` (MiB a line), or undefined when it gives none.
 * @param stdout - nvidia-smi's output.
 * @returns The memory, or undefined.
 */
export function parseCardMemory(stdout: string): number | undefined {
  const mib = Number(stdout.trim().split('\n')[0]?.trim())
  return Number.isFinite(mib) && mib > 0 ? mib * 2 ** 20 : undefined
}

/**
 * Preserve actionable evidence from a failed NVIDIA probe.
 * @param ok - Whether the probe exited 0.
 * @param stdout - Its output.
 * @param stderr - Its errors.
 * @returns The card, with the probe's error when it failed.
 */
function cardResult(ok: boolean, stdout: string, stderr: string): GpuCard {
  const driverMismatch = /[^\r\n]*driver\s*\/\s*library version mismatch[^\r\n]*/iu.exec(
    `${stdout}\n${stderr}`,
  )?.[0]
  return {
    memoryBytes: ok ? parseCardMemory(stdout) : undefined,
    ...(driverMismatch === undefined ? {} : { driverMismatch }),
  }
}

/**
 * The card `command` reports (nvidia-smi by default), killed with SIGKILL at `timeoutMs`; a card of
 * unknown memory when it fails or overruns.
 * @param command - The probe's command line.
 * @param timeoutMs - How long the probe may run.
 * @returns The card.
 */
export function probeCard(
  command: ProbeCommand = nvidiaSmi,
  timeoutMs = probeTimeoutMs,
): Promise<GpuCard> {
  const [program, ...args] = command
  return new Promise((resolve) => {
    execFile(
      program,
      args,
      { timeout: timeoutMs, killSignal: 'SIGKILL' },
      (error, stdout, stderr) => {
        resolve(cardResult(error === null, stdout, stderr))
      },
    )
  })
}

/**
 * ProbeCard for a synchronous reader, blocking until the probe exits or is killed.
 * @param command - The probe's command line.
 * @param timeoutMs - How long the probe may run.
 * @returns The card.
 */
export function probeCardSync(
  command: ProbeCommand = nvidiaSmi,
  timeoutMs = probeTimeoutMs,
): GpuCard {
  const [program, ...args] = command
  const run = spawnSync(program, args, {
    encoding: 'utf8',
    timeout: timeoutMs,
    killSignal: 'SIGKILL',
  })
  return cardResult(run.status === 0, run.stdout, run.stderr)
}
